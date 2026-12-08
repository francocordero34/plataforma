import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/** Cifrado simétrico AES-256-GCM para secretos guardados en la base (p. ej. semillas MFA). */
export class Cifrador {
  private readonly clave: Buffer;

  constructor(claveBase64: string) {
    this.clave = Buffer.from(claveBase64, "base64");
    if (this.clave.length !== 32) throw new Error("La clave de cifrado debe tener 32 bytes en base64.");
  }

  cifrar(texto: string): Buffer {
    const iv = randomBytes(12);
    const c = createCipheriv("aes-256-gcm", this.clave, iv);
    const datos = Buffer.concat([c.update(texto, "utf8"), c.final()]);
    return Buffer.concat([Buffer.from([1]), iv, c.getAuthTag(), datos]); // versión 1
  }

  descifrar(blob: Buffer): string {
    if (blob[0] !== 1) throw new Error("Versión de cifrado desconocida.");
    const iv = blob.subarray(1, 13);
    const tag = blob.subarray(13, 29);
    const d = createDecipheriv("aes-256-gcm", this.clave, iv);
    d.setAuthTag(tag);
    return Buffer.concat([d.update(blob.subarray(29)), d.final()]).toString("utf8");
  }
}
