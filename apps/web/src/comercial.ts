import { type Dinero, separarMiles } from "./catalogo";

/** Tipos del módulo comercial tal como los entrega la API (fase 4). */

export type Descuento = { tipo: "porcentaje" | "monto"; valor: string };
export interface Impuesto { id: string; nombre: string; tasa: string; activo: boolean; version: number }
export interface ImpuestoTotal { id: string; nombre: string; tasa: string; base: string; monto: string }
export interface Totales { moneda: string; neto: string; descuentos: string; impuestos: ImpuestoTotal[]; total: string }
export interface LineaCotizacion {
  productoId: string | null; descripcion: string; unidad: string | null; cantidad: string; precioUnitario: Dinero;
  origenPrecio: { nivel?: string; nombre?: string }; descuento: Descuento | null; impuesto: { id: string; nombre: string; tasa: string } | null;
  bruto: string; descuentoMonto: string; neto: string;
}
export interface VersionCotizacion {
  numero: number; estado: string; emitidaEn: string | null; huella: string | null;
  contenido: {
    cliente: { id: string; nombre: string }; lineas: LineaCotizacion[]; vigenciaHasta: string | null; terminos: string | null;
    plantilla: { titulo?: string; nota?: string; colorAcento?: string };
  };
  totales: Totales;
  costos?: { costoEstimado: string | null; margenEstimado: string | null; lineasSinCosto: number };
}
export interface Cotizacion {
  id: string; numero: number; clienteId: string; oportunidadId: string | null; moneda: string; estado: string; versionVigente: number;
  crearProyecto: boolean; version: number; vigente: VersionCotizacion;
  versiones?: { numero: number; estado: string; emitidaEn: string | null; total: Dinero }[];
  enlaces?: { id: string; version: number; expiraEn: string; revocadoEn: string | null; usos: number; activo: boolean }[];
  respuestas?: { id: string; version: number; decision: string; canal: string; nombre: string; comentario: string | null; registradaEn: string }[];
  venta?: { id: string; numero: number } | null;
}
export interface FilaCotizacion {
  id: string; numero: number; estado: string; moneda: string; versionVigente: number; cliente: { id: string; nombre: string };
  total: Dinero; vigenciaHasta: string | null;
}
export interface Venta {
  id: string; numero: number; cliente: { id: string; nombre: string | null }; cotizacionId: string | null; proyectoId: string | null;
  origen: string; descripcion: string; neto: Dinero; impuestos: Dinero; total: Dinero; costoEstimado: Dinero | null; fecha: string;
  vencimiento: string | null; estado: string; estadoPago: string; cobrado: Dinero; saldo: Dinero; vencida: boolean; version: number;
  facturaSolicitadaEn: string | null;
  cobros?: { id: string; monto: Dinero; fecha: string; medio: string; referencia: string | null; anuladoEn: string | null; motivoAnulacion: string | null }[];
  margen?: { estimado: Dinero | null; real: Dinero | null; costoReal?: Dinero; motivoReal: string | null };
}

/** Monto con su moneda, con separadores chilenos y los decimales que trae (sin pasar por float). */
export const monto = (d: Dinero | null | undefined) => (d ? `${d.moneda} ${separarMiles(d.monto)}` : "—");
export const fecha = (iso: string | null | undefined) => (iso ? iso.slice(0, 10).split("-").reverse().join("-") : "—");

export const ESTADO_COTIZACION: Record<string, string> = {
  borrador: "Borrador", emitida: "Enviada, esperando respuesta", aceptada: "Aceptada", rechazada: "Rechazada", anulada: "Anulada", reemplazada: "Reemplazada",
};
export const ESTADO_PAGO: Record<string, string> = { pendiente: "Pendiente de pago", parcial: "Pago parcial", pagada: "Pagada", anulada: "Anulada" };
export const ORIGEN_PRECIO: Record<string, string> = {
  manual: "Escrito a mano", pro: "Regla avanzada", cliente: "Condición del cliente", producto: "Ficha del producto", general: "Configuración general",
};

/** Hoy en la zona horaria del navegador, AAAA-MM-DD. */
export const hoy = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
