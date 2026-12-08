import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { RUTAS_DE_EMPRESA } from "../../src/rutas-de-empresa.js";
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

  const pedir = (ruta: (typeof RUTAS_DE_EMPRESA)[number], empresa: string) => {
    let url = ruta.url.replace(":empresaId", empresa).replace(":membresiaId", membresiaB);
    for (const [k, v] of Object.entries(ruta.params ?? {})) url = url.replace(`:${k}`, v);
    return ctx.app.inject({
      method: ruta.metodo as "GET",
      url,
      headers: { cookie: a.cookie, ...(ruta.cabeceras ?? {}) },
      ...(ruta.cuerpo !== undefined ? { payload: ruta.cuerpo as object } : {}),
    });
  };

  it.each(RUTAS_DE_EMPRESA)("SEC-01 › $metodo $url: el usuario de A no alcanza la empresa B", async (ruta) => {
    const r = await pedir(ruta, empresaB);
    expect(r.statusCode).toBe(404);
    // La respuesta es idéntica a la de una empresa inexistente: no revela que B existe.
    const inexistente = await pedir(ruta, "00000000-0000-4000-8000-000000000000");
    expect(r.json()).toEqual(inexistente.json());
  });

  it("SEC-01 › A no puede leer ni modificar un objeto de B usando su propia empresa", async () => {
    const tipo = { clave: "cliente", nombre: "Cliente", campos: [{ clave: "nombre", nombre: "Nombre", tipo: "texto", obligatorio: true }] };
    await ctx.app.inject({ method: "POST", url: `/api/v1/empresas/${empresaB}/tipos`, headers: { cookie: b.cookie }, payload: tipo });
    await ctx.app.inject({ method: "POST", url: `/api/v1/empresas/${empresaA}/tipos`, headers: { cookie: a.cookie }, payload: tipo });
    const creado = await ctx.app.inject({
      method: "POST", url: `/api/v1/empresas/${empresaB}/tipos/cliente/objetos`, headers: { cookie: b.cookie },
      payload: { atributos: { nombre: "Cliente secreto de B" } },
    });
    const idB = creado.json().objeto.id;
    for (const sufijo of ["", "/historial", "/relaciones"]) {
      const r = await ctx.app.inject({ method: "GET", url: `/api/v1/empresas/${empresaA}/objetos/${idB}${sufijo}`, headers: { cookie: a.cookie } });
      expect(r.statusCode).toBe(404);
    }
    const p = await ctx.app.inject({
      method: "PATCH", url: `/api/v1/empresas/${empresaA}/objetos/${idB}`, headers: { cookie: a.cookie, "if-match": '"1"' },
      payload: { atributos: { nombre: "alterado" } },
    });
    expect(p.statusCode).toBe(404);
    const lista = await ctx.app.inject({ method: "GET", url: `/api/v1/empresas/${empresaA}/tipos/cliente/objetos`, headers: { cookie: a.cookie } });
    expect(JSON.stringify(lista.json())).not.toContain("secreto");
    // Una referencia de A no puede apuntar a un objeto de B.
    await ctx.app.inject({
      method: "POST", url: `/api/v1/empresas/${empresaA}/tipos`, headers: { cookie: a.cookie },
      payload: { clave: "venta", nombre: "Venta", campos: [{ clave: "cliente", nombre: "Cliente", tipo: "referencia", destino: "cliente" }] },
    });
    const ref = await ctx.app.inject({
      method: "POST", url: `/api/v1/empresas/${empresaA}/tipos/venta/objetos`, headers: { cookie: a.cookie }, payload: { atributos: { cliente: idB } },
    });
    expect(ref.statusCode).toBe(422);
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
