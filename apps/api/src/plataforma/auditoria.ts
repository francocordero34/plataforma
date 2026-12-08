import type { Cliente } from "./db.js";

export interface EventoAuditoria {
  accion: string;
  objetivo?: string;
  /** Solo identificadores y cambios de estado; nunca claves, secretos ni contenido privado (SEC.R09). */
  cambios?: Record<string, unknown>;
  correlacion?: string;
  /** Para operaciones que empiezan anónimas (registro, inicio de sesión). */
  actorId?: string;
}

/**
 * Registra un evento en la auditoría append-only, dentro de la misma transacción que el cambio
 * (si el cambio se revierte, el evento también). La empresa la toma del contexto de la transacción.
 */
export async function auditar(c: Cliente, e: EventoAuditoria): Promise<void> {
  if (e.actorId) await c.query("SELECT set_config('app.actor_id', $1, true)", [e.actorId]);
  await c.query("SELECT app.auditar($1, $2, $3, $4)", [
    e.accion,
    e.objetivo ?? null,
    JSON.stringify(e.cambios ?? {}),
    e.correlacion ?? null,
  ]);
}
