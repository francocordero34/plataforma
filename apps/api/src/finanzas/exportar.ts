import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { P, fecha } from "../comercial/comun.js";
import { type FilaVenta, SELECT_VENTA, ventaJson } from "../comercial/ventas.js";
import { enEmpresa } from "../empresas/contexto.js";
import { exigirActor } from "../identidad/sesiones.js";
import { autorizar } from "../politicas/index.js";
import { auditar } from "../plataforma/auditoria.js";
import type { Pool } from "../plataforma/db.js";
import { normalizar, politicaEmpresa } from "../plataforma/dinero.js";
import { clavePeriodo } from "./calculo.js";
import { SELECT_CXP, cxpJson } from "./operaciones.js";
import { AVISO_GESTION, entradasFlujo, filtrosFlujo } from "./reportes.js";
import { type ValorCelda, escribirXlsx } from "./xlsx.js";

export const RUTAS_EXPORTAR = [{ metodo: "GET", url: `${P}/finanzas/exportar` }] as const;

const consulta = filtrosFlujo.partial({ desde: true, hasta: true }).extend({
  tipo: z.enum(["movimientos", "flujo", "cuentas-por-pagar", "cuentas-por-cobrar"]),
  desde: fecha.optional(), hasta: fecha.optional(),
});
const NOMBRES = { movimientos: "Movimientos", flujo: "Flujo de caja", "cuentas-por-pagar": "Cuentas por pagar", "cuentas-por-cobrar": "Cuentas por cobrar" };
const num = (s: string | null | undefined): ValorCelda => (s === null || s === undefined ? null : { numero: normalizar(s) });

/**
 * Exportación estructurada a Excel (FIN.R09): hoja «Datos» con identificadores, categorías y fuentes,
 * y hoja «Filtros» con lo aplicado. Solo con el derecho «exportar.general» (PLAN.R04, PLAN.R20).
 */
