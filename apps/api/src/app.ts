import Fastify, { type FastifyInstance } from "fastify";
import type { Config } from "./config.js";

export interface Dependencias {
  /** Comprueba la base de datos; undefined si no hay base configurada. */
  verificarBase?: () => Promise<void>;
}

/** Construye la aplicación HTTP. Las rutas de negocio se agregan por módulo en fases siguientes. */
export function construirApp(config: Config, deps: Dependencias = {}): FastifyInstance {
  const app = Fastify({
    logger: {
      level: config.LOG_LEVEL,
      // Nunca registrar credenciales ni cookies (SEC.R09).
      redact: ["req.headers.authorization", "req.headers.cookie", "*.clave", "*.password"],
    },
    bodyLimit: 1_048_576,
  });

  app.get("/api/v1/salud", async (_req, reply) => {
    let base: "ok" | "sin_configurar" | "error" = "sin_configurar";
    if (deps.verificarBase) {
      try {
        await deps.verificarBase();
        base = "ok";
      } catch {
        base = "error";
      }
    }
    const estado = base === "error" ? "degradado" : "ok";
    return reply.code(base === "error" ? 503 : 200).send({ estado, base, entorno: config.NODE_ENV });
  });

  return app;
}
