import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { enEmpresa } from "../empresas/contexto.js";
import { exigirActor } from "../identidad/sesiones.js";
import { autorizar } from "../politicas/index.js";
import { auditar } from "../plataforma/auditoria.js";
import type { Pool } from "../plataforma/db.js";
import { ErrorApp } from "../plataforma/errores.js";
import { conIdempotencia } from "../plataforma/idempotencia.js";
import {
  actualizarObjeto, crearObjeto, crearTipo, deshacerUltimoCambio, enviarAPapelera, leerObjeto, leerTipo, listarObjetos, listarPapelera,
  restaurarDePapelera, versionarTipo,
} from "./servicio.js";

const P = "/api/v1/empresas/:empresaId";
const UUID_PRUEBA = "00000000-0000-4000-8000-000000000001";

/** Rutas con :empresaId de este módulo, para la suite de acceso cruzado (SEC-01). */
export const RUTAS_CATALOGO = [
  { metodo: "GET", url: `${P}/tipos` },
  { metodo: "POST", url: `${P}/tipos`, cuerpo: { clave: "x", nombre: "X", campos: [] } },
  { metodo: "GET", url: `${P}/tipos/:clave`, params: { clave: "cliente" } },
  { metodo: "PUT", url: `${P}/tipos/:clave`, params: { clave: "cliente" }, cuerpo: { campos: [] } },
  { metodo: "GET", url: `${P}/tipos/:clave/objetos`, params: { clave: "cliente" } },
  { metodo: "POST", url: `${P}/tipos/:clave/objetos`, params: { clave: "cliente" }, cuerpo: { atributos: {} } },
  { metodo: "GET", url: `${P}/objetos/:objetoId`, params: { objetoId: UUID_PRUEBA } },
  { metodo: "PATCH", url: `${P}/objetos/:objetoId`, params: { objetoId: UUID_PRUEBA }, cuerpo: { atributos: {} }, cabeceras: { "if-match": '"1"' } },
  { metodo: "GET", url: `${P}/objetos/:objetoId/historial`, params: { objetoId: UUID_PRUEBA } },
  { metodo: "POST", url: `${P}/objetos/:objetoId/deshacer`, params: { objetoId: UUID_PRUEBA }, cabeceras: { "if-match": '"2"' } },
  { metodo: "GET", url: `${P}/objetos/:objetoId/relaciones`, params: { objetoId: UUID_PRUEBA } },
  { metodo: "POST", url: `${P}/objetos/:objetoId/papelera`, params: { objetoId: UUID_PRUEBA }, cabeceras: { "if-match": '"1"' } },
  { metodo: "POST", url: `${P}/objetos/:objetoId/restaurar`, params: { objetoId: UUID_PRUEBA } },
  { metodo: "GET", url: `${P}/papelera` },
] as const;

const cuerpoTipo = z.object({
  clave: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/, "La clave usa minúsculas, números y guion bajo, y empieza con una letra.")
    // Rutas propias de la interfaz bajo «Espacios»: un espacio con esa clave quedaría inaccesible.
    .refine((k) => !["nuevo", "comercial", "finanzas", "compras"].includes(k), "Esa clave está reservada. Elige otra."),
  nombre: z.string().trim().min(1).max(80),
  campos: z.unknown(),
});
const cuerpoVersion = z.object({ nombre: z.string().trim().min(1).max(80).optional(), campos: z.unknown() });
const cuerpoObjeto = z.object({ atributos: z.record(z.string(), z.unknown()) });
const consultaLista = z.object({ limite: z.coerce.number().int().min(1).max(200).default(50), despuesDe: z.uuid().optional() });

type Params = { empresaId: string; clave: string; objetoId: string };

