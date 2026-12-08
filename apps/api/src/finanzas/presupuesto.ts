import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { datosInvalidos } from "../catalogo/servicio.js";
import { P, fecha, moneda, noNegativo } from "../comercial/comun.js";
import { TIPO_CLIENTES, TIPO_PROYECTOS, exigirDeTipo } from "../comercial/preparacion.js";
import { enEmpresa } from "../empresas/contexto.js";
import { exigirActor } from "../identidad/sesiones.js";
import { autorizar } from "../politicas/index.js";
import { auditar } from "../plataforma/auditoria.js";
import type { Cliente, Pool } from "../plataforma/db.js";
import { D, type Dec, normalizar, politicaEmpresa, redondear } from "../plataforma/dinero.js";
import { ErrorApp, noEncontrado } from "../plataforma/errores.js";
import { publicarEvento } from "../plataforma/eventos.js";
import { clavePeriodo, desviacion, periodos, sumarDias, sumarMeses } from "./calculo.js";
import { AVISO_GESTION, entradasFlujo } from "./reportes.js";
import { validarCentro } from "./servicio.js";

const U = "00000000-0000-4000-8000-00000000000b";

export const RUTAS_PRESUPUESTO = [
  { metodo: "GET", url: `${P}/finanzas/presupuestos` },
  { metodo: "POST", url: `${P}/finanzas/presupuestos`, cuerpo: { nombre: "x", moneda: "CLP", desde: "2026-01-01", hasta: "2026-12-01" } },
  { metodo: "GET", url: `${P}/finanzas/presupuestos/:presupuestoId`, params: { presupuestoId: U } },
  { metodo: "POST", url: `${P}/finanzas/presupuestos/:presupuestoId/versiones`, params: { presupuestoId: U }, cuerpo: {} },
  { metodo: "PUT", url: `${P}/finanzas/presupuestos/:presupuestoId/versiones/:versionId`, params: { presupuestoId: U, versionId: U }, cuerpo: { lineas: [] } },
  { metodo: "POST", url: `${P}/finanzas/presupuestos/:presupuestoId/versiones/:versionId/aprobar`, params: { presupuestoId: U, versionId: U }, cuerpo: {} },
  { metodo: "GET", url: `${P}/finanzas/presupuestos/:presupuestoId/comparacion`, params: { presupuestoId: U } },
] as const;

const mes = fecha.refine((s) => s.endsWith("-01"), "Indica el primer día del mes (AAAA-MM-01).");
const cuerpoPresupuesto = z.object({ nombre: z.string().trim().min(1).max(120), moneda, desde: mes, hasta: mes });
const cuerpoNuevaVersion = z.object({ desdeVersionId: z.uuid().optional() });
const linea = z.object({
  categoriaId: z.uuid(), centroCostoId: z.uuid().optional(), clienteId: z.uuid().optional(), proyectoId: z.uuid().optional(),
  periodo: mes, monto: noNegativo,
});
const cuerpoVersion = z.object({
  supuestos: z.string().trim().max(5000).optional(), responsable: z.string().trim().max(120).optional(), origen: z.string().trim().max(200).optional(),
  lineas: z.array(linea).max(5000),
});
const consultaDetalle = z.object({ versionId: z.uuid().optional() });
const consultaComparacion = z.object({
  versionId: z.uuid().optional(), vista: z.enum(["resumen", "detalle"]).default("resumen"),
  centroCostoId: z.uuid().optional(), clienteId: z.uuid().optional(), proyectoId: z.uuid().optional(),
});

interface FilaPresupuesto { id: string; nombre: string; moneda: string; desde: string; hasta: string; version: number }
interface FilaVersion { id: string; numero: number; estado: string; supuestos: string | null; responsable: string | null; origen: string | null; aprobada_en: Date | null; aprobada_por: string | null; creado_en: Date }

