import { z } from "zod";
import { RE_DECIMAL, fechaValida } from "../catalogo/campos.js";
import type { Cliente } from "../plataforma/db.js";
import { D, decimalesMoneda } from "../plataforma/dinero.js";

export const P = "/api/v1/empresas/:empresaId";

export const moneda = z.string().regex(/^[A-Z]{3}$/, "Moneda ISO de tres letras.").refine((m) => { try { decimalesMoneda(m); return true; } catch { return false; } }, "Moneda desconocida.");
export const decimal = z.string().regex(RE_DECIMAL, "Número decimal inválido.");
export const noNegativo = decimal.refine((s) => !new D(s).isNegative(), "No puede ser negativo.");
export const positivo = decimal.refine((s) => new D(s).gt(0), "Debe ser mayor que cero.");
export const dinero = z.object({ monto: noNegativo, moneda });
export const fecha = z.string().refine(fechaValida, "Fecha inválida (AAAA-MM-DD).");

/** Número correlativo por empresa y tipo de documento, dentro de la transacción del documento. */
export async function siguienteNumero(c: Cliente, clave: "cotizacion" | "venta" | "cuenta_por_pagar" | "orden_compra"): Promise<number> {
  const r = await c.query<{ ultimo: number }>(
    `INSERT INTO app.correlativo (tenant_id, clave, ultimo) VALUES (app.tenant_actual(), $1, 1)
     ON CONFLICT (tenant_id, clave) DO UPDATE SET ultimo = app.correlativo.ultimo + 1 RETURNING ultimo`,
    [clave],
  );
  return r.rows[0]!.ultimo;
}

/** Texto de un atributo de objeto, o null. */
export const texto = (a: Record<string, unknown>, k: string): string | null => (typeof a[k] === "string" && a[k] !== "" ? (a[k] as string) : null);
