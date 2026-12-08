import cookie from "@fastify/cookie";
import rateLimit from "@fastify/rate-limit";
import Fastify, { type FastifyInstance } from "fastify";
import { ZodError } from "zod";
import type { Config } from "./config.js";
import { rutasAutomatizaciones } from "./automatizaciones/rutas.js";
import { rutasCatalogo } from "./catalogo/rutas.js";
import { rutasComercial } from "./comercial/rutas.js";
import { rutasFinanzas } from "./finanzas/rutas.js";
import { rutasIa } from "./ia/rutas.js";
import { rutasEmpresas } from "./empresas/rutas.js";
import { rutasProcesos } from "./procesos/rutas.js";
import { rutasRecursos } from "./recursos/rutas.js";
import { rutasResolucion } from "./resolucion/rutas.js";
import { rutasVistas } from "./vistas/rutas.js";
import { rutasMfa } from "./identidad/mfa.js";
import { rutasIdentidad } from "./identidad/rutas.js";
import { COOKIE_SESION, resolverActor } from "./identidad/sesiones.js";
import { Cifrador } from "./plataforma/cifrado.js";
import type { Pool } from "./plataforma/db.js";
import { instalarTelemetria } from "./plataforma/telemetria.js";
import { ErrorApp } from "./plataforma/errores.js";

export interface Dependencias {
  /** Comprueba la base de datos; undefined si no hay base configurada. */
  verificarBase?: () => Promise<void>;
  /** Base de datos. Sin ella solo existe la ruta de salud. */
  pool?: Pool;
}

export async function construirApp(config: Config, deps: Dependencias = {}): Promise<FastifyInstance> {
  const app = Fastify({
    logger: {
      level: config.LOG_LEVEL,
      // Nunca registrar credenciales ni cookies (SEC.R09).
      redact: ["req.headers.authorization", "req.headers.cookie", "*.clave", "*.password"],
    },
    bodyLimit: 1_048_576,
  });

  // Inventario de rutas para la suite de acceso cruzado (SEC-01).
  const rutas: { metodo: string; url: string }[] = [];
  app.addHook("onRoute", (r) => {
    for (const metodo of [r.method].flat()) if (metodo !== "HEAD") rutas.push({ metodo, url: r.url });
  });
  app.decorate("rutasRegistradas", rutas);

  await app.register(cookie);
  await app.register(rateLimit, { global: false });

  app.setErrorHandler((error, req, reply) => {
    if (error instanceof ErrorApp) {
      return reply.code(error.estadoHttp).send({ error: { codigo: error.codigo, mensaje: error.message } });
    }
    if (error instanceof ZodError) {
      const mensaje = error.issues.map((i) => `${i.path.join(".") || "cuerpo"}: ${i.message}`).join("; ");
      return reply.code(400).send({ error: { codigo: "datos_invalidos", mensaje } });
    }
    const estado = (error as { statusCode?: number }).statusCode;
    if (estado === 429) {
      return reply.code(429).send({ error: { codigo: "demasiados_intentos", mensaje: "Demasiados intentos. Espera un minuto e intenta de nuevo." } });
    }
    if (estado && estado < 500) {
      return reply.code(estado).send({ error: { codigo: "solicitud_invalida", mensaje: "Solicitud inválida." } });
    }
    req.log.error({ err: error }, "error no controlado");
    return reply.code(500).send({ error: { codigo: "error_interno", mensaje: "Ocurrió un error. Intenta de nuevo." } });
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

  const pool = deps.pool;
  if (pool) {
    instalarTelemetria(app, pool, config.TELEMETRIA_CLAVE_SEUDONIMO);
    app.addHook("onRequest", async (req) => {
      req.actor = await resolverActor(pool, req.cookies[COOKIE_SESION]);
    });
    const cifrador = config.MFA_CLAVE_CIFRADO ? new Cifrador(config.MFA_CLAVE_CIFRADO) : undefined;
    rutasIdentidad(app, pool, config, cifrador);
    rutasMfa(app, pool, config, cifrador);
    rutasEmpresas(app, pool);
    rutasCatalogo(app, pool);
    rutasVistas(app, pool);
    rutasProcesos(app, pool);
    rutasResolucion(app, pool);
    rutasRecursos(app, pool);
    rutasAutomatizaciones(app, pool);
    rutasIa(app, pool, config);
    rutasComercial(app, pool, config);
    rutasFinanzas(app, pool, config);
  }

  return app;
}

declare module "fastify" {
  interface FastifyInstance {
    rutasRegistradas: { metodo: string; url: string }[];
  }
}
