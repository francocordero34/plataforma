import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { fechaValida, RE_DECIMAL } from "../catalogo/campos.js";
import { versionEsperada } from "../catalogo/rutas.js";
import { datosInvalidos, leerObjeto } from "../catalogo/servicio.js";
import { enEmpresa } from "../empresas/contexto.js";
import { exigirActor } from "../identidad/sesiones.js";
import { autorizar } from "../politicas/index.js";
import { auditar } from "../plataforma/auditoria.js";
import type { Pool } from "../plataforma/db.js";
import { D, type Dinero, decimalesMoneda, normalizar, politicaEmpresa, redondear, sumarEn, totalesPorMoneda } from "../plataforma/dinero.js";
import { ErrorApp, noEncontrado } from "../plataforma/errores.js";

const P = "/api/v1/empresas/:empresaId";
const UUID_PRUEBA = "00000000-0000-4000-8000-000000000006";

export const RUTAS_RECURSOS = [
  { metodo: "GET", url: `${P}/tipos-cambio` },
  { metodo: "POST", url: `${P}/tipos-cambio`, cuerpo: { origen: "USD", destino: "CLP", fecha: "2026-01-02", tasa: "900", fuente: "x" } },
  { metodo: "POST", url: `${P}/conversion`, cuerpo: { montos: [{ monto: "1", moneda: "CLP" }] } },
  { metodo: "GET", url: `${P}/recursos` },
  { metodo: "POST", url: `${P}/recursos`, cuerpo: { nombre: "x", clase: "persona", unidad: "hora", costoUnitario: { monto: "1", moneda: "CLP" } } },
  { metodo: "PATCH", url: `${P}/recursos/:recursoId`, params: { recursoId: UUID_PRUEBA }, cuerpo: { activo: false }, cabeceras: { "if-match": '"1"' } },
  {
    metodo: "POST",
    url: `${P}/recursos/:recursoId/usos`,
    params: { recursoId: UUID_PRUEBA },
    cuerpo: { objetoId: UUID_PRUEBA, tipo: "real", cantidad: "1", fechaNegocio: "2026-01-02" },
  },
  { metodo: "GET", url: `${P}/objetos/:objetoId/costos`, params: { objetoId: UUID_PRUEBA } },
] as const;

const moneda = z.string().regex(/^[A-Z]{3}$/, "Moneda ISO de tres letras.").refine((m) => { try { decimalesMoneda(m); return true; } catch { return false; } }, "Moneda desconocida.");
const decimal = z.string().regex(RE_DECIMAL, "Número decimal inválido.");
const dinero = z.object({ monto: decimal, moneda });
const fecha = z.string().refine(fechaValida, "Fecha inválida (AAAA-MM-DD).");
const positivo = decimal.refine((s) => new D(s).gt(0), "Debe ser mayor que cero.");

const cuerpoTasa = z.object({ origen: moneda, destino: moneda, fecha, tasa: positivo, fuente: z.string().trim().min(1).max(120) })
  .refine((t) => t.origen !== t.destino, "Las monedas deben ser distintas.");
const cuerpoConversion = z.object({ montos: z.array(dinero).min(1).max(500), monedaReporte: moneda.optional(), fecha: fecha.optional() });
const noNegativo = dinero.refine((d) => !new D(d.monto).isNegative(), "El costo no puede ser negativo.");
const cuerpoRecurso = z.object({
  nombre: z.string().trim().min(1).max(120),
  clase: z.enum(["persona", "material", "equipo", "servicio"]),
  unidad: z.string().trim().min(1).max(40),
  costoUnitario: noNegativo,
});
const cambioRecurso = z.object({
  nombre: z.string().trim().min(1).max(120).optional(),
  unidad: z.string().trim().min(1).max(40).optional(),
  costoUnitario: noNegativo.optional(),
  activo: z.boolean().optional(),
});
const cuerpoUso = z.object({
  objetoId: z.uuid(),
  tipo: z.enum(["planificado", "real"]),
  cantidad: positivo,
  fechaNegocio: fecha,
  nota: z.string().trim().max(500).optional(),
});
const consultaCostos = z.object({ monedaReporte: moneda.optional(), fecha: fecha.optional() });

interface FilaRecurso { id: string; nombre: string; clase: string; unidad: string; costo_unitario: string; moneda: string; activo: boolean; version: number }
const COL_RECURSO = "id, nombre, clase, unidad, costo_unitario::text AS costo_unitario, moneda, activo, version";
const recursoJson = (r: FilaRecurso) => ({
  id: r.id, nombre: r.nombre, clase: r.clase, unidad: r.unidad,
  costoUnitario: { monto: normalizar(r.costo_unitario), moneda: r.moneda }, activo: r.activo, version: r.version,
});

