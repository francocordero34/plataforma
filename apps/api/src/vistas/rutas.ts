import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import type { DefinicionCampo } from "../catalogo/campos.js";
import { type Objeto, type TipoVigente, datosInvalidos, leerObjeto, leerTipo } from "../catalogo/servicio.js";
import { enEmpresa } from "../empresas/contexto.js";
import { exigirActor } from "../identidad/sesiones.js";
import { autorizar } from "../politicas/index.js";
import { auditar } from "../plataforma/auditoria.js";
import type { Cliente, Pool } from "../plataforma/db.js";
import { ErrorApp, noEncontrado } from "../plataforma/errores.js";
import { construirConsulta } from "./consulta.js";
import { type ConfigVista, configVista, validarConfig } from "./definicion.js";

const P = "/api/v1/empresas/:empresaId";
const UUID_PRUEBA = "00000000-0000-4000-8000-000000000002";
/** Máximo de objetos que devuelve una vista de una vez. */
const MAX_OBJETOS_VISTA = 1000;

export const RUTAS_VISTAS = [
  { metodo: "GET", url: `${P}/tipos/:clave/vistas`, params: { clave: "cliente" } },
  { metodo: "POST", url: `${P}/tipos/:clave/vistas`, params: { clave: "cliente" }, cuerpo: { nombre: "V", config: { tipo: "tabla", columnas: ["nombre"] } } },
  { metodo: "GET", url: `${P}/vistas/:vistaId`, params: { vistaId: UUID_PRUEBA } },
  { metodo: "PUT", url: `${P}/vistas/:vistaId`, params: { vistaId: UUID_PRUEBA }, cuerpo: { nombre: "V", config: { tipo: "tabla", columnas: ["nombre"] } } },
  { metodo: "GET", url: `${P}/vistas/:vistaId/datos`, params: { vistaId: UUID_PRUEBA } },
] as const;

const cuerpoVista = z.object({ nombre: z.string().trim().min(1).max(80), config: configVista });
const consultaDatos = z.object({ objetoId: z.uuid().optional() });

interface Vista {
  id: string;
  nombre: string;
  tipo: string;
  config: ConfigVista;
  version: number;
}

type Params = { empresaId: string; clave: string; vistaId: string };

async function leerVista(c: Cliente, id: string): Promise<Vista> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw noEncontrado();
  const r = await c.query<Vista>(
    `SELECT v.id, v.nombre, t.clave AS tipo, v.config, v.version
       FROM app.definicion_vista v JOIN app.tipo_objeto t ON t.id = v.tipo_objeto_id WHERE v.id = $1`,
    [id],
  );
  const v = r.rows[0];
  if (!v) throw noEncontrado();
  return v;
}

function comprobar(config: ConfigVista, campos: DefinicionCampo[]) {
  const errores = validarConfig(config, campos);
  if (errores.length) throw datosInvalidos(errores);
}

async function objetosDeVista(c: Cliente, t: TipoVigente, config: ConfigVista) {
  const params: unknown[] = [t.id];
  const filtros = "filtros" in config ? config.filtros : [];
  const orden = "orden" in config ? config.orden : [];
  const q = construirConsulta(t.campos, filtros, orden, params);
  params.push(MAX_OBJETOS_VISTA + 1);
  const r = await c.query<Objeto>(
    `SELECT o.id, t.clave AS tipo, o.version, o.esquema_version AS "esquemaVersion", o.atributos,
            o.creado_en AS "creadoEn", o.actualizado_en AS "actualizadoEn"
       FROM app.objeto o JOIN app.tipo_objeto t ON t.id = o.tipo_objeto_id
      WHERE o.tipo_objeto_id = $1 AND o.eliminado_en IS NULL${q.donde}
      ORDER BY ${q.orden} LIMIT $${params.length}`,
    params,
  );
  return { objetos: r.rows.slice(0, MAX_OBJETOS_VISTA), truncado: r.rows.length > MAX_OBJETOS_VISTA };
}

