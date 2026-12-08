import type { Totales } from "../comercial/calculo.js";
import { type LineaDocumento, cantidad, esc, fecha, formatoMonto } from "../comercial/pdf.js";

/**
 * PDF de una orden de compra (COM.R11). Mismo motor y mismas reglas de seguridad que la cotización
 * (ADR-021): todo el contenido se escapa y Chromium imprime sin JavaScript ni red.
 */

export interface DatosProveedor {
  nombre: string;
  identificacion?: string | null | undefined;
  giro?: string | null | undefined;
  direccion?: string | null | undefined;
  contacto?: string | null | undefined;
  correo?: string | null | undefined;
  telefono?: string | null | undefined;
}

export interface DocumentoOrdenCompra {
  empresa: string;
  numero: number;
  emitidaEn: string | null;
  estado: string;
  proveedor: DatosProveedor;
  lineas: LineaDocumento[];
  totales: Totales;
  entrega: { fecha: string | null; lugar: string | null };
  condicionesPago: string | null;
  referencia: string | null;
  notas: string | null;
  plantilla: { titulo?: string | undefined; colorAcento?: string | undefined };
  huella: string | null;
}

const ESTADOS: Record<string, string> = {
  borrador: "BORRADOR · sin validez", emitida: "", confirmada: "CONFIRMADA POR EL PROVEEDOR", rechazada: "RECHAZADA POR EL PROVEEDOR",
  recibida: "RECIBIDA", anulada: "ANULADA",
};

export function htmlOrdenCompra(d: DocumentoOrdenCompra, marca: string | undefined): string {
  const acento = /^#[0-9a-fA-F]{6}$/.test(d.plantilla.colorAcento ?? "") ? d.plantilla.colorAcento! : "#1f4e8c";
  const m = (x: string) => esc(formatoMonto(x, d.totales.moneda));
  const p = d.proveedor;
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
  const datoProveedor = [
    p.identificacion ? `RUT / identificación: ${esc(p.identificacion)}` : "",
    p.giro ? `Giro: ${esc(p.giro)}` : "",
    p.direccion ? `Dirección: ${esc(p.direccion)}` : "",
    [p.contacto ? `Contacto: ${esc(p.contacto)}` : "", p.correo ? esc(p.correo) : "", p.telefono ? esc(p.telefono) : ""].filter(Boolean).join(" · "),
  ].filter(Boolean).join("<br>");
  const bloque = (titulo: string, texto: string | null) => (texto ? `<div class="bloque"><strong>${titulo}</strong><br>${esc(texto)}</div>` : "");
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Orden de compra ${d.numero}</title>
<style>
  @page { size: A4; margin: 18mm 16mm 22mm; }
  body { padding-bottom: 10mm; font-family: Inter, "Helvetica Neue", Arial, sans-serif; color: #1d2433; font-size: 10.5pt; }
  h1 { color: ${acento}; font-size: 20pt; margin: 0 0 2mm; }
  .cab { display: flex; justify-content: space-between; border-bottom: 2px solid ${acento}; padding-bottom: 4mm; margin-bottom: 6mm; }
  .meta { text-align: right; color: #4a5568; }
  .aviso { border: 1px solid #c53030; color: #c53030; padding: 2mm 3mm; margin-bottom: 4mm; font-weight: 600; }
  .proveedor { border: 1px solid #cbd5e0; padding: 3mm; }
  table { width: 100%; border-collapse: collapse; }
  th { text-align: left; font-size: 9pt; color: #4a5568; border-bottom: 1px solid #cbd5e0; padding: 2mm 1mm; }
  td { padding: 2mm 1mm; border-bottom: 1px solid #edf2f7; vertical-align: top; }
  .n { text-align: right; white-space: nowrap; }
  .totales { width: 45%; margin: 5mm 0 0 auto; }
  .totales tr.total td { font-weight: 700; font-size: 12pt; border-top: 2px solid ${acento}; }
  .bloque { margin-top: 6mm; white-space: pre-wrap; }
  .pie { position: fixed; bottom: 0; left: 0; right: 0; font-size: 8pt; color: #718096; display: flex; justify-content: space-between; }
</style></head><body>
  ${aviso ? `<div class="aviso">${esc(aviso)}</div>` : ""}
  <div class="cab">
    <div><h1>${esc(d.plantilla.titulo || "Orden de compra")}</h1><div>${esc(d.empresa)}</div></div>
    <div class="meta">N.º ${d.numero}<br>Emitida: ${fecha(d.emitidaEn)}<br>Entrega: ${fecha(d.entrega.fecha)}</div>
  </div>
  <div class="proveedor"><strong>Proveedor:</strong> ${esc(p.nombre)}${datoProveedor ? `<br>${datoProveedor}` : ""}</div>
  <table style="margin-top:5mm">
    <thead><tr><th>Descripción</th><th class="n">Cantidad</th><th class="n">Precio unitario</th><th class="n">Descuento</th><th>Impuesto</th><th class="n">Neto</th></tr></thead>
    <tbody>${filas}</tbody>
  </table>
  <table class="totales">
    <tr><td>Neto</td><td class="n">${m(d.totales.neto)}</td></tr>
    ${impuestos}
    <tr class="total"><td>Total</td><td class="n">${m(d.totales.total)}</td></tr>
  </table>
  ${bloque("Lugar de entrega", d.entrega.lugar)}
  ${bloque("Condiciones de pago", d.condicionesPago)}
  ${bloque("Referencia", d.referencia)}
  ${bloque("Observaciones", d.notas)}
  <div class="pie"><span>${d.huella ? `Huella del documento: ${esc(d.huella.slice(0, 16))}` : ""}</span><span>${marca ? `Creado con ${esc(marca)}` : ""}</span></div>
</body></html>`;
}
