import { api, ErrorApi, type Plan } from "./api";
import { type Dinero, separarMiles } from "./catalogo";
import { useCarga } from "./useCarga";

/** Tipos y utilidades del módulo de finanzas (fase 5) tal como los entrega la API. */

export interface Categoria { id: string; tipo: "ingreso" | "gasto"; nombre: string; padreId: string | null; activa: boolean; version: number }
export interface Centro { id: string; nombre: string; activo: boolean; version: number }
export interface Cuenta {
  id: string; nombre: string; tipo: string; moneda: string; activa: boolean; version: number; saldoInicial: Dinero; fechaSaldoInicial: string; saldo: Dinero | null;
}
export interface Movimiento {
  id: string; cuentaId: string | null; cuenta: string | null; fecha: string; sentido: "ingreso" | "egreso"; monto: Dinero; categoriaId: string | null;
  categoria: string | null; descripcion: string; referencia: string | null; origen: string; ventaId: string | null; cuentaPorPagarId: string | null;
  transferenciaId: string | null; anuladoEn: string | null; motivoAnulacion: string | null; conciliado: Dinero;
}
export interface CuentaPorPagar {
  id: string; numero: number; proveedor: string; descripcion: string; categoria: { id: string; nombre: string }; centroCostoId: string | null;
  neto: Dinero; impuestos: Dinero; total: Dinero; fecha: string; vencimiento: string | null; referencia: string | null; estado: string;
  estadoPago: string; pagado: Dinero; saldo: Dinero; vencida: boolean; version: number;
  ordenCompra?: { id: string; numero: number } | null;
  pagos?: { id: string; monto: Dinero; fecha: string; medio: string; referencia: string | null; cuentaId: string | null; anuladoEn: string | null; motivoAnulacion: string | null }[];
}
export interface Conversion { monedaReporte: string; fecha: string; redondeo: string; tiposCambio: { moneda: string; tasa: string; fecha: string; fuente: string }[] }

export const ORIGEN_MOVIMIENTO: Record<string, string> = {
  manual: "Manual", cobro: "Cobro de venta", pago: "Pago a proveedor", extracto: "Desde el banco", transferencia: "Transferencia",
};
export const TIPO_CUENTA: Record<string, string> = { caja: "Caja", banco: "Banco", tarjeta: "Tarjeta", otra: "Otra" };

/** Monto con separadores chilenos; `moneda` se antepone si se indica. */
export const cifra = (monto: string | null | undefined, moneda?: string) =>
  monto === null || monto === undefined ? "—" : `${moneda ? `${moneda} ` : ""}${monto.startsWith("-") ? "−" : ""}${separarMiles(monto.replace(/^-/, ""))}`;

/** Primer y último día del mes de una fecha AAAA-MM-DD. */
export const mesDe = (iso: string) => {
  const [a, m] = iso.split("-").map(Number) as [number, number];
  const ultimo = new Date(Date.UTC(a, m, 0)).getUTCDate();
  return { desde: `${iso.slice(0, 7)}-01`, hasta: `${iso.slice(0, 7)}-${String(ultimo).padStart(2, "0")}` };
};

/** Maestros que usan casi todas las pantallas de finanzas. */
export function useMaestros(empresaId: string) {
  const categorias = useCarga(() => api<{ categorias: Categoria[] }>("GET", `/empresas/${empresaId}/finanzas/categorias`).then((r) => r.categorias), [empresaId]);
  const centros = useCarga(() => api<{ centros: Centro[] }>("GET", `/empresas/${empresaId}/finanzas/centros-costo`).then((r) => r.centros), [empresaId]);
  const cuentas = useCarga(() => api<{ cuentas: Cuenta[] }>("GET", `/empresas/${empresaId}/finanzas/cuentas`).then((r) => r.cuentas), [empresaId]);
  return { categorias, centros, cuentas };
}

/** Nombre de una categoría con su categoría padre, p. ej. «Gastos operativos › Arriendo». */
export const nombreCategoria = (cats: Categoria[] | null, id: string | null) => {
  const c = cats?.find((x) => x.id === id);
  if (!c) return "Sin categoría";
  const p = c.padreId ? cats?.find((x) => x.id === c.padreId) : null;
  return p ? `${p.nombre} › ${c.nombre}` : c.nombre;
};

/** Derechos del plan (el servidor los vuelve a verificar en cada llamada). */
export function useDerechos(empresaId: string) {
  const plan = useCarga(() => api<{ plan: Plan }>("GET", `/empresas/${empresaId}/plan`), [empresaId]);
  const p = plan.datos?.plan;
  return {
    editar: p?.estado === "activo" && p.entitlements.editar === true,
    importar: p?.entitlements["importar.masivo"] === true,
    exportar: p?.entitlements["exportar.general"] === true,
  };
}

/** Descarga un archivo de la API (Excel) con la sesión de la cookie. */
export async function descargar(ruta: string) {
  const r = await fetch(`/api/v1${ruta}`, { credentials: "same-origin" });
  if (!r.ok) {
    const d = (await r.json().catch(() => null)) as { error?: { codigo: string; mensaje: string } } | null;
    throw new ErrorApi(r.status, d?.error?.codigo ?? "error", d?.error?.mensaje ?? "No pudimos descargar el archivo.");
  }
  const nombre = /filename="([^"]+)"/.exec(r.headers.get("content-disposition") ?? "")?.[1] ?? "exportacion.xlsx";
  const url = URL.createObjectURL(await r.blob());
  const a = document.createElement("a");
  a.href = url;
  a.download = nombre;
  a.click();
  URL.revokeObjectURL(url);
}
