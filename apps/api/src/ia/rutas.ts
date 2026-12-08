import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { crearTipo } from "../catalogo/servicio.js";
import type { Config } from "../config.js";
import { enEmpresa } from "../empresas/contexto.js";
import { exigirActor } from "../identidad/sesiones.js";
import { autorizar } from "../politicas/index.js";
import { auditar } from "../plataforma/auditoria.js";
import type { Cliente, Pool } from "../plataforma/db.js";
import { conIdempotencia } from "../plataforma/idempotencia.js";
import { validarConfig } from "../vistas/definicion.js";
import { Pasarela, type Proveedor } from "./pasarela.js";
import { PLANTILLA_BASICA, type PropuestaEspacios, propuestaEspacios, propuestaSimulada } from "./propuesta.js";

const P = "/api/v1/empresas/:empresaId";

export const RUTAS_IA = [
  { metodo: "POST", url: `${P}/ia/propuesta-espacios`, cuerpo: { descripcion: "x" } },
  { metodo: "POST", url: `${P}/ia/propuesta-espacios/aplicar`, cuerpo: { propuesta: PLANTILLA_BASICA } },
] as const;

/** Proveedor simulado (ADR-013): determinista, sin red y sin datos reales. No es un modelo de IA. */
export const proveedorSimulado: Proveedor = {
  nombre: "simulado",
  modelo: "reglas-v1",
  async generar(tarea, entrada) {
    if (tarea !== "proponer_espacios") throw new Error(`Tarea no soportada: ${tarea}`);
    return propuestaSimulada(`${String(entrada.actividad ?? "")} ${String(entrada.descripcion ?? "")}`);
  },
};

const AVISOS = {
  simulado: "Propuesta de prueba: la generó un asistente simulado, no un modelo de IA real. Revísala y cámbiala a tu gusto.",
  respaldo: "No pudimos preparar una propuesta a tu medida en este momento, así que te dejamos una plantilla básica que puedes cambiar.",
} as const;

const cuerpoPropuesta = z.object({ descripcion: z.string().trim().max(500).default("") });
const cuerpoAplicar = z.object({ propuesta: propuestaEspacios, incluir: z.array(z.string()).max(12).optional() });

/**
 * Crea los espacios elegidos en una sola transacción, con los permisos de quien lo pide (AI.R04).
 * Omite los que ya existen (repetir es seguro) y quita vínculos a espacios que no se van a crear.
 */
async function aplicar(c: Cliente, actorId: string, propuesta: PropuestaEspacios, incluir?: string[]) {
  const existentes = new Set((await c.query<{ clave: string }>("SELECT clave FROM app.tipo_objeto")).rows.map((r) => r.clave));
  const elegidos = propuesta.espacios.filter((e) => !incluir || incluir.includes(e.clave));
  const disponibles = new Set([...existentes, ...elegidos.map((e) => e.clave)]);
  const ajustes: string[] = [];
  const omitidos: string[] = [];
  const creados: { clave: string; nombre: string }[] = [];

  // Primero los espacios a los que otros apuntan.
  const pendientes = [...elegidos];
  const orden: typeof elegidos = [];
  while (pendientes.length) {
    const i = pendientes.findIndex((e) =>
      e.campos.every((f) => f.tipo !== "referencia" || f.destino === e.clave || !pendientes.some((p) => p.clave === f.destino && p !== e)),
    );
    orden.push(...pendientes.splice(i === -1 ? 0 : i, 1));
  }

  for (const e of orden) {
    if (existentes.has(e.clave)) { omitidos.push(e.nombre); continue; }
    const campos = e.campos.filter((f) => {
      if (f.tipo === "referencia" && !disponibles.has(f.destino)) {
        ajustes.push(`«${e.nombre}» quedó sin el campo «${f.nombre}» porque su espacio de destino no se creó.`);
        return false;
      }
      return true;
    });
    await crearTipo(c, actorId, { clave: e.clave, nombre: e.nombre, campos });
    const t = await c.query<{ id: string }>("SELECT id FROM app.tipo_objeto WHERE clave = $1", [e.clave]);
    for (const v of e.vistas) {
      if (validarConfig(v.config, campos).length) { ajustes.push(`Se omitió la vista «${v.nombre}» de «${e.nombre}».`); continue; }
      await c.query(
        `INSERT INTO app.definicion_vista (tenant_id, tipo_objeto_id, nombre, tipo_vista, config, creado_por)
         VALUES (app.tenant_actual(), $1, $2, $3, $4, $5)`,
        [t.rows[0]!.id, v.nombre, v.config.tipo, JSON.stringify(v.config), actorId],
      );
    }
    creados.push({ clave: e.clave, nombre: e.nombre });
  }
  return { creados, omitidos, ajustes };
}

export function rutasIa(app: FastifyInstance, pool: Pool, config: Config) {
  const pasarela = new Pasarela(proveedorSimulado, config.IA_TIEMPO_MAXIMO_MS);
  app.decorate("pasarelaIa", pasarela);
  const en = <T>(req: FastifyRequest<{ Params: { empresaId?: string } }>, fn: Parameters<typeof enEmpresa<T>>[3]) =>
    enEmpresa(pool, exigirActor(req).usuarioId, req.params.empresaId ?? "", fn);

  // AI.R01: propone espacios a partir de lo que la persona cuenta de su negocio. No crea nada todavía.
  app.post<{ Params: { empresaId: string } }>(`${P}/ia/propuesta-espacios`, (req) => {
    const d = cuerpoPropuesta.parse(req.body ?? {});
    const actorId = exigirActor(req).usuarioId;
    return en(req, async (c, m) => {
      await autorizar(c, m, "editar");
      const empresa = await c.query<{ actividad: string | null }>("SELECT actividad FROM app.tenant WHERE id = app.tenant_actual()");
      const r = await pasarela.pedir(c, {
        tarea: "proponer_espacios",
        // Solo lo que la persona escribió sobre su negocio: ningún registro de la empresa va a la IA.
        entrada: { actividad: empresa.rows[0]?.actividad ?? "", descripcion: d.descripcion },
        esquema: propuestaEspacios,
        respaldo: () => PLANTILLA_BASICA,
        actorId,
      });
      return {
        propuesta: r.datos,
        origen: r.origen === "ia" ? r.proveedor : "plantilla_basica",
        aviso: r.origen === "respaldo" ? AVISOS.respaldo : r.proveedor === "simulado" ? AVISOS.simulado : null,
      };
    });
  });

  app.post<{ Params: { empresaId: string } }>(`${P}/ia/propuesta-espacios/aplicar`, async (req, reply) => {
    const d = cuerpoAplicar.parse(req.body);
    const actorId = exigirActor(req).usuarioId;
    // La respuesta se envía después de confirmar la transacción, nunca dentro de ella.
    const r = await en(req, async (c, m) => {
      await autorizar(c, m, "editar");
      return conIdempotencia(c, req, actorId, 201, async () => {
        const res = await aplicar(c, actorId, d.propuesta, d.incluir);
        await auditar(c, { accion: "ia.propuesta_aplicada", cambios: { creados: res.creados.map((x) => x.clave), omitidos: res.omitidos.length }, correlacion: req.id });
        return res;
      });
    });
    if (r.repetida) reply.header("idempotent-replayed", "true");
    return reply.code(r.estado).send(r.cuerpo);
  });
}

declare module "fastify" {
  interface FastifyInstance {
    pasarelaIa: Pasarela;
  }
}
