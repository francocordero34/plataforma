import { type Browser, chromium } from "playwright-core";
import { decimalesMoneda } from "../plataforma/dinero.js";
import type { Totales } from "./calculo.js";

/**
 * PDF de cotización (COM.R05, PLAN.R05) con HTML/CSS impreso por Chromium en el servidor (E0.2).
 * Seguridad: todo el contenido del usuario se escapa; la página se imprime sin JavaScript y con toda
 * petición de red bloqueada, así que una plantilla no puede cargar recursos externos ni filtrar datos.
 */

export interface LineaDocumento {
  descripcion: string;
  cantidad: string;
  unidad?: string | null | undefined;
  precioUnitario: { monto: string; moneda: string };
  descuento?: { tipo: "porcentaje" | "monto"; valor: string } | null | undefined;
  impuesto?: { nombre: string } | null | undefined;
  neto: string;
}

export interface DocumentoCotizacion {
  empresa: string;
  numero: number;
  version: number;
  emitidaEn: string | null;
  vigenciaHasta: string | null;
  cliente: { nombre: string; identificacion?: string | null | undefined; contacto?: string | null | undefined; correo?: string | null | undefined };
  lineas: LineaDocumento[];
  totales: Totales;
  terminos: string | null;
  plantilla: { titulo?: string | undefined; nota?: string | undefined; colorAcento?: string | undefined };
  estado: string;
  huella: string | null;
}

export const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);

/** Formato chileno de montos según los decimales ISO de la moneda (CLP sin decimales). */
export function formatoMonto(monto: string, moneda: string): string {
  const dec = decimalesMoneda(moneda);
  const [ent = "0", frac = ""] = monto.replace("-", "").split(".");
  const miles = ent.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  const f = dec > 0 ? `,${frac.padEnd(dec, "0").slice(0, dec)}` : "";
  return `${monto.startsWith("-") ? "-" : ""}${moneda} ${miles}${f}`;
}
export const cantidad = (s: string) => s.replace(".", ",");
export const fecha = (iso: string | null) => (iso ? iso.slice(0, 10).split("-").reverse().join("-") : "—");

const ESTADOS: Record<string, string> = {
  borrador: "BORRADOR · sin validez", emitida: "", reemplazada: "REEMPLAZADA por una versión posterior",
  aceptada: "ACEPTADA", rechazada: "RECHAZADA", anulada: "ANULADA",
};

