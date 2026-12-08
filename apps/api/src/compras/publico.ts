import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { hashToken } from "../comercial/cotizaciones.js";
import type { GeneradorPdf } from "../comercial/pdf.js";
import type { Config } from "../config.js";
import { type Cliente, type Pool, enTransaccion } from "../plataforma/db.js";
import { noEncontrado } from "../plataforma/errores.js";
import { type FilaOrden, documentoDeOrden, enviarPdfOrden, leerOrden, registrarRespuestaOrden } from "./ordenes.js";

/**
 * Enlace privado de una orden de compra para el proveedor (COM.R11, SEC.R13). Sin cuenta: quien tiene el
 * enlace ve solo esa orden, sin identificadores internos, y puede confirmarla o rechazarla una vez.
 * Mismas garantías que el enlace de cotización: token de 256 bits (solo su hash), vencimiento, revocación,
 * límite por IP, y un enlace inválido, vencido o revocado responde igual que uno inexistente.
 */

const RE_TOKEN = /^[A-Za-z0-9_-]{43}$/;
const cuerpoRespuesta = z.object({
  decision: z.enum(["confirmada", "rechazada"]),
  nombre: z.string().trim().min(1, "Escribe tu nombre.").max(120),
  comentario: z.string().trim().max(1000).optional(),
  huella: z.string().regex(/^[0-9a-f]{64}$/),
});

type Req = FastifyRequest<{ Params: { token: string } }>;

export function rutasPublicasCompras(app: FastifyInstance, pool: Pool, config: Config, pdf: GeneradorPdf) {
  const limite = { rateLimit: { max: config.LIMITE_PUBLICO_POR_MINUTO, timeWindow: 60_000 } };

  async function conEnlace<T>(req: Req, fn: (c: Cliente, o: FilaOrden, enlaceId: string) => Promise<T>): Promise<T> {
    const token = req.params.token;
    if (!RE_TOKEN.test(token)) throw noEncontrado();
    const hallado = await enTransaccion(pool, {}, (c) =>
      c.query<{ enlace_id: string; tenant_id: string }>("SELECT enlace_id, tenant_id FROM app.buscar_enlace_orden_compra($1)", [hashToken(token)]),
    );
    const e = hallado.rows[0];
    if (!e) throw noEncontrado();
    return enTransaccion(pool, { tenantId: e.tenant_id }, async (c) => {
      const r = await c.query<{ orden_compra_id: string }>(
        "UPDATE app.enlace_orden_compra SET usos = usos + 1, ultimo_uso = now() WHERE id = $1 AND revocado_en IS NULL AND expira_en > now() RETURNING orden_compra_id",
        [e.enlace_id],
      );
      if (!r.rows[0]) throw noEncontrado();
      return fn(c, await leerOrden(c, r.rows[0].orden_compra_id), e.enlace_id);
    });
  }

  app.get<{ Params: { token: string } }>("/api/v1/publico/ordenes-compra/:token", { config: limite }, (req, reply) =>
    conEnlace(req, async (c, o) => {
      const doc = await documentoDeOrden(c, o);
      const r = await c.query<{ decision: string; creado_en: Date; nombre_declarado: string }>(
        "SELECT decision, creado_en, nombre_declarado FROM app.respuesta_orden_compra WHERE orden_compra_id = $1", [o.id]);
      const resp = r.rows[0];
      reply.header("cache-control", "private, no-store").header("x-robots-tag", "noindex");
      return {
        ordenCompra: {
          empresa: doc.empresa, numero: doc.numero, estado: o.estado, emitidaEn: doc.emitidaEn, proveedor: doc.proveedor, lineas: doc.lineas,
          totales: doc.totales, entrega: doc.entrega, condicionesPago: doc.condicionesPago, referencia: doc.referencia, notas: doc.notas,
          titulo: doc.plantilla.titulo ?? null, huella: o.huella,
          respuesta: resp ? { decision: resp.decision, registradaEn: resp.creado_en, nombre: resp.nombre_declarado } : null,
          puedeResponder: o.estado === "emitida",
        },
        aviso: "La confirmación por este medio no equivale a una firma electrónica certificada.",
      };
    }),
  );

  app.get<{ Params: { token: string } }>("/api/v1/publico/ordenes-compra/:token/pdf", { config: limite }, async (req, reply) => {
    const doc = await conEnlace(req, (c, o) => documentoDeOrden(c, o));
    return enviarPdfOrden(reply, pdf, doc, config.MARCA_NOMBRE);
  });

  app.post<{ Params: { token: string } }>("/api/v1/publico/ordenes-compra/:token/respuesta", { config: limite }, (req, reply) => {
    const d = cuerpoRespuesta.parse(req.body);
    return conEnlace(req, async (c, o, enlaceId) => {
      const r = await registrarRespuestaOrden(c, o.id, {
        decision: d.decision, canal: "enlace", nombre: d.nombre, comentario: d.comentario, enlaceId, huellaVista: d.huella,
        ip: req.ip, agente: typeof req.headers["user-agent"] === "string" ? req.headers["user-agent"] : undefined, correlacion: req.id,
      });
      reply.code(201);
      return { respuesta: { decision: r.respuesta.decision, registradaEn: r.respuesta.registradaEn } };
    });
  });
}
