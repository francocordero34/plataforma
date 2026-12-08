import { hash, verify } from "@node-rs/argon2";
import { createHash, randomBytes } from "node:crypto";

// Hash usado cuando el correo no existe, para que el tiempo de respuesta no revele si hay cuenta.
let hashFicticio: string | undefined;

export const hashearClave = (clave: string) => hash(clave);

export async function verificarClave(hashGuardado: string | undefined, clave: string): Promise<boolean> {
  hashFicticio ??= await hash("clave-ficticia-para-tiempo-constante");
  const ok = await verify(hashGuardado ?? hashFicticio, clave).catch(() => false);
  return hashGuardado !== undefined && ok;
}

/** Token de sesión de 256 bits; en la base solo se guarda su SHA-256. */
export function nuevoToken(): { token: string; hashToken: Buffer } {
  const token = randomBytes(32).toString("base64url");
  return { token, hashToken: hashDeToken(token) };
}

export const hashDeToken = (token: string) => createHash("sha256").update(token).digest();

export const normalizarEmail = (email: string) => email.trim().toLowerCase();
