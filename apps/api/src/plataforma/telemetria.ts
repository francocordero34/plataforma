import { createHmac, randomBytes } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { type Pool, enTransaccion } from "./db.js";

/**
 * Telemetría de uso (OPS.R10): módulo, ruta como plantilla (nunca la URL real con IDs),
 * resultado, duración y correlación, con identificadores seudonimizados por HMAC.
 * Nunca guarda cuerpos, parámetros, texto libre ni credenciales.
 */
export function instalarTelemetria(app: FastifyInstance, pool: Pool, claveSeudonimo: string | undefined) {
  // Sin clave configurada (solo fuera de producción) se usa una aleatoria por proceso.
  const clave = claveSeudonimo ? Buffer.from(claveSeudonimo, "base64") : randomBytes(32);
  const seudonimo = (id: string | undefined) =>
    id ? createHmac("sha256", clave).update(id).digest("base64url").slice(0, 22) : null;

  app.addHook("onResponse", async (req, reply) => {
    const plantilla = req.routeOptions.url;
    if (!plantilla || plantilla === "/api/v1/salud") return;
    const modulo = plantilla.split("/")[3] ?? "otro";
    const empresaId = (req.params as Record<string, string> | undefined)?.empresaId;
    const codigo = reply.statusCode;
    const resultado =
      codigo >= 500 ? "error" : codigo === 401 || codigo === 403 || codigo === 404 ? "denegado" : codigo >= 400 ? "error_cliente" : "ok";
    enTransaccion(pool, {}, (c) =>
      c.query(
        `INSERT INTO app.telemetria_evento (tenant_seudonimo, usuario_seudonimo, modulo, evento, resultado, duracion_ms, correlacion)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [seudonimo(empresaId), seudonimo(req.actor?.usuarioId), modulo, `${req.method} ${plantilla}`, resultado,
         Math.round(reply.elapsedTime), req.id],
      ),
    ).catch((err) => req.log.warn({ err }, "no se pudo registrar telemetría"));
  });

  return { seudonimo };
}
