import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Config } from "../config.js";
import { type Pool, enTransaccion } from "../plataforma/db.js";
import { ErrorApp } from "../plataforma/errores.js";
import { hashearClave, normalizarEmail, verificarClave } from "./credenciales.js";
import { COOKIE_SESION, crearSesion, exigirActor, fijarCookie, revocarSesion, revocarTodas } from "./sesiones.js";

const cuerpoRegistro = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
  clave: z.string().min(12, "La clave debe tener al menos 12 caracteres.").max(256),
  nombre: z.string().trim().min(1).max(120).optional(),
});

const cuerpoSesion = z.object({ email: z.string().max(254), clave: z.string().max(256) });

export function rutasIdentidad(app: FastifyInstance, pool: Pool, config: Config) {
  const limiteAcceso = { rateLimit: { max: config.LIMITE_ACCESO_POR_MINUTO, timeWindow: "1 minute" } };
  const segura = config.NODE_ENV === "produccion";

  // Registro sin RUT ni medio de pago (CORE.R01).
  app.post("/api/v1/registro", { config: limiteAcceso }, async (req, reply) => {
    const datos = cuerpoRegistro.parse(req.body);
    const email = normalizarEmail(datos.email);
    const hashClave = await hashearClave(datos.clave);
    const usuario = await enTransaccion(pool, {}, async (c) => {
      const r = await c.query<{ id: string }>(
        `INSERT INTO app.usuario (email, nombre, hash_clave) VALUES ($1, $2, $3)
         ON CONFLICT (email) DO NOTHING RETURNING id`,
        [email, datos.nombre ?? null, hashClave],
      );
      return r.rows[0];
    });
    if (!usuario) throw new ErrorApp(409, "email_en_uso", "Ya existe una cuenta con ese correo.");
    const token = await crearSesion(pool, usuario.id, config.SESION_DURACION_HORAS);
    fijarCookie(reply, token, segura, config.SESION_DURACION_HORAS);
    return reply.code(201).send({ usuario: { id: usuario.id, email, nombre: datos.nombre ?? null } });
  });

  app.post("/api/v1/sesion", { config: limiteAcceso }, async (req, reply) => {
    const datos = cuerpoSesion.parse(req.body);
    const fila = await enTransaccion(pool, {}, async (c) => {
      const r = await c.query<{ id: string; hash_clave: string; estado: string }>(
        "SELECT id, hash_clave, estado FROM app.usuario WHERE email = $1",
        [normalizarEmail(datos.email)],
      );
      return r.rows[0];
    });
    const ok = await verificarClave(fila?.hash_clave, datos.clave);
    if (!fila || !ok || fila.estado !== "activo") {
      throw new ErrorApp(401, "credenciales_invalidas", "Correo o clave incorrectos.");
    }
    const token = await crearSesion(pool, fila.id, config.SESION_DURACION_HORAS);
    fijarCookie(reply, token, segura, config.SESION_DURACION_HORAS);
    return reply.code(201).send({ ok: true });
  });

  app.delete("/api/v1/sesion", async (req, reply) => {
    await revocarSesion(pool, exigirActor(req));
    reply.clearCookie(COOKIE_SESION, { path: "/" });
    return reply.code(204).send();
  });

  // Cierra todas las sesiones del usuario (por ejemplo, si perdió un equipo).
  app.delete("/api/v1/sesiones", async (req, reply) => {
    const actor = exigirActor(req);
    const cerradas = await revocarTodas(pool, actor.usuarioId);
    reply.clearCookie(COOKIE_SESION, { path: "/" });
    return reply.send({ cerradas });
  });

  app.get("/api/v1/yo", async (req) => {
    const actor = exigirActor(req);
    return enTransaccion(pool, { actorId: actor.usuarioId }, async (c) => {
      const u = await c.query("SELECT id, email, nombre FROM app.usuario WHERE id = $1", [actor.usuarioId]);
      const m = await c.query(
        `SELECT t.id AS "empresaId", t.nombre, m.rol
           FROM app.membresia m JOIN app.tenant t ON t.id = m.tenant_id
          WHERE m.usuario_id = $1 AND m.estado = 'activa'
          ORDER BY t.nombre`,
        [actor.usuarioId],
      );
      return { usuario: u.rows[0], empresas: m.rows };
    });
  });
}
