import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { RUTAS_DE_EMPRESA } from "../../src/empresas/rutas.js";
import { enTransaccion } from "../../src/plataforma/db.js";
import { type Persona, crearEmpresa, hayBase, nuevaApp, registrar } from "../apoyo/entorno.js";

describe.skipIf(!hayBase)("SEC-01 · aislamiento entre empresas", () => {
  let ctx: Awaited<ReturnType<typeof nuevaApp>>;
  let a: Persona, b: Persona, empresaA: string, empresaB: string, membresiaB: string;

  beforeAll(async () => {
    ctx = await nuevaApp();
    a = await registrar(ctx.app, "a");
    b = await registrar(ctx.app, "b");
    empresaA = await crearEmpresa(ctx.app, a, "Empresa A");
    empresaB = await crearEmpresa(ctx.app, b, "Empresa B");
    const m = await ctx.app.inject({ method: "GET", url: `/api/v1/empresas/${empresaB}/miembros`, headers: { cookie: b.cookie } });
    membresiaB = m.json().miembros[0].id;
  });
  afterAll(async () => { await ctx.cerrar(); });

  it("toda ruta con :empresaId está registrada en la suite", () => {
    const conEmpresa = ctx.app.rutasRegistradas.filter((r) => r.url.includes(":empresaId"));
    const registradas = RUTAS_DE_EMPRESA.map((r) => `${r.metodo} ${r.url}`).sort();
    expect(conEmpresa.map((r) => `${r.metodo} ${r.url}`).sort()).toEqual(registradas);
  });

  it.each(RUTAS_DE_EMPRESA)("SEC-01 › $metodo $url: el usuario de A no alcanza la empresa B", async (ruta) => {
    const url = ruta.url.replace(":empresaId", empresaB).replace(":membresiaId", membresiaB);
    const r = await ctx.app.inject({
      method: ruta.metodo,
      url,
      headers: { cookie: a.cookie },
      ...("cuerpo" in ruta ? { payload: ruta.cuerpo } : {}),
    });
    expect(r.statusCode).toBe(404);
    // La respuesta es idéntica a la de una empresa inexistente: no revela que B existe.
    const inexistente = await ctx.app.inject({
      method: ruta.metodo,
      url: ruta.url.replace(":empresaId", "00000000-0000-4000-8000-000000000000").replace(":membresiaId", membresiaB),
      headers: { cookie: a.cookie },
      ...("cuerpo" in ruta ? { payload: ruta.cuerpo } : {}),
    });
    expect(r.json()).toEqual(inexistente.json());
  });

  it("SEC-01 › B sigue intacta tras los intentos de A", async () => {
    const m = await ctx.app.inject({ method: "GET", url: `/api/v1/empresas/${empresaB}/miembros`, headers: { cookie: b.cookie } });
    expect(m.json().miembros).toHaveLength(1);
    const yo = await ctx.app.inject({ method: "GET", url: "/api/v1/yo", headers: { cookie: a.cookie } });
    expect(yo.json().empresas.map((e: { empresaId: string }) => e.empresaId)).toEqual([empresaA]);
  });

  it("SEC.R04 › RLS en la base: con el contexto de A no se leen ni escriben filas de B", async () => {
    await enTransaccion(ctx.pool, { actorId: a.id, tenantId: empresaA }, async (c) => {
      const t = await c.query("SELECT id FROM app.tenant WHERE id = $1", [empresaB]);
      expect(t.rowCount).toBe(0);
      const m = await c.query("SELECT id FROM app.membresia WHERE tenant_id = $1", [empresaB]);
      expect(m.rowCount).toBe(0);
      const u = await c.query("UPDATE app.membresia SET rol = 'operativo' WHERE tenant_id = $1", [empresaB]);
      expect(u.rowCount).toBe(0);
    });
    await expect(
      enTransaccion(ctx.pool, { actorId: a.id, tenantId: empresaA }, (c) =>
        c.query("INSERT INTO app.membresia (tenant_id, usuario_id, rol) VALUES ($1, $2, 'admin')", [empresaB, a.id]),
      ),
    ).rejects.toThrow(/row-level security/);
  });

  it("SEC.R03 › un proceso sin contexto de empresa no ve ninguna empresa", async () => {
    await enTransaccion(ctx.pool, {}, async (c) => {
      const t = await c.query("SELECT count(*)::int AS n FROM app.tenant");
      const m = await c.query("SELECT count(*)::int AS n FROM app.membresia");
      expect(t.rows[0].n).toBe(0);
      expect(m.rows[0].n).toBe(0);
    });
  });
});
