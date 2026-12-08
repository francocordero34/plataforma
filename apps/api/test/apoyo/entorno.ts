import { randomUUID } from "node:crypto";
import pg from "pg";
import type { FastifyInstance } from "fastify";
import { construirApp } from "../../src/app.js";
import { cargarConfig } from "../../src/config.js";

export const URL_BASE = process.env.DATABASE_URL;
export const hayBase = Boolean(URL_BASE);
/** Clave fija solo para pruebas (32 bytes en base64); nunca se usa fuera de la suite. */
export const CLAVE_CIFRADO_PRUEBAS = Buffer.alloc(32, 7).toString("base64");

export async function nuevaApp(extra: Record<string, string> = {}) {
  const pool = new pg.Pool({ connectionString: URL_BASE, max: 4 });
  const config = cargarConfig({
    NODE_ENV: "pruebas",
    LOG_LEVEL: "fatal",
    DATABASE_URL: URL_BASE,
    MFA_CLAVE_CIFRADO: CLAVE_CIFRADO_PRUEBAS,
    // Holgado para que las suites que registran varias personas no choquen con el límite; hay una prueba propia del límite.
    LIMITE_ACCESO_POR_MINUTO: "100",
    // Chromium para los PDF: en CI lo instala Playwright; en otros entornos se puede indicar uno ya instalado.
    ...(process.env.PDF_NAVEGADOR_RUTA ? { PDF_NAVEGADOR_RUTA: process.env.PDF_NAVEGADOR_RUTA } : {}),
    ...extra,
  });
  const app = await construirApp(config, { pool });
  return { app, pool, cerrar: async () => { await app.close(); await pool.end(); } };
}

/** Datos sintéticos: correos en el dominio reservado .test, nunca reales. */
export const emailSintetico = (prefijo = "u") => `${prefijo}-${randomUUID()}@ejemplo.test`;
export const CLAVE = "clave-sintetica-larga-123";

export interface Persona { email: string; cookie: string; id: string }

export async function registrar(app: FastifyInstance, prefijo = "u"): Promise<Persona> {
  const email = emailSintetico(prefijo);
  const res = await app.inject({ method: "POST", url: "/api/v1/registro", payload: { email, clave: CLAVE } });
  if (res.statusCode !== 201) throw new Error(`registro falló: ${res.statusCode} ${res.body}`);
  const c = res.cookies.find((x) => x.name === "sesion");
  return { email, cookie: `sesion=${c?.value}`, id: res.json().usuario.id };
}

export async function crearEmpresa(app: FastifyInstance, p: Persona, nombre = "Empresa sintética"): Promise<string> {
  const res = await app.inject({ method: "POST", url: "/api/v1/empresas", headers: { cookie: p.cookie }, payload: { nombre } });
  if (res.statusCode !== 201) throw new Error(`crear empresa falló: ${res.statusCode} ${res.body}`);
  return res.json().empresa.id;
}
