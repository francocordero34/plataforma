import { D, type Dinero, type ModoRedondeo, redondear } from "../plataforma/dinero.js";

/**
 * Cálculo determinista de una cotización (COM.R04). Función pura: mismas líneas, tasas y modo de
 * redondeo dan siempre el mismo resultado, sin floats.
 *
 * Reglas (documentadas en ADR-009 y docs/requisitos/cambios.md):
 *   - neto de línea = redondear(cantidad × precio unitario − descuento) a los decimales de la moneda;
 *   - el descuento porcentual se aplica sobre cantidad × precio; el descuento por monto no puede superarlo;
 *   - cada impuesto se calcula una vez sobre la suma de los netos de las líneas que lo llevan, y se redondea;
 *   - total = neto + impuestos. El costo estimado (interno) se calcula igual, por línea.
 */

export type Descuento = { tipo: "porcentaje"; valor: string } | { tipo: "monto"; valor: string };

export interface LineaCalculo {
  cantidad: string;
  precioUnitario: Dinero;
  descuento?: Descuento | null | undefined;
  impuesto?: { id: string; nombre: string; tasa: string } | null | undefined;
  costoUnitario?: Dinero | null | undefined;
}

export interface ResultadoLinea { bruto: string; descuento: string; neto: string; costo: string | null }

export interface Totales {
  moneda: string;
  neto: string;
  descuentos: string;
  impuestos: { id: string; nombre: string; tasa: string; base: string; monto: string }[];
  total: string;
}

export interface Costos {
  /** null si alguna línea no tiene costo conocido: el margen no se puede estimar completo. */
  costoEstimado: string | null;
  margenEstimado: string | null;
  lineasSinCosto: number;
}

export class ErrorCalculo extends Error {}

export function calcular(lineas: LineaCalculo[], moneda: string, modo: ModoRedondeo) {
  const r = (x: InstanceType<typeof D>) => redondear(x, moneda, modo);
  const porImpuesto = new Map<string, { id: string; nombre: string; tasa: string; base: InstanceType<typeof D> }>();
  let neto = new D(0);
  let descuentos = new D(0);
  let costo = new D(0);
  let sinCosto = 0;
  const detalle: ResultadoLinea[] = lineas.map((l, i) => {
    if (l.precioUnitario.moneda !== moneda) throw new ErrorCalculo(`Línea ${i + 1}: el precio está en ${l.precioUnitario.moneda} y la cotización en ${moneda}.`);
    const bruto = new D(l.cantidad).times(l.precioUnitario.monto);
    let desc = new D(0);
    if (l.descuento?.tipo === "porcentaje") desc = bruto.times(l.descuento.valor).div(100);
    if (l.descuento?.tipo === "monto") desc = new D(l.descuento.valor);
    if (desc.gt(bruto)) throw new ErrorCalculo(`Línea ${i + 1}: el descuento supera el valor de la línea.`);
    const netoLinea = new D(r(bruto.minus(desc)));
    const descLinea = new D(r(bruto)).minus(netoLinea);
    neto = neto.plus(netoLinea);
    descuentos = descuentos.plus(descLinea);
    if (l.impuesto) {
      const g = porImpuesto.get(l.impuesto.id) ?? { ...l.impuesto, base: new D(0) };
      g.base = g.base.plus(netoLinea);
      porImpuesto.set(l.impuesto.id, g);
    }
    let costoLinea: string | null = null;
    if (l.costoUnitario && l.costoUnitario.moneda === moneda) {
      costoLinea = r(new D(l.cantidad).times(l.costoUnitario.monto));
      costo = costo.plus(costoLinea);
    } else {
      sinCosto++;
    }
    return { bruto: r(bruto), descuento: descLinea.toFixed(), neto: netoLinea.toFixed(), costo: costoLinea };
  });
  const impuestos = [...porImpuesto.values()]
    .sort((a, b) => a.nombre.localeCompare(b.nombre))
    .map((g) => ({ id: g.id, nombre: g.nombre, tasa: new D(g.tasa).toFixed(), base: g.base.toFixed(), monto: r(g.base.times(g.tasa).div(100)) }));
  const totalImpuestos = impuestos.reduce((s, x) => s.plus(x.monto), new D(0));
  const totales: Totales = { moneda, neto: neto.toFixed(), descuentos: descuentos.toFixed(), impuestos, total: neto.plus(totalImpuestos).toFixed() };
  const costos: Costos = sinCosto
    ? { costoEstimado: null, margenEstimado: null, lineasSinCosto: sinCosto }
    : { costoEstimado: costo.toFixed(), margenEstimado: neto.minus(costo).toFixed(), lineasSinCosto: 0 };
  return { detalle, totales, costos };
}
