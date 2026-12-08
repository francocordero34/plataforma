import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { versionEsperada } from "../catalogo/rutas.js";
import { actualizarObjeto, datosInvalidos, leerObjeto, leerTipo } from "../catalogo/servicio.js";
import { enEmpresa, type Rol } from "../empresas/contexto.js";
import { exigirActor } from "../identidad/sesiones.js";
import { autorizar, capacidades, decidir, registrarConsumo } from "../politicas/index.js";
import { auditar } from "../plataforma/auditoria.js";
import type { Cliente, Pool } from "../plataforma/db.js";
import { ErrorApp, noEncontrado } from "../plataforma/errores.js";
import { type Evento, registrarConsumidor } from "../plataforma/eventos.js";
import { type DefinicionAutomatizacion, definicionAutomatizacion, disparaCon, evaluar, validarDefinicion } from "./motor.js";

const P = "/api/v1/empresas/:empresaId";
const UUID_PRUEBA = "00000000-0000-4000-8000-000000000007";
const DEF_PRUEBA = { disparador: { evento: "objeto.creado", tipo: "cliente" }, acciones: [{ tipo: "asignar_campo", campo: "nombre", valor: "x" }] };

export const RUTAS_AUTOMATIZACIONES = [
  { metodo: "GET", url: `${P}/automatizaciones` },
  { metodo: "POST", url: `${P}/automatizaciones`, cuerpo: { nombre: "x", definicion: DEF_PRUEBA } },
  { metodo: "PATCH", url: `${P}/automatizaciones/:automatizacionId`, params: { automatizacionId: UUID_PRUEBA }, cuerpo: { activa: false }, cabeceras: { "if-match": '"1"' } },
  { metodo: "GET", url: `${P}/automatizaciones/:automatizacionId/ejecuciones`, params: { automatizacionId: UUID_PRUEBA } },
  { metodo: "POST", url: `${P}/automatizaciones/simular`, cuerpo: { definicion: DEF_PRUEBA, objetoId: UUID_PRUEBA } },
] as const;

const cuerpoCrear = z.object({ nombre: z.string().trim().min(1).max(120), definicion: definicionAutomatizacion });
const cuerpoCambio = z.object({ nombre: z.string().trim().min(1).max(120).optional(), definicion: definicionAutomatizacion.optional(), activa: z.boolean().optional() });
const cuerpoSimular = z.object({ definicion: definicionAutomatizacion, objetoId: z.uuid() });

interface Vigente { id: string; nombre: string; version: number; activa: boolean; definicion: DefinicionAutomatizacion; creado_por: string }

async function leer(c: Cliente, id: string): Promise<Vigente> {
  const r = await c.query<Vigente>(
    `SELECT a.id, a.nombre, v.version, v.activa, v.definicion, a.creado_por FROM app.automatizacion a
       JOIN app.automatizacion_version v ON v.automatizacion_id = a.id AND v.version = a.version_actual
      WHERE a.id::text = $1`,
    [id],
  );
  if (!r.rows[0]) throw noEncontrado();
  return r.rows[0];
}
const aJson = (a: Vigente) => ({ id: a.id, nombre: a.nombre, version: a.version, activa: a.activa, definicion: a.definicion });

async function comprobar(c: Cliente, d: DefinicionAutomatizacion) {
  const t = await leerTipo(c, d.disparador.tipo).catch(() => { throw datosInvalidos([`No existe el tipo ${d.disparador.tipo}.`]); });
  const errores = validarDefinicion(d, t);
  if (errores.length) throw datosInvalidos(errores);
}

/**
 * Consumidor de eventos que ejecuta las automatizaciones. Cada una corre en su propio punto de
 * guardado: si falla, se revierte solo su efecto, se anota el error y las demás siguen (CORE.R12).
 * Actúa con los permisos actuales de quien la creó; si esa persona perdió el acceso, no actúa.
 */
