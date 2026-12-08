import { createHash } from "node:crypto";
import type { FastifyRequest } from "fastify";
import type { Cliente } from "./db.js";
import { ErrorApp } from "./errores.js";

export interface Respuesta<T> {
  estado: number;
  cuerpo: T;
  repetida: boolean;
}

/**
 * Si la petición trae `Idempotency-Key`, ejecuta `fn` una sola vez por clave, actor y empresa, y ante
 * un reintento devuelve la misma respuesta sin repetir el efecto (CORE-06). Corre dentro de la
 * transacción del cambio, así que respuesta guardada y efecto se confirman juntos.
 */
export async function conIdempotencia<T>(
  c: Cliente,
  req: FastifyRequest,
  actorId: string,
  estadoExito: number,
  fn: () => Promise<T>,
): Promise<Respuesta<T>> {
  const clave = req.headers["idempotency-key"];
  if (typeof clave !== "string") return { estado: estadoExito, cuerpo: await fn(), repetida: false };
  if (clave.length < 8 || clave.length > 200) {
    throw new ErrorApp(400, "clave_idempotencia_invalida", "La clave de idempotencia debe tener entre 8 y 200 caracteres.");
  }
  const ruta = `${req.method} ${req.routeOptions.url ?? req.url}`;
  const huella = createHash("sha256").update(`${req.method} ${req.url}\n${JSON.stringify(req.body ?? null)}`).digest("hex");
  await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`idem:${actorId}:${clave}`]);
  const previa = await c.query<{ huella: string; estado_http: number; respuesta: T }>(
    "SELECT huella, estado_http, respuesta FROM app.clave_idempotencia WHERE actor_id = $1 AND clave = $2",
    [actorId, clave],
  );
  const p = previa.rows[0];
  if (p) {
    if (p.huella !== huella) {
      throw new ErrorApp(422, "clave_idempotencia_reutilizada", "Esa clave de idempotencia ya se usó con otra solicitud.");
    }
    return { estado: p.estado_http, cuerpo: p.respuesta, repetida: true };
  }
  const cuerpo = await fn();
  await c.query(
    `INSERT INTO app.clave_idempotencia (tenant_id, actor_id, clave, ruta, huella, estado_http, respuesta)
     VALUES (app.tenant_actual(), $1, $2, $3, $4, $5, $6)`,
    [actorId, clave, ruta, huella, estadoExito, JSON.stringify(cuerpo)],
  );
  return { estado: estadoExito, cuerpo, repetida: false };
}
