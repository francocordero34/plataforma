import { createHash } from "node:crypto";
import { readSheet } from "read-excel-file/node";
import { fechaValida } from "../catalogo/campos.js";
import { D } from "../plataforma/dinero.js";

/**
 * Lectura de extractos bancarios exportados por la persona desde su banco (Excel o CSV). No hay
 * conexión con bancos: solo se lee el archivo que la persona sube (FIN.R06). Funciones puras,
 * probadas en test/unidad/finanzas.test.ts.
 */

export type Celda = string | null;
export const FORMATOS_FECHA = ["dd-mm-aaaa", "aaaa-mm-dd", "mm-dd-aaaa"] as const;
export type FormatoFecha = (typeof FORMATOS_FECHA)[number];

export interface Mapeo {
  fecha: number;
  descripcion: number;
  /** Una columna con signo (abonos positivos, cargos negativos)… */
  monto?: number | undefined;
  /** …o dos columnas sin signo: cargos (salidas) y abonos (entradas). */
  cargo?: number | undefined;
  abono?: number | undefined;
  referencia?: number | undefined;
  contraparte?: number | undefined;
}
export interface OpcionesLectura { formatoFecha: FormatoFecha; separadorDecimal: "," | "."; filaEncabezado: boolean }
export interface LineaLeida { fila: number; fecha: string; monto: string; descripcion: string; referencia: string | null; contraparte: string | null }

/** CSV con separador detectado (; , o tabulación) y comillas dobles. */
export function parsearCsv(texto: string): Celda[][] {
  const limpio = texto.replace(/^﻿/, "");
  const primera = limpio.split(/\r?\n/, 1)[0] ?? "";
  const sep = [";", "\t", ","].map((s) => [s, primera.split(s).length] as const).sort((a, b) => b[1] - a[1])[0]![0];
  const filas: Celda[][] = [];
  let fila: string[] = [];
  let celda = "";
  let comillas = false;
  for (let i = 0; i < limpio.length; i++) {
    const ch = limpio[i]!;
    if (comillas) {
      if (ch === '"' && limpio[i + 1] === '"') { celda += '"'; i++; } else if (ch === '"') comillas = false; else celda += ch;
    } else if (ch === '"') comillas = true;
    else if (ch === sep) { fila.push(celda); celda = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && limpio[i + 1] === "\n") i++;
      fila.push(celda); celda = "";
      if (fila.some((x) => x !== "")) filas.push(fila.map((x) => x.trim() || null));
      fila = [];
    } else celda += ch;
  }
  fila.push(celda);
  if (fila.some((x) => x !== "")) filas.push(fila.map((x) => x.trim() || null));
  return filas;
}

/** Decodifica un CSV en UTF-8 o, si no lo es (muchos bancos exportan en Latin-1), en Latin-1. */
export function decodificarTexto(b: Buffer): string {
  const utf = b.toString("utf8");
  return utf.includes("�") ? b.toString("latin1") : utf;
}

export async function leerArchivo(nombre: string, contenido: Buffer): Promise<Celda[][]> {
  if (/\.xlsx$/i.test(nombre)) {
    const hoja = await readSheet(contenido, { parseNumber: (s: string) => s });
    return hoja.map((f) => f.map((v) => (v === null || v === undefined ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).trim() || null)));
  }
  if (/\.(csv|txt)$/i.test(nombre)) return parsearCsv(decodificarTexto(contenido));
  throw new Error("Formato no admitido: sube un archivo .xlsx o .csv.");
}

export function normalizarFecha(v: string, formato: FormatoFecha): string | null {
  const s = v.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return fechaValida(s) ? s : null; // ya viene en ISO (p. ej. desde Excel)
  const p = s.split(/[-/.]/);
  if (p.length !== 3) return null;
  let [a, m, d] = formato === "aaaa-mm-dd" ? [p[0], p[1], p[2]] : formato === "dd-mm-aaaa" ? [p[2], p[1], p[0]] : [p[2], p[0], p[1]];
  if (a?.length === 2) a = `20${a}`;
  const iso = `${a}-${m?.padStart(2, "0")}-${d?.padStart(2, "0")}`;
  return /^\d{4}-\d{2}-\d{2}$/.test(iso) && fechaValida(iso) ? iso : null;
}

/** Monto con separadores chilenos o internacionales, símbolo de moneda y negativos entre paréntesis. */
export function normalizarMonto(v: string, separadorDecimal: "," | "."): string | null {
  let s = v.replace(/[\s$]|CLP|USD|EUR|UF/gi, "");
  let negativo = false;
  if (/^\(.*\)$/.test(s)) { negativo = true; s = s.slice(1, -1); }
  if (s.startsWith("-")) { negativo = !negativo; s = s.slice(1); }
  if (s.endsWith("-")) { negativo = !negativo; s = s.slice(0, -1); }
  // Excel entrega números con punto decimal aunque la persona use coma: se respeta si no hay ambigüedad.
  if (separadorDecimal === ",") s = /^\d+\.\d{1,6}$/.test(s) && !/^\d{1,3}\.\d{3}$/.test(s) ? s : s.replaceAll(".", "").replace(",", ".");
  else s = s.replaceAll(",", "");
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const n = new D(s);
  return (negativo ? n.neg() : n).toFixed();
}

