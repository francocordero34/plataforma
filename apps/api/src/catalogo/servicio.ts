import { Ajv, type ValidateFunction } from "ajv";
import type { Cliente } from "../plataforma/db.js";
import { efectosExternos, publicarEvento } from "../plataforma/eventos.js";
import { ErrorApp, noEncontrado } from "../plataforma/errores.js";
import { type DefinicionCampo, esquemaJson, listaCampos, predeterminados, validacionesExtra, verificarCompatibilidad } from "./campos.js";

const ajv = new Ajv({ allErrors: true, strict: true });
const cacheValidadores = new Map<string, ValidateFunction>();

export interface TipoVigente {
  id: string;
  clave: string;
  nombre: string;
  version: number;
  versionId: string;
  campos: DefinicionCampo[];
}

export interface Objeto {
  id: string;
  tipo: string;
  version: number;
  esquemaVersion: number;
  atributos: Record<string, unknown>;
  creadoEn: string;
  actualizadoEn: string;
}

/** Quién actúa, con qué rol y en qué petición. */
export interface ContextoAccion {
  actorId: string;
  rol: "admin" | "operativo" | "consultor";
  correlacion: string;
  /** Profundidad de la cadena de eventos que originó esta acción (0 = acción de una persona). */
  profundidad?: number;
}

/**
 * Ganchos que otros módulos (procesos, reglas) registran para validar o reaccionar a un cambio de
 * objeto dentro de la misma transacción. Si un gancho lanza un error, el cambio completo se revierte.
 */
export type GanchoObjeto = (c: Cliente, ctx: ContextoAccion, tipo: TipoVigente, anterior: Objeto | null, nuevo: Objeto) => Promise<void>;
const ganchos: GanchoObjeto[] = [];
export function registrarGanchoObjeto(g: GanchoObjeto) {
  if (!ganchos.includes(g)) ganchos.push(g);
}

export const datosInvalidos = (mensajes: string[]) => new ErrorApp(422, "datos_invalidos", mensajes.join(" "));

export async function leerTipo(c: Cliente, clave: string): Promise<TipoVigente> {
  const r = await c.query<TipoVigente>(
    `SELECT t.id, t.clave, t.nombre, v.version, v.id AS "versionId", v.campos
       FROM app.tipo_objeto t
       JOIN app.tipo_objeto_version v ON v.tipo_objeto_id = t.id AND v.version = t.version_actual
      WHERE t.clave = $1 AND t.estado = 'activo'`,
    [clave],
  );
  const t = r.rows[0];
  if (!t) throw noEncontrado();
  return t;
}

/** Valida campos nuevos y que los tipos referidos existan en la empresa. */
async function validarCampos(c: Cliente, campos: unknown, claveTipo: string): Promise<DefinicionCampo[]> {
  const lista = listaCampos.parse(campos);
  for (const campo of lista) {
    if (campo.tipo !== "referencia" || campo.destino === claveTipo) continue;
    const r = await c.query("SELECT 1 FROM app.tipo_objeto WHERE clave = $1 AND estado = 'activo'", [campo.destino]);
    if (r.rowCount === 0) throw datosInvalidos([`«${campo.nombre}» apunta a un tipo que no existe: ${campo.destino}.`]);
  }
  return lista;
}

export async function crearTipo(c: Cliente, actorId: string, datos: { clave: string; nombre: string; campos: unknown }) {
  const campos = await validarCampos(c, datos.campos, datos.clave);
  const t = await c.query<{ id: string }>(
    `INSERT INTO app.tipo_objeto (tenant_id, clave, nombre, creado_por) VALUES (app.tenant_actual(), $1, $2, $3)
     ON CONFLICT (tenant_id, clave) DO NOTHING RETURNING id`,
    [datos.clave, datos.nombre, actorId],
  );
  const id = t.rows[0]?.id;
  if (!id) throw new ErrorApp(409, "tipo_existente", `Ya existe un tipo con la clave «${datos.clave}».`);
  await c.query(
    `INSERT INTO app.tipo_objeto_version (tenant_id, tipo_objeto_id, version, campos, esquema, creado_por)
     VALUES (app.tenant_actual(), $1, 1, $2, $3, $4)`,
    [id, JSON.stringify(campos), JSON.stringify(esquemaJson(campos)), actorId],
  );
  return leerTipo(c, datos.clave);
}

