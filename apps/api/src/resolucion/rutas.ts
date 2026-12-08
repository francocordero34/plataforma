import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { RE_DECIMAL } from "../catalogo/campos.js";
import { versionEsperada } from "../catalogo/rutas.js";
import { datosInvalidos, leerObjeto } from "../catalogo/servicio.js";
import { enEmpresa } from "../empresas/contexto.js";
import { exigirActor } from "../identidad/sesiones.js";
import { type Capacidades, autorizar, capacidades } from "../politicas/index.js";
import { auditar } from "../plataforma/auditoria.js";
import type { Cliente, Pool } from "../plataforma/db.js";
import { ErrorApp, noEncontrado } from "../plataforma/errores.js";
import { type Candidato, type Dinero, motivoInvalido, resolver, solapan } from "./motor.js";

const P = "/api/v1/empresas/:empresaId";
const UUID_PRUEBA = "00000000-0000-4000-8000-000000000005";

export const RUTAS_RESOLUCION = [
  { metodo: "GET", url: `${P}/reglas-valor` },
  {
    metodo: "POST",
    url: `${P}/reglas-valor`,
    cuerpo: { campo: "precio", nivel: "general", nombre: "x", valor: { monto: "1", moneda: "CLP" } },
  },
  { metodo: "PATCH", url: `${P}/reglas-valor/:reglaId`, params: { reglaId: UUID_PRUEBA }, cuerpo: { activa: false }, cabeceras: { "if-match": '"1"' } },
  { metodo: "POST", url: `${P}/resolucion`, cuerpo: { campo: "precio", productoId: UUID_PRUEBA } },
] as const;

const dinero = z.object({ monto: z.string().regex(RE_DECIMAL, "Monto decimal inválido."), moneda: z.string().regex(/^[A-Z]{3}$/) });
const campo = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/);
const cuerpoRegla = z.object({
  campo,
  nivel: z.enum(["pro", "cliente", "general"]),
  clienteId: z.uuid().optional(),
  productoId: z.uuid().optional(),
  prioridad: z.number().int().min(-1000).max(1000).default(0),
  valor: dinero,
  nombre: z.string().trim().min(1).max(120),
});
const cambioRegla = z.object({
  valor: dinero.optional(),
  prioridad: z.number().int().min(-1000).max(1000).optional(),
  activa: z.boolean().optional(),
  nombre: z.string().trim().min(1).max(120).optional(),
});
/**
 * `manual` ausente o null: usar el valor automático (null = «restaurar al automático»).
 * Un monto "0" es un valor manual de cero, no la ausencia de valor; un monto vacío se rechaza.
 */
const cuerpoResolucion = z.object({
  campo,
  productoId: z.uuid(),
  clienteId: z.uuid().optional(),
  moneda: z.string().regex(/^[A-Z]{3}$/).optional(),
  manual: dinero.nullable().optional(),
});

interface FilaRegla {
  id: string; campo: string; nivel: "pro" | "cliente" | "general"; cliente_id: string | null; producto_id: string | null;
  prioridad: number; monto: string; moneda: string; nombre: string; activa: boolean; version: number;
}
const COLUMNAS = "id, campo, nivel, cliente_id, producto_id, prioridad, monto::text AS monto, moneda, nombre, activa, version";
const aJson = (r: FilaRegla) => ({
  id: r.id, campo: r.campo, nivel: r.nivel, clienteId: r.cliente_id, productoId: r.producto_id, prioridad: r.prioridad,
  valor: { monto: r.monto.replace(/\.?0+$/, ""), moneda: r.moneda }, nombre: r.nombre, activa: r.activa, version: r.version,
});

/** Rechaza antes de publicar una regla que pueda aplicar a la vez que otra del mismo nivel y prioridad (CORE.R18). */
async function verificarAmbiguedad(c: Cliente, r: Omit<FilaRegla, "monto" | "nombre" | "version">) {
  if (!r.activa) return;
  await c.query("SELECT pg_advisory_xact_lock(hashtext('regla_valor:' || app.tenant_actual()::text || ':' || $1))", [r.campo]);
  const otras = await c.query<FilaRegla>(
    `SELECT ${COLUMNAS} FROM app.regla_valor
      WHERE activa AND campo = $1 AND nivel = $2 AND moneda = $3 AND prioridad = $4 AND id::text <> $5`,
    [r.campo, r.nivel, r.moneda, r.prioridad, r.id],
  );
  const choque = otras.rows.find((o) =>
    solapan({ clienteId: o.cliente_id, productoId: o.producto_id }, { clienteId: r.cliente_id, productoId: r.producto_id }),
  );
  if (choque) {
    throw new ErrorApp(409, "conflicto_ambiguo", `La regla puede aplicar a la vez que «${choque.nombre}» con la misma prioridad. Cambia la prioridad o las condiciones.`);
  }
}

