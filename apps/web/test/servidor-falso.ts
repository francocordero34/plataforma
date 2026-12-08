import { vi } from "vitest";

type Respuesta = { estado?: number; cuerpo?: unknown } | ((cuerpo: unknown) => { estado?: number; cuerpo?: unknown });

/** Sustituye fetch por respuestas fijas, con datos sintéticos, y registra las llamadas. */
export function servidorFalso(rutas: Record<string, Respuesta>) {
  const llamadas: { metodo: string; ruta: string; cuerpo: unknown; cabeceras: Record<string, string> }[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    const metodo = init.method ?? "GET";
    const ruta = url.replace(/^\/api\/v1/, "");
    const cuerpo = init.body ? JSON.parse(String(init.body)) : undefined;
    llamadas.push({ metodo, ruta, cuerpo, cabeceras: (init.headers ?? {}) as Record<string, string> });
    const r = rutas[`${metodo} ${ruta}`] ?? rutas[`${metodo} ${ruta.split("?")[0]}`];
    const res = typeof r === "function" ? r(cuerpo) : r ?? { estado: 404, cuerpo: { error: { codigo: "no_encontrado", mensaje: "No encontramos lo que buscas." } } };
    const estado = res.estado ?? 200;
    return new Response(estado === 204 ? null : JSON.stringify(res.cuerpo ?? {}), { status: estado, headers: { "content-type": "application/json" } });
  });
  return llamadas;
}

export const EMPRESA = "11111111-1111-4111-8111-111111111111";
export const YO = {
  usuario: { id: "u1", email: "ana@ejemplo.test", nombre: "Ana", mfaActivo: false },
  empresas: [{ empresaId: EMPRESA, nombre: "Ferretería Sintética", rol: "admin" }],
};
export const PLAN = {
  plan: { plan: { clave: "free", etiqueta: "FREE", version: 1 }, tipo: "free", estado: "activo", fechaInicio: "2026-12-08", fechaFin: "2027-06-08", entitlements: { editar: true } },
};