/** Publica una nueva versión de los campos de un tipo, si es compatible con los objetos existentes. */
export async function versionarTipo(c: Cliente, actorId: string, clave: string, datos: { nombre?: string | undefined; campos: unknown }) {
  const actual = await leerTipo(c, clave);
  await c.query("SELECT 1 FROM app.tipo_objeto WHERE id = $1 FOR UPDATE", [actual.id]);
  const campos = await validarCampos(c, datos.campos, clave);
  const n = await c.query<{ n: number }>(
    "SELECT count(*)::int AS n FROM app.objeto WHERE tipo_objeto_id = $1 AND eliminado_en IS NULL",
    [actual.id],
  );
  const errores = await verificarCompatibilidad(actual.campos, campos, {
    objetos: n.rows[0]?.n ?? 0,
    sinValor: async (k) =>
      (await c.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM app.objeto WHERE tipo_objeto_id = $1 AND eliminado_en IS NULL
            AND (NOT atributos ? $2 OR atributos -> $2 = 'null'::jsonb)`,
        [actual.id, k],
      )).rows[0]?.n ?? 0,
    usanValores: async (k, valores) =>
      (await c.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM app.objeto WHERE tipo_objeto_id = $1 AND eliminado_en IS NULL
            AND atributos ->> $2 = ANY($3)`,
        [actual.id, k, valores],
      )).rows[0]?.n ?? 0,
  });
  if (errores.length) throw new ErrorApp(409, "cambio_incompatible", errores.join(" "));
  const version = actual.version + 1;
  await c.query(
    `INSERT INTO app.tipo_objeto_version (tenant_id, tipo_objeto_id, version, campos, esquema, creado_por)
     VALUES (app.tenant_actual(), $1, $2, $3, $4, $5)`,
    [actual.id, version, JSON.stringify(campos), JSON.stringify(esquemaJson(campos)), actorId],
  );
  await c.query("UPDATE app.tipo_objeto SET version_actual = $2, nombre = coalesce($3, nombre) WHERE id = $1", [
    actual.id,
    version,
    datos.nombre ?? null,
  ]);
  return leerTipo(c, clave);
}

function validador(t: TipoVigente): ValidateFunction {
  let v = cacheValidadores.get(t.versionId);
  if (!v) {
    v = ajv.compile(esquemaJson(t.campos));
    cacheValidadores.set(t.versionId, v);
  }
  return v;
}

function mensajesAjv(t: TipoVigente, v: ValidateFunction): string[] {
  const nombre = (ruta: string) => t.campos.find((c) => c.clave === ruta.split("/")[1])?.nombre ?? ruta;
  return (v.errors ?? []).map((e) => {
    if (e.keyword === "required") {
      const k = (e.params as { missingProperty: string }).missingProperty;
      return `${t.campos.find((c) => c.clave === k)?.nombre ?? k}: es obligatorio.`;
    }
    if (e.keyword === "additionalProperties") return `Campo desconocido: ${(e.params as { additionalProperty: string }).additionalProperty}.`;
    return `${nombre(e.instancePath)}: valor inválido.`;
  });
}

/** Valida atributos completos contra la versión vigente y comprueba las referencias. */
async function validarAtributos(c: Cliente, t: TipoVigente, atributos: Record<string, unknown>) {
  const v = validador(t);
  if (!v(atributos)) {
    // anyOf duplica mensajes; se dejan únicos.
    throw datosInvalidos([...new Set(mensajesAjv(t, v))]);
  }
  const extra = validacionesExtra(t.campos, atributos);
  if (extra.length) throw datosInvalidos(extra);
  for (const campo of t.campos) {
    const destino = atributos[campo.clave];
    if (campo.tipo !== "referencia" || typeof destino !== "string") continue;
    const r = await c.query(
      `SELECT 1 FROM app.objeto o JOIN app.tipo_objeto t ON t.id = o.tipo_objeto_id
        WHERE o.id = $1 AND t.clave = $2 AND o.eliminado_en IS NULL`,
      [destino, campo.destino],
    );
    if (r.rowCount === 0) throw datosInvalidos([`${campo.nombre}: el objeto referido no existe.`]);
  }
}