async function ejecutar(c: Cliente, e: Evento) {
  if (!e.agregadoId) return;
  const p = e.payload as { tipo?: string; campos?: string[] };
  const versiones = await c.query<Vigente>(
    `SELECT DISTINCT ON (v.automatizacion_id) a.id, a.nombre, v.version, v.activa, v.definicion, a.creado_por
       FROM app.automatizacion_version v JOIN app.automatizacion a ON a.id = v.automatizacion_id
      WHERE v.creado_en <= (SELECT creado_en FROM app.outbox WHERE id = $1)
      ORDER BY v.automatizacion_id, v.creado_en DESC`,
    [e.id],
  );
  const aplicables = versiones.rows.filter((a) => a.activa && disparaCon(a.definicion, e.tipo, p.tipo ?? "", p.campos ?? []));
  for (const a of aplicables) {
    let resultado: "aplicada" | "sin_cambios" | "no_cumple" | "omitida" | "error" = "no_cumple";
    let detalle: string | null = null;
    await c.query("SAVEPOINT automatizacion");
    try {
      const m = (await c.query<{ id: string; rol: Rol }>(
        "SELECT id, rol FROM app.membresia WHERE tenant_id = app.tenant_actual() AND usuario_id = $1 AND estado = 'activa'",
        [a.creado_por],
      )).rows[0];
      const objeto = await leerObjeto(c, e.agregadoId).catch(() => null);
      const cap = await capacidades(c);
      const permiso = m ? decidir(m, cap, "editar") : { permitido: false as const, mensaje: "Quien creó la automatización ya no tiene acceso." };
      if (!objeto) { resultado = "omitida"; detalle = "El registro ya no existe o está en la papelera."; }
      else if (!permiso.permitido) { resultado = "omitida"; detalle = permiso.mensaje; }
      else {
        const ev = evaluar(a.definicion, objeto.atributos);
        if (!ev.coincide) resultado = "no_cumple";
        else if (!Object.keys(ev.cambios).length) resultado = "sin_cambios";
        else if (await sinCuota(c, cap.parametros.ejecuciones_automatizadas)) { resultado = "omitida"; detalle = "Se alcanzó el límite de ejecuciones del plan."; }
        else {
          await c.query("SELECT set_config('app.actor_id', $1, true)", [a.creado_por]);
          await actualizarObjeto(
            c, { actorId: a.creado_por, rol: m!.rol, correlacion: e.correlacion ?? `evento:${e.id}`, profundidad: e.profundidad + 1 },
            objeto.id, objeto.version, ev.cambios,
          );
          await registrarConsumo(c, { claveIdempotencia: `automatizacion:${a.id}:${e.id}`, tipo: "automatizacion.ejecucion", cantidad: "1", unidad: "ejecucion" });
          resultado = "aplicada";
          detalle = `Cambió: ${Object.keys(ev.cambios).join(", ")}.`;
        }
      }
      await c.query("RELEASE SAVEPOINT automatizacion");
    } catch (err) {
      await c.query("ROLLBACK TO SAVEPOINT automatizacion");
      resultado = "error";
      detalle = (err instanceof Error ? err.message : String(err)).slice(0, 500);
    }
    await c.query(
      `INSERT INTO app.automatizacion_ejecucion (tenant_id, automatizacion_id, version, evento_id, objeto_id, resultado, detalle)
       VALUES (app.tenant_actual(), $1, $2, $3, $4, $5, $6) ON CONFLICT DO NOTHING`,
      [a.id, a.version, e.id, e.agregadoId, resultado, detalle],
    );
  }
}

