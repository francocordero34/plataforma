/** Tipos del catálogo tal como los entrega la API (fase 2a). */
export type TipoCampo = "texto" | "numero" | "dinero" | "fecha" | "booleano" | "opcion" | "referencia";
export interface DefinicionCampo {
  clave: string;
  nombre: string;
  tipo: TipoCampo;
  obligatorio: boolean;
  opciones?: string[];
  monedas?: string[];
  destino?: string;
  maxLongitud?: number;
}
export interface TipoVigente { id: string; clave: string; nombre: string; version: number; campos: DefinicionCampo[] }
export interface Objeto { id: string; tipo: string; version: number; atributos: Record<string, unknown> }
export interface Dinero { monto: string; moneda: string }

/** Muestra un valor según su tipo, sin convertir montos a número de punto flotante. */
export function formatear(valor: unknown, campo: Pick<DefinicionCampo, "tipo">): string {
  if (valor === null || valor === undefined || valor === "") return "—";
  switch (campo.tipo) {
    case "booleano": return valor ? "Sí" : "No";
    case "fecha": {
      const [a, m, d] = String(valor).split("-");
      return `${d}-${m}-${a}`;
    }
    case "dinero": {
      const v = valor as Dinero;
      return `${v.moneda} ${separarMiles(v.monto)}`;
    }
    case "numero": return separarMiles(String(valor));
    case "referencia": return "Registro vinculado";
    default: return String(valor);
  }
}

/** Separa miles con punto y decimales con coma (es-CL) operando sobre el texto decimal. */
export function separarMiles(decimal: string): string {
  const negativo = decimal.startsWith("-");
  const [entero = "0", fraccion] = decimal.replace("-", "").split(".");
  const conPuntos = entero.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${negativo ? "-" : ""}${conPuntos}${fraccion ? `,${fraccion}` : ""}`;
}

/** Clave técnica a partir de un nombre: «Fecha de entrega» → «fecha_de_entrega». */
export function claveDesde(nombre: string): string {
  const base = nombre.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  const conLetra = /^[a-z]/.test(base) ? base : `c_${base}`;
  return conLetra.slice(0, 40) || "campo";
}