async function existe(c: Cliente, id: string | undefined, que: string) {
  if (!id) return;
  try { await leerObjeto(c, id); } catch { throw datosInvalidos([`No existe el ${que} indicado.`]); }
}

export function rutasResolucion(app: FastifyInstance, pool: Pool) {
  const en = <T>(req: FastifyRequest<{ Params: { empresaId?: string } }>, fn: Parameters<typeof enEmpresa<T>>[3]) =>
    enEmpresa(pool, exigirActor(req).usuarioId, req.params.empresaId ?? "", fn);

  // El panel avanzado (nivel «pro») se oculta también en la API a quien no tiene el entitlement (02§4).
  app.get<{ Params: { empresaId: string } }>(`${P}/reglas-valor`, (req) =>
    en(req, async (c, m) => {
      const cap = await autorizar(c, m, "ver");
      const r = await c.query<FilaRegla>(
        `SELECT ${COLUMNAS} FROM app.regla_valor WHERE ($1 OR nivel <> 'pro') ORDER BY campo, nivel, prioridad DESC, creado_en`,
        [cap.entitlements["reglas.avanzadas"] === true],
      );
      return { reglas: r.rows.map(aJson) };
    }),
  );

  app.post<{ Params: { empresaId: string } }>(`${P}/reglas-valor`, (req, reply) => {
    const d = cuerpoRegla.parse(req.body);
    return en(req, async (c, m) => {
      await autorizar(c, m, "editar");
      if (d.nivel === "pro") await autorizar(c, m, "reglas.avanzadas");
      if (d.nivel === "cliente" && !d.clienteId) throw datosInvalidos(["Una condición de cliente necesita el cliente."]);
      if (d.nivel === "general" && (d.clienteId || d.productoId)) throw datosInvalidos(["La configuración general no lleva cliente ni producto."]);
      const invalido = motivoInvalido(d.valor, d.valor.moneda);
      if (invalido) throw datosInvalidos([invalido]);
      await existe(c, d.clienteId, "cliente");
      await existe(c, d.productoId, "producto");
      await verificarAmbiguedad(c, {
        id: "", campo: d.campo, nivel: d.nivel, cliente_id: d.clienteId ?? null, producto_id: d.productoId ?? null,
        prioridad: d.prioridad, moneda: d.valor.moneda, activa: true,
      });
      const r = await c.query<FilaRegla>(
        `INSERT INTO app.regla_valor (tenant_id, campo, nivel, cliente_id, producto_id, prioridad, monto, moneda, nombre, creado_por)
         VALUES (app.tenant_actual(), $1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING ${COLUMNAS}`,
        [d.campo, d.nivel, d.clienteId ?? null, d.productoId ?? null, d.prioridad, d.valor.monto, d.valor.moneda, d.nombre, exigirActor(req).usuarioId],
      );
      const regla = r.rows[0]!;
      await auditar(c, { accion: "regla_valor.creada", objetivo: `regla_valor:${regla.id}`, cambios: { nivel: d.nivel, campo: d.campo }, correlacion: req.id });
      reply.code(201).header("etag", `"${regla.version}"`);
      return { regla: aJson(regla) };
    });
  });

  app.patch<{ Params: { empresaId: string; reglaId: string } }>(`${P}/reglas-valor/:reglaId`, (req, reply) => {
    const d = cambioRegla.parse(req.body);
    const esperada = versionEsperada(req);
    return en(req, async (c, m) => {
      await autorizar(c, m, "editar");
      const a = (await c.query<FilaRegla>(`SELECT ${COLUMNAS} FROM app.regla_valor WHERE id::text = $1 FOR UPDATE`, [req.params.reglaId])).rows[0];
      if (!a) throw noEncontrado();
      if (a.nivel === "pro") {
        const cap = await capacidades(c);
        if (!cap.entitlements["reglas.avanzadas"]) throw noEncontrado(); // oculta: no revela que existe
        await autorizar(c, m, "reglas.avanzadas");
      }
      if (a.version !== esperada) throw new ErrorApp(409, "version_obsoleta", "Otra persona cambió esta regla. Vuelve a cargarla.");
      const n = { ...a, ...(d.valor ? { monto: d.valor.monto, moneda: d.valor.moneda } : {}), prioridad: d.prioridad ?? a.prioridad, activa: d.activa ?? a.activa, nombre: d.nombre ?? a.nombre };
      if (d.valor) {
        const invalido = motivoInvalido(d.valor, d.valor.moneda);
        if (invalido) throw datosInvalidos([invalido]);
      }
      await verificarAmbiguedad(c, n);
      const r = await c.query<FilaRegla>(
        `UPDATE app.regla_valor SET monto = $2, moneda = $3, prioridad = $4, activa = $5, nombre = $6, version = version + 1, actualizado_en = now()
          WHERE id = $1 RETURNING ${COLUMNAS}`,
        [a.id, n.monto, n.moneda, n.prioridad, n.activa, n.nombre],
      );
      const regla = r.rows[0]!;
      await auditar(c, { accion: "regla_valor.actualizada", objetivo: `regla_valor:${regla.id}`, cambios: { version: regla.version, activa: regla.activa }, correlacion: req.id });
      reply.header("etag", `"${regla.version}"`);
      return { regla: aJson(regla) };
    });
  });

  // Resuelve un valor para un documento (cotización, venta u otro) sin tocar las fichas maestras.
  app.post<{ Params: { empresaId: string } }>(`${P}/resolucion`, (req) => {
    const d = cuerpoResolucion.parse(req.body);
    const actorId = exigirActor(req).usuarioId;
    return en(req, async (c, m) => {
      const cap = await autorizar(c, m, "ver");
      await existe(c, d.clienteId, "cliente");
      const moneda = d.moneda ?? (await c.query<{ m: string }>("SELECT moneda_base AS m FROM app.tenant WHERE id = app.tenant_actual()")).rows[0]!.m;
      return resolverCampo(c, cap, { campo: d.campo, productoId: d.productoId, clienteId: d.clienteId, moneda, manual: d.manual, actorId });
    });
  });
}

