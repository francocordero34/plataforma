import { Decimal } from "decimal.js";
import { z } from "zod";
import type { TipoVigente } from "../catalogo/servicio.js";

/**
 * Automatizaciones simples y declarativas (CORE.R12). Una automatización es datos, no código: un
 * disparador, condiciones que deben cumplirse todas y acciones que asignan campos del mismo registro.
 * El motor nunca evalúa expresiones ni ejecuta código escrito por el usuario.
 */

const clave = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/);

export const condicion = z.object({
  campo: clave,
  operador: z.enum(["igual", "distinto", "vacio", "no_vacio", "mayor", "menor"]),
  valor: z.unknown().optional(),
});
export const accion = z.object({ tipo: z.literal("asignar_campo"), campo: clave, valor: z.unknown() });

export const definicionAutomatizacion = z.object({
  disparador: z.object({
    evento: z.enum(["objeto.creado", "objeto.actualizado"]),
    tipo: clave,
    /** Solo para «objeto.actualizado»: actuar solo si cambió alguno de estos campos. */
    campos: z.array(clave).max(50).optional(),
  }),
  condiciones: z.array(condicion).max(20).default([]),
  acciones: z.array(accion).min(1).max(20),
});
export type DefinicionAutomatizacion = z.infer<typeof definicionAutomatizacion>;
export type Condicion = z.infer<typeof condicion>;

/** Revisa que la definición use campos que existen en el tipo y operadores que tengan sentido. */
export function validarDefinicion(d: DefinicionAutomatizacion, t: TipoVigente): string[] {
  const campos = new Map(t.campos.map((c) => [c.clave, c]));
  const errores: string[] = [];
  for (const k of d.disparador.campos ?? []) if (!campos.has(k)) errores.push(`El disparador usa un campo que no existe: ${k}.`);
  for (const c of d.condiciones) {
    const def = campos.get(c.campo);
    if (!def) { errores.push(`La condición usa un campo que no existe: ${c.campo}.`); continue; }
    if ((c.operador === "mayor" || c.operador === "menor") && !["numero", "dinero", "fecha"].includes(def.tipo)) {
      errores.push(`«${c.operador}» solo sirve para números, montos y fechas (${c.campo}).`);
    }
    if (!["vacio", "no_vacio"].includes(c.operador) && c.valor === undefined) errores.push(`La condición sobre ${c.campo} necesita un valor.`);
  }
  for (const a of d.acciones) if (!campos.has(a.campo)) errores.push(`La acción asigna un campo que no existe: ${a.campo}.`);
  if (d.disparador.evento === "objeto.actualizado" && d.acciones.some((a) => d.disparador.campos?.includes(a.campo))) {
    errores.push("Una acción no puede cambiar un campo que dispara la misma automatización (crearía un ciclo).");
  }
  return errores;
}

const vacio = (v: unknown) => v === undefined || v === null || v === "";

function comparable(v: unknown): Decimal | string | null {
  if (v && typeof v === "object" && "monto" in v) return new Decimal(String((v as { monto: string }).monto));
  if (typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v)) return new Decimal(v);
  if (typeof v === "string") return v; // fechas AAAA-MM-DD se comparan como texto
  return null;
}

function comparar(a: unknown, b: unknown): number | null {
  const x = comparable(a), y = comparable(b);
  if (x === null || y === null) return null;
  if (x instanceof Decimal && y instanceof Decimal) return x.comparedTo(y);
  if (typeof x === "string" && typeof y === "string") return x < y ? -1 : x > y ? 1 : 0;
  return null;
}

export function cumple(c: Condicion, atributos: Record<string, unknown>): boolean {
  const v = atributos[c.campo];
  switch (c.operador) {
    case "vacio": return vacio(v);
    case "no_vacio": return !vacio(v);
    case "igual": return JSON.stringify(v ?? null) === JSON.stringify(c.valor ?? null);
    case "distinto": return JSON.stringify(v ?? null) !== JSON.stringify(c.valor ?? null);
    case "mayor": { const r = comparar(v, c.valor); return r !== null && r > 0; }
    case "menor": { const r = comparar(v, c.valor); return r !== null && r < 0; }
  }
}

/** Evalúa condiciones y calcula los cambios que haría (solo los campos cuyo valor cambiaría). */
export function evaluar(d: DefinicionAutomatizacion, atributos: Record<string, unknown>) {
  const condiciones = d.condiciones.map((c) => ({ ...c, cumple: cumple(c, atributos) }));
  const coincide = condiciones.every((c) => c.cumple);
  const cambios: Record<string, unknown> = {};
  if (coincide) {
    for (const a of d.acciones) {
      if (JSON.stringify(atributos[a.campo] ?? null) !== JSON.stringify(a.valor ?? null)) cambios[a.campo] = a.valor;
    }
  }
  return { coincide, condiciones, cambios };
}

/** ¿El evento corresponde al disparador? */
export function disparaCon(d: DefinicionAutomatizacion, tipoEvento: string, tipoObjeto: string, camposCambiados: string[]): boolean {
  if (d.disparador.evento !== tipoEvento || d.disparador.tipo !== tipoObjeto) return false;
  if (tipoEvento === "objeto.actualizado" && d.disparador.campos?.length) {
    return d.disparador.campos.some((k) => camposCambiados.includes(k));
  }
  return true;
}