async function leerPresupuesto(c: Cliente, id: string) {
  const r = await c.query<FilaPresupuesto>(
    "SELECT id, nombre, moneda, to_char(desde, 'YYYY-MM-DD') AS desde, to_char(hasta, 'YYYY-MM-DD') AS hasta, version FROM app.presupuesto WHERE id::text = $1", [id]);
  if (!r.rows[0]) throw noEncontrado();
  return r.rows[0];
}
async function versiones(c: Cliente, presupuestoId: string) {
  return (await c.query<FilaVersion>(
    `SELECT id, numero, estado, supuestos, responsable, origen, aprobada_en, aprobada_por, creado_en FROM app.presupuesto_version
      WHERE presupuesto_id = $1 ORDER BY numero`, [presupuestoId])).rows;
}
const versionJson = (v: FilaVersion) => ({
  id: v.id, numero: v.numero, estado: v.estado, supuestos: v.supuestos, responsable: v.responsable, origen: v.origen,
  aprobadaEn: v.aprobada_en, aprobadaPor: v.aprobada_por, creadaEn: v.creado_en,
});
async function lineas(c: Cliente, versionId: string, moneda: string) {
  const r = await c.query<{ id: string; categoriaId: string; centroCostoId: string | null; clienteId: string | null; proyectoId: string | null; periodo: string; monto: string }>(
    `SELECT id, categoria_id AS "categoriaId", centro_costo_id AS "centroCostoId", cliente_id AS "clienteId", proyecto_id AS "proyectoId",
            to_char(periodo, 'YYYY-MM-DD') AS periodo, monto::text AS monto
       FROM app.presupuesto_linea WHERE version_id = $1 ORDER BY periodo, categoria_id`, [versionId]);
  return r.rows.map((l) => ({ ...l, monto: { monto: normalizar(l.monto), moneda } }));
}
/** La versión pedida, o la aprobada, o la última. */
function elegir(vs: FilaVersion[], id?: string) {
  const v = id ? vs.find((x) => x.id === id) : vs.find((x) => x.estado === "aprobada") ?? vs[vs.length - 1];
  if (!v) throw noEncontrado();
  return v;
}

