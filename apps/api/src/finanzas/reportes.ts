import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { datosInvalidos } from "../catalogo/servicio.js";
import { P, fecha, moneda } from "../comercial/comun.js";
import { enEmpresa } from "../empresas/contexto.js";
import { exigirActor } from "../identidad/sesiones.js";
import { autorizar } from "../politicas/index.js";
import type { Cliente, Pool } from "../plataforma/db.js";
import { D, type Dec, type Dinero, normalizar, politicaEmpresa } from "../plataforma/dinero.js";
import { type Periodo, clavePeriodo, conversor, periodos, sumarDias } from "./calculo.js";
import { categoriaVentas } from "./servicio.js";

export const AVISO_GESTION = "Información de gestión: no reemplaza la contabilidad formal ni las declaraciones tributarias.";

export const RUTAS_REPORTES = [
  { metodo: "GET", url: `${P}/finanzas/resumen` },
  { metodo: "GET", url: `${P}/finanzas/flujo` },
  { metodo: "GET", url: `${P}/finanzas/flujo/entradas` },
  { metodo: "GET", url: `${P}/finanzas/rentabilidad` },
] as const;

export const filtrosFlujo = z.object({
  desde: fecha, hasta: fecha,
  periodo: z.enum(["dia", "semana", "mes", "trimestre", "anio"]).default("mes"),
  vista: z.enum(["resumen", "detalle"]).default("resumen"),
  monedaReporte: moneda.optional(),
  cuentaId: z.uuid().optional(), clienteId: z.uuid().optional(), proyectoId: z.uuid().optional(), centroCostoId: z.uuid().optional(),
  moneda: moneda.optional(),
  incluirPrevisto: z.enum(["true", "false"]).default("true"),
});
export type FiltrosFlujo = z.infer<typeof filtrosFlujo>;
const consultaEntradas = filtrosFlujo.extend({
  categoriaId: z.string().optional(), // uuid, o «sin_categoria»
  clave: z.string().max(20).optional(),
  tipo: z.enum(["real", "previsto"]).optional(),
  sentido: z.enum(["ingreso", "egreso"]).optional(),
});
const consultaResumen = z.object({ desde: fecha, hasta: fecha, monedaReporte: moneda.optional() });
const consultaRentabilidad = consultaResumen.extend({ dimension: z.enum(["cliente", "proyecto", "centro_costo", "producto"]) });

/** Una entrada del flujo: un movimiento real o un cobro/pago previsto, con su fuente para el drill-down. */
export interface Entrada {
  tipo: "real" | "previsto";
  fecha: string;
  sentido: "ingreso" | "egreso";
  original: Dinero;
  convertido: Dinero;
  categoriaId: string | null;
  cuentaId: string | null;
  clienteId: string | null;
  proyectoId: string | null;
  centroCostoId: string | null;
  descripcion: string;
  fuente: { tipo: "movimiento" | "venta" | "cuenta_por_pagar"; id: string };
}
type EntradaSinConvertir = Omit<Entrada, "convertido">;

const validarRango = (desde: string, hasta: string) => { if (hasta < desde) throw datosInvalidos(["«Hasta» no puede ser anterior a «desde»."]); };

/**
 * Entradas del flujo de caja (FIN.R02, FIN.R03). Real = movimientos vigentes; previsto = saldos
 * pendientes de ventas y cuentas por pagar, en su vencimiento o, si ya venció, hoy. Las
 * transferencias entre cuentas propias no son ingreso ni gasto: solo se ven al filtrar una cuenta.
 */
