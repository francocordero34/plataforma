import { Decimal } from "decimal.js";
import { z } from "zod";

/**
 * Definición de campos de un tipo de objeto, creada por el usuario sin código (CORE.R04).
 * Los números y montos viajan como texto decimal para no perder precisión (ADR-007).
 */

export const RE_DECIMAL = /^-?\d{1,18}(\.\d{1,6})?$/;
const RE_FECHA = /^\d{4}-\d{2}-\d{2}$/;
const RE_CLAVE = /^[a-z][a-z0-9_]{0,39}$/;
const RE_UUID = "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$";

const base = {
  clave: z.string().regex(RE_CLAVE, "La clave usa minúsculas, números y guion bajo, y empieza con una letra."),
  nombre: z.string().trim().min(1).max(80),
  obligatorio: z.boolean().default(false),
};
const decimal = z.string().regex(RE_DECIMAL, "Número decimal inválido.");

export const definicionCampo = z.discriminatedUnion("tipo", [
  z.object({ ...base, tipo: z.literal("texto"), maxLongitud: z.number().int().min(1).max(10000).default(2000), predeterminado: z.string().optional() }),
  z.object({ ...base, tipo: z.literal("numero"), min: decimal.optional(), max: decimal.optional(), predeterminado: decimal.optional() }),
  z.object({
    ...base,
    tipo: z.literal("dinero"),
    monedas: z.array(z.string().regex(/^[A-Z]{3}$/)).min(1).max(20).optional(),
    predeterminado: z.object({ monto: decimal, moneda: z.string().regex(/^[A-Z]{3}$/) }).optional(),
  }),
  z.object({ ...base, tipo: z.literal("fecha"), predeterminado: z.string().regex(RE_FECHA).optional() }),
  z.object({ ...base, tipo: z.literal("booleano"), predeterminado: z.boolean().optional() }),
  z.object({
    ...base,
    tipo: z.literal("opcion"),
    opciones: z.array(z.string().trim().min(1).max(80)).min(1).max(200),
    predeterminado: z.string().optional(),
  }),
  z.object({ ...base, tipo: z.literal("referencia"), destino: z.string().regex(RE_CLAVE) }),
]);
export type DefinicionCampo = z.infer<typeof definicionCampo>;

export const listaCampos = z
  .array(definicionCampo)
  .max(200)
  .superRefine((campos, ctx) => {
    const vistas = new Set<string>();
    campos.forEach((c, i) => {
      if (vistas.has(c.clave)) ctx.addIssue({ code: "custom", path: [i, "clave"], message: `Campo repetido: ${c.clave}` });
      vistas.add(c.clave);
      if (c.tipo === "opcion" && c.predeterminado !== undefined && !c.opciones.includes(c.predeterminado)) {
        ctx.addIssue({ code: "custom", path: [i, "predeterminado"], message: "El valor predeterminado no está entre las opciones." });
      }
      if (c.tipo === "numero" && c.min && c.max && new Decimal(c.min).gt(c.max)) {
        ctx.addIssue({ code: "custom", path: [i, "min"], message: "El mínimo es mayor que el máximo." });
      }
      if (c.tipo === "fecha" && c.predeterminado && !fechaValida(c.predeterminado)) {
        ctx.addIssue({ code: "custom", path: [i, "predeterminado"], message: "Fecha inválida." });
      }
    });
  });