export function htmlCotizacion(d: DocumentoCotizacion, marca: string | undefined): string {
  const acento = /^#[0-9a-fA-F]{6}$/.test(d.plantilla.colorAcento ?? "") ? d.plantilla.colorAcento! : "#1f4e8c";
  const m = (x: string) => esc(formatoMonto(x, d.totales.moneda));
  const filas = d.lineas.map((l) => `
    <tr>
      <td>${esc(l.descripcion)}</td>
      <td class="n">${esc(cantidad(l.cantidad))}${l.unidad ? ` ${esc(l.unidad)}` : ""}</td>
      <td class="n">${m(l.precioUnitario.monto)}</td>
      <td class="n">${l.descuento ? (l.descuento.tipo === "porcentaje" ? `${esc(cantidad(l.descuento.valor))} %` : m(l.descuento.valor)) : "—"}</td>
      <td>${l.impuesto ? esc(l.impuesto.nombre) : "—"}</td>
      <td class="n">${m(l.neto)}</td>
    </tr>`).join("");
  const impuestos = d.totales.impuestos.map((i) =>
    `<tr><td>${esc(i.nombre)} (${esc(cantidad(i.tasa))} %)</td><td class="n">${m(i.monto)}</td></tr>`).join("");
  const aviso = ESTADOS[d.estado] ?? "";
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Cotización ${d.numero}</title>
<style>
  @page { size: A4; margin: 18mm 16mm 22mm; }
  body { padding-bottom: 10mm; font-family: Inter, "Helvetica Neue", Arial, sans-serif; color: #1d2433; font-size: 10.5pt; }
  h1 { color: ${acento}; font-size: 20pt; margin: 0 0 2mm; }
  .cab { display: flex; justify-content: space-between; border-bottom: 2px solid ${acento}; padding-bottom: 4mm; margin-bottom: 6mm; }
  .meta { text-align: right; color: #4a5568; }
  .aviso { border: 1px solid #c53030; color: #c53030; padding: 2mm 3mm; margin-bottom: 4mm; font-weight: 600; }
  table { width: 100%; border-collapse: collapse; }
  th { text-align: left; font-size: 9pt; color: #4a5568; border-bottom: 1px solid #cbd5e0; padding: 2mm 1mm; }
  td { padding: 2mm 1mm; border-bottom: 1px solid #edf2f7; vertical-align: top; }
  .n { text-align: right; white-space: nowrap; }
  .totales { width: 45%; margin: 5mm 0 0 auto; }
  .totales tr.total td { font-weight: 700; font-size: 12pt; border-top: 2px solid ${acento}; }
  .bloque { margin-top: 7mm; white-space: pre-wrap; }
  .pie { position: fixed; bottom: 0; left: 0; right: 0; font-size: 8pt; color: #718096; display: flex; justify-content: space-between; }
</style></head><body>
  ${aviso ? `<div class="aviso">${esc(aviso)}</div>` : ""}
  <div class="cab">
    <div><h1>${esc(d.plantilla.titulo || "Cotización")}</h1><div>${esc(d.empresa)}</div></div>
    <div class="meta">N.º ${d.numero} · versión ${d.version}<br>Emitida: ${fecha(d.emitidaEn)}<br>Válida hasta: ${fecha(d.vigenciaHasta)}</div>
  </div>
  <div><strong>Cliente:</strong> ${esc(d.cliente.nombre)}${d.cliente.identificacion ? ` · ${esc(d.cliente.identificacion)}` : ""}
    ${d.cliente.contacto ? `<br>Contacto: ${esc(d.cliente.contacto)}` : ""}${d.cliente.correo ? ` · ${esc(d.cliente.correo)}` : ""}</div>
  <table style="margin-top:5mm">
    <thead><tr><th>Descripción</th><th class="n">Cantidad</th><th class="n">Precio unitario</th><th class="n">Descuento</th><th>Impuesto</th><th class="n">Neto</th></tr></thead>
    <tbody>${filas}</tbody>
  </table>
  <table class="totales">
    <tr><td>Neto</td><td class="n">${m(d.totales.neto)}</td></tr>
    ${impuestos}
    <tr class="total"><td>Total</td><td class="n">${m(d.totales.total)}</td></tr>
  </table>
  ${d.terminos ? `<div class="bloque"><strong>Términos y condiciones</strong><br>${esc(d.terminos)}</div>` : ""}
  ${d.plantilla.nota ? `<div class="bloque">${esc(d.plantilla.nota)}</div>` : ""}
  <div class="pie"><span>${d.huella ? `Huella de la versión: ${esc(d.huella.slice(0, 16))}` : ""}</span><span>${marca ? `Creado con ${esc(marca)}` : ""}</span></div>
</body></html>`;
}

/** Imprime HTML a PDF. El navegador se abre al primer uso y se reutiliza; cada documento usa un contexto aislado. */
export class GeneradorPdf {
  private navegador: Promise<Browser> | null = null;
  private enCurso = 0;
  constructor(private readonly opciones: { rutaNavegador?: string | undefined; tiempoMaximoMs: number; simultaneos: number }) {}

  private abrir() {
    this.navegador ??= chromium.launch({ headless: true, ...(this.opciones.rutaNavegador ? { executablePath: this.opciones.rutaNavegador } : {}) })
      .catch((e: unknown) => { this.navegador = null; throw e; });
    return this.navegador;
  }

  async generar(html: string): Promise<Buffer> {
    while (this.enCurso >= this.opciones.simultaneos) await new Promise((r) => setTimeout(r, 25));
    this.enCurso++;
    try {
      const nav = await this.abrir();
      const ctx = await nav.newContext({ javaScriptEnabled: false, offline: true });
      try {
        await ctx.route("**/*", (ruta) => ruta.abort());
        const pagina = await ctx.newPage();
        pagina.setDefaultTimeout(this.opciones.tiempoMaximoMs);
        await pagina.setContent(html, { waitUntil: "load" });
        return await pagina.pdf({ format: "A4", printBackground: true, preferCSSPageSize: true });
      } finally {
        await ctx.close();
      }
    } finally {
      this.enCurso--;
    }
  }

  async cerrar() {
    const n = this.navegador;
    this.navegador = null;
    if (n) await (await n).close().catch(() => undefined);
  }
}