async function sincronizarRelaciones(c: Cliente, t: TipoVigente, objetoId: string, atributos: Record<string, unknown>) {
  await c.query("DELETE FROM app.relacion WHERE origen_id = $1", [objetoId]);
  for (const campo of t.campos) {
    const destino = atributos[campo.clave];
    if (campo.tipo === "referencia" && typeof destino === "string") {
      await c.query(
        "INSERT INTO app.relacion (tenant_id, campo, origen_id, destino_id) VALUES (app.tenant_actual(), $1, $2, $3)",
        [`${t.clave}.${campo.clave}`, objetoId, destino],
      );
    }
  }
}

async function guardarHistorial(c: Cliente, o: { id: string; version: number; esquemaVersion: number; atributos: unknown }, causa: string, actorId: string, correlacion: string) {
  await c.query(
    `INSERT INTO app.objeto_historial (tenant_id, objeto_id, version, esquema_version, atributos, causa, actor_id, correlacion)
     VALUES (app.tenant_actual(), $1, $2, $3, $4, $5, $6, $7)`,
    [o.id, o.version, o.esquemaVersion, JSON.stringify(o.atributos), causa, actorId, correlacion],
  );
}

const COLUMNAS_OBJETO = `o.id, t.clave AS tipo, o.version, o.esquema_version AS "esquemaVersion", o.atributos,
  o.creado_en AS "creadoEn", o.actualizado_en AS "actualizadoEn"`;

export async function leerObjeto(c: Cliente, id: string): Promise<Objeto> {
  const r = await c.query<Objeto>(
    `SELECT ${COLUMNAS_OBJETO} FROM app.objeto o JOIN app.tipo_objeto t ON t.id = o.tipo_objeto_id
      WHERE o.id::text = $1 AND o.eliminado_en IS NULL`,
    [id],
  );
  const o = r.rows[0];
  if (!o) throw noEncontrado();
  return o;
}

export async function crearObjeto(c: Cliente, ctx: ContextoAccion, clave: string, atributos: Record<string, unknown>) {
  const { actorId, correlacion } = ctx;
  const t = await leerTipo(c, clave);
  const completos = { ...predeterminados(t.campos), ...atributos };
  await validarAtributos(c, t, completos);
  const r = await c.query<{ id: string }>(
    `INSERT INTO app.objeto (tenant_id, tipo_objeto_id, esquema_version, atributos, creado_por)
     VALUES (app.tenant_actual(), $1, $2, $3, $4) RETURNING id`,
    [t.id, t.version, JSON.stringify(completos), actorId],
  );
  const id = r.rows[0]!.id;
  await sincronizarRelaciones(c, t, id, completos);
  await guardarHistorial(c, { id, version: 1, esquemaVersion: t.version, atributos: completos }, "crear", actorId, correlacion);
  const objeto = await leerObjeto(c, id);
  for (const g of ganchos) await g(c, ctx, t, null, objeto);
  await publicarEvento(c, {
    tipo: "objeto.creado",
    agregadoId: id,
    payload: { tipo: t.clave, version: 1, campos: Object.keys(completos) },
    correlacion,
    profundidad: ctx.profundidad ?? 0,
  });
  return objeto;
}

/**
 * Actualiza atributos con concurrencia optimista: si la versión enviada no es la actual, rechaza
 * con 409 para no pisar el cambio de otra persona. Las claves de campos que ya no existen en la
 * versión vigente del tipo se descartan (quedan en el historial).
 */
