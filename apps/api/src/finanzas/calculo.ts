import { buscarTasa, D, type Dec, type Dinero, type ModoRedondeo, type TasaUsada, redondear } from "../plataforma/dinero.js";
import type { Cliente } from "../plataforma/db.js";
import { ErrorApp } from "../plataforma/errores.js";

/** Cálculos financieros puros (sin base de datos), probados en test/unidad/finanzas.test.ts. */

export type Periodo = "dia" | "semana" | "mes" | "trimestre" | "anio";
export interface RangoPeriodo { clave: string; desde: string; hasta: string }

const iso = (d: Date) => d.toISOString().slice(0, 10);
const fechaUTC = (s: string) => new Date(`${s}T00:00:00Z`);
export const sumarDias = (s: string, n: number) => { const d = fechaUTC(s); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
export const sumarMeses = (s: string, n: number) => {
  const d = fechaUTC(s);
  const dia = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + n);
  const ultimo = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(dia, ultimo));
  return iso(d);
};
export const primeroDeMes = (s: string) => `${s.slice(0, 7)}-01`;

/** Inicio del período que contiene la fecha. Las semanas parten el lunes (ISO 8601). */
export function inicioPeriodo(s: string, p: Periodo): string {
  if (p === "dia") return s;
  if (p === "semana") { const dow = (fechaUTC(s).getUTCDay() + 6) % 7; return sumarDias(s, -dow); }
  if (p === "mes") return primeroDeMes(s);
  if (p === "trimestre") { const m = Number(s.slice(5, 7)); return `${s.slice(0, 4)}-${String(m - ((m - 1) % 3)).padStart(2, "0")}-01`; }
  return `${s.slice(0, 4)}-01-01`;
}
function siguiente(s: string, p: Periodo): string {
  if (p === "dia") return sumarDias(s, 1);
  if (p === "semana") return sumarDias(s, 7);
  return sumarMeses(s, p === "mes" ? 1 : p === "trimestre" ? 3 : 12);
}
export function clavePeriodo(s: string, p: Periodo): string {
  const i = inicioPeriodo(s, p);
  if (p === "mes") return i.slice(0, 7);
  if (p === "trimestre") return `${i.slice(0, 4)}-T${(Number(i.slice(5, 7)) + 2) / 3}`;
  if (p === "anio") return i.slice(0, 4);
  return i;
}

export const PERIODOS_MAXIMOS = 400;
/** Períodos que cubren [desde, hasta]; el primero y el último se recortan al rango pedido. */
export function periodos(desde: string, hasta: string, p: Periodo): RangoPeriodo[] {
  const r: RangoPeriodo[] = [];
  for (let i = inicioPeriodo(desde, p); i <= hasta; i = siguiente(i, p)) {
    if (r.length >= PERIODOS_MAXIMOS) throw new ErrorApp(422, "demasiados_periodos", `El rango tiene más de ${PERIODOS_MAXIMOS} períodos. Elige un período más largo o un rango más corto.`);
    const fin = sumarDias(siguiente(i, p), -1);
    r.push({ clave: clavePeriodo(i, p), desde: i < desde ? desde : i, hasta: fin > hasta ? hasta : fin });
  }
  return r;
}

/**
 * Convierte montos a la moneda de reporte con el tipo de cambio registrado a una fecha. Cada monto se
 * redondea por separado, así el total siempre es la suma exacta del detalle. Si falta un tipo de cambio,
 * falla con los pares que faltan: nunca suma monedas distintas sin conversión registrada (CORE.R08).
 */
export async function conversor(c: Cliente, monedas: Iterable<string>, reporte: string, fecha: string, modo: ModoRedondeo) {
  const tasas = new Map<string, TasaUsada>();
  const faltan: string[] = [];
  for (const m of new Set(monedas)) {
    if (m === reporte) continue;
    const t = await buscarTasa(c, m, reporte, fecha);
    if (t) tasas.set(m, t); else faltan.push(`${m}→${reporte}`);
  }
  if (faltan.length) throw new ErrorApp(422, "sin_tipo_cambio", `Falta un tipo de cambio registrado al ${fecha} para: ${faltan.join(", ")}.`);
  return {
    convertir: (x: Dinero): string => (x.moneda === reporte ? redondear(x.monto, reporte, modo) : redondear(new D(x.monto).times(tasas.get(x.moneda)!.tasa), reporte, modo)),
    traza: { monedaReporte: reporte, fecha, redondeo: modo, tiposCambio: [...tasas.entries()].map(([moneda, t]) => ({ moneda, ...t })) },
  };
}

/** Desviación en monto y porcentaje; con base cero el porcentaje no existe (null), no es infinito (FIN.R03). */
export function desviacion(real: Dec | string, base: Dec | string) {
  const monto = new D(real).minus(base);
  return { monto: monto.toFixed(), porcentaje: new D(base).isZero() ? null : monto.div(base).times(100).toDecimalPlaces(2).toFixed() };
}

export interface VariablesEscenario {
  ingresosPct: string; gastosPct: string; retrasoCobrosDias: number; retrasoPagosDias: number; tasaCobroPct: string;
}
export interface PartidaEscenario {
  fecha: string; sentido: "ingreso" | "egreso"; monto: string; tipo: "cobro_pendiente" | "pago_pendiente" | "presupuesto"; categoriaId?: string | null;
}

