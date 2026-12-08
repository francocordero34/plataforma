import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import type { Config } from "../config.js";
import { type Cliente, type Pool, enTransaccion } from "../plataforma/db.js";
import { noEncontrado } from "../plataforma/errores.js";
import { type FilaCotizacion, type FilaVersion, documentoDeVersion, enviarPdf, hashToken, leerCotizacion, registrarRespuesta } from "./cotizaciones.js";
import type { GeneradorPdf } from "./pdf.js";

/**
 * Enlace público de una cotización (COM.R06, SEC.R13). Sin cuenta: quien tiene el enlace ve una sola
 * versión de una sola cotización, sin costos ni datos internos, y puede aceptarla o rechazarla una vez.
 * Token aleatorio de 256 bits (solo se guarda su hash), vence, se puede revocar y tiene límite de
 * peticiones por IP. Un enlace inválido, vencido o revocado responde igual que uno inexistente.
 */

const RE_TOKEN = /^[A-Za-z0-9_-]{43}$/;
const cuerpoRespuesta = z.object({
  decision: z.enum(["aceptada", "rechazada"]),
  nombre: z.string().trim().min(1, "Escribe tu nombre.").max(120),
  comentario: z.string().trim().max(1000).optional(),
  /** Huella de la versión que se mostró: si la cotización cambió, la respuesta no se registra. */
  huella: z.string().regex(/^[0-9a-f]{64}$/),
});

type Req = FastifyRequest<{ Params: { token: string } }>;

export function rutasPublicas(app: FastifyInstance, pool: Pool, config: Config, pdf: GeneradorPdf) {
  const limite = { rateLimit: { max: config.LIMITE_PUBLICO_POR_MINUTO, timeWindow: 60_000 } };

  /** Abre una transacción en la empresa del enlace, o 404 si el enlace no sirve. */
  async function conEnlace<T>(req: Req, fn: (c: Cliente, cot: FilaCotizacion, v: FilaVersion, enlaceId: string) => Promise<T>): Promise<T> {
    const token = req.params.token;
    if (!RE_TOKEN.test(token)) throw noEncontrado();
    const hallado = await enTransaccion(pool, {}, (c) =>
      c.query<{ enlace_id: string; tenant_id: string }>("SELECT enlace_id, tenant_id FROM app.buscar_enlace_cotizacion($1)", [hashToken(token)]),
    );
    const e = hallado.rows[0];
    if (!e) throw noEncontrado();
    return enTransaccion(pool, { tenantId: e.tenant_id }, async (c) => {
      const r = await c.query<{ cotizacion_id: string; version_id: string }>(
        "UPDATE app.enlace_cotizacion SET usos = usos + 1, ultimo_uso = now() WHERE id = $1 AND revocado_en IS NULL AND expira_en > now() RETURNING cotizacion_id, version_id",
        [e.enlace_id],
      );
      const enlace = r.rows[0];
      if (!enlace) throw noEncontrado();
      const cot = await leerCotizacion(c, enlace.cotizacion_id);
      const v = await c.query<FilaVersion>(
        "SELECT id, numero_version, estado, contenido, totales, '{}'::jsonb AS costos, huella, emitida_en FROM app.cotizacion_version WHERE id = $1",
        [enlace.version_id],
      );
      return fn(c, cot, v.rows[0]!, e.enlace_id);
    });
  }

  app.get<{ Params: { token: string } }>("/api/v1/publico/cotizaciones/:token", { config: limite }, (req, reply) =>
    conEnlace(req, async (c, cot, v) => {
      const doc = await documentoDeVersion(c, cot, v);
      const r = await c.query<{ decision: string; creado_en: Date; nombre_declarado: string }>(
        "SELECT decision, creado_en, nombre_declarado FROM app.respuesta_cotizacion WHERE version_id = $1", [v.id],
      );
      const resp = r.rows[0];
      reply.header("cache-control", "private, no-store").header("x-robots-tag", "noindex");
      // Solo lo que ve el cliente: sin identificadores internos, costos, reglas ni orígenes de precio.
      return {
        cotizacion: {
          empresa: doc.empresa, numero: doc.numero, version: doc.version, estado: v.estado, emitidaEn: doc.emitidaEn,
          vigenciaHasta: doc.vigenciaHasta, cliente: { nombre: doc.cliente.nombre }, lineas: doc.lineas, totales: doc.totales,
          terminos: doc.terminos, titulo: doc.plantilla.titulo ?? null, huella: v.huella,
          respuesta: resp ? { decision: resp.decision, registradaEn: resp.creado_en, nombre: resp.nombre_declarado } : null,
          puedeResponder: v.estado === "emitida" && cot.estado === "emitida",
        },
        aviso: "La aceptación por este medio no equivale a una firma electrónica certificada.",
      };
    }),
  );

  app.get<{ Params: { token: string } }>("/api/v1/publico/cotizaciones/:token/pdf", { config: limite }, async (req, reply) => {
    const doc = await conEnlace(req, (c, cot, v) => documentoDeVersion(c, cot, v));
    return enviarPdf(reply, pdf, doc, config.MARCA_NOMBRE);
  });

  app.post<{ Params: { token: string } }>("/api/v1/publico/cotizaciones/:token/respuesta", { config: limite }, (req, reply) => {
    const d = cuerpoRespuesta.parse(req.body);
    return conEnlace(req, async (c, cot, v, enlaceId) => {
      const r = await registrarRespuesta(c, cot.id, {
        decision: d.decision, canal: "enlace", nombre: d.nombre, comentario: d.comentario, enlaceId, versionId: v.id, huellaVista: d.huella,
        ip: req.ip, agente: typeof req.headers["user-agent"] === "string" ? req.headers["user-agent"] : undefined, correlacion: req.id,
      });
      reply.code(201);
      return { respuesta: { decision: r.respuesta.decision, version: r.respuesta.version, registradaEn: r.respuesta.registradaEn } };
    });
  });
}
