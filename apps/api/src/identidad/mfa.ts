import type { FastifyInstance } from "fastify";
import { createHash, randomBytes } from "node:crypto";
import { generateSecret, generateURI, verify } from "otplib";
import { z } from "zod";
import type { Config } from "../config.js";
import { auditar } from "../plataforma/auditoria.js";
import { Cifrador } from "../plataforma/cifrado.js";
import { type Cliente, type Pool, enTransaccion } from "../plataforma/db.js";
import { ErrorApp } from "../plataforma/errores.js";
import { exigirActor } from "./sesiones.js";

const CODIGOS_RECUPERACION = 10;
const cuerpoCodigo = z.object({ codigo: z.string().trim().min(6).max(32) });

const noConfigurado = () =>
  new ErrorApp(503, "mfa_no_configurado", "La verificación en dos pasos no está disponible en este entorno.");

export const hashCodigo = (codigo: string) =>
  createHash("sha256").update(codigo.replace(/[^a-z0-9]/gi, "").toLowerCase()).digest();

function nuevoCodigoRecuperacion(): string {
  const s = randomBytes(10).toString("hex"); // 80 bits
  return `${s.slice(0, 5)}-${s.slice(5, 10)}-${s.slice(10, 15)}-${s.slice(15, 20)}`;
}

/**
 * Verifica un código TOTP con protección contra reutilización: el mismo código (o uno anterior)
 * no sirve dos veces, aunque siga dentro de su ventana de 30 segundos.
 */
async function verificarTotp(c: Cliente, usuarioId: string, secreto: string, codigo: string, ultimoPaso: string | null) {
  if (!/^\d{6}$/.test(codigo)) return false;
  const r = await verify({
    secret: secreto,
    token: codigo,
    epochTolerance: 30,
    ...(ultimoPaso ? { afterTimeStep: Number(ultimoPaso) } : {}),
  }).catch(() => ({ valid: false as const }));
  if (!r.valid || !("timeStep" in r)) return false;
  const u = await c.query(
    "UPDATE app.usuario SET mfa_ultimo_paso = $2 WHERE id = $1 AND (mfa_ultimo_paso IS NULL OR mfa_ultimo_paso < $2)",
    [usuarioId, r.timeStep],
  );
  return u.rowCount === 1;
}

async function usarCodigoRecuperacion(c: Cliente, usuarioId: string, codigo: string) {
  const r = await c.query(
    `UPDATE app.codigo_recuperacion SET usado_en = now()
      WHERE id = (SELECT id FROM app.codigo_recuperacion
                   WHERE usuario_id = $1 AND hash_codigo = $2 AND usado_en IS NULL LIMIT 1 FOR UPDATE)
      RETURNING id`,
    [usuarioId, hashCodigo(codigo)],
  );
  return r.rowCount === 1;
}

/**
 * Comprueba el segundo factor (código TOTP o de recuperación) de un usuario con MFA activo.
 * Devuelve cómo se verificó o undefined si el código no es válido.
 */
export async function verificarSegundoFactor(
  c: Cliente,
  cifrador: Cifrador,
  usuarioId: string,
  codigo: string,
): Promise<"totp" | "recuperacion" | undefined> {
  const r = await c.query<{ mfa_secreto_cifrado: Buffer | null; mfa_ultimo_paso: string | null }>(
    "SELECT mfa_secreto_cifrado, mfa_ultimo_paso FROM app.usuario WHERE id = $1 AND mfa_activo FOR UPDATE",
    [usuarioId],
  );
  const fila = r.rows[0];
  if (!fila?.mfa_secreto_cifrado) return undefined;
  const secreto = cifrador.descifrar(fila.mfa_secreto_cifrado);
  if (await verificarTotp(c, usuarioId, secreto, codigo, fila.mfa_ultimo_paso)) return "totp";
  if (await usarCodigoRecuperacion(c, usuarioId, codigo)) return "recuperacion";
  return undefined;
}