/** Convierte las filas del archivo en líneas según el mapeo de columnas. Reúne los errores por fila. */
export function construirLineas(filas: Celda[][], mapeo: Mapeo, o: OpcionesLectura) {
  const lineas: LineaLeida[] = [];
  const errores: string[] = [];
  const inicio = o.filaEncabezado ? 1 : 0;
  for (let i = inicio; i < filas.length; i++) {
    const f = filas[i]!;
    const n = i + 1;
    const val = (k: number | undefined) => (k === undefined ? null : f[k] ?? null);
    const fechaTxt = val(mapeo.fecha);
    const fecha = fechaTxt ? normalizarFecha(fechaTxt, o.formatoFecha) : null;
    let monto: string | null = null;
    let vacio: boolean;
    if (mapeo.monto !== undefined) {
      const t = val(mapeo.monto);
      vacio = !t;
      monto = t ? normalizarMonto(t, o.separadorDecimal) : null;
    } else {
      const c = val(mapeo.cargo);
      const a = val(mapeo.abono);
      vacio = !c && !a;
      const cargo = c ? normalizarMonto(c, o.separadorDecimal) : "0";
      const abono = a ? normalizarMonto(a, o.separadorDecimal) : "0";
      monto = cargo === null || abono === null ? null : new D(abono).abs().minus(new D(cargo).abs()).toFixed();
    }
    const descripcion = (val(mapeo.descripcion) ?? "").slice(0, 300);
    // Filas sin monto (títulos, saldos, totales) se omiten sin error.
    if (vacio) continue;
    if (monto === null) { errores.push(`Fila ${n}: monto no válido.`); continue; }
    if (!fecha) { errores.push(`Fila ${n}: fecha «${fechaTxt ?? ""}» no válida para el formato ${o.formatoFecha}.`); continue; }
    if (new D(monto).isZero()) continue;
    lineas.push({ fila: n, fecha, monto, descripcion, referencia: val(mapeo.referencia)?.slice(0, 120) ?? null, contraparte: val(mapeo.contraparte)?.slice(0, 120) ?? null });
  }
  return { lineas, errores };
}

/**
 * Huella de cada línea: cuenta, fecha, monto, referencia, descripción y número de ocurrencia dentro del
 * archivo. Reimportar el mismo archivo (o uno que se solapa) no duplica, y dos movimientos idénticos
 * legítimos del mismo día se distinguen por su ocurrencia (FIN.R07).
 */
export function huellas(cuentaId: string, lineas: LineaLeida[]): string[] {
  const vistos = new Map<string, number>();
  return lineas.map((l) => {
    const base = [cuentaId, l.fecha, new D(l.monto).toFixed(), l.referencia ?? "", l.descripcion.trim().toLowerCase()].join("|");
    const n = (vistos.get(base) ?? 0) + 1;
    vistos.set(base, n);
    return createHash("sha256").update(`${base}|${n}`).digest("hex");
  });
}

/** Sugiere qué columna es cada dato mirando los encabezados. */
export function sugerirMapeo(encabezados: Celda[]): Partial<Mapeo> {
  const busca = (re: RegExp) => { const i = encabezados.findIndex((h) => h !== null && re.test(h)); return i >= 0 ? i : undefined; };
  const r: Partial<Mapeo> = {};
  const set = <K extends keyof Mapeo>(k: K, v: number | undefined) => { if (v !== undefined) r[k] = v as Mapeo[K]; };
  set("fecha", busca(/fecha/i));
  set("descripcion", busca(/descrip|glosa|detalle|concepto/i));
  set("cargo", busca(/cargo|d[eé]bito|giro/i));
  set("abono", busca(/abono|cr[eé]dito|dep[oó]sito/i));
  if (r.cargo === undefined || r.abono === undefined) { delete r.cargo; delete r.abono; set("monto", busca(/monto|importe|valor/i)); }
  set("referencia", busca(/n[°º.]?\s*doc|documento|referencia|operaci[oó]n/i));
  set("contraparte", busca(/contraparte|nombre|destinatario|origen|rut/i));
  return r;
}

export interface Candidato { id: string; fecha: string; monto: string; pendiente: string; referencia: string | null; descripcion: string; cliente: string | null }

/**
 * Puntaje de coincidencia entre una línea del extracto y un movimiento: monto exacto 50, referencia 25,
 * fecha a ≤ 3 días 15 (≤ 10 días 5), contraparte 10. Con empate en el primer lugar es ambiguo y la
 * persona debe confirmar (FIN.R07).
 */
export function puntuar(l: { fecha: string; pendiente: string; referencia: string | null; descripcion: string; contraparte: string | null }, m: Candidato) {
  const motivos: string[] = [];
  let puntaje = 0;
  if (new D(m.pendiente).eq(l.pendiente)) { puntaje += 50; motivos.push("monto exacto"); }
  const norm = (s: string | null) => (s ?? "").toLowerCase().replace(/\s+/g, " ").trim();
  const ref = norm(m.referencia);
  const refL = norm(l.referencia);
  if ((ref && (refL === ref || norm(l.descripcion).includes(ref))) || (refL && norm(m.descripcion).includes(refL))) { puntaje += 25; motivos.push("referencia"); }
  const dias = Math.abs((Date.parse(l.fecha) - Date.parse(m.fecha)) / 86_400_000);
  if (dias <= 3) { puntaje += 15; motivos.push(dias === 0 ? "misma fecha" : `${dias} días de diferencia`); }
  else if (dias <= 10) { puntaje += 5; motivos.push(`${dias} días de diferencia`); }
  const cp = norm(l.contraparte);
  if (cp.length >= 3 && (norm(m.cliente).includes(cp) || norm(m.descripcion).includes(cp) || (norm(m.cliente) && cp.includes(norm(m.cliente))))) {
    puntaje += 10; motivos.push("contraparte");
  }
  return { puntaje, motivos };
}