export async function entradasFlujo(c: Cliente, f: FiltrosFlujo) {
  validarRango(f.desde, f.hasta);
  const pol = await politicaEmpresa(c);
  const reporte = f.monedaReporte ?? pol.monedaBase;
  const lista: EntradaSinConvertir[] = [];
  const mov = await c.query<{ id: string; fecha: string; sentido: "ingreso" | "egreso"; monto: string; moneda: string; categoria_id: string | null; cuenta_id: string | null; cliente_id: string | null; proyecto_id: string | null; centro_costo_id: string | null; descripcion: string }>(
    `SELECT id, to_char(fecha, 'YYYY-MM-DD') AS fecha, sentido, monto::text, moneda, categoria_id, cuenta_id, cliente_id, proyecto_id, centro_costo_id, descripcion
       FROM app.movimiento
      WHERE anulado_en IS NULL AND fecha BETWEEN $1 AND $2
        AND ($3::text IS NULL OR cuenta_id::text = $3) AND ($3::text IS NOT NULL OR origen <> 'transferencia')
        AND ($4::text IS NULL OR cliente_id::text = $4) AND ($5::text IS NULL OR proyecto_id::text = $5)
        AND ($6::text IS NULL OR centro_costo_id::text = $6) AND ($7::text IS NULL OR moneda = $7)
      ORDER BY fecha, creado_en`,
    [f.desde, f.hasta, f.cuentaId ?? null, f.clienteId ?? null, f.proyectoId ?? null, f.centroCostoId ?? null, f.moneda ?? null]);
  for (const m of mov.rows) {
    lista.push({ tipo: "real", fecha: m.fecha, sentido: m.sentido, original: { monto: normalizar(m.monto), moneda: m.moneda }, categoriaId: m.categoria_id,
      cuentaId: m.cuenta_id, clienteId: m.cliente_id, proyectoId: m.proyecto_id, centroCostoId: m.centro_costo_id, descripcion: m.descripcion,
      fuente: { tipo: "movimiento", id: m.id } });
  }
  // Lo previsto no tiene cuenta todavía: no aparece al filtrar por cuenta.
  if (f.incluirPrevisto === "true" && !f.cuentaId) {
    const catVentas = await categoriaVentas(c);
    if (!f.centroCostoId) {
      const v = await c.query<{ id: string; numero: number; prevista: string; saldo: string; moneda: string; cliente_id: string; proyecto_id: string | null; cliente: string | null }>(
        `SELECT * FROM (
           SELECT v.id, v.numero, to_char(greatest(coalesce(v.vencimiento, v.fecha), $3::date), 'YYYY-MM-DD') AS prevista, v.moneda, v.cliente_id, v.proyecto_id,
                  o.atributos ->> 'nombre' AS cliente,
                  (v.total - coalesce((SELECT sum(b.monto) FROM app.cobro b WHERE b.venta_id = v.id AND b.anulado_en IS NULL), 0))::text AS saldo
             FROM app.venta v JOIN app.objeto o ON o.id = v.cliente_id
            WHERE v.estado = 'vigente' AND ($4::text IS NULL OR v.cliente_id::text = $4) AND ($5::text IS NULL OR v.proyecto_id::text = $5)
              AND ($6::text IS NULL OR v.moneda = $6)) x
          WHERE saldo::numeric > 0 AND prevista::date BETWEEN $1 AND $2`,
        [f.desde, f.hasta, pol.hoy, f.clienteId ?? null, f.proyectoId ?? null, f.moneda ?? null]);
      for (const x of v.rows) {
        lista.push({ tipo: "previsto", fecha: x.prevista, sentido: "ingreso", original: { monto: normalizar(x.saldo), moneda: x.moneda }, categoriaId: catVentas,
          cuentaId: null, clienteId: x.cliente_id, proyectoId: x.proyecto_id, centroCostoId: null, descripcion: `Cobro previsto venta N.º ${x.numero}${x.cliente ? ` · ${x.cliente}` : ""}`,
          fuente: { tipo: "venta", id: x.id } });
      }
    }
    if (!f.clienteId) {
      const p = await c.query<{ id: string; numero: number; prevista: string; saldo: string; moneda: string; categoria_id: string; proyecto_id: string | null; centro_costo_id: string | null; proveedor: string }>(
        `SELECT * FROM (
           SELECT x.id, x.numero, to_char(greatest(coalesce(x.vencimiento, x.fecha), $3::date), 'YYYY-MM-DD') AS prevista, x.moneda, x.categoria_id, x.proyecto_id,
                  x.centro_costo_id, x.proveedor,
                  (x.total - coalesce((SELECT sum(p.monto) FROM app.pago p WHERE p.cuenta_por_pagar_id = x.id AND p.anulado_en IS NULL), 0))::text AS saldo
             FROM app.cuenta_por_pagar x
            WHERE x.estado = 'vigente' AND ($4::text IS NULL OR x.proyecto_id::text = $4) AND ($5::text IS NULL OR x.centro_costo_id::text = $5)
              AND ($6::text IS NULL OR x.moneda = $6)) y
          WHERE saldo::numeric > 0 AND prevista::date BETWEEN $1 AND $2`,
        [f.desde, f.hasta, pol.hoy, f.proyectoId ?? null, f.centroCostoId ?? null, f.moneda ?? null]);
      for (const x of p.rows) {
        lista.push({ tipo: "previsto", fecha: x.prevista, sentido: "egreso", original: { monto: normalizar(x.saldo), moneda: x.moneda }, categoriaId: x.categoria_id,
          cuentaId: null, clienteId: null, proyectoId: x.proyecto_id, centroCostoId: x.centro_costo_id, descripcion: `Pago previsto a ${x.proveedor} (N.º ${x.numero})`,
          fuente: { tipo: "cuenta_por_pagar", id: x.id } });
      }
    }
  }
  const fechaConversion = f.hasta < pol.hoy ? f.hasta : pol.hoy;
  const conv = await conversor(c, lista.map((e) => e.original.moneda), reporte, fechaConversion, pol.redondeo);
  const entradas: Entrada[] = lista.map((e) => ({ ...e, convertido: { monto: conv.convertir(e.original), moneda: reporte } }));
  return { entradas, conv, pol, reporte, fechaConversion };
}

