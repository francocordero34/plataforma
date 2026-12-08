import { Decimal } from "decimal.js";

/**
 * Motor de resolución de valores de negocio (02§4, CORE.R17–R18, ADR-009). Es una función pura:
 * recibe los candidatos de cada nivel y devuelve el valor ganador con su origen. No lee ni escribe
 * fichas, así que resolver un documento nunca modifica el producto ni el cliente.
 *
 * Orden, de mayor a menor prioridad:
 *   1. manual   – valor escrito en el documento por un usuario autorizado
 *   2. pro      – reglas transversales del panel avanzado (solo con entitlement `reglas.avanzadas`)
 *   3. cliente  – condiciones específicas del cliente
 *   4. producto – ficha del producto o servicio
 *   5. general  – configuración predeterminada de la empresa
 * Dentro de un nivel gana la mayor `prioridad`; dos reglas que pueden aplicar a la vez con la misma
 * prioridad son un conflicto ambiguo y se rechazan al publicar (ver `solapan`).
 */

export const NIVELES = ["manual", "pro", "cliente", "producto", "general"] as const;
export type Nivel = (typeof NIVELES)[number];

export interface Dinero { monto: string; moneda: string }

export interface Candidato {
  nivel: Nivel;
  valor: Dinero;
  prioridad: number;
  reglaId?: string;
  objetoId?: string;
  version?: number;
  nombre?: string;
}

export interface Descartado { nivel: Nivel; reglaId?: string; objetoId?: string; motivo: string }

export interface Resultado {
  valor: Dinero | null;
  origen: Omit<Candidato, "prioridad"> | null;
  manual: boolean;
  /** Candidatos que no ganaron porque no aplicaban, con el motivo (para explicar el resultado). */
  descartados: Descartado[];
}

export interface Opciones {
  moneda: string;
  reglasAvanzadas: boolean;
}

/** Validez básica de un valor de negocio: decimal exacto, no negativo y en la moneda pedida. */
export function motivoInvalido(v: Dinero, moneda: string): string | null {
  if (v.moneda !== moneda) return `Moneda ${v.moneda} distinta de ${moneda}; la conversión no está disponible todavía.`;
  let d: Decimal;
  try { d = new Decimal(v.monto); } catch { return "Monto inválido."; }
  if (d.isNegative()) return "El monto no puede ser negativo.";
  return null;
}

export function resolver(candidatos: Candidato[], op: Opciones): Resultado {
  const orden = [...candidatos].sort(
    (a, b) => NIVELES.indexOf(a.nivel) - NIVELES.indexOf(b.nivel) || b.prioridad - a.prioridad,
  );
  const descartados: Descartado[] = [];
  const descartar = (c: Candidato, motivo: string) =>
    descartados.push({ nivel: c.nivel, ...(c.reglaId ? { reglaId: c.reglaId } : {}), ...(c.objetoId ? { objetoId: c.objetoId } : {}), motivo });

  let ganador: Candidato | null = null;
  for (const c of orden) {
    if (ganador) { descartar(c, "Lo supera un nivel o una prioridad mayor."); continue; }
    if (c.nivel === "pro" && !op.reglasAvanzadas) { descartar(c, "El plan no incluye reglas avanzadas."); continue; }
    const m = motivoInvalido(c.valor, op.moneda);
    if (m) { descartar(c, m); continue; }
    ganador = c;
  }
  if (!ganador) return { valor: null, origen: null, manual: false, descartados };
  const { prioridad: _p, ...origen } = ganador;
  return { valor: { monto: new Decimal(ganador.valor.monto).toFixed(), moneda: ganador.valor.moneda }, origen, manual: ganador.nivel === "manual", descartados };
}

export interface Condiciones { clienteId: string | null; productoId: string | null }

/** Dos reglas pueden aplicar al mismo documento si cada condición coincide o falta en alguna de ellas. */
export function solapan(a: Condiciones, b: Condiciones): boolean {
  const compatible = (x: string | null, y: string | null) => x === null || y === null || x === y;
  return compatible(a.clienteId, b.clienteId) && compatible(a.productoId, b.productoId);
}
