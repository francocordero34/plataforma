import type { Dinero } from "./catalogo";
import type { Descuento, Totales } from "./comercial";

/** Tipos de las órdenes de compra tal como los entrega la API. */

export interface DatosProveedor {
  nombre: string; identificacion?: string | null; giro?: string | null; direccion?: string | null;
  contacto?: string | null; correo?: string | null; telefono?: string | null;
}
export interface LineaOrden {
  productoId: string | null; descripcion: string; unidad: string | null; cantidad: string; precioUnitario: Dinero;
  origenPrecio: "manual" | "costo_producto"; descuento: Descuento | null; impuesto: { id: string; nombre: string; tasa: string } | null;
  bruto: string; descuentoMonto: string; neto: string;
}
export interface OrdenCompra {
  id: string; numero: number; proveedorId: string; moneda: string; estado: string; huella: string | null; emitidaEn: string | null;
  recibidaEn: string | null; origenId: string | null; version: number; totales: Totales;
  contenido: {
    proveedor: DatosProveedor & { id: string }; lineas: LineaOrden[]; entrega: { fecha: string | null; lugar: string | null };
    condicionesPago: string | null; referencia: string | null; notas: string | null; plantilla: { titulo?: string; colorAcento?: string };
  };
  enlaces?: { id: string; expiraEn: string; revocadoEn: string | null; usos: number; activo: boolean }[];
  respuesta?: { id: string; decision: string; canal: string; nombre: string; comentario: string | null; registradaEn: string } | null;
  cuentaPorPagar?: { id: string; numero: number } | null;
  copias?: { id: string; numero: number }[];
  origen?: { id: string; numero: number } | null;
}
export interface FilaOrden {
  id: string; numero: number; estado: string; moneda: string; proveedor: { id: string; nombre: string }; total: Dinero;
  fechaEntrega: string | null; cuentaPorPagarId: string | null;
}

export const ESTADO_ORDEN: Record<string, string> = {
  borrador: "Borrador", emitida: "Enviada, esperando al proveedor", confirmada: "Confirmada por el proveedor",
  rechazada: "Rechazada por el proveedor", recibida: "Recibida", anulada: "Anulada",
};