export function rutasMfa(app: FastifyInstance, pool: Pool, config: Config, cifrador: Cifrador | undefined) {
  const exigirCifrador = () => {
    if (!cifrador) throw noConfigurado();
    return cifrador;
  };

  // Paso 1: generar la semilla. Queda pendiente hasta que el usuario confirme un código.
  app.post("/api/v1/mfa/alta", async (req) => {
    const actor = exigirActor(req);
    const cif = exigirCifrador();
    const secreto = generateSecret();
    const email = await enTransaccion(pool, { actorId: actor.usuarioId }, async (c) => {
      const r = await c.query<{ email: string; mfa_activo: boolean }>(
        "UPDATE app.usuario SET mfa_pendiente_cifrado = $2 WHERE id = $1 RETURNING email, mfa_activo",
        [actor.usuarioId, cif.cifrar(secreto)],
      );
      if (r.rows[0]?.mfa_activo) throw new ErrorApp(409, "mfa_ya_activo", "La verificación en dos pasos ya está activa.");
      return r.rows[0]?.email ?? "";
    });
    return { secreto, uri: generateURI({ issuer: config.MFA_EMISOR, label: email, secret: secreto }) };
  });

  // Paso 2: confirmar con un código de la app; se activa y se entregan códigos de recuperación una sola vez.
  app.post("/api/v1/mfa/confirmar", async (req) => {
    const actor = exigirActor(req);
    const cif = exigirCifrador();
    const { codigo } = cuerpoCodigo.parse(req.body);
    return enTransaccion(pool, { actorId: actor.usuarioId }, async (c) => {
      const r = await c.query<{ mfa_pendiente_cifrado: Buffer | null; mfa_ultimo_paso: string | null }>(
        "SELECT mfa_pendiente_cifrado, mfa_ultimo_paso FROM app.usuario WHERE id = $1 AND NOT mfa_activo FOR UPDATE",
        [actor.usuarioId],
      );
      const pendiente = r.rows[0]?.mfa_pendiente_cifrado;
      if (!pendiente) throw new ErrorApp(409, "mfa_sin_alta", "Primero inicia la activación.");
      const secreto = cif.descifrar(pendiente);
      if (!(await verificarTotp(c, actor.usuarioId, secreto, codigo, r.rows[0]?.mfa_ultimo_paso ?? null))) {
        throw new ErrorApp(400, "codigo_invalido", "El código no es válido. Revisa la hora de tu teléfono e intenta de nuevo.");
      }
      await c.query(
        "UPDATE app.usuario SET mfa_activo = true, mfa_secreto_cifrado = mfa_pendiente_cifrado, mfa_pendiente_cifrado = NULL WHERE id = $1",
        [actor.usuarioId],
      );
      await c.query("DELETE FROM app.codigo_recuperacion WHERE usuario_id = $1", [actor.usuarioId]);
      const codigos = Array.from({ length: CODIGOS_RECUPERACION }, nuevoCodigoRecuperacion);
      for (const cod of codigos) {
        await c.query("INSERT INTO app.codigo_recuperacion (usuario_id, hash_codigo) VALUES ($1, $2)", [
          actor.usuarioId,
          hashCodigo(cod),
        ]);
      }
      await auditar(c, { accion: "mfa.activado", objetivo: `usuario:${actor.usuarioId}`, correlacion: req.id });
      return { activo: true, codigosRecuperacion: codigos };
    });
  });

  // Desactivar exige un código válido, para que una sesión robada no baste.
  app.post("/api/v1/mfa/desactivar", async (req) => {
    const actor = exigirActor(req);
    const cif = exigirCifrador();
    const { codigo } = cuerpoCodigo.parse(req.body);
    return enTransaccion(pool, { actorId: actor.usuarioId }, async (c) => {
      const via = await verificarSegundoFactor(c, cif, actor.usuarioId, codigo);
      if (!via) throw new ErrorApp(400, "codigo_invalido", "El código no es válido.");
      await c.query(
        "UPDATE app.usuario SET mfa_activo = false, mfa_secreto_cifrado = NULL, mfa_ultimo_paso = NULL WHERE id = $1",
        [actor.usuarioId],
      );
      await c.query("DELETE FROM app.codigo_recuperacion WHERE usuario_id = $1", [actor.usuarioId]);
      await auditar(c, { accion: "mfa.desactivado", objetivo: `usuario:${actor.usuarioId}`, cambios: { via }, correlacion: req.id });
      return { activo: false };
    });
  });
}
