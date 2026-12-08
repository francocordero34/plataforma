import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CLAVE, crearEmpresa, hayBase, nuevaApp, registrar } from "../apoyo/entorno.js";

describe.skipIf(!hayBase)("SEC-02 · revocación y roles", () => {
  let ctx: Awaited<ReturnType<typeof nuevaApp>>;
  beforeAll(async () => { ctx = await nuevaApp(); });
  afterAll(async () => { await ctx.cerrar(); });

  it("SEC-02 › cerrar sesión invalida el token en la petición siguiente", async () => {
    const p = await registrar(ctx.app);
    const salir = await ctx.app.inject({ method: "DELETE", url: "/api/v1/sesion", headers: { cookie: p.cookie } });
    expect(salir.statusCode).toBe(204);
    const yo = await ctx.app.inject({ method: "GET", url: "/api/v1/yo", headers: { cookie: p.cookie } });
    expect(yo.statusCode).toBe(401);
  });

  it("SEC-02 › cerrar todas las sesiones revoca las de otros equipos", async () => {
    const p = await registrar(ctx.app);
    const otra = await ctx.app.inject({ method: "POST", url: "/api/v1/sesion", payload: { email: p.email, clave: CLAVE } });
    const cookieOtra = `sesion=${otra.cookies.find((c) => c.name === "sesion")?.value}`;
    const r = await ctx.app.inject({ method: "DELETE", url: "/api/v1/sesiones", headers: { cookie: p.cookie } });
    expect(r.json().cerradas).toBe(2);
    const yo = await ctx.app.inject({ method: "GET", url: "/api/v1/yo", headers: { cookie: cookieOtra } });
    expect(yo.statusCode).toBe(401);
  });

  it("SEC-02 › quitar a un miembro corta su acceso a la empresa de inmediato", async () => {
    const admin = await registrar(ctx.app, "admin");
    const op = await registrar(ctx.app, "op");
    const empresa = await crearEmpresa(ctx.app, admin);
    const alta = await ctx.app.inject({
      method: "POST", url: `/api/v1/empresas/${empresa}/miembros`, headers: { cookie: admin.cookie }, payload: { email: op.email },
    });
    expect(alta.statusCode).toBe(201);
    expect(alta.json().miembro.rol).toBe("operativo");
    const antes = await ctx.app.inject({ method: "GET", url: `/api/v1/empresas/${empresa}`, headers: { cookie: op.cookie } });
    expect(antes.statusCode).toBe(200);

    const baja = await ctx.app.inject({
      method: "DELETE", url: `/api/v1/empresas/${empresa}/miembros/${alta.json().miembro.id}`, headers: { cookie: admin.cookie },
    });
    expect(baja.statusCode).toBe(204);
    const despues = await ctx.app.inject({ method: "GET", url: `/api/v1/empresas/${empresa}`, headers: { cookie: op.cookie } });
    expect(despues.statusCode).toBe(404);
  });

  it("un usuario operativo no puede agregar ni quitar miembros", async () => {
    const admin = await registrar(ctx.app, "admin");
    const op = await registrar(ctx.app, "op");
    const tercero = await registrar(ctx.app, "t");
    const empresa = await crearEmpresa(ctx.app, admin);
    await ctx.app.inject({ method: "POST", url: `/api/v1/empresas/${empresa}/miembros`, headers: { cookie: admin.cookie }, payload: { email: op.email } });
    const alta = await ctx.app.inject({
      method: "POST", url: `/api/v1/empresas/${empresa}/miembros`, headers: { cookie: op.cookie }, payload: { email: tercero.email },
    });
    expect(alta.statusCode).toBe(403);
    const miembros = await ctx.app.inject({ method: "GET", url: `/api/v1/empresas/${empresa}/miembros`, headers: { cookie: admin.cookie } });
    const idAdmin = miembros.json().miembros.find((m: { rol: string }) => m.rol === "admin").id;
    const baja = await ctx.app.inject({ method: "DELETE", url: `/api/v1/empresas/${empresa}/miembros/${idAdmin}`, headers: { cookie: op.cookie } });
    expect(baja.statusCode).toBe(403);
  });
});