interface FilaCategoria { id: string; nombre: string; tipo: string; padre_id: string | null }

/** Saldo total de caja a una fecha (todas las cuentas o una), en la moneda de reporte. */
async function cargarSaldos(c: Cliente, fechas: string[], cuentaId: string | undefined) {
  const cuentas = await c.query<{ id: string; moneda: string; saldo_inicial: string; fecha_saldo_inicial: string }>(
    `SELECT id, moneda, saldo_inicial::text, to_char(fecha_saldo_inicial, 'YYYY-MM-DD') AS fecha_saldo_inicial FROM app.cuenta_financiera
      WHERE $1::text IS NULL OR id::text = $1`, [cuentaId ?? null]);
  const max = fechas.reduce((a, b) => (a > b ? a : b), "0000-00-00");
  const movs = await c.query<{ cuenta_id: string | null; fecha: string; moneda: string; neto: string }>(
    `SELECT cuenta_id, to_char(fecha, 'YYYY-MM-DD') AS fecha, moneda,
            sum(CASE sentido WHEN 'ingreso' THEN monto ELSE -monto END)::text AS neto
       FROM app.movimiento WHERE anulado_en IS NULL AND fecha <= $1 AND ($2::text IS NULL OR cuenta_id::text = $2)
      GROUP BY cuenta_id, fecha, moneda`, [max, cuentaId ?? null]);
  const monedas = [...cuentas.rows, ...movs.rows].map((x) => x.moneda);
  const saldoAl = (al: string, convertir: (d: Dinero) => string) => {
    const porMoneda = new Map<string, Dec>();
    const sumar = (mon: string, v: Dec | string) => porMoneda.set(mon, (porMoneda.get(mon) ?? new D(0)).plus(v));
    for (const k of cuentas.rows) if (k.fecha_saldo_inicial <= al) sumar(k.moneda, k.saldo_inicial);
    for (const m of movs.rows) if (m.fecha <= al) sumar(m.moneda, m.neto);
    return [...porMoneda.entries()].reduce((s, [mon, v]) => s.plus(convertir({ monto: v.toFixed(), moneda: mon })), new D(0));
  };
  return { monedas, saldoAl };
}