/** Cuota mensual del plan (parámetro `ejecuciones_automatizadas`). null = sin límite definido: solo se mide. */
async function sinCuota(c: Cliente, limite: number | boolean | null | undefined): Promise<boolean> {
  if (typeof limite !== "number") return false;
  const r = await c.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM app.evento_consumo ec JOIN app.tenant t ON t.id = ec.tenant_id
      WHERE ec.tipo = 'automatizacion.ejecucion'
        AND ec.ocurrido_en >= (date_trunc('month', now() AT TIME ZONE t.zona_horaria) AT TIME ZONE t.zona_horaria)`,
  );
  return r.rows[0]!.n >= limite;
}

export function rutasAutomatizaciones(app: FastifyInstance, pool: Pool) {
  registrarConsumidor({ nombre: "automatizaciones", tipos: ["objeto.creado", "objeto.actualizado"], externo: false, manejar: ejecutar });
  const en = <T>(req: FastifyRequest<{ Params: { empresaId?: string } }>, fn: Parameters<typeof enEmpresa<T>>[3]) =>
    enEmpresa(pool, exigirActor(req).usuarioId, req.params.empresaId ?? "", fn);

  app.get<{ Params: { empresaId: string } }>(`${P}/automatizaciones`, (req) =>
    en(req, async (c, m) => {
      await autorizar(c, m, "ver");
      const r = await c.query<Vigente>(
        `SELECT a.id, a.nombre, v.version, v.activa, v.definicion, a.creado_por FROM app.automatizacion a
           JOIN app.automatizacion_version v ON v.automatizacion_id = a.id AND v.version = a.version_actual
          ORDER BY a.nombre`,
      );
      return { automatizaciones: r.rows.map(aJson) };
    }),
  );

  app.post<{ Params: { empresaId: string } }>(`${P}/automatizaciones`, (req, reply) => {
    const d = cuerpoCrear.parse(req.body);
    const actorId = exigirActor(req).usuarioId;
    return en(req, async (c, m) => {
      await autorizar(c, m, "editar");
      await comprobar(c, d.definicion);
      const r = await c.query<{ id: string }>(
        "INSERT INTO app.automatizacion (tenant_id, nombre, creado_por) VALUES (app.tenant_actual(), $1, $2) RETURNING id",
        [d.nombre, actorId],
      );
      const id = r.rows[0]!.id;
      await c.query(
        `INSERT INTO app.automatizacion_version (tenant_id, automatizacion_id, version, activa, definicion, creado_por)
         VALUES (app.tenant_actual(), $1, 1, true, $2, $3)`,
        [id, JSON.stringify(d.definicion), actorId],
      );
      await auditar(c, { accion: "automatizacion.creada", objetivo: `automatizacion:${id}`, cambios: { version: 1 }, correlacion: req.id });
      reply.code(201).header("etag", '"1"');
      return { automatizacion: aJson(await leer(c, id)) };
    });
  });

  // Cada cambio (incluso activar o desactivar) es una versión nueva; la historia queda (CORE.R13).
  app.patch<{ Params: { empresaId: string; automatizacionId: string } }>(`${P}/automatizaciones/:automatizacionId`, (req, reply) => {
    const d = cuerpoCambio.parse(req.body);
    const esperada = versionEsperada(req);
    const actorId = exigirActor(req).usuarioId;
    return en(req, async (c, m) => {
      await autorizar(c, m, "editar");
      const a = await leer(c, req.params.automatizacionId);
      const r = await c.query("UPDATE app.automatizacion SET version_actual = version_actual + 1, nombre = $3 WHERE id = $1 AND version_actual = $2", [a.id, esperada, d.nombre ?? a.nombre]);
      if (r.rowCount === 0) throw new ErrorApp(409, "version_obsoleta", "Otra persona cambió esta automatización. Vuelve a cargarla.");
      const definicion = d.definicion ?? a.definicion;
      if (d.definicion) await comprobar(c, definicion);
      await c.query(
        `INSERT INTO app.automatizacion_version (tenant_id, automatizacion_id, version, activa, definicion, creado_por)
         VALUES (app.tenant_actual(), $1, $2, $3, $4, $5)`,
        [a.id, esperada + 1, d.activa ?? a.activa, JSON.stringify(definicion), actorId],
      );
      await auditar(c, { accion: "automatizacion.actualizada", objetivo: `automatizacion:${a.id}`, cambios: { version: esperada + 1, activa: d.activa ?? a.activa }, correlacion: req.id });
      reply.header("etag", `"${esperada + 1}"`);
      return { automatizacion: aJson(await leer(c, a.id)) };
    });
  });

  app.get<{ Params: { empresaId: string; automatizacionId: string } }>(`${P}/automatizaciones/:automatizacionId/ejecuciones`, (req) =>
    en(req, async (c, m) => {
      await autorizar(c, m, "ver");
      const a = await leer(c, req.params.automatizacionId);
      const r = await c.query(
        `SELECT version, evento_id::text AS "eventoId", objeto_id AS "objetoId", resultado, detalle, ocurrido_en AS "ocurridoEn"
           FROM app.automatizacion_ejecucion WHERE automatizacion_id = $1 ORDER BY id DESC LIMIT 200`,
        [a.id],
      );
      return { ejecuciones: r.rows };
    }),
  );

  // Vista previa: evalúa sobre un registro real y prueba los cambios sin guardarlos.
  app.post<{ Params: { empresaId: string } }>(`${P}/automatizaciones/simular`, (req) => {
    const d = cuerpoSimular.parse(req.body);
    const actorId = exigirActor(req).usuarioId;
    return en(req, async (c, m) => {
      await autorizar(c, m, "ver");
      await comprobar(c, d.definicion);
      const objeto = await leerObjeto(c, d.objetoId);
      if (objeto.tipo !== d.definicion.disparador.tipo) throw datosInvalidos(["El registro no es del tipo del disparador."]);
      const ev = evaluar(d.definicion, objeto.atributos);
      const errores: string[] = [];
      if (Object.keys(ev.cambios).length) {
        await c.query("SAVEPOINT simulacion");
        try {
          await actualizarObjeto(c, { actorId, rol: m.rol, correlacion: req.id, profundidad: 1 }, objeto.id, objeto.version, ev.cambios);
        } catch (err) {
          errores.push(err instanceof Error ? err.message : String(err));
        } finally {
          await c.query("ROLLBACK TO SAVEPOINT simulacion");
        }
      }
      return {
        simulacion: true,
        coincide: ev.coincide,
        condiciones: ev.condiciones,
        cambios: Object.fromEntries(Object.entries(ev.cambios).map(([k, v]) => [k, { antes: objeto.atributos[k] ?? null, despues: v }])),
        errores,
      };
    });
  });
}
