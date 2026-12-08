/** Cliente mínimo de la API versionada (CORE.R28). La sesión viaja en una cookie HttpOnly. */

export class ErrorApi extends Error {
  constructor(readonly estado: number, readonly codigo: string, mensaje: string) {
    super(mensaje);
  }
}

const SIN_CONEXION = "No pudimos conectar con el servidor. Revisa tu conexión e inténtalo de nuevo.";

export async function api<T>(metodo: string, ruta: string, cuerpo?: unknown, cabeceras: Record<string, string> = {}): Promise<T> {
  let r: Response;
  try {
    r = await fetch(`/api/v1${ruta}`, {
      method: metodo,
      credentials: "same-origin",
      headers: { ...(cuerpo !== undefined ? { "content-type": "application/json" } : {}), ...cabeceras },
      ...(cuerpo !== undefined ? { body: JSON.stringify(cuerpo) } : {}),
    });
  } catch {
    throw new ErrorApi(0, "sin_conexion", SIN_CONEXION);
  }
  if (r.status === 204) return undefined as T;
  const datos = (await r.json().catch(() => null)) as { error?: { codigo: string; mensaje: string } } | null;
  if (!r.ok) {
    throw new ErrorApi(r.status, datos?.error?.codigo ?? "error", datos?.error?.mensaje ?? "Algo salió mal. Inténtalo de nuevo.");
  }
  return datos as T;
}

export const mensajeDe = (e: unknown) => (e instanceof ErrorApi ? e.message : "Algo salió mal. Inténtalo de nuevo.");

export interface Usuario { id: string; email: string; nombre: string | null; mfaActivo: boolean }
export interface EmpresaResumen { empresaId: string; nombre: string; rol: "admin" | "operativo" | "consultor" }
export interface Yo { usuario: Usuario; empresas: EmpresaResumen[] }
export interface Plan {
  plan: { clave: string; etiqueta: string; version: number };
  tipo: "free" | "pagado";
  estado: "activo" | "consulta";
  fechaInicio: string;
  fechaFin: string | null;
  entitlements: Record<string, boolean>;
}