/** Da forma a los mismos objetos según el tipo de vista. Cada elemento conserva el ID del objeto. */
async function datosDeVista(c: Cliente, vista: Vista, objetoId: string | undefined) {
  const t = await leerTipo(c, vista.tipo);
  const config = vista.config;
  comprobar(config, t.campos);
  const def = (k: string) => t.campos.find((x) => x.clave === k)!;
  const meta = (k: string) => ({ clave: k, nombre: def(k).nombre, tipo: def(k).tipo });

  if (config.tipo === "formulario" || config.tipo === "documento") {
    const objeto = objetoId ? await leerObjeto(c, objetoId) : undefined;
    if (objeto && objeto.tipo !== vista.tipo) throw noEncontrado();
    if (config.tipo === "formulario") {
      return {
        secciones: config.secciones.map((s) => ({ titulo: s.titulo, campos: s.campos.map((k) => ({ ...def(k), valor: objeto?.atributos[k] ?? null })) })),
        objeto: objeto ? { id: objeto.id, version: objeto.version } : null,
      };
    }
    if (!objeto) throw new ErrorApp(400, "falta_objeto", "Indica el registro que quieres ver como documento.");
    return {
      id: objeto.id,
      version: objeto.version,
      titulo: objeto.atributos[config.titulo] ?? null,
      campos: config.campos.map((k) => ({ ...meta(k), valor: objeto.atributos[k] ?? null })),
    };
  }

  const { objetos, truncado } = await objetosDeVista(c, t, config);
  const tarjeta = (o: Objeto, titulo: string) => ({ id: o.id, version: o.version, titulo: o.atributos[titulo] ?? null });

  switch (config.tipo) {
    case "tabla":
      return {
        columnas: config.columnas.map(meta),
        filas: objetos.map((o) => ({ id: o.id, version: o.version, valores: Object.fromEntries(config.columnas.map((k) => [k, o.atributos[k] ?? null])) })),
        truncado,
      };
    case "kanban": {
      const campo = def(config.agruparPor);
      const opciones = campo.tipo === "opcion" ? campo.opciones : [];
      const columnas = [...opciones.map((v) => ({ valor: v as string | null, nombre: v })), { valor: null, nombre: "Sin valor" }];
      return {
        columnas: columnas.map((col) => ({
          ...col,
          tarjetas: objetos.filter((o) => (o.atributos[config.agruparPor] ?? null) === col.valor).map((o) => tarjeta(o, config.titulo)),
        })),
        truncado,
      };
    }
    case "calendario":
      return {
        eventos: objetos.filter((o) => o.atributos[config.fecha]).map((o) => ({ ...tarjeta(o, config.titulo), fecha: o.atributos[config.fecha] })),
        sinFecha: objetos.filter((o) => !o.atributos[config.fecha]).length,
        truncado,
      };
    case "gantt":
      return {
        barras: objetos
          .filter((o) => o.atributos[config.inicio] && o.atributos[config.fin])
          .map((o) => {
            const inicio = o.atributos[config.inicio] as string;
            const fin = o.atributos[config.fin] as string;
            return { ...tarjeta(o, config.titulo), inicio, fin, inconsistente: fin < inicio };
          }),
        sinFechas: objetos.filter((o) => !o.atributos[config.inicio] || !o.atributos[config.fin]).length,
        truncado,
      };
    case "diagrama": {
      const ids = new Set(objetos.map((o) => o.id));
      return {
        nodos: objetos.map((o) => tarjeta(o, config.titulo)),
        enlaces: objetos
          .filter((o) => typeof o.atributos[config.enlace] === "string" && ids.has(o.atributos[config.enlace] as string))
          .map((o) => ({ origen: o.id, destino: o.atributos[config.enlace] as string })),
        truncado,
      };
    }
  }
}

export function rutasVistas(app: FastifyInstance, pool: Pool) {
  const en = <T>(req: FastifyRequest<{ Params: Partial<Params> }>, fn: Parameters<typeof enEmpresa<T>>[3]) =>
    enEmpresa(pool, exigirActor(req).usuarioId, req.params.empresaId ?? "", fn);

  app.get<{ Params: Params }>(`${P}/tipos/:clave/vistas`, (req) =>
    en(req, async (c, m) => {
      await autorizar(c, m, "ver");
      const t = await leerTipo(c, req.params.clave);
      const r = await c.query(
        "SELECT id, nombre, tipo_vista AS \"tipoVista\", version FROM app.definicion_vista WHERE tipo_objeto_id = $1 ORDER BY creado_en",
        [t.id],
      );
      return { vistas: r.rows };
    }),
  );

  app.post<{ Params: Params }>(`${P}/tipos/:clave/vistas`, async (req, reply) => {
    const datos = cuerpoVista.parse(req.body);
    const vista = await en(req, async (c, m) => {
      await autorizar(c, m, "editar");
      const t = await leerTipo(c, req.params.clave);
      comprobar(datos.config, t.campos);
      const r = await c.query<{ id: string }>(
        `INSERT INTO app.definicion_vista (tenant_id, tipo_objeto_id, nombre, tipo_vista, config, creado_por)
         VALUES (app.tenant_actual(), $1, $2, $3, $4, $5) RETURNING id`,
        [t.id, datos.nombre, datos.config.tipo, JSON.stringify(datos.config), exigirActor(req).usuarioId],
      );
      const id = r.rows[0]!.id;
      await auditar(c, { accion: "vista.creada", objetivo: `vista:${id}`, cambios: { tipoVista: datos.config.tipo }, correlacion: req.id });
      return leerVista(c, id);
    });
    return reply.code(201).send({ vista });
  });

  app.get<{ Params: Params }>(`${P}/vistas/:vistaId`, (req) =>
    en(req, async (c, m) => {
      await autorizar(c, m, "ver");
      return { vista: await leerVista(c, req.params.vistaId) };
    }),
  );

  app.put<{ Params: Params }>(`${P}/vistas/:vistaId`, (req) => {
    const datos = cuerpoVista.parse(req.body);
    return en(req, async (c, m) => {
      await autorizar(c, m, "editar");
      const actual = await leerVista(c, req.params.vistaId);
      const t = await leerTipo(c, actual.tipo);
      comprobar(datos.config, t.campos);
      await c.query(
        `UPDATE app.definicion_vista SET nombre = $2, tipo_vista = $3, config = $4, version = version + 1, actualizado_en = now()
          WHERE id = $1`,
        [actual.id, datos.nombre, datos.config.tipo, JSON.stringify(datos.config)],
      );
      await auditar(c, { accion: "vista.actualizada", objetivo: `vista:${actual.id}`, correlacion: req.id });
      return { vista: await leerVista(c, actual.id) };
    });
  });

  app.get<{ Params: Params }>(`${P}/vistas/:vistaId/datos`, (req) => {
    const q = consultaDatos.parse(req.query);
    return en(req, async (c, m) => {
      await autorizar(c, m, "ver");
      const vista = await leerVista(c, req.params.vistaId);
      return { vista: { id: vista.id, nombre: vista.nombre, tipoVista: vista.config.tipo }, datos: await datosDeVista(c, vista, q.objetoId) };
    });
  });
}