/** Lee la versión esperada de la cabecera If-Match (concurrencia optimista, E0.3 §5). */
export function versionEsperada(req: FastifyRequest): number {
  const v = req.headers["if-match"];
  const n = typeof v === "string" ? Number(v.replace(/^W\//, "").replaceAll('"', "")) : Number.NaN;
  if (!Number.isInteger(n) || n < 1) {
    throw new ErrorApp(428, "falta_version", "Falta la cabecera If-Match con la versión del registro.");
  }
  return n;
}

export function rutasCatalogo(app: FastifyInstance, pool: Pool) {
  const en = <T>(req: FastifyRequest<{ Params: Partial<Params> }>, fn: Parameters<typeof enEmpresa<T>>[3]) =>
    enEmpresa(pool, exigirActor(req).usuarioId, req.params.empresaId ?? "", fn);

  app.get<{ Params: Params }>(`${P}/tipos`, (req) =>
    en(req, async (c, m) => {
      await autorizar(c, m, "ver");
      const r = await c.query(
        `SELECT clave, nombre, version_actual AS version FROM app.tipo_objeto WHERE estado = 'activo' ORDER BY nombre`,
      );
      return { tipos: r.rows };
    }),
  );

  app.post<{ Params: Params }>(`${P}/tipos`, async (req, reply) => {
    const datos = cuerpoTipo.parse(req.body);
    const tipo = await en(req, async (c, m) => {
      await autorizar(c, m, "editar");
      const t = await crearTipo(c, exigirActor(req).usuarioId, datos);
      await auditar(c, { accion: "tipo.creado", objetivo: `tipo:${t.id}`, cambios: { tipo: t.clave, version: 1 }, correlacion: req.id });
      return t;
    });
    return reply.code(201).send({ tipo });
  });

  app.get<{ Params: Params }>(`${P}/tipos/:clave`, (req) =>
    en(req, async (c, m) => {
      await autorizar(c, m, "ver");
      return { tipo: await leerTipo(c, req.params.clave) };
    }),
  );

  app.put<{ Params: Params }>(`${P}/tipos/:clave`, (req) => {
    const datos = cuerpoVersion.parse(req.body);
    return en(req, async (c, m) => {
      await autorizar(c, m, "editar");
      const t = await versionarTipo(c, exigirActor(req).usuarioId, req.params.clave, datos);
      await auditar(c, { accion: "tipo.versionado", objetivo: `tipo:${t.id}`, cambios: { version: t.version }, correlacion: req.id });
      return { tipo: t };
    });
  });

  app.get<{ Params: Params }>(`${P}/tipos/:clave/objetos`, (req) => {
    const q = consultaLista.parse(req.query);
    return en(req, async (c, m) => {
      await autorizar(c, m, "ver");
      return listarObjetos(c, req.params.clave, q.limite, q.despuesDe);
    });
  });

  // Acepta Idempotency-Key: un reintento con la misma clave no crea un segundo registro (CORE-06).
  app.post<{ Params: Params }>(`${P}/tipos/:clave/objetos`, async (req, reply) => {
    const { atributos } = cuerpoObjeto.parse(req.body);
    const actorId = exigirActor(req).usuarioId;
    const r = await en(req, async (c, m) => {
      await autorizar(c, m, "editar");
      return conIdempotencia(c, req, actorId, 201, async () => {
        const o = await crearObjeto(c, { actorId, rol: m.rol, correlacion: req.id }, req.params.clave, atributos);
        await auditar(c, { accion: "objeto.creado", objetivo: `objeto:${o.id}`, cambios: { tipo: o.tipo, campos: Object.keys(o.atributos) }, correlacion: req.id });
        return { objeto: o };
      });
    });
    if (r.repetida) reply.header("idempotent-replayed", "true");
    return reply.code(r.estado).header("etag", `"${r.cuerpo.objeto.version}"`).send(r.cuerpo);
  });

  // Deshacer el último cambio: crea una versión nueva igual a la anterior (no borra historia).
  app.post<{ Params: Params }>(`${P}/objetos/:objetoId/deshacer`, async (req, reply) => {
    const version = versionEsperada(req);
    const r = await en(req, async (c, m) => {
      await autorizar(c, m, "editar");
      const d = await deshacerUltimoCambio(c, { actorId: exigirActor(req).usuarioId, rol: m.rol, correlacion: req.id }, req.params.objetoId, version);
      await auditar(c, { accion: "objeto.deshecho", objetivo: `objeto:${d.objeto.id}`, cambios: { version: d.objeto.version }, correlacion: req.id });
      return d;
    });
    return reply.header("etag", `"${r.objeto.version}"`).send(r);
  });

  // Papelera (CORE.R15): enviar y restaurar exigen el permiso «eliminar», que FREE no tiene (PLAN.R06).
  app.post<{ Params: Params }>(`${P}/objetos/:objetoId/papelera`, async (req) => {
    const version = versionEsperada(req);
    return en(req, async (c, m) => {
      await autorizar(c, m, "eliminar");
      const r = await enviarAPapelera(c, { actorId: exigirActor(req).usuarioId, rol: m.rol, correlacion: req.id }, req.params.objetoId, version);
      await auditar(c, { accion: "objeto.a_papelera", objetivo: `objeto:${r.id}`, cambios: { version: r.version }, correlacion: req.id });
      return { papelera: r };
    });
  });

  app.post<{ Params: Params }>(`${P}/objetos/:objetoId/restaurar`, async (req, reply) => {
    const objeto = await en(req, async (c, m) => {
      await autorizar(c, m, "eliminar");
      const o = await restaurarDePapelera(c, { actorId: exigirActor(req).usuarioId, rol: m.rol, correlacion: req.id }, req.params.objetoId);
      await auditar(c, { accion: "objeto.restaurado", objetivo: `objeto:${o.id}`, cambios: { version: o.version }, correlacion: req.id });
      return o;
    });
    return reply.header("etag", `"${objeto.version}"`).send({ objeto });
  });

  app.get<{ Params: Params }>(`${P}/papelera`, (req) =>
    en(req, async (c, m) => {
      await autorizar(c, m, "ver");
      return { objetos: await listarPapelera(c, 200) };
    }),
  );

  app.get<{ Params: Params }>(`${P}/objetos/:objetoId`, async (req, reply) => {
    const objeto = await en(req, async (c, m) => {
      await autorizar(c, m, "ver");
      return leerObjeto(c, req.params.objetoId);
    });
    return reply.header("etag", `"${objeto.version}"`).send({ objeto });
  });

  app.patch<{ Params: Params }>(`${P}/objetos/:objetoId`, async (req, reply) => {
    const { atributos } = cuerpoObjeto.parse(req.body);
    const version = versionEsperada(req);
    const objeto = await en(req, async (c, m) => {
      await autorizar(c, m, "editar");
      const r = await actualizarObjeto(c, { actorId: exigirActor(req).usuarioId, rol: m.rol, correlacion: req.id }, req.params.objetoId, version, atributos);
      await auditar(c, {
        accion: "objeto.actualizado",
        objetivo: `objeto:${r.objeto.id}`,
        cambios: { campos: Object.keys(atributos), version: r.objeto.version },
        correlacion: req.id,
      });
      return r.objeto;
    });
    return reply.header("etag", `"${objeto.version}"`).send({ objeto });
  });

  app.get<{ Params: Params }>(`${P}/objetos/:objetoId/historial`, (req) =>
    en(req, async (c, m) => {
      await autorizar(c, m, "ver");
      const o = await leerObjeto(c, req.params.objetoId);
      const r = await c.query(
        `SELECT h.version, h.esquema_version AS "esquemaVersion", h.atributos, h.causa, h.correlacion,
                h.ocurrido_en AS "ocurridoEn", h.actor_id AS "actorId", u.nombre AS "actorNombre"
           FROM app.objeto_historial h JOIN app.usuario u ON u.id = h.actor_id
          WHERE h.objeto_id = $1 ORDER BY h.version DESC`,
        [o.id],
      );
      return { historial: r.rows };
    }),
  );

  app.get<{ Params: Params }>(`${P}/objetos/:objetoId/relaciones`, (req) =>
    en(req, async (c, m) => {
      await autorizar(c, m, "ver");
      const o = await leerObjeto(c, req.params.objetoId);
      const r = await c.query(
        `SELECT r.campo, r.origen_id AS "origenId", r.destino_id AS "destinoId",
                CASE WHEN r.origen_id = $1 THEN 'saliente' ELSE 'entrante' END AS sentido
           FROM app.relacion r WHERE r.origen_id = $1 OR r.destino_id = $1 ORDER BY r.campo`,
        [o.id],
      );
      return { relaciones: r.rows };
    }),
  );
}
