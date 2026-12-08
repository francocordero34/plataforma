import { z } from "zod";

const esquema = z.object({
  NODE_ENV: z.enum(["desarrollo", "pruebas", "produccion"]).default("desarrollo"),
  PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z.string().url().optional(),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace"]).default("info"),
  /** Duración técnica de la sesión de acceso (no es un parámetro comercial). */
  SESION_DURACION_HORAS: z.coerce.number().int().positive().max(720).default(12),
  /** Intentos de registro/inicio de sesión por IP y minuto (SEC.R08). */
  LIMITE_ACCESO_POR_MINUTO: z.coerce.number().int().positive().default(10),
});

export type Config = z.infer<typeof esquema>;

/** Valida las variables de entorno al arrancar; falla rápido si algo no calza. */
export function cargarConfig(entorno: NodeJS.ProcessEnv = process.env): Config {
  const resultado = esquema.safeParse(entorno);
  if (!resultado.success) {
    throw new Error(`Configuración inválida: ${z.prettifyError(resultado.error)}`);
  }
  return resultado.data;
}