export function fechaValida(s: string): boolean {
  if (!RE_FECHA.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** Genera el JSON Schema que se guarda con la versión del tipo (ADR-003). */
export function esquemaJson(campos: DefinicionCampo[]): Record<string, unknown> {
  const properties: Record<string, unknown> = {};
  const required: string[] = [];
  for (const c of campos) {
    let s: Record<string, unknown>;
    switch (c.tipo) {
      case "texto": s = { type: "string", maxLength: c.maxLongitud }; break;
      case "numero": s = { type: "string", pattern: RE_DECIMAL.source }; break;
      case "dinero":
        s = {
          type: "object", additionalProperties: false, required: ["monto", "moneda"],
          properties: {
            monto: { type: "string", pattern: RE_DECIMAL.source },
            moneda: c.monedas ? { enum: c.monedas } : { type: "string", pattern: "^[A-Z]{3}$" },
          },
        };
        break;
      case "fecha": s = { type: "string", pattern: RE_FECHA.source }; break;
      case "booleano": s = { type: "boolean" }; break;
      case "opcion": s = { enum: c.opciones }; break;
      case "referencia": s = { type: "string", pattern: RE_UUID }; break;
    }
    properties[c.clave] = c.obligatorio ? s : { anyOf: [s, { type: "null" }] };
    if (c.obligatorio) required.push(c.clave);
  }
  return { type: "object", additionalProperties: false, properties, required };
}

/** Validaciones que JSON Schema no expresa bien con decimales y fechas. */
export function validacionesExtra(campos: DefinicionCampo[], atributos: Record<string, unknown>): string[] {
  const errores: string[] = [];
  for (const c of campos) {
    const v = atributos[c.clave];
    if (v === undefined || v === null) continue;
    if (c.tipo === "numero") {
      if (c.min && new Decimal(v as string).lt(c.min)) errores.push(`${c.nombre}: debe ser al menos ${c.min}.`);
      if (c.max && new Decimal(v as string).gt(c.max)) errores.push(`${c.nombre}: debe ser como máximo ${c.max}.`);
    }
    if (c.tipo === "fecha" && !fechaValida(v as string)) errores.push(`${c.nombre}: fecha inválida.`);
  }
  return errores;
}

export function predeterminados(campos: DefinicionCampo[]): Record<string, unknown> {
  const r: Record<string, unknown> = {};
  for (const c of campos) if ("predeterminado" in c && c.predeterminado !== undefined) r[c.clave] = c.predeterminado;
  return r;
}

export interface Uso {
  /** Cuántos objetos activos hay del tipo. */
  objetos: number;
  /** Cuántos objetos no tienen valor en el campo. */
  sinValor: (clave: string) => Promise<number>;
  /** Cuántos objetos usan alguno de los valores dados en el campo. */
  usanValores: (clave: string, valores: string[]) => Promise<number>;
}

/**
 * Comprueba que una nueva versión de campos no deje objetos existentes en un estado inválido
 * (CORE.R05, CORE.R07). Los cambios incompatibles requieren una migración explícita, que llegará después.
 */
export async function verificarCompatibilidad(anteriores: DefinicionCampo[], nuevos: DefinicionCampo[], uso: Uso): Promise<string[]> {
  if (uso.objetos === 0) return [];
  const errores: string[] = [];
  const previo = new Map(anteriores.map((c) => [c.clave, c]));
  for (const c of nuevos) {
    const a = previo.get(c.clave);
    if (a && a.tipo !== c.tipo) {
      errores.push(`No se puede cambiar el tipo de «${c.nombre}» porque ya hay objetos con datos.`);
      continue;
    }
    if (a?.tipo === "referencia" && c.tipo === "referencia" && a.destino !== c.destino) {
      errores.push(`No se puede cambiar el destino de «${c.nombre}» porque ya hay objetos con datos.`);
    }
    const tienePredeterminado = "predeterminado" in c && c.predeterminado !== undefined;
    if (c.obligatorio && !tienePredeterminado && (!a || !a.obligatorio)) {
      const faltan = await uso.sinValor(c.clave);
      if (faltan > 0) errores.push(`«${c.nombre}» no puede ser obligatorio sin valor predeterminado: ${faltan} objetos no lo tienen.`);
    }
    if (a?.tipo === "opcion" && c.tipo === "opcion") {
      const quitadas = a.opciones.filter((o) => !c.opciones.includes(o));
      if (quitadas.length && (await uso.usanValores(c.clave, quitadas)) > 0) {
        errores.push(`No se pueden quitar opciones de «${c.nombre}» que ya están en uso: ${quitadas.join(", ")}.`);
      }
    }
  }
  return errores;
}