/**
 * Aplica las variables de un escenario a la copia lógica (FIN.R05). Determinista: los mismos datos y
 * variables dan siempre el mismo resultado. Devuelve las partidas ajustadas por mes.
 */
export function aplicarEscenario(partidas: PartidaEscenario[], v: VariablesEscenario, moneda: string, modo: ModoRedondeo) {
  const factorIng = new D(1).plus(new D(v.ingresosPct).div(100));
  const factorGas = new D(1).plus(new D(v.gastosPct).div(100));
  const cobro = new D(v.tasaCobroPct).div(100);
  return partidas.map((p) => {
    let monto = new D(p.monto);
    let fecha = p.fecha;
    if (p.tipo === "cobro_pendiente") { monto = monto.times(cobro); fecha = sumarDias(fecha, v.retrasoCobrosDias); }
    if (p.tipo === "pago_pendiente") fecha = sumarDias(fecha, v.retrasoPagosDias);
    if (p.tipo === "presupuesto") monto = monto.times(p.sentido === "ingreso" ? factorIng : factorGas);
    return { ...p, fecha, monto: redondear(monto, moneda, modo) };
  });
}

export interface MesProyectado { clave: string; ingresos: string; egresos: string; neto: string; saldoFinal: string }

/**
 * Proyección mensual de caja desde la fecha base: saldo inicial + partidas mes a mes. Las partidas
 * fuera del horizonte se informan aparte, no se descartan en silencio.
 */
export function proyectar(saldoInicial: string, partidas: PartidaEscenario[], fechaBase: string, meses: number) {
  const desde = primeroDeMes(fechaBase);
  const hasta = sumarDias(sumarMeses(desde, meses), -1);
  const rangos = periodos(desde, hasta, "mes");
  const acc = new Map(rangos.map((r) => [r.clave, { ingresos: new D(0), egresos: new D(0) }]));
  let fuera = new D(0);
  for (const p of partidas) {
    const f = p.fecha < fechaBase ? fechaBase : p.fecha;
    const a = acc.get(clavePeriodo(f, "mes"));
    if (!a || f > hasta) { fuera = fuera.plus(new D(p.monto).times(p.sentido === "ingreso" ? 1 : -1)); continue; }
    if (p.sentido === "ingreso") a.ingresos = a.ingresos.plus(p.monto); else a.egresos = a.egresos.plus(p.monto);
  }
  let saldo = new D(saldoInicial);
  const mesesR: MesProyectado[] = rangos.map((r) => {
    const a = acc.get(r.clave)!;
    const neto = a.ingresos.minus(a.egresos);
    saldo = saldo.plus(neto);
    return { clave: r.clave, ingresos: a.ingresos.toFixed(), egresos: a.egresos.toFixed(), neto: neto.toFixed(), saldoFinal: saldo.toFixed() };
  });
  const minimo = mesesR.reduce((m, x) => (new D(x.saldoFinal).lt(m.saldoFinal) ? x : m), mesesR[0]!);
  return { meses: mesesR, saldoFinal: saldo.toFixed(), minimo: { clave: minimo.clave, saldo: minimo.saldoFinal }, fueraDeHorizonte: fuera.toFixed() };
}

const fmtPct = (s: string) => (new D(s).gt(0) ? `+${s}` : new D(s).isNegative() ? `−${new D(s).abs().toFixed()}` : s);
/** Explicación determinista de un escenario frente a la base sin ajustes (sin IA). */
export function explicarEscenario(nombre: string, v: VariablesEscenario, base: ReturnType<typeof proyectar>, esc: ReturnType<typeof proyectar>, moneda: string) {
  const dif = new D(esc.saldoFinal).minus(base.saldoFinal);
  const partes = [
    `«${nombre}» supone ingresos presupuestados ${fmtPct(v.ingresosPct)} %, gastos presupuestados ${fmtPct(v.gastosPct)} %, que se cobre el ${v.tasaCobroPct} % de lo pendiente`
      + `${v.retrasoCobrosDias ? ` con ${v.retrasoCobrosDias} días de retraso` : ""}${v.retrasoPagosDias ? ` y que los pagos se posterguen ${v.retrasoPagosDias} días` : ""}.`,
    `El saldo al final del horizonte sería ${moneda} ${esc.saldoFinal}, ${dif.isZero() ? "igual a" : `${moneda} ${dif.abs().toFixed()} ${dif.gt(0) ? "más" : "menos"} que`} la base sin ajustes (${moneda} ${base.saldoFinal}).`,
    `El mes con menor saldo es ${esc.minimo.clave} (${moneda} ${esc.minimo.saldo}).`,
  ];
  const negativos = esc.meses.filter((m) => new D(m.saldoFinal).isNegative());
  if (negativos.length) partes.push(`Riesgo de liquidez: el saldo queda negativo en ${negativos.map((m) => m.clave).join(", ")}.`);
  if (!new D(esc.fueraDeHorizonte).isZero()) partes.push(`Hay ${moneda} ${esc.fueraDeHorizonte} netos previstos fuera del horizonte, que no se incluyen.`);
  return partes.join(" ");
}