export function rutasReportes(app: FastifyInstance, pool: Pool) {
  type Params = { empresaId: string };
  const en = <T>(req: FastifyRequest<{ Params: Partial<Params> }>, fn: Parameters<typeof enEmpresa<T>>[3]) =>
    enEmpresa(pool, exigirActor(req).usuarioId, req.params.empresaId ?? "", fn);

  // Flujo de caja por categoría y período, resumido (categorías) o detallado (subcategorías) (FIN.R02, FIN.R03).
  app.get<{ Params: Params }>(`${P}/finanzas/flujo`, (req) => {
    return en(req, async (c, m) => {
      await autorizar(c, m, "ver");
      const f = filtrosFlujo.parse(req.query);
      const rangos = periodos(f.desde, f.hasta, f.periodo);
      const { entradas, conv, reporte, pol } = await entradasFlujo(c, f);
      const cats = new Map((await c.query<FilaCategoria>("SELECT id, nombre, tipo, padre_id FROM app.categoria_financiera")).rows.map((x) => [x.id, x]));
      const filaDe = (e: Entrada) => {
        const cat = e.categoriaId ? cats.get(e.categoriaId) : undefined;
        const id = !cat ? null : f.vista === "resumen" && cat.padre_id ? cat.padre_id : cat.id;
        return `${e.sentido}|${id ?? "sin_categoria"}`;
      };
      const vacio = () => Object.fromEntries(rangos.map((r) => [r.clave, { real: new D(0), previsto: new D(0) }]));
      const filas = new Map<string, Record<string, { real: Dec; previsto: Dec }>>();
      const tot = vacio();
      const totIng = vacio();
      const totEgr = vacio();
      for (const e of entradas) {
        const k = clavePeriodo(e.fecha, f.periodo);
        const clave = filaDe(e);
        if (!filas.has(clave)) filas.set(clave, vacio());
        const signo = e.sentido === "ingreso" ? 1 : -1;
        filas.get(clave)![k]![e.tipo] = filas.get(clave)![k]![e.tipo].plus(e.convertido.monto);
        (e.sentido === "ingreso" ? totIng : totEgr)[k]![e.tipo] = (e.sentido === "ingreso" ? totIng : totEgr)[k]![e.tipo].plus(e.convertido.monto);
        tot[k]![e.tipo] = tot[k]![e.tipo].plus(new D(e.convertido.monto).times(signo));
      }
      const fmt = (x: Record<string, { real: Dec; previsto: Dec }>) =>
        Object.fromEntries(Object.entries(x).map(([k, v]) => [k, { real: v.real.toFixed(), previsto: v.previsto.toFixed() }]));
      const suma = (x: Record<string, { real: Dec; previsto: Dec }>) => Object.values(x).reduce(
        (s, v) => ({ real: s.real.plus(v.real), previsto: s.previsto.plus(v.previsto) }), { real: new D(0), previsto: new D(0) });
      const categorias = [...filas.entries()].map(([clave, montos]) => {
        const [sentido, id] = clave.split("|") as ["ingreso" | "egreso", string];
        const cat = id === "sin_categoria" ? null : cats.get(id) ?? null;
        const t = suma(montos);
        return {
          clave, sentido, categoriaId: cat?.id ?? null, nombre: cat?.nombre ?? "Sin categoría", padreId: cat?.padre_id ?? null,
          padre: cat?.padre_id ? cats.get(cat.padre_id)?.nombre ?? null : null,
          montos: fmt(montos), total: { real: t.real.toFixed(), previsto: t.previsto.toFixed() },
        };
      }).sort((a, b) => a.sentido.localeCompare(b.sentido) || (a.padre ?? a.nombre).localeCompare(b.padre ?? b.nombre) || a.nombre.localeCompare(b.nombre));

      // Saldos iniciales y finales solo cuando el flujo no está filtrado por cliente, proyecto, centro o
      // moneda: con esos filtros el saldo de las cuentas no se puede repartir sin inventar asignaciones.
      const conSaldos = !f.clienteId && !f.proyectoId && !f.centroCostoId && !f.moneda;
      let saldos: { clave: string; inicial: string; final: string; aperturas: string; finalProyectado: string }[] | null = null;
      let traza = conv.traza;
      if (conSaldos) {
        const fechas = rangos.flatMap((r) => [sumarDias(r.desde, -1), r.hasta]);
        const s = await cargarSaldos(c, fechas, f.cuentaId);
        // Los saldos se convierten con los mismos tipos de cambio y fecha que el flujo.
        const conv2 = await conversor(c, [...s.monedas, ...entradas.map((e) => e.original.moneda)], reporte, conv.traza.fecha, pol.redondeo);
        traza = conv2.traza;
        const saldoAl = (al: string) => s.saldoAl(al, conv2.convertir);
        let previstoAcum = new D(0);
        saldos = rangos.map((r) => {
          const inicial = saldoAl(sumarDias(r.desde, -1));
          const final = saldoAl(r.hasta);
          previstoAcum = previstoAcum.plus(tot[r.clave]!.previsto);
          // Aperturas: saldos iniciales de cuentas que empiezan dentro del período (no son flujo).
          const aperturas = final.minus(inicial).minus(tot[r.clave]!.real);
          return { clave: r.clave, inicial: inicial.toFixed(), final: final.toFixed(), aperturas: aperturas.toFixed(), finalProyectado: final.plus(previstoAcum).toFixed() };
        });
      }
      const totales = rangos.map((r) => ({
        clave: r.clave,
        ingresos: { real: totIng[r.clave]!.real.toFixed(), previsto: totIng[r.clave]!.previsto.toFixed() },
        egresos: { real: totEgr[r.clave]!.real.toFixed(), previsto: totEgr[r.clave]!.previsto.toFixed() },
        neto: { real: tot[r.clave]!.real.toFixed(), previsto: tot[r.clave]!.previsto.toFixed() },
      }));
      const g = (x: Record<string, { real: Dec; previsto: Dec }>) => { const s = suma(x); return { real: s.real.toFixed(), previsto: s.previsto.toFixed() }; };
      return {
        filtros: f, monedaReporte: reporte, conversion: traza, periodos: rangos, categorias, totales,
        total: { ingresos: g(totIng), egresos: g(totEgr), neto: g(tot) }, saldos,
        motivoSinSaldos: conSaldos ? null : "Los saldos de las cuentas no se reparten por cliente, proyecto, centro de costo ni moneda.",
        entradas: entradas.length, aviso: AVISO_GESTION,
      };
    });
  });

  // Drill-down: las entradas exactas detrás de una celda del flujo, con su fuente (CORE.R20).
  app.get<{ Params: Params }>(`${P}/finanzas/flujo/entradas`, (req) => {
    return en(req, async (c, m) => {
      await autorizar(c, m, "ver");
      const q = consultaEntradas.parse(req.query);
      const { entradas, conv } = await entradasFlujo(c, q);
      const hijos = q.categoriaId && q.categoriaId !== "sin_categoria"
        ? new Set([q.categoriaId, ...(await c.query<{ id: string }>("SELECT id FROM app.categoria_financiera WHERE padre_id::text = $1", [q.categoriaId])).rows.map((x) => x.id)])
        : null;
      const lista = entradas.filter((e) =>
        (!q.categoriaId || (q.categoriaId === "sin_categoria" ? e.categoriaId === null : hijos!.has(e.categoriaId ?? "")))
        && (!q.clave || clavePeriodo(e.fecha, q.periodo) === q.clave)
        && (!q.tipo || e.tipo === q.tipo) && (!q.sentido || e.sentido === q.sentido));
      const total = lista.reduce((s, e) => s.plus(new D(e.convertido.monto).times(e.sentido === "ingreso" ? 1 : -1)), new D(0));
      return { entradas: lista.slice(0, 2000), total: { monto: total.toFixed(), moneda: conv.traza.monedaReporte }, cantidad: lista.length, conversion: conv.traza };
    });
  });

  // Resumen: devengo operativo, caja, saldos y rentabilidad, separados (FIN.R01).
  app.get<{ Params: Params }>(`${P}/finanzas/resumen`, (req) => {
    return en(req, async (c, m) => {
      await autorizar(c, m, "ver");
      const q = consultaResumen.parse(req.query);
      validarRango(q.desde, q.hasta);
      const pol = await politicaEmpresa(c);
      const reporte = q.monedaReporte ?? pol.monedaBase;
      const alDia = q.hasta < pol.hoy ? q.hasta : pol.hoy;
      const ventas = (await c.query<{ moneda: string; neto: string; total: string }>(
        "SELECT moneda, sum(neto)::text AS neto, sum(total)::text AS total FROM app.venta WHERE estado = 'vigente' AND fecha BETWEEN $1 AND $2 GROUP BY moneda",
        [q.desde, q.hasta])).rows;
      const gastos = (await c.query<{ moneda: string; neto: string; total: string }>(
        "SELECT moneda, sum(neto)::text AS neto, sum(total)::text AS total FROM app.cuenta_por_pagar WHERE estado = 'vigente' AND fecha BETWEEN $1 AND $2 GROUP BY moneda",
        [q.desde, q.hasta])).rows;
      // Movimientos sin documento (manuales o registrados desde el extracto) también son ingreso o gasto del período.
      const sueltos = (await c.query<{ moneda: string; sentido: string; monto: string }>(
        `SELECT moneda, sentido, sum(monto)::text AS monto FROM app.movimiento
          WHERE anulado_en IS NULL AND origen IN ('manual', 'extracto') AND fecha BETWEEN $1 AND $2 GROUP BY moneda, sentido`, [q.desde, q.hasta])).rows;
      const caja = (await c.query<{ moneda: string; sentido: string; monto: string }>(
        `SELECT moneda, sentido, sum(monto)::text AS monto FROM app.movimiento
          WHERE anulado_en IS NULL AND origen <> 'transferencia' AND fecha BETWEEN $1 AND $2 GROUP BY moneda, sentido`, [q.desde, q.hasta])).rows;
      const porCobrar = (await c.query<{ moneda: string; saldo: string; vencido: string }>(
        `SELECT moneda, sum(saldo)::text AS saldo, sum(saldo) FILTER (WHERE vencimiento < $1::date)::text AS vencido FROM (
           SELECT v.moneda, v.vencimiento, v.total - coalesce((SELECT sum(b.monto) FROM app.cobro b WHERE b.venta_id = v.id AND b.anulado_en IS NULL AND b.fecha <= $1), 0) AS saldo
             FROM app.venta v WHERE v.estado = 'vigente' AND v.fecha <= $1) x WHERE saldo > 0 GROUP BY moneda`, [alDia])).rows;
      const porPagar = (await c.query<{ moneda: string; saldo: string; vencido: string }>(
        `SELECT moneda, sum(saldo)::text AS saldo, sum(saldo) FILTER (WHERE vencimiento < $1::date)::text AS vencido FROM (
           SELECT x.moneda, x.vencimiento, x.total - coalesce((SELECT sum(p.monto) FROM app.pago p WHERE p.cuenta_por_pagar_id = x.id AND p.anulado_en IS NULL AND p.fecha <= $1), 0) AS saldo
             FROM app.cuenta_por_pagar x WHERE x.estado = 'vigente' AND x.fecha <= $1) y WHERE saldo > 0 GROUP BY moneda`, [alDia])).rows;
      const cuentas = (await c.query<{ id: string; nombre: string; moneda: string; saldo: string }>(
        `SELECT k.id, k.nombre, k.moneda, (k.saldo_inicial + coalesce((SELECT sum(CASE m.sentido WHEN 'ingreso' THEN m.monto ELSE -m.monto END)
            FROM app.movimiento m WHERE m.cuenta_id = k.id AND m.anulado_en IS NULL AND m.fecha <= $1), 0))::text AS saldo
           FROM app.cuenta_financiera k WHERE k.fecha_saldo_inicial <= $1 ORDER BY k.nombre`, [alDia])).rows;
      const sinCuenta = (await c.query<{ moneda: string; saldo: string }>(
        `SELECT moneda, sum(CASE sentido WHEN 'ingreso' THEN monto ELSE -monto END)::text AS saldo FROM app.movimiento
          WHERE cuenta_id IS NULL AND anulado_en IS NULL AND fecha <= $1 GROUP BY moneda`, [alDia])).rows;

      const monedas = [...ventas, ...gastos, ...sueltos, ...caja, ...porCobrar, ...porPagar, ...cuentas, ...sinCuenta].map((x) => x.moneda);
      const conv = await conversor(c, monedas, reporte, alDia, pol.redondeo);
      const sum = <T extends { moneda: string }>(filas: T[], campo: keyof T, filtro: (x: T) => boolean = () => true) =>
        filas.filter(filtro).reduce((s, x) => s.plus(conv.convertir({ monto: String(x[campo] ?? "0"), moneda: x.moneda })), new D(0));
      const din = (d: Dec) => ({ monto: d.toFixed(), moneda: reporte });

      const ingresosSueltos = sum(sueltos, "monto", (x) => x.sentido === "ingreso");
      const egresosSueltos = sum(sueltos, "monto", (x) => x.sentido === "egreso");
      const ingresosNetos = sum(ventas, "neto").plus(ingresosSueltos);
      const gastosNetos = sum(gastos, "neto").plus(egresosSueltos);
      const resultado = ingresosNetos.minus(gastosNetos);
      const cajaIng = sum(caja, "monto", (x) => x.sentido === "ingreso");
      const cajaEgr = sum(caja, "monto", (x) => x.sentido === "egreso");
      const disponible = sum(cuentas, "saldo").plus(sum(sinCuenta, "saldo"));
      return {
        desde: q.desde, hasta: q.hasta, alDia, monedaReporte: reporte, conversion: conv.traza, aviso: AVISO_GESTION,
        devengado: {
          ventas: din(sum(ventas, "total")), gastos: din(sum(gastos, "total")),
          otrosIngresos: din(ingresosSueltos), otrosEgresos: din(egresosSueltos),
          explicacion: "Lo vendido y lo comprometido en el período, se haya cobrado o pagado o no. Incluye impuestos.",
        },
        caja: {
          ingresos: din(cajaIng), egresos: din(cajaEgr), neto: din(cajaIng.minus(cajaEgr)),
          explicacion: "El dinero que efectivamente entró y salió en el período (cobros, pagos y movimientos). Las transferencias entre cuentas propias no cuentan.",
        },
        saldos: {
          porCobrar: din(sum(porCobrar, "saldo")), porCobrarVencido: din(sum(porCobrar, "vencido")),
          porPagar: din(sum(porPagar, "saldo")), porPagarVencido: din(sum(porPagar, "vencido")),
          disponible: din(disponible),
          cuentas: [
            ...cuentas.map((k) => ({ id: k.id, nombre: k.nombre, saldo: { monto: normalizar(k.saldo), moneda: k.moneda } })),
            ...sinCuenta.filter((x) => !new D(x.saldo).isZero()).map((x) => ({ id: null, nombre: "Sin cuenta asignada", saldo: { monto: normalizar(x.saldo), moneda: x.moneda } })),
          ],
        },
        rentabilidad: {
          ingresosNetos: din(ingresosNetos), gastosNetos: din(gastosNetos), resultado: din(resultado),
          margenPorcentaje: ingresosNetos.isZero() ? null : resultado.div(ingresosNetos).times(100).toDecimalPlaces(2).toFixed(),
          explicacion: "Ingresos menos gastos del período, sin impuestos. Es una estimación de gestión, no un estado de resultados contable.",
        },
      };
    });
  });

  // Rentabilidad por cliente, proyecto, centro de costo o producto/servicio (FIN.R10).
  app.get<{ Params: Params }>(`${P}/finanzas/rentabilidad`, (req) => {
    return en(req, async (c, m) => {
      await autorizar(c, m, "ver");
      const q = consultaRentabilidad.parse(req.query);
      validarRango(q.desde, q.hasta);
      const pol = await politicaEmpresa(c);
      const reporte = q.monedaReporte ?? pol.monedaBase;
      type Fila = { clave: string | null; moneda: string; monto: string };
      let ingresos: Fila[] = [];
      let costos: Fila[] = [];
      const r = [q.desde, q.hasta];
      if (q.dimension === "producto") {
        ingresos = (await c.query<Fila>(
          `SELECT l ->> 'productoId' AS clave, v.moneda, sum((l ->> 'neto')::numeric)::text AS monto
             FROM app.venta v, jsonb_array_elements(v.detalle) l WHERE v.estado = 'vigente' AND v.fecha BETWEEN $1 AND $2 GROUP BY 1, 2`, r)).rows;
        costos = (await c.query<Fila>(
          `SELECT l ->> 'productoId' AS clave, v.moneda, sum((l ->> 'costo')::numeric)::text AS monto
             FROM app.venta v, jsonb_array_elements(v.detalle) l WHERE v.estado = 'vigente' AND v.fecha BETWEEN $1 AND $2 AND l ->> 'costo' IS NOT NULL GROUP BY 1, 2`, r)).rows;
      } else {
        const col = q.dimension === "cliente" ? "cliente_id" : q.dimension === "proyecto" ? "proyecto_id" : "centro_costo_id";
        if (q.dimension !== "centro_costo") {
          ingresos = (await c.query<Fila>(`SELECT ${col}::text AS clave, moneda, sum(neto)::text AS monto FROM app.venta WHERE estado = 'vigente' AND fecha BETWEEN $1 AND $2 GROUP BY 1, 2`, r)).rows;
        }
        ingresos.push(...(await c.query<Fila>(
          `SELECT ${col}::text AS clave, moneda, sum(monto)::text AS monto FROM app.movimiento
            WHERE anulado_en IS NULL AND origen IN ('manual', 'extracto') AND sentido = 'ingreso' AND fecha BETWEEN $1 AND $2 GROUP BY 1, 2`, r)).rows);
        if (q.dimension !== "cliente") {
          costos = (await c.query<Fila>(`SELECT ${col}::text AS clave, moneda, sum(neto)::text AS monto FROM app.cuenta_por_pagar WHERE estado = 'vigente' AND fecha BETWEEN $1 AND $2 GROUP BY 1, 2`, r)).rows;
        }
        costos.push(...(await c.query<Fila>(
          `SELECT ${col}::text AS clave, moneda, sum(monto)::text AS monto FROM app.movimiento
            WHERE anulado_en IS NULL AND origen IN ('manual', 'extracto') AND sentido = 'egreso' AND fecha BETWEEN $1 AND $2 GROUP BY 1, 2`, r)).rows);
        if (q.dimension === "proyecto") {
          // Costos reales de recursos imputados al proyecto (fase 2).
          costos.push(...(await c.query<Fila>(
            `SELECT objeto_id::text AS clave, moneda, sum(costo)::text AS monto FROM app.uso_recurso
              WHERE tipo = 'real' AND fecha_negocio BETWEEN $1 AND $2 GROUP BY 1, 2`, r)).rows);
        }
      }
      const conv = await conversor(c, [...ingresos, ...costos].map((x) => x.moneda), reporte, q.hasta < pol.hoy ? q.hasta : pol.hoy, pol.redondeo);
      const acc = new Map<string, { ingresos: Dec; costos: Dec }>();
      const add = (f: Fila, k: "ingresos" | "costos") => {
        const clave = f.clave ?? "sin_asignar";
        const a = acc.get(clave) ?? { ingresos: new D(0), costos: new D(0) };
        a[k] = a[k].plus(conv.convertir({ monto: f.monto, moneda: f.moneda }));
        acc.set(clave, a);
      };
      for (const f of ingresos) add(f, "ingresos");
      for (const f of costos) add(f, "costos");
      const ids = [...acc.keys()].filter((k) => k !== "sin_asignar");
      const nombres = new Map<string, string>();
      if (ids.length) {
        const n = q.dimension === "centro_costo"
          ? await c.query<{ id: string; nombre: string }>("SELECT id::text, nombre FROM app.centro_costo WHERE id::text = ANY($1)", [ids])
          : await c.query<{ id: string; nombre: string }>("SELECT id::text, coalesce(atributos ->> 'nombre', id::text) AS nombre FROM app.objeto WHERE id::text = ANY($1)", [ids]);
        for (const x of n.rows) nombres.set(x.id, x.nombre);
      }
      const filas = [...acc.entries()].map(([clave, v]) => {
        const resultado = v.ingresos.minus(v.costos);
        return {
          id: clave === "sin_asignar" ? null : clave, nombre: clave === "sin_asignar" ? "Sin asignar" : nombres.get(clave) ?? "(eliminado)",
          ingresos: { monto: v.ingresos.toFixed(), moneda: reporte }, costos: { monto: v.costos.toFixed(), moneda: reporte },
          resultado: { monto: resultado.toFixed(), moneda: reporte },
          margenPorcentaje: v.ingresos.isZero() ? null : resultado.div(v.ingresos).times(100).toDecimalPlaces(2).toFixed(),
        };
      }).sort((a, b) => new D(b.resultado.monto).cmp(a.resultado.monto));
      return { dimension: q.dimension, desde: q.desde, hasta: q.hasta, monedaReporte: reporte, conversion: conv.traza, filas, aviso: AVISO_GESTION };
    });
  });
}
