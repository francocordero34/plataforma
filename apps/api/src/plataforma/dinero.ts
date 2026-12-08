import { Decimal } from "decimal.js";
import type { Cliente } from "./db.js";
import { ErrorApp } from "./errores.js";

/**
 * Dinero exacto con moneda ISO 4217 (CORE.R08, ADR-007). Nunca se usan floats: los montos viajan como
 * texto decimal y se calculan con decimal.js con precisión suficiente para numeric(24, 6).
 *
 * Política de redondeo: cada monto convertido o calculado se redondea a los decimales de su moneda
 * (ISO 4217, vía Intl: CLP 0, USD 2, CLF 4) con el modo configurado en la empresa; los totales son la
 * suma de los montos ya redondeados, para que el total cuadre con el detalle que se muestra.
 */
export const D = Decimal.clone({ precision: 40 });
export type Dec = InstanceType<typeof D>;

export interface Dinero { monto: string; moneda: string }
export type ModoRedondeo = "mitad_arriba" | "mitad_par" | "truncar";

const MODOS: Record<ModoRedondeo, Decimal.Rounding> = {
  mitad_arriba: Decimal.ROUND_HALF_UP,
  mitad_par: Decimal.ROUND_HALF_EVEN,
  truncar: Decimal.ROUND_DOWN,
};

export function decimalesMoneda(moneda: string): number {
  try {
    return new Intl.NumberFormat("es-CL", { style: "currency", currency: moneda }).resolvedOptions().maximumFractionDigits ?? 2;
  } catch {
    throw new ErrorApp(422, "datos_invalidos", `Moneda desconocida: ${moneda}.`);
  }
}

export function redondear(monto: Decimal.Value, moneda: string, modo: ModoRedondeo): string {
  return new D(monto).toDecimalPlaces(decimalesMoneda(moneda), MODOS[modo]).toFixed();
}

/** Texto decimal sin ceros sobrantes ("100.000000" → "100"). */
export const normalizar = (monto: Decimal.Value) => new D(monto).toFixed();

export async function politicaEmpresa(c: Cliente): Promise<{ redondeo: ModoRedondeo; monedaBase: string; hoy: string }> {
  const r = await c.query<{ redondeo: ModoRedondeo; moneda_base: string; hoy: string }>(
    `SELECT redondeo, moneda_base, to_char((now() AT TIME ZONE zona_horaria)::date, 'YYYY-MM-DD') AS hoy
       FROM app.tenant WHERE id = app.tenant_actual()`,
  );
  const t = r.rows[0]!;
  return { redondeo: t.redondeo, monedaBase: t.moneda_base, hoy: t.hoy };
}

export interface TasaUsada { id: string; tasa: string; fecha: string; fuente: string }
export interface Conversion { original: Dinero; convertido: Dinero; tipoCambio: TasaUsada | null }

/** Tipo de cambio registrado más reciente con fecha igual o anterior a la fecha de negocio pedida. */
export async function buscarTasa(c: Cliente, origen: string, destino: string, fecha: string): Promise<TasaUsada | null> {
  const r = await c.query<TasaUsada>(
    `SELECT id, tasa::text AS tasa, to_char(fecha, 'YYYY-MM-DD') AS fecha, fuente FROM app.tipo_cambio
      WHERE moneda_origen = $1 AND moneda_destino = $2 AND fecha <= $3::date
      ORDER BY fecha DESC, creado_en DESC LIMIT 1`,
    [origen, destino, fecha],
  );
  const t = r.rows[0];
  return t ? { ...t, tasa: normalizar(t.tasa) } : null;
}

/**
 * Convierte y suma montos a una moneda de reporte. Nunca suma monedas distintas sin un tipo de
 * cambio registrado: si falta alguno, falla con la lista de pares que faltan.
 */
export async function sumarEn(c: Cliente, montos: Dinero[], monedaReporte: string, fecha: string, modo: ModoRedondeo) {
  const detalle: Conversion[] = [];
  const faltan = new Set<string>();
  const cache = new Map<string, TasaUsada | null>();
  for (const m of montos) {
    if (m.moneda === monedaReporte) {
      detalle.push({ original: m, convertido: { monto: redondear(m.monto, monedaReporte, modo), moneda: monedaReporte }, tipoCambio: null });
      continue;
    }
    const clave = `${m.moneda}→${monedaReporte}`;
    if (!cache.has(clave)) cache.set(clave, await buscarTasa(c, m.moneda, monedaReporte, fecha));
    const t = cache.get(clave);
    if (!t) { faltan.add(clave); continue; }
    detalle.push({
      original: m,
      convertido: { monto: redondear(new D(m.monto).times(t.tasa), monedaReporte, modo), moneda: monedaReporte },
      tipoCambio: t,
    });
  }
  if (faltan.size) {
    throw new ErrorApp(422, "sin_tipo_cambio", `Falta un tipo de cambio registrado al ${fecha} para: ${[...faltan].join(", ")}.`);
  }
  const total = detalle.reduce((s, d) => s.plus(d.convertido.monto), new D(0));
  return { total: { monto: total.toFixed(), moneda: monedaReporte }, fecha, redondeo: modo, detalle };
}

/** Totales por moneda, sin mezclar monedas (cuando no se pide moneda de reporte). */
export function totalesPorMoneda(montos: Dinero[]): Dinero[] {
  const t = new Map<string, Dec>();
  for (const m of montos) t.set(m.moneda, (t.get(m.moneda) ?? new D(0)).plus(m.monto));
  return [...t.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([moneda, s]) => ({ monto: s.toFixed(), moneda }));
}