export function rutasPresupuesto(app: FastifyInstance, pool: Pool) {
  type Params = { empresaId: string; presupuestoId: string; versionId: string };
  const en = <T>(req: FastifyRequest<{ Params: Partial<Params> }>, fn: Parameters<typeof enEmpresa<T>>[3]) =>
    enEmpresa(pool, exigirActor(req).usuarioId, req.params.empresaId ?? "", fn);

  app.get<{ Params: Params }>(`${P}/finanzas/presupuestos`, (req) =>
    en(req, async (c, m) => {
      await autorizar(c, m, "ver");
      const r = await c.query<FilaPresupuesto & { versiones: number; aprobada: number | null; borrador: number | null }>(
        `SELECT p.id, p.nombre, p.moneda, to_char(p.desde, 'YYYY-MM-DD') AS desde, to_char(p.hasta, 'YYYY-MM-DD') AS hasta, p.version,
                (SELECT count(*)::int FROM app.presupuesto_version v WHERE v.presupuesto_id = p.id) AS versiones,
                (SELECT v.numero FROM app.presupuesto_version v WHERE v.presupuesto_id = p.id AND v.estado = 'aprobada') AS aprobada,
                (SELECT max(v.numero) FROM app.presupuesto_version v WHERE v.presupuesto_id = p.id AND v.estado = 'borrador') AS borrador
           FROM app.presupuesto p ORDER BY p.desde DESC, p.nombre`);
      return { presupuestos: r.rows };
    }));

  app.post<{ Params: Params }>(`${P}/finanzas/presupuestos`, async (req, reply) => {
    const d = cuerpoPresupuesto.parse(req.body);
    const actorId = exigirActor(req).usuarioId;
    const r = await en(req, async (c, m) => {
      await autorizar(c, m, "editar");
      if (d.hasta < d.desde) throw datosInvalidos(["El último mes no puede ser anterior al primero."]);
      if (sumarMeses(d.desde, 60) <= d.hasta) throw datosInvalidos(["Un presupuesto cubre como máximo 60 meses."]);
      const p = await c.query<{ id: string }>(
        "INSERT INTO app.presupuesto (tenant_id, nombre, moneda, desde, hasta, creado_por) VALUES (app.tenant_actual(), $1, $2, $3, $4, $5) RETURNING id",
        [d.nombre, d.moneda, d.desde, d.hasta, actorId]);
      const id = p.rows[0]!.id;
      await c.query("INSERT INTO app.presupuesto_version (tenant_id, presupuesto_id, numero, creado_por) VALUES (app.tenant_actual(), $1, 1, $2)", [id, actorId]);
      await auditar(c, { accion: "presupuesto.creado", objetivo: `presupuesto:${id}`, cambios: d, correlacion: req.id });
      return { presupuesto: await leerPresupuesto(c, id), versiones: (await versiones(c, id)).map(versionJson) };
    });
    return reply.code(201).send(r);
  });

  app.get<{ Params: Params }>(`${P}/finanzas/presupuestos/:presupuestoId`, (req) => {
    const q = consultaDetalle.parse(req.query);
    return en(req, async (c, m) => {
      await autorizar(c, m, "ver");
      const p = await leerPresupuesto(c, req.params.presupuestoId);
      const vs = await versiones(c, p.id);
      const v = elegir(vs, q.versionId);
      return { presupuesto: p, versiones: vs.map(versionJson), version: { ...versionJson(v), lineas: await lineas(c, v.id, p.moneda) } };
    });
  });

  // Nueva versión en borrador, copiando las líneas de otra (por defecto la aprobada).
  app.post<{ Params: Params }>(`${P}/finanzas/presupuestos/:presupuestoId/versiones`, async (req, reply) => {
    const d = cuerpoNuevaVersion.parse(req.body ?? {});
    const actorId = exigirActor(req).usuarioId;
    const r = await en(req, async (c, m) => {
      await autorizar(c, m, "editar");
      const p = await leerPresupuesto(c, req.params.presupuestoId);
      await c.query("SELECT 1 FROM app.presupuesto WHERE id = $1 FOR UPDATE", [p.id]);
      const vs = await versiones(c, p.id);
      if (vs.some((v) => v.estado === "borrador")) throw new ErrorApp(409, "borrador_existente", "Ya hay una versión en borrador. Edítala o apruébala primero.");
      const base = elegir(vs, d.desdeVersionId);
      const numero = Math.max(...vs.map((v) => v.numero)) + 1;
      const n = await c.query<{ id: string }>(
        `INSERT INTO app.presupuesto_version (tenant_id, presupuesto_id, numero, supuestos, responsable, origen, creado_por)
         VALUES (app.tenant_actual(), $1, $2, $3, $4, $5, $6) RETURNING id`,
        [p.id, numero, base.supuestos, base.responsable, `Copia de la versión ${base.numero}`, actorId]);
      const id = n.rows[0]!.id;
      await c.query(
        `INSERT INTO app.presupuesto_linea (tenant_id, version_id, categoria_id, centro_costo_id, cliente_id, proyecto_id, periodo, monto)
         SELECT tenant_id, $2, categoria_id, centro_costo_id, cliente_id, proyecto_id, periodo, monto FROM app.presupuesto_linea WHERE version_id = $1`, [base.id, id]);
      await auditar(c, { accion: "presupuesto.version_creada", objetivo: `presupuesto:${p.id}`, cambios: { numero, base: base.numero }, correlacion: req.id });
      const v = (await versiones(c, p.id)).find((x) => x.id === id)!;
      return { version: { ...versionJson(v), lineas: await lineas(c, id, p.moneda) } };
    });
    return reply.code(201).send(r);
  });

  // Guardar un borrador: reemplaza sus líneas completas. Solo los borradores se editan.
  app.put<{ Params: Params }>(`${P}/finanzas/presupuestos/:presupuestoId/versiones/:versionId`, (req) => {
    const d = cuerpoVersion.parse(req.body);
    return en(req, async (c, m) => {
      await autorizar(c, m, "editar");
      const p = await leerPresupuesto(c, req.params.presupuestoId);
      await c.query("SELECT 1 FROM app.presupuesto WHERE id = $1 FOR UPDATE", [p.id]);
      const v = (await versiones(c, p.id)).find((x) => x.id === req.params.versionId);
      if (!v) throw noEncontrado();
      if (v.estado !== "borrador") throw new ErrorApp(409, "version_cerrada", "Esta versión ya no es un borrador. Crea una nueva versión para cambiarla.");
      const pol = await politicaEmpresa(c);
      const errores: string[] = [];
      const vistas = new Set<string>();
      const cats = new Map((await c.query<{ id: string; activa: boolean }>("SELECT id, activa FROM app.categoria_financiera")).rows.map((x) => [x.id, x]));
      const verificados = new Set<string>();
      for (const [i, l] of d.lineas.entries()) {
        if (l.periodo < p.desde || l.periodo > p.hasta) errores.push(`Línea ${i + 1}: el mes está fuera del presupuesto.`);
        if (!cats.has(l.categoriaId)) errores.push(`Línea ${i + 1}: la categoría no existe.`);
        // Cada combinación de dimensiones y mes aparece una sola vez: así nada se cuenta dos veces (FIN.R04).
        const clave = [l.categoriaId, l.periodo, l.centroCostoId ?? "", l.clienteId ?? "", l.proyectoId ?? ""].join("|");
        if (vistas.has(clave)) errores.push(`Línea ${i + 1}: repite la misma categoría, mes y dimensiones de otra línea.`);
        vistas.add(clave);
        for (const [id, f] of [[l.centroCostoId, "centro"], [l.clienteId, "cliente"], [l.proyectoId, "proyecto"]] as const) {
          if (!id || verificados.has(id)) continue;
          if (f === "centro") await validarCentro(c, id);
          else await exigirDeTipo(c, id, f === "cliente" ? TIPO_CLIENTES : TIPO_PROYECTOS, f);
          verificados.add(id);
        }
      }
      if (errores.length) throw datosInvalidos(errores.slice(0, 20));
      await c.query("DELETE FROM app.presupuesto_linea WHERE version_id = $1", [v.id]);
      for (const l of d.lineas) {
        await c.query(
          `INSERT INTO app.presupuesto_linea (tenant_id, version_id, categoria_id, centro_costo_id, cliente_id, proyecto_id, periodo, monto)
           VALUES (app.tenant_actual(), $1, $2, $3, $4, $5, $6, $7)`,
          [v.id, l.categoriaId, l.centroCostoId ?? null, l.clienteId ?? null, l.proyectoId ?? null, l.periodo, redondear(l.monto, p.moneda, pol.redondeo)]);
      }
      await c.query("UPDATE app.presupuesto_version SET supuestos = $2, responsable = $3, origen = coalesce($4, origen) WHERE id = $1",
        [v.id, d.supuestos ?? null, d.responsable ?? null, d.origen ?? null]);
      await auditar(c, { accion: "presupuesto.version_guardada", objetivo: `presupuesto:${p.id}`, cambios: { version: v.numero, lineas: d.lineas.length }, correlacion: req.id });
      const n = (await versiones(c, p.id)).find((x) => x.id === v.id)!;
      return { version: { ...versionJson(n), lineas: await lineas(c, v.id, p.moneda) } };
    });
  });

  // Aprobar fija la versión; la aprobada anterior queda reemplazada (sigue consultable).
  app.post<{ Params: Params }>(`${P}/finanzas/presupuestos/:presupuestoId/versiones/:versionId/aprobar`, (req) => {
    const actorId = exigirActor(req).usuarioId;
    return en(req, async (c, m) => {
      await autorizar(c, m, "editar");
      const p = await leerPresupuesto(c, req.params.presupuestoId);
      await c.query("SELECT 1 FROM app.presupuesto WHERE id = $1 FOR UPDATE", [p.id]);
      const v = (await versiones(c, p.id)).find((x) => x.id === req.params.versionId);
      if (!v) throw noEncontrado();
      if (v.estado !== "borrador") throw new ErrorApp(409, "version_cerrada", "Solo se aprueba un borrador.");
      if (!v.responsable) throw datosInvalidos(["Indica quién es responsable de esta versión antes de aprobarla."]);
      await c.query("UPDATE app.presupuesto_version SET estado = 'reemplazada' WHERE presupuesto_id = $1 AND estado = 'aprobada'", [p.id]);
      await c.query("UPDATE app.presupuesto_version SET estado = 'aprobada', aprobada_por = $2, aprobada_en = now() WHERE id = $1", [v.id, actorId]);
      await c.query("UPDATE app.presupuesto SET version = version + 1 WHERE id = $1", [p.id]);
      await auditar(c, { accion: "presupuesto.aprobado", objetivo: `presupuesto:${p.id}`, cambios: { version: v.numero }, correlacion: req.id });
      await publicarEvento(c, { tipo: "presupuesto.aprobado", agregadoId: p.id, payload: { presupuestoId: p.id, versionId: v.id }, correlacion: req.id });
      return { versiones: (await versiones(c, p.id)).map(versionJson) };
    });
  });

  /**
   * Presupuesto vs real vs proyección por categoría y mes, en base caja (FIN.R03). Real = movimientos;
   * proyección = real + cobros y pagos previstos. Desviación en monto y % (sin % con base cero).
   */
  app.get<{ Params: Params }>(`${P}/finanzas/presupuestos/:presupuestoId/comparacion`, (req) => {
    const q = consultaComparacion.parse(req.query);
    return en(req, async (c, m) => {
      await autorizar(c, m, "ver");
      const p = await leerPresupuesto(c, req.params.presupuestoId);
      const v = elegir(await versiones(c, p.id), q.versionId);
      const hasta = sumarDias(sumarMeses(p.hasta, 1), -1);
      const rangos = periodos(p.desde, hasta, "mes");
      const { entradas, conv } = await entradasFlujo(c, {
        desde: p.desde, hasta, periodo: "mes", vista: q.vista, monedaReporte: p.moneda, incluirPrevisto: "true",
        ...(q.centroCostoId ? { centroCostoId: q.centroCostoId } : {}), ...(q.clienteId ? { clienteId: q.clienteId } : {}),
        ...(q.proyectoId ? { proyectoId: q.proyectoId } : {}),
      });
      const cats = new Map((await c.query<{ id: string; nombre: string; tipo: string; padre_id: string | null }>(
        "SELECT id, nombre, tipo, padre_id FROM app.categoria_financiera")).rows.map((x) => [x.id, x]));
      const agrupar = (id: string | null) => {
        const cat = id ? cats.get(id) : undefined;
        return !cat ? null : q.vista === "resumen" && cat.padre_id ? cat.padre_id : cat.id;
      };
      type Celda = { presupuesto: Dec; real: Dec; previsto: Dec };
      const filas = new Map<string, Map<string, Celda>>();
      const celda = (fila: string, clave: string) => {
        if (!filas.has(fila)) filas.set(fila, new Map(rangos.map((r) => [r.clave, { presupuesto: new D(0), real: new D(0), previsto: new D(0) }])));
        return filas.get(fila)!.get(clave)!;
      };
      const ls = (await lineas(c, v.id, p.moneda)).filter((l) =>
        (!q.centroCostoId || l.centroCostoId === q.centroCostoId) && (!q.clienteId || l.clienteId === q.clienteId) && (!q.proyectoId || l.proyectoId === q.proyectoId));
      for (const l of ls) {
        const cat = cats.get(l.categoriaId)!;
        const x = celda(`${cat.tipo === "ingreso" ? "ingreso" : "egreso"}|${agrupar(l.categoriaId)}`, clavePeriodo(l.periodo, "mes"));
        x.presupuesto = x.presupuesto.plus(l.monto.monto);
      }
      for (const e of entradas) {
        const x = celda(`${e.sentido}|${agrupar(e.categoriaId) ?? "sin_categoria"}`, clavePeriodo(e.fecha, "mes"));
        x[e.tipo] = x[e.tipo].plus(e.convertido.monto);
      }
      const resumenCelda = (x: Celda) => {
        const proyeccion = x.real.plus(x.previsto);
        return {
          presupuesto: x.presupuesto.toFixed(), real: x.real.toFixed(), proyeccion: proyeccion.toFixed(),
          desviacionReal: desviacion(x.real, x.presupuesto), desviacionProyeccion: desviacion(proyeccion, x.presupuesto),
        };
      };
      const total = (celdas: Iterable<Celda>) => [...celdas].reduce((s, x) => ({
        presupuesto: s.presupuesto.plus(x.presupuesto), real: s.real.plus(x.real), previsto: s.previsto.plus(x.previsto) }),
      { presupuesto: new D(0), real: new D(0), previsto: new D(0) });
      const categorias = [...filas.entries()].map(([k, celdas]) => {
        const [sentido, id] = k.split("|") as ["ingreso" | "egreso", string];
        const cat = id === "sin_categoria" ? undefined : cats.get(id);
        return {
          sentido, categoriaId: cat?.id ?? null, nombre: cat?.nombre ?? "Sin categoría", padre: cat?.padre_id ? cats.get(cat.padre_id)?.nombre ?? null : null,
          meses: Object.fromEntries([...celdas.entries()].map(([mesClave, x]) => [mesClave, resumenCelda(x)])),
          total: resumenCelda(total(celdas.values())),
        };
      }).sort((a, b) => a.sentido.localeCompare(b.sentido) || (a.padre ?? a.nombre).localeCompare(b.padre ?? b.nombre) || a.nombre.localeCompare(b.nombre));
      const porSentido = (s: "ingreso" | "egreso") => resumenCelda(total([...filas.entries()].filter(([k]) => k.startsWith(`${s}|`)).flatMap(([, x]) => [...x.values()])));
      return {
        presupuesto: p, version: versionJson(v), monedaReporte: p.moneda, conversion: conv.traza, base: "caja", periodos: rangos, categorias,
        totales: { ingresos: porSentido("ingreso"), egresos: porSentido("egreso") },
        explicacion: "Real: dinero que entró o salió. Proyección: real más cobros y pagos pendientes en su fecha prevista. La desviación compara contra el presupuesto; si el presupuesto es cero no hay porcentaje.",
        aviso: AVISO_GESTION,
      };
    });
  });
}

