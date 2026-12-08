import { z } from "zod";

const esquema = z.object({
  NODE_ENV: z.enum(["desarrollo", "pruebas", "produccion"]).default("desarrollo"),
  PORT: z.coerce.number().int().positive().default(3000),
  /** Interfaz de red: 127.0.0.1 = solo este computador (beta local); 0.0.0.0 = contenedores. */
  HOST: z.string().min(1).default("0.0.0.0"),
  DATABASE_URL: z.string().url().optional(),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace"]).default("info"),
  /** Duración técnica de la sesión de acceso (no es un parámetro comercial). */
  SESION_DURACION_HORAS: z.coerce.number().int().positive().max(720).default(12),
  /** Intentos de registro/inicio de sesión por IP y minuto (SEC.R08). */
  LIMITE_ACCESO_POR_MINUTO: z.coerce.number().int().positive().default(10),
  /** Clave AES-256 en base64 para cifrar semillas MFA. Obligatoria en producción. */
  MFA_CLAVE_CIFRADO: z.string().optional(),
  /** Nombre que verá el usuario en su app autenticadora (nombre técnico hasta definir marca). */
  MFA_EMISOR: z.string().default("plataforma"),
  /** Clave (base64) para seudonimizar IDs en la telemetría. Obligatoria en producción. */
  TELEMETRIA_CLAVE_SEUDONIMO: z.string().optional(),
  /**
   * Proveedor de IA. Solo existe el simulado: conectar un modelo real requiere autorización
   * expresa (CLAUDE.md, ADR-013) y se agregará como otra opción de esta lista.
   */
  IA_PROVEEDOR: z.enum(["simulado"]).default("simulado"),
  /** Tiempo máximo de una petición de IA antes de degradar a la plantilla básica (técnico). */
  IA_TIEMPO_MAXIMO_MS: z.coerce.number().int().positive().max(120000).default(15000),
  /**
   * Nombre de la marca para el texto discreto «Creado con [nombre]» del PDF (COM.R05). La marca es una
   * decisión pendiente (DP-01): sin valor, el PDF no lleva ese texto.
   */
  MARCA_NOMBRE: z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? undefined : v), z.string().trim().max(60).optional()),
  /** Ruta a un Chromium ya instalado para imprimir PDF; sin valor, se usa el que instala Playwright. */
  PDF_NAVEGADOR_RUTA: z.preprocess((v) => (v === "" ? undefined : v), z.string().optional()),
  /** Tiempo máximo para imprimir un PDF (técnico). */
  PDF_TIEMPO_MAXIMO_MS: z.coerce.number().int().positive().max(120000).default(20000),
  /** PDF que se imprimen a la vez en un servidor, para acotar memoria (técnico). */
  PDF_SIMULTANEOS: z.coerce.number().int().min(1).max(16).default(2),
  /**
   * Plazo máximo de un enlace público de cotización, en días (seguridad, SEC.R13). El enlace vence antes
   * si termina la vigencia de la cotización. Es un límite técnico de exposición, no comercial.
   */
  ENLACE_COTIZACION_DIAS_MAXIMO: z.coerce.number().int().min(1).max(365).default(30),
  /** Plazo máximo de un enlace de orden de compra para el proveedor, en días (seguridad, técnico, no comercial). */
  ENLACE_ORDEN_COMPRA_DIAS_MAXIMO: z.coerce.number().int().min(1).max(365).default(30),
  /** Peticiones por IP y minuto a los endpoints públicos (SEC.R08). */
  LIMITE_PUBLICO_POR_MINUTO: z.coerce.number().int().positive().default(30),
  /** Cada cuánto entrega eventos el publicador del outbox (técnico); 0 lo apaga (pruebas). */
  OUTBOX_INTERVALO_MS: z.coerce.number().int().min(0).max(60000).default(1000),
  /**
   * Tamaño y filas máximas de un extracto bancario importado (técnico: protege la memoria del
   * servidor; no es un límite de plan). La importación misma depende del derecho «importar.masivo».
   */
  IMPORTACION_BYTES_MAXIMO: z.coerce.number().int().min(10_000).max(50_000_000).default(5_242_880),
  IMPORTACION_FILAS_MAXIMO: z.coerce.number().int().min(10).max(200_000).default(20_000),
}).refine((c) => c.NODE_ENV !== "produccion" || Boolean(c.MFA_CLAVE_CIFRADO), {
  message: "MFA_CLAVE_CIFRADO es obligatoria en producción",
  path: ["MFA_CLAVE_CIFRADO"],
}).refine((c) => c.NODE_ENV !== "produccion" || Boolean(c.TELEMETRIA_CLAVE_SEUDONIMO), {
  message: "TELEMETRIA_CLAVE_SEUDONIMO es obligatoria en producción",
  path: ["TELEMETRIA_CLAVE_SEUDONIMO"],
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
