import type { FastifyReply, FastifyRequest } from "fastify";
import { type Pool, enTransaccion } from "../plataforma/db.js";
import { noAutenticado } from "../plataforma/errores.js";
import { hashDeToken, nuevoToken } from "./credenciales.js";

export const COOKIE_SESION = "sesion";

export interface Actor {
  usuarioId: string;
  sesionId: string;
}

/** Crea una sesión revocable y devuelve el token que va en la cookie. */
export async function crearSesion(pool: Pool, usuarioId: string, duracionHoras: number): Promise<string> {
  const { token, hashToken } = nuevoToken();
  await enTransaccion(pool, { actorId: usuarioId }, (c) =>
    c.query(
      "INSERT INTO app.sesion (usuario_id, hash_token, expira_en) VALUES ($1, $2, now() + make_interval(hours => $3))",
      [usuarioId, hashToken, duracionHoras],
    ),
  );
  return token;
}

/**
 * Resuelve el actor desde la cookie consultando la base en cada petición, para que una
 * revocación tenga efecto inmediato (SEC.R01, SEC-02).
 */
export async function resolverActor(pool: Pool, token: string | undefined): Promise<Actor | undefined> {
  if (!token) return undefined;
  const filas = await enTransaccion(pool, {}, (c) =>
    c.query<{ id: string; usuario_id: string }>(
      `UPDATE app.sesion s SET ultimo_uso_en = now()
         FROM app.usuario u
        WHERE s.hash_token = $1 AND s.revocada_en IS NULL AND s.expira_en > now()
          AND u.id = s.usuario_id AND u.estado = 'activo'
        RETURNING s.id, s.usuario_id`,
      [hashDeToken(token)],
    ),
  );
  const fila = filas.rows[0];
  return fila ? { usuarioId: fila.usuario_id, sesionId: fila.id } : undefined;
}

export async function revocarSesion(pool: Pool, actor: Actor): Promise<void> {
  await enTransaccion(pool, { actorId: actor.usuarioId }, (c) =>
    c.query("UPDATE app.sesion SET revocada_en = now() WHERE id = $1 AND revocada_en IS NULL", [actor.sesionId]),
  );
}

export async function revocarTodas(pool: Pool, usuarioId: string): Promise<number> {
  const r = await enTransaccion(pool, { actorId: usuarioId }, (c) =>
    c.query("UPDATE app.sesion SET revocada_en = now() WHERE usuario_id = $1 AND revocada_en IS NULL", [usuarioId]),
  );
  return r.rowCount ?? 0;
}

export function exigirActor(req: FastifyRequest): Actor {
  if (!req.actor) throw noAutenticado();
  return req.actor;
}

export function fijarCookie(reply: FastifyReply, token: string, segura: boolean, duracionHoras: number) {
  reply.setCookie(COOKIE_SESION, token, {
    httpOnly: true,
    secure: segura,
    sameSite: "lax",
    path: "/",
    maxAge: duracionHoras * 3600,
  });
}

declare module "fastify" {
  interface FastifyRequest {
    actor?: Actor | undefined;
  }
}
