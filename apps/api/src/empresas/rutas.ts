import type { FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { normalizarEmail } from "../identidad/credenciales.js";
import { exigirActor } from "../identidad/sesiones.js";
import { auditar } from "../plataforma/auditoria.js";
import { type Pool, enTransaccion } from "../plataforma/db.js";
import { ErrorApp, noEncontrado, prohibido } from "../plataforma/errores.js";
import { enEmpresa } from "./contexto.js";

const cuerpoEmpresa = z.object({
  nombre: z.string().trim().min(1).max(160),
  actividad: z.string().trim().max(240).optional(),
});
const cuerpoMiembro = z.object({ email: z.string().trim().toLowerCase().pipe(z.email().max(254)) });

/**
 * Rutas que actúan dentro de una empresa. Toda ruta con `:empresaId` debe figurar aquí: la suite
 * de acceso cruzado (SEC-01) las recorre todas y falla si aparece una ruta no registrada.
 */
export const RUTAS_DE_EMPRESA = [
  { metodo: "GET", url: "/api/v1/empresas/:empresaId" },
  { metodo: "GET", url: "/api/v1/empresas/:empresaId/miembros" },
  { metodo: "POST", url: "/api/v1/empresas/:empresaId/miembros", cuerpo: { email: "nadie@ejemplo.test" } },
  { metodo: "DELETE", url: "/api/v1/empresas/:empresaId/miembros/:membresiaId" },
] as const;

export function rutasEmpresas(app: FastifyInstance, pool: Pool) {
  // Crear empresa: el creador queda como administrador (CORE.R01, CORE.R02).
  app.post("/api/v1/empresas", async (req, reply) => {
    const actor = exigirActor(req);
    const datos = cuerpoEmpresa.parse(req.body);
    const id = randomUUID();
    await enTransaccion(pool, { actorId: actor.usuarioId, tenantId: id }, async (c) => {
      await c.query("INSERT INTO app.tenant (id, nombre, actividad, creado_por) VALUES ($1, $2, $3, $4)", [
        id,
        datos.nombre,
        datos.actividad ?? null,
        actor.usuarioId,
      ]);
      await c.query("INSERT INTO app.membresia (tenant_id, usuario_id, rol) VALUES ($1, $2, 'admin')", [
        id,
        actor.usuarioId,
      ]);
      await auditar(c, { accion: "empresa.creada", objetivo: `empresa:${id}`, correlacion: req.id });
    });
    return reply.code(201).send({ empresa: { id, nombre: datos.nombre, actividad: datos.actividad ?? null } });
  });

  app.get<{ Params: { empresaId: string } }>("/api/v1/empresas/:empresaId", async (req) => {
    const actor = exigirActor(req);
    return enEmpresa(pool, actor.usuarioId, req.params.empresaId, async (c, m) => {
      const r = await c.query(
        `SELECT id, nombre, actividad, zona_horaria AS "zonaHoraria", moneda_base AS "monedaBase", creado_en AS "creadoEn"
           FROM app.tenant WHERE id = app.tenant_actual()`,
      );
      return { empresa: r.rows[0], miRol: m.rol };
    });
  });

  app.get<{ Params: { empresaId: string } }>("/api/v1/empresas/:empresaId/miembros", async (req) => {
    const actor = exigirActor(req);
    return enEmpresa(pool, actor.usuarioId, req.params.empresaId, async (c) => {
      const r = await c.query(
        `SELECT m.id, m.rol, u.email, u.nombre
           FROM app.membresia m JOIN app.usuario u ON u.id = m.usuario_id
          WHERE m.estado = 'activa' ORDER BY m.creada_en`,
      );
      return { miembros: r.rows };
    });
  });

  // Agregar a una persona ya registrada como usuario operativo. No se envían correos (sin servicios reales).
  app.post<{ Params: { empresaId: string } }>("/api/v1/empresas/:empresaId/miembros", async (req, reply) => {
    const actor = exigirActor(req);
    const datos = cuerpoMiembro.parse(req.body);
    const miembro = await enEmpresa(pool, actor.usuarioId, req.params.empresaId, async (c, m) => {
      if (m.rol !== "admin") throw prohibido("Solo el administrador puede agregar usuarios.");
      const u = await c.query<{ id: string }>("SELECT id FROM app.usuario WHERE email = $1 AND estado = 'activo'", [
        normalizarEmail(datos.email),
      ]);
      const usuario = u.rows[0];
      if (!usuario) throw new ErrorApp(404, "usuario_no_registrado", "No hay una cuenta registrada con ese correo.");
      const r = await c.query<{ id: string }>(
        `INSERT INTO app.membresia (tenant_id, usuario_id, rol) VALUES (app.tenant_actual(), $1, 'operativo')
         ON CONFLICT (tenant_id, usuario_id) WHERE estado = 'activa' DO NOTHING RETURNING id`,
        [usuario.id],
      );
      if (!r.rows[0]) throw new ErrorApp(409, "ya_es_miembro", "Esa persona ya pertenece a la empresa.");
      await auditar(c, {
        accion: "miembro.agregado",
        objetivo: `membresia:${r.rows[0].id}`,
        cambios: { usuario: usuario.id, rol: "operativo" },
        correlacion: req.id,
      });
      return { id: r.rows[0].id, rol: "operativo" as const };
    });
    return reply.code(201).send({ miembro });
  });

  // Revocar acceso: efecto inmediato en la siguiente petición (SEC-02).
  app.delete<{ Params: { empresaId: string; membresiaId: string } }>(
    "/api/v1/empresas/:empresaId/miembros/:membresiaId",
    async (req, reply) => {
      const actor = exigirActor(req);
      await enEmpresa(pool, actor.usuarioId, req.params.empresaId, async (c, m) => {
        if (m.rol !== "admin") throw prohibido("Solo el administrador puede quitar usuarios.");
        if (req.params.membresiaId === m.id) {
          throw new ErrorApp(409, "no_puede_quitarse", "El administrador no puede quitarse a sí mismo.");
        }
        const r = await c.query(
          `UPDATE app.membresia SET estado = 'revocada', revocada_en = now(), revocada_por = $2
            WHERE id::text = $1 AND tenant_id = app.tenant_actual() AND estado = 'activa'`,
          [req.params.membresiaId, actor.usuarioId],
        );
        if (r.rowCount === 0) throw noEncontrado();
        await auditar(c, { accion: "miembro.quitado", objetivo: `membresia:${req.params.membresiaId}`, correlacion: req.id });
      });
      return reply.code(204).send();
    },
  );
}
