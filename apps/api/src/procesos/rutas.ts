import type { FastifyInstance, FastifyRequest } from "fastify";
import { leerObjeto, leerTipo, registrarGanchoObjeto, datosInvalidos } from "../catalogo/servicio.js";
import { enEmpresa } from "../empresas/contexto.js";
import { exigirActor } from "../identidad/sesiones.js";
import { autorizar } from "../politicas/index.js";
import { auditar } from "../plataforma/auditoria.js";
import type { Pool } from "../plataforma/db.js";
import { noEncontrado } from "../plataforma/errores.js";
import { definicionProceso, ganchoProceso, procesoActivo, transicionesDesde, validarDefinicion } from "./motor.js";

const P = "/api/v1/empresas/:empresaId";
const UUID_PRUEBA = "00000000-0000-4000-8000-000000000003";

export const RUTAS_PROCESOS = [
  { metodo: "GET", url: `${P}/tipos/:clave/proceso`, params: { clave: "cliente" } },
  {
    metodo: "PUT",
    url: `${P}/tipos/:clave/proceso`,
    params: { clave: "cliente" },
    cuerpo: { campoEstado: "estado", estados: [{ valor: "a", inicial: true }, { valor: "b", final: true }], transiciones: [{ desde: "a", hacia: "b", nombre: "x" }] },
  },
  { metodo: "GET", url: `${P}/objetos/:objetoId/transiciones`, params: { objetoId: UUID_PRUEBA } },
] as const;

type Params = { empresaId: string; clave: string; objetoId: string };

export function rutasProcesos(app: FastifyInstance, pool: Pool) {
  registrarGanchoObjeto(ganchoProceso);
  const en = <T>(req: FastifyRequest<{ Params: Partial<Params> }>, fn: Parameters<typeof enEmpresa<T>>[3]) =>
    enEmpresa(pool, exigirActor(req).usuarioId, req.params.empresaId ?? "", fn);

  app.get<{ Params: Params }>(`${P}/tipos/:clave/proceso`, (req) =>
    en(req, async (c, m) => {
      await autorizar(c, m, "ver");
      const t = await leerTipo(c, req.params.clave);
      const p = await procesoActivo(c, t.id);
      if (!p) throw noEncontrado();
      return { proceso: p };
    }),
  );

  // Publicar una versión nueva del proceso desactiva la anterior; el historial de transiciones se conserva.
  app.put<{ Params: Params }>(`${P}/tipos/:clave/proceso`, (req) => {
    const d = definicionProceso.parse(req.body);
    return en(req, async (c, m) => {
      await autorizar(c, m, "editar");
      const t = await leerTipo(c, req.params.clave);
      const errores = validarDefinicion(d, t);
      if (errores.length) throw datosInvalidos(errores);
      await c.query("SELECT 1 FROM app.tipo_objeto WHERE id = $1 FOR UPDATE", [t.id]);
      const v = await c.query<{ n: number }>("SELECT coalesce(max(version), 0) + 1 AS n FROM app.proceso_definicion WHERE tipo_objeto_id = $1", [t.id]);
      const version = v.rows[0]!.n;
      await c.query("UPDATE app.proceso_definicion SET activo = false WHERE tipo_objeto_id = $1 AND activo", [t.id]);
      await c.query(
        `INSERT INTO app.proceso_definicion (tenant_id, tipo_objeto_id, version, definicion, creado_por)
         VALUES (app.tenant_actual(), $1, $2, $3, $4)`,
        [t.id, version, JSON.stringify(d), exigirActor(req).usuarioId],
      );
      await auditar(c, { accion: "proceso.publicado", objetivo: `tipo:${t.id}`, cambios: { version }, correlacion: req.id });
      return { proceso: await procesoActivo(c, t.id) };
    });
  });

  app.get<{ Params: Params }>(`${P}/objetos/:objetoId/transiciones`, (req) =>
    en(req, async (c, m) => {
      await autorizar(c, m, "ver");
      const o = await leerObjeto(c, req.params.objetoId);
      const t = await leerTipo(c, o.tipo);
      const p = await procesoActivo(c, t.id);
      if (!p) throw noEncontrado();
      const estado = (o.atributos[p.definicion.campoEstado] ?? null) as string | null;
      const h = await c.query(
        `SELECT desde, hacia, actor_id AS "actorId", ocurrido_en AS "ocurridoEn", proceso_version AS "procesoVersion"
           FROM app.proceso_transicion WHERE objeto_id = $1 ORDER BY id`,
        [o.id],
      );
      return { estado, disponibles: transicionesDesde(p.definicion, estado, m.rol), actividad: h.rows };
    }),
  );
}