export async function actualizarObjeto(
  c: Cliente, ctx: ContextoAccion, id: string, versionEsperada: number, cambios: Record<string, unknown>,
  causa: "actualizar" | "deshacer" = "actualizar",
) {
  const { actorId, correlacion } = ctx;
  const actual = await leerObjeto(c, id);
  const t = await leerTipo(c, actual.tipo);
  const vigentes = new Set(t.campos.map((x) => x.clave));
  const base = Object.fromEntries(Object.entries(actual.atributos).filter(([k]) => vigentes.has(k)));
  const nuevos = { ...predeterminados(t.campos), ...base, ...cambios };
  await validarAtributos(c, t, nuevos);
  const r = await c.query(
    `UPDATE app.objeto SET atributos = $2, esquema_version = $3, version = version + 1, actualizado_en = now()
      WHERE id = $1 AND version = $4 AND eliminado_en IS NULL`,
    [actual.id, JSON.stringify(nuevos), t.version, versionEsperada],
  );
  if (r.rowCount === 0) {
    throw new ErrorApp(409, "version_desactualizada", "Alguien más modificó este registro. Recarga para ver los cambios.");
  }
  await sincronizarRelaciones(c, t, actual.id, nuevos);
  await guardarHistorial(c, { id: actual.id, version: versionEsperada + 1, esquemaVersion: t.version, atributos: nuevos }, causa, actorId, correlacion);
  const objeto = await leerObjeto(c, id);
  for (const g of ganchos) await g(c, ctx, t, actual, objeto);
  const cambiados = Object.keys(nuevos).filter((k) => JSON.stringify(nuevos[k]) !== JSON.stringify(actual.atributos[k]));
  await publicarEvento(c, {
    tipo: "objeto.actualizado",
    agregadoId: actual.id,
    payload: { tipo: t.clave, version: objeto.version, campos: cambiados, causa },
    correlacion,
    profundidad: ctx.profundidad ?? 0,
  });
  return { anterior: actual, objeto };
}

/**
 * Deshace el último cambio de un objeto volviendo a los atributos de la versión anterior, como una
 * versión nueva (evento compensatorio, CORE.R14). Pasa por las mismas validaciones y procesos, y avisa
 * si algún efecto externo del cambio no se puede revertir.
 */
export async function deshacerUltimoCambio(c: Cliente, ctx: ContextoAccion, id: string, versionActual: number) {
  const actual = await leerObjeto(c, id);
  if (actual.version !== versionActual) {
    throw new ErrorApp(409, "version_desactualizada", "Alguien más modificó este registro. Recarga para ver los cambios.");
  }
  if (actual.version < 2) throw new ErrorApp(409, "nada_que_deshacer", "Este registro no tiene cambios para deshacer.");
  const previa = await c.query<{ atributos: Record<string, unknown> }>(
    "SELECT atributos FROM app.objeto_historial WHERE objeto_id = $1 AND version = $2",
    [actual.id, actual.version - 1],
  );
  const atributos = previa.rows[0]?.atributos;
  if (!atributos) throw new ErrorApp(409, "nada_que_deshacer", "No se encontró la versión anterior.");
  const evento = await c.query<{ id: string }>(
    `SELECT coalesce(max(id), 0)::text AS id FROM app.outbox
      WHERE agregado_id = $1 AND tipo IN ('objeto.creado', 'objeto.actualizado') AND (payload ->> 'version')::int < $2`,
    [actual.id, actual.version],
  );
  const externos = await efectosExternos(c, actual.id, evento.rows[0]?.id ?? "0");
  // Se reemplaza el conjunto completo de atributos: lo que no estaba en la versión anterior queda vacío.
  const reemplazo: Record<string, unknown> = Object.fromEntries(Object.keys(actual.atributos).map((k) => [k, null]));
  const r = await actualizarObjeto(c, ctx, id, versionActual, { ...reemplazo, ...atributos }, "deshacer");
  return {
    objeto: r.objeto,
    irreversibles: externos.length
      ? [`Este cambio ya produjo efectos fuera del sistema que no se pueden deshacer (${externos.join(", ")}).`]
      : [],
  };
}

export async function listarObjetos(c: Cliente, clave: string, limite: number, despuesDe?: string) {
  const t = await leerTipo(c, clave);
  const r = await c.query<Objeto>(
    `SELECT ${COLUMNAS_OBJETO} FROM app.objeto o JOIN app.tipo_objeto t ON t.id = o.tipo_objeto_id
      WHERE o.tipo_objeto_id = $1 AND o.eliminado_en IS NULL AND ($2::uuid IS NULL OR o.id > $2::uuid)
      ORDER BY o.id LIMIT $3`,
    [t.id, despuesDe ?? null, limite],
  );
  return { objetos: r.rows, siguiente: r.rows.length === limite ? r.rows.at(-1)?.id : undefined };
}

/**
 * Envía un objeto a la papelera (borrado lógico recuperable, CORE.R15). No rompe referencias: si otro
 * registro activo o una regla de valor activa apunta a este, se rechaza y se dice cuántos son.
 */