export interface PeticionResolucion {
  campo: string;
  productoId: string;
  clienteId?: string | undefined;
  moneda: string;
  manual?: Dinero | null | undefined;
  actorId: string;
}

/**
 * Resuelve el valor de un campo para un documento con el orden manual > pro > cliente > producto >
 * general, y devuelve la instantánea que el documento debe guardar (CORE.R17–R19). No escribe nada.
 */
export async function resolverCampo(c: Cliente, cap: Capacidades, d: PeticionResolucion) {
  const avanzadas = cap.entitlements["reglas.avanzadas"] === true && cap.estado === "activo";
  const producto = await leerObjeto(c, d.productoId);
  const candidatos: Candidato[] = [];
  if (d.manual) {
    const invalido = motivoInvalido(d.manual, d.moneda);
    if (invalido) throw datosInvalidos([invalido]);
    candidatos.push({ nivel: "manual", valor: d.manual, prioridad: 0 });
  }
  const reglas = await c.query<FilaRegla>(
    `SELECT ${COLUMNAS} FROM app.regla_valor
      WHERE activa AND campo = $1 AND ($2 OR nivel <> 'pro')
        AND (cliente_id IS NULL OR cliente_id::text = $3)
        AND (producto_id IS NULL OR producto_id::text = $4)`,
    [d.campo, avanzadas, d.clienteId ?? null, d.productoId],
  );
  for (const r of reglas.rows) {
    candidatos.push({ nivel: r.nivel, valor: { monto: r.monto, moneda: r.moneda }, prioridad: r.prioridad, reglaId: r.id, version: r.version, nombre: r.nombre });
  }
  const ficha = (producto.atributos as Record<string, unknown>)[d.campo] as Dinero | null | undefined;
  if (ficha && typeof ficha === "object" && "monto" in ficha) {
    candidatos.push({ nivel: "producto", valor: ficha, prioridad: 0, objetoId: producto.id, version: producto.version });
  }

  const resultado = resolver(candidatos, { moneda: d.moneda, reglasAvanzadas: avanzadas });
  return {
    resultado,
    // Lo que un documento finalizado debe guardar para no cambiar si cambian las fichas (CORE.R19).
    instantanea: resultado.valor && {
      valor: resultado.valor,
      origen: resultado.origen,
      reglasAplicadas: resultado.origen?.reglaId ? [{ reglaId: resultado.origen.reglaId, version: resultado.origen.version, nivel: resultado.origen.nivel }] : [],
      actorId: d.actorId,
      fecha: new Date().toISOString(),
    },
  };
}