export function rutasExportar(app: FastifyInstance, pool: Pool) {
  type Params = { empresaId: string };
  const en = <T>(req: FastifyRequest<{ Params: Partial<Params> }>, fn: Parameters<typeof enEmpresa<T>>[3]) =>
    enEmpresa(pool, exigirActor(req).usuarioId, req.params.empresaId ?? "", fn);

  app.get<{ Params: Params }>(`${P}/finanzas/exportar`, async (req, reply) => {
    const r = await en(req, async (c, m) => {
      await autorizar(c, m, "ver");
      await autorizar(c, m, "exportar.general");
      const q = consulta.parse(req.query);
      const pol = await politicaEmpresa(c);
      const desde = q.desde ?? "1900-01-01";
      const hasta = q.hasta ?? "2999-12-31";
      const cats = new Map((await c.query<{ id: string; nombre: string; padre_id: string | null }>("SELECT id, nombre, padre_id FROM app.categoria_financiera")).rows.map((x) => [x.id, x]));
      const nombreCat = (id: string | null) => (id ? cats.get(id)?.nombre ?? null : null);
      const padreCat = (id: string | null) => { const p = id ? cats.get(id)?.padre_id : null; return p ? nombreCat(p) : null; };
      let datos: ValorCelda[][] = [];
      let extra: [string, string][] = [];

      if (q.tipo === "movimientos") {
        const rows = (await c.query<Record<string, string | null>>(
          `SELECT m.id, to_char(m.fecha, 'YYYY-MM-DD') AS fecha, m.sentido, m.monto::text AS monto, m.moneda, m.cuenta_id, k.nombre AS cuenta, m.categoria_id,
                  cc.nombre AS centro, m.cliente_id, oc.atributos ->> 'nombre' AS cliente, m.proyecto_id, op.atributos ->> 'nombre' AS proyecto,
                  m.descripcion, m.referencia, m.origen, (SELECT b.venta_id::text FROM app.cobro b WHERE b.id = m.cobro_id) AS venta_id,
                  (SELECT p.cuenta_por_pagar_id::text FROM app.pago p WHERE p.id = m.pago_id) AS cxp_id, m.transferencia_id,
                  CASE WHEN m.anulado_en IS NULL THEN 'vigente' ELSE 'anulado' END AS estado,
                  coalesce((SELECT sum(z.monto) FROM app.conciliacion z WHERE z.movimiento_id = m.id AND z.revertida_en IS NULL), 0)::text AS conciliado
             FROM app.movimiento m LEFT JOIN app.cuenta_financiera k ON k.id = m.cuenta_id LEFT JOIN app.centro_costo cc ON cc.id = m.centro_costo_id
             LEFT JOIN app.objeto oc ON oc.id = m.cliente_id LEFT JOIN app.objeto op ON op.id = m.proyecto_id
            WHERE m.fecha BETWEEN $1 AND $2 AND ($3::text IS NULL OR m.cuenta_id::text = $3) AND ($4::text IS NULL OR m.moneda = $4)
            ORDER BY m.fecha, m.creado_en LIMIT 100000`, [desde, hasta, q.cuentaId ?? null, q.moneda ?? null])).rows;
        datos = [
          ["ID movimiento", "Fecha", "Sentido", "Monto", "Moneda", "ID cuenta", "Cuenta", "ID categoría", "Categoría", "Categoría padre", "Centro de costo",
            "ID cliente", "Cliente", "ID proyecto", "Proyecto", "Descripción", "Referencia", "Origen", "ID venta", "ID cuenta por pagar", "ID transferencia", "Estado", "Conciliado"],
          ...rows.map((x) => [x.id!, x.fecha!, x.sentido!, num(x.monto), x.moneda!, x.cuenta_id, x.cuenta, x.categoria_id, nombreCat(x.categoria_id ?? null), padreCat(x.categoria_id ?? null),
            x.centro, x.cliente_id, x.cliente, x.proyecto_id, x.proyecto, x.descripcion, x.referencia, x.origen!, x.venta_id, x.cxp_id, x.transferencia_id, x.estado!, num(x.conciliado)]
            .map((v) => v ?? null)),
        ];
      } else if (q.tipo === "flujo") {
        const f = filtrosFlujo.parse({ ...req.query as object, desde, hasta: q.hasta ?? pol.hoy });
        const { entradas, conv } = await entradasFlujo(c, f);
        datos = [
          ["Tipo", "Fecha", "Período", "Sentido", "Monto original", "Moneda original", "Monto convertido", "Moneda de reporte", "ID categoría", "Categoría", "Categoría padre",
            "ID cuenta", "ID cliente", "ID proyecto", "ID centro de costo", "Descripción", "Fuente", "ID fuente"],
          ...entradas.map((e) => [e.tipo, e.fecha, clavePeriodo(e.fecha, f.periodo), e.sentido, num(e.original.monto), e.original.moneda, num(e.convertido.monto), e.convertido.moneda,
            e.categoriaId, nombreCat(e.categoriaId), padreCat(e.categoriaId), e.cuentaId, e.clienteId, e.proyectoId, e.centroCostoId, e.descripcion, e.fuente.tipo, e.fuente.id]),
        ];
        extra = [["Moneda de reporte", conv.traza.monedaReporte], ["Fecha de conversión", conv.traza.fecha], ["Redondeo", conv.traza.redondeo],
          ...conv.traza.tiposCambio.map((t) => [`Tipo de cambio ${t.moneda}→${conv.traza.monedaReporte}`, `${t.tasa} (${t.fecha}, ${t.fuente})`] as [string, string])];
      } else if (q.tipo === "cuentas-por-pagar") {
        const rows = (await c.query<Parameters<typeof cxpJson>[0]>(`${SELECT_CXP} WHERE x.fecha BETWEEN $1 AND $2 ORDER BY x.numero`, [desde, hasta])).rows.map(cxpJson);
        datos = [
          ["ID", "Número", "Proveedor", "Descripción", "ID categoría", "Categoría", "Fecha", "Vencimiento", "Moneda", "Neto", "Impuestos", "Total", "Pagado", "Saldo", "Estado de pago", "Referencia"],
          ...rows.map((x) => [x.id, x.numero, x.proveedor, x.descripcion, x.categoria.id, x.categoria.nombre, x.fecha, x.vencimiento, x.total.moneda, num(x.neto.monto),
            num(x.impuestos.monto), num(x.total.monto), num(x.pagado.monto), num(x.saldo.monto), x.estadoPago, x.referencia]),
        ];
      } else {
        const rows = (await c.query<FilaVenta>(`${SELECT_VENTA} WHERE v.fecha BETWEEN $1 AND $2 ORDER BY v.numero`, [desde, hasta])).rows.map(ventaJson);
        datos = [
          ["ID venta", "Número", "ID cliente", "Cliente", "Descripción", "Fecha", "Vencimiento", "Moneda", "Neto", "Impuestos", "Total", "Cobrado", "Saldo", "Estado de pago", "ID cotización"],
          ...rows.map((v) => [v.id, v.numero, v.cliente.id, v.cliente.nombre, v.descripcion, v.fecha, v.vencimiento, v.total!.moneda, num(v.neto!.monto), num(v.impuestos!.monto),
            num(v.total!.monto), num(v.cobrado!.monto), num(v.saldo!.monto), v.estadoPago, v.cotizacionId]),
        ];
      }
      const filtros: ValorCelda[][] = [
        ["Parámetro", "Valor"], ["Exportación", NOMBRES[q.tipo]], ["Desde", q.desde ?? "(sin límite)"], ["Hasta", q.hasta ?? "(sin límite)"],
        ...(["cuentaId", "clienteId", "proyectoId", "centroCostoId", "moneda"] as const).filter((k) => q[k]).map((k) => [k, q[k]!]),
        ...extra, ["Filas", String(datos.length - 1)], ["Generado", new Date().toISOString()], ["Aviso", AVISO_GESTION],
      ];
      await auditar(c, { accion: "finanzas.exportado", cambios: { tipo: q.tipo, desde: q.desde, hasta: q.hasta, filas: datos.length - 1 }, correlacion: req.id });
      return { contenido: escribirXlsx([{ nombre: "Datos", filas: datos }, { nombre: "Filtros", filas: filtros }]), nombre: `${q.tipo}-${pol.hoy}.xlsx` };
    });
    return reply
      .header("content-type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
      .header("content-disposition", `attachment; filename="${r.nombre}"`)
      .header("cache-control", "no-store")
      .send(Buffer.from(r.contenido));
  });
}