interface FilaUso {
  id: string; recurso_id: string; recurso: string; tipo: "planificado" | "real"; cantidad: string; costo_unitario: string;
  costo: string; moneda: string; fecha_negocio: string; nota: string | null; creado_en: Date;
}
const usoJson = (u: FilaUso) => ({
  id: u.id, recursoId: u.recurso_id, recurso: u.recurso, tipo: u.tipo, cantidad: normalizar(u.cantidad),
  costoUnitario: { monto: normalizar(u.costo_unitario), moneda: u.moneda }, costo: { monto: normalizar(u.costo), moneda: u.moneda },
  fechaNegocio: u.fecha_negocio, nota: u.nota, registradoEn: u.creado_en,
});

export function rutasRecursos(app: FastifyInstance, pool: Pool) {
  const en = <T>(req: FastifyRequest<{ Params: { empresaId?: string } }>, fn: Parameters<typeof enEmpresa<T>>[3]) =>
    enEmpresa(pool, exigirActor(req).usuarioId, req.params.empresaId ?? "", fn);

  // ---- Tipos de cambio: los registra la empresa (fuente declarada). No se conecta a ningún servicio real.
  app.get<{ Params: { empresaId: string } }>(`${P}/tipos-cambio`, (req) =>
    en(req, async (c, m) => {
      await autorizar(c, m, "ver");
      const r = await c.query(
        `SELECT id, moneda_origen AS origen, moneda_destino AS destino, to_char(fecha, 'YYYY-MM-DD') AS fecha, tasa::text AS tasa, fuente
           FROM app.tipo_cambio ORDER BY fecha DESC, moneda_origen, moneda_destino LIMIT 500`,
      );
      return { tiposCambio: r.rows.map((t) => ({ ...t, tasa: normalizar(t.tasa) })) };
    }),
  );

  app.post<{ Params: { empresaId: string } }>(`${P}/tipos-cambio`, (req, reply) => {
    const d = cuerpoTasa.parse(req.body);
    return en(req, async (c, m) => {
      await autorizar(c, m, "editar");
      const r = await c.query<{ id: string }>(
        `INSERT INTO app.tipo_cambio (tenant_id, moneda_origen, moneda_destino, fecha, tasa, fuente, registrado_por)
         VALUES (app.tenant_actual(), $1, $2, $3, $4, $5, $6)
         ON CONFLICT (tenant_id, moneda_origen, moneda_destino, fecha, fuente) DO NOTHING RETURNING id`,
        [d.origen, d.destino, d.fecha, d.tasa, d.fuente, exigirActor(req).usuarioId],
      );
      if (!r.rows[0]) throw new ErrorApp(409, "tipo_cambio_existente", "Ya hay un tipo de cambio con esa fecha y fuente.");
      await auditar(c, { accion: "tipo_cambio.registrado", objetivo: `tipo_cambio:${r.rows[0].id}`, cambios: { origen: d.origen, destino: d.destino, fecha: d.fecha }, correlacion: req.id });
      reply.code(201);
      return { tipoCambio: { id: r.rows[0].id, ...d, tasa: normalizar(d.tasa) } };
    });
  });

  app.post<{ Params: { empresaId: string } }>(`${P}/conversion`, (req) => {
    const d = cuerpoConversion.parse(req.body);
    return en(req, async (c, m) => {
      await autorizar(c, m, "ver");
      const pol = await politicaEmpresa(c);
      return sumarEn(c, d.montos, d.monedaReporte ?? pol.monedaBase, d.fecha ?? pol.hoy, pol.redondeo);
    });
  });

  // ---- Recursos (personas, materiales, equipos, servicios) y su uso planificado o real.
  app.get<{ Params: { empresaId: string } }>(`${P}/recursos`, (req) =>
    en(req, async (c, m) => {
      await autorizar(c, m, "ver");
      const r = await c.query<FilaRecurso>(`SELECT ${COL_RECURSO} FROM app.recurso ORDER BY nombre LIMIT 1000`);
      return { recursos: r.rows.map(recursoJson) };
    }),
  );

  app.post<{ Params: { empresaId: string } }>(`${P}/recursos`, (req, reply) => {
    const d = cuerpoRecurso.parse(req.body);
    return en(req, async (c, m) => {
      await autorizar(c, m, "editar");
      const r = await c.query<FilaRecurso>(
        `INSERT INTO app.recurso (tenant_id, nombre, clase, unidad, costo_unitario, moneda, creado_por)
         VALUES (app.tenant_actual(), $1, $2, $3, $4, $5, $6) RETURNING ${COL_RECURSO}`,
        [d.nombre, d.clase, d.unidad, d.costoUnitario.monto, d.costoUnitario.moneda, exigirActor(req).usuarioId],
      );
      const rec = r.rows[0]!;
      await auditar(c, { accion: "recurso.creado", objetivo: `recurso:${rec.id}`, cambios: { clase: d.clase }, correlacion: req.id });
      reply.code(201).header("etag", `"${rec.version}"`);
      return { recurso: recursoJson(rec) };
    });
  });

  app.patch<{ Params: { empresaId: string; recursoId: string } }>(`${P}/recursos/:recursoId`, (req, reply) => {
    const d = cambioRecurso.parse(req.body);
    const esperada = versionEsperada(req);
    return en(req, async (c, m) => {
      await autorizar(c, m, "editar");
      const a = (await c.query<FilaRecurso>(`SELECT ${COL_RECURSO} FROM app.recurso WHERE id::text = $1 FOR UPDATE`, [req.params.recursoId])).rows[0];
      if (!a) throw noEncontrado();
      if (a.version !== esperada) throw new ErrorApp(409, "version_obsoleta", "Otra persona cambió este recurso. Vuelve a cargarlo.");
      const r = await c.query<FilaRecurso>(
        `UPDATE app.recurso SET nombre = $2, unidad = $3, costo_unitario = $4, moneda = $5, activo = $6, version = version + 1, actualizado_en = now()
          WHERE id = $1 RETURNING ${COL_RECURSO}`,
        [a.id, d.nombre ?? a.nombre, d.unidad ?? a.unidad, d.costoUnitario?.monto ?? a.costo_unitario, d.costoUnitario?.moneda ?? a.moneda, d.activo ?? a.activo],
      );
      const rec = r.rows[0]!;
      await auditar(c, { accion: "recurso.actualizado", objetivo: `recurso:${rec.id}`, cambios: { version: rec.version }, correlacion: req.id });
      reply.header("etag", `"${rec.version}"`);
      return { recurso: recursoJson(rec) };
    });
  });

  app.post<{ Params: { empresaId: string; recursoId: string } }>(`${P}/recursos/:recursoId/usos`, (req, reply) => {
    const d = cuerpoUso.parse(req.body);
    return en(req, async (c, m) => {
      await autorizar(c, m, "editar");
      const rec = (await c.query<FilaRecurso>(`SELECT ${COL_RECURSO} FROM app.recurso WHERE id::text = $1`, [req.params.recursoId])).rows[0];
      if (!rec) throw noEncontrado();
      if (!rec.activo) throw new ErrorApp(409, "recurso_inactivo", "El recurso está desactivado.");
      try { await leerObjeto(c, d.objetoId); } catch { throw datosInvalidos(["No existe el registro al que se imputa el uso."]); }
      const pol = await politicaEmpresa(c);
      // El costo se congela con el costo unitario vigente: cambiar el recurso después no reescribe el pasado.
      const costo = redondear(new D(d.cantidad).times(rec.costo_unitario), rec.moneda, pol.redondeo);
      const r = await c.query<FilaUso>(
        `INSERT INTO app.uso_recurso (tenant_id, recurso_id, objeto_id, tipo, cantidad, costo_unitario, costo, moneda, fecha_negocio, nota, registrado_por)
         VALUES (app.tenant_actual(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         RETURNING id, recurso_id, $11::text AS recurso, tipo, cantidad::text AS cantidad, costo_unitario::text AS costo_unitario,
                   costo::text AS costo, moneda, to_char(fecha_negocio, 'YYYY-MM-DD') AS fecha_negocio, nota, creado_en`,
        [rec.id, d.objetoId, d.tipo, d.cantidad, rec.costo_unitario, costo, rec.moneda, d.fechaNegocio, d.nota ?? null, exigirActor(req).usuarioId, rec.nombre],
      );
      await auditar(c, { accion: "recurso.uso_registrado", objetivo: `objeto:${d.objetoId}`, cambios: { recurso: rec.id, tipo: d.tipo }, correlacion: req.id });
      reply.code(201);
      return { uso: usoJson(r.rows[0]!) };
    });
  });

  app.get<{ Params: { empresaId: string; objetoId: string } }>(`${P}/objetos/:objetoId/costos`, (req) => {
    const q = consultaCostos.parse(req.query);
    return en(req, async (c, m) => {
      await autorizar(c, m, "ver");
      await leerObjeto(c, req.params.objetoId);
      const r = await c.query<FilaUso>(
        `SELECT u.id, u.recurso_id, r.nombre AS recurso, u.tipo, u.cantidad::text AS cantidad, u.costo_unitario::text AS costo_unitario,
                u.costo::text AS costo, u.moneda, to_char(u.fecha_negocio, 'YYYY-MM-DD') AS fecha_negocio, u.nota, u.creado_en
           FROM app.uso_recurso u JOIN app.recurso r ON r.id = u.recurso_id
          WHERE u.objeto_id::text = $1 ORDER BY u.fecha_negocio, u.creado_en`,
        [req.params.objetoId],
      );
      const usos = r.rows.map(usoJson);
      const de = (tipo: string): Dinero[] => usos.filter((u) => u.tipo === tipo).map((u) => u.costo);
      const totales = { planificado: totalesPorMoneda(de("planificado")), real: totalesPorMoneda(de("real")) };
      if (!q.monedaReporte) return { usos, totales };
      const pol = await politicaEmpresa(c);
      const f = q.fecha ?? pol.hoy;
      return {
        usos,
        totales,
        reporte: {
          planificado: await sumarEn(c, totales.planificado, q.monedaReporte, f, pol.redondeo),
          real: await sumarEn(c, totales.real, q.monedaReporte, f, pol.redondeo),
        },
      };
    });
  });
}