export async function enviarAPapelera(c: Cliente, ctx: ContextoAccion, id: string, versionActual: number) {
  const actual = await leerObjeto(c, id);
  if (actual.version !== versionActual) {
    throw new ErrorApp(409, "version_desactualizada", "Alguien más modificó este registro. Recarga para ver los cambios.");
  }
  const refs = await c.query<{ registros: number; reglas: number }>(
    `SELECT (SELECT count(*)::int FROM app.relacion r JOIN app.objeto o ON o.id = r.origen_id
              WHERE r.destino_id = $1 AND o.eliminado_en IS NULL AND o.id <> $1) AS registros,
            (SELECT count(*)::int FROM app.regla_valor WHERE activa AND (cliente_id = $1 OR producto_id = $1)) AS reglas`,
    [actual.id],
  );
  const { registros, reglas } = refs.rows[0]!;
  if (registros || reglas) {
    const partes = [registros && `${registros} registro(s)`, reglas && `${reglas} regla(s) de valor`].filter(Boolean).join(" y ");
    throw new ErrorApp(409, "tiene_referencias", `No se puede enviar a la papelera: lo usan ${partes}. Quita esas referencias primero.`);
  }
  await c.query(
    `UPDATE app.objeto SET eliminado_en = now(), eliminado_por = $2, version = version + 1, actualizado_en = now() WHERE id = $1`,
    [actual.id, ctx.actorId],
  );
  await c.query(
    `INSERT INTO app.objeto_historial (tenant_id, objeto_id, version, esquema_version, atributos, eliminado, causa, actor_id, correlacion)
     VALUES (app.tenant_actual(), $1, $2, $3, $4, true, 'eliminar', $5, $6)`,
    [actual.id, actual.version + 1, actual.esquemaVersion, JSON.stringify(actual.atributos), ctx.actorId, ctx.correlacion],
  );
  await publicarEvento(c, {
    tipo: "objeto.eliminado", agregadoId: actual.id, payload: { tipo: actual.tipo, version: actual.version + 1 },
    correlacion: ctx.correlacion, profundidad: ctx.profundidad ?? 0,
  });
  return { id: actual.id, version: actual.version + 1 };
}

/** Recupera un objeto de la papelera, si las referencias que tiene siguen apuntando a registros activos. */
export async function restaurarDePapelera(c: Cliente, ctx: ContextoAccion, id: string) {
  const r = await c.query<{ id: string; version: number; esquema_version: number; atributos: unknown; tipo: string }>(
    `SELECT o.id, o.version, o.esquema_version, o.atributos, t.clave AS tipo FROM app.objeto o JOIN app.tipo_objeto t ON t.id = o.tipo_objeto_id
      WHERE o.id::text = $1 AND o.eliminado_en IS NOT NULL FOR UPDATE OF o`,
    [id],
  );
  const o = r.rows[0];
  if (!o) throw noEncontrado();
  const rotas = await c.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM app.relacion r JOIN app.objeto d ON d.id = r.destino_id
      WHERE r.origen_id = $1 AND d.eliminado_en IS NOT NULL`,
    [o.id],
  );
  if (rotas.rows[0]!.n) {
    throw new ErrorApp(409, "referencias_en_papelera", "Este registro apunta a otros que están en la papelera. Restáuralos primero.");
  }
  await c.query(
    `UPDATE app.objeto SET eliminado_en = NULL, eliminado_por = NULL, version = version + 1, actualizado_en = now() WHERE id = $1`,
    [o.id],
  );
  await guardarHistorial(c, { id: o.id, version: o.version + 1, esquemaVersion: o.esquema_version, atributos: o.atributos }, "restaurar", ctx.actorId, ctx.correlacion);
  await publicarEvento(c, {
    tipo: "objeto.restaurado", agregadoId: o.id, payload: { tipo: o.tipo, version: o.version + 1 },
    correlacion: ctx.correlacion, profundidad: ctx.profundidad ?? 0,
  });
  return leerObjeto(c, o.id);
}

export async function listarPapelera(c: Cliente, limite: number) {
  const r = await c.query(
    `SELECT ${COLUMNAS_OBJETO}, o.eliminado_en AS "eliminadoEn", o.eliminado_por AS "eliminadoPor"
       FROM app.objeto o JOIN app.tipo_objeto t ON t.id = o.tipo_objeto_id
      WHERE o.eliminado_en IS NOT NULL ORDER BY o.eliminado_en DESC LIMIT $1`,
    [limite],
  );
  return r.rows;
}
