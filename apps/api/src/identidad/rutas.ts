import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Config } from "../config.js";
import { type Pool, enTransaccion } from "../plataforma/db.js";
import { auditar } from "../plataforma/auditoria.js";
import type { Cifrador } from "../plataforma/cifrado.js";
import { ErrorApp } from "../plataforma/errores.js";
import { hashDeToken, hashearClave, normalizarEmail, nuevoToken, verificarClave } from "./credenciales.js";
import { verificarSegundoFactor } from "./mfa.js";
import { COOKIE_SESION, crearSesion, exigirActor, fijarCookie, revocarSesion, revocarTodas } from "./sesiones.js";

const cuerpoRegistro = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
  clave: z.string().min(12, "La clave debe tener al menos 12 caracteres.").max(256),
  nombre: z.string().trim().min(1).max(120).optional(),
});

const cuerpoSesion = z.object({ email: z.string().max(254), clave: z.string().max(256) });
const cuerpoDesafio = z.object({ desafio: z.string().min(10).max(100), codigo: z.string().trim().min(6).max(32) });
const DESAFIO_MINUTOS = 5;
const DESAFIO_INTENTOS = 5;

export function rutasIdentidad(app: FastifyInstance, pool: Pool, config: Config, cifrador: Cifrador | undefined) {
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
      const nuevo = r.rows[0];
      if (nuevo) {
        await auditar(c, { accion: "usuario.registrado", objetivo: `usuario:${nuevo.id}`, actorId: nuevo.id, correlacion: req.id });
      }
      return nuevo;
    });
    if (!usuario) throw new ErrorApp(409, "email_en_uso", "Ya existe una cuenta con ese correo.");
    const token = await crearSesion(pool, usuario.id, config.SESION_DURACION_HORAS);
    fijarCookie(reply, token, segura, config.SESION_DURACION_HORAS);
    return reply.code(201).send({ usuario: { id: usuario.id, email, nombre: datos.nombre ?? null } });
  });

  app.post("/api/v1/sesion", { config: limiteAcceso }, async (req, reply) => {
    const datos = cuerpoSesion.parse(req.body);
    const fila = await enTransaccion(pool, {}, async (c) => {
      const r = await c.query<{ id: string; hash_clave: string; estado: string; mfa_activo: boolean }>(
        "SELECT id, hash_clave, estado, mfa_activo FROM app.usuario WHERE email = $1",
        [normalizarEmail(datos.email)],
      );
      return r.rows[0];
    });
    const ok = await verificarClave(fila?.hash_clave, datos.clave);
    if (!fila || !ok || fila.estado !== "activo") {
      if (fila) {
        await enTransaccion(pool, {}, (c) =>
          auditar(c, { accion: "sesion.fallida", objetivo: `usuario:${fila.id}`, actorId: fila.id, correlacion: req.id }),
        );
      }
      throw new ErrorApp(401, "credenciales_invalidas", "Correo o clave incorrectos.");
    }

    // Con MFA activo, la clave correcta solo entrega un desafío de vida corta (SEC.R02).
    if (fila.mfa_activo) {
      const { token, hashToken } = nuevoToken();
      await enTransaccion(pool, { actorId: fila.id }, (c) =>
        c.query(
          "INSERT INTO app.desafio_mfa (usuario_id, hash_token, expira_en) VALUES ($1, $2, now() + make_interval(mins => $3))",
          [fila.id, hashToken, DESAFIO_MINUTOS],
        ),
      );
      return reply.code(200).send({ mfaRequerido: true, desafio: token });
    }

    await enTransaccion(pool, {}, (c) =>
      auditar(c, { accion: "sesion.iniciada", objetivo: `usuario:${fila.id}`, actorId: fila.id, correlacion: req.id }),
    );
    const token = await crearSesion(pool, fila.id, config.SESION_DURACION_HORAS);
    fijarCookie(reply, token, segura, config.SESION_DURACION_HORAS);
    return reply.code(201).send({ ok: true });
  });

  // Segundo paso del inicio de sesión: código TOTP o código de recuperación.
  app.post("/api/v1/sesion/mfa", { config: limiteAcceso }, async (req, reply) => {
    if (!cifrador) throw new ErrorApp(503, "mfa_no_configurado", "La verificación en dos pasos no está disponible en este entorno.");
    const datos = cuerpoDesafio.parse(req.body);
    const usuarioId = await enTransaccion(pool, {}, async (c) => {
      const d = await c.query<{ id: string; usuario_id: string }>(
        `UPDATE app.desafio_mfa SET intentos = intentos + 1
          WHERE hash_token = $1 AND usado_en IS NULL AND expira_en > now() AND intentos < $2
          RETURNING id, usuario_id`,
        [hashDeToken(datos.desafio), DESAFIO_INTENTOS],
      );
      return d.rows[0];
    });
    if (!usuarioId) throw new ErrorApp(401, "desafio_invalido", "La verificación expiró. Vuelve a ingresar tu clave.");

    const via = await enTransaccion(pool, { actorId: usuarioId.usuario_id }, async (c) => {
      const v = await verificarSegundoFactor(c, cifrador, usuarioId.usuario_id, datos.codigo);
      if (v) {
        await c.query("UPDATE app.desafio_mfa SET usado_en = now() WHERE id = $1", [usuarioId.id]);
        await auditar(c, { accion: "sesion.iniciada", objetivo: `usuario:${usuarioId.usuario_id}`, cambios: { mfa: v }, correlacion: req.id });
      } else {
        await auditar(c, { accion: "sesion.mfa_fallida", objetivo: `usuario:${usuarioId.usuario_id}`, correlacion: req.id });
      }
      return v;
    });
    if (!via) throw new ErrorApp(401, "codigo_invalido", "El código no es válido.");

    const token = await crearSesion(pool, usuarioId.usuario_id, config.SESION_DURACION_HORAS);
    fijarCookie(reply, token, segura, config.SESION_DURACION_HORAS);
    return reply.code(201).send({ ok: true, ...(via === "recuperacion" ? { aviso: "Usaste un código de recuperación; ya no sirve de nuevo." } : {}) });
  });

  app.delete("/api/v1/sesion", async (req, reply) => {
    const actor = exigirActor(req);
    await revocarSesion(pool, actor);
    await enTransaccion(pool, { actorId: actor.usuarioId }, (c) =>
      auditar(c, { accion: "sesion.cerrada", objetivo: `sesion:${actor.sesionId}`, correlacion: req.id }),
    );
    reply.clearCookie(COOKIE_SESION, { path: "/" });
    return reply.code(204).send();
  });

  // Cierra todas las sesiones del usuario (por ejemplo, si perdió un equipo).
  app.delete("/api/v1/sesiones", async (req, reply) => {
    const actor = exigirActor(req);
    const cerradas = await revocarTodas(pool, actor.usuarioId);
    await enTransaccion(pool, { actorId: actor.usuarioId }, (c) =>
      auditar(c, { accion: "sesion.cerradas_todas", objetivo: `usuario:${actor.usuarioId}`, cambios: { cerradas }, correlacion: req.id }),
    );
    reply.clearCookie(COOKIE_SESION, { path: "/" });
    return reply.send({ cerradas });
  });

  app.get("/api/v1/yo", async (req) => {
    const actor = exigirActor(req);
    return enTransaccion(pool, { actorId: actor.usuarioId }, async (c) => {
      const u = await c.query(
        `SELECT id, email, nombre, mfa_activo AS "mfaActivo" FROM app.usuario WHERE id = $1`,
        [actor.usuarioId],
      );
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
