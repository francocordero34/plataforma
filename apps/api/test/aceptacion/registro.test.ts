import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CLAVE, crearEmpresa, emailSintetico, hayBase, nuevaApp, registrar } from "../apoyo/entorno.js";

describe.skipIf(!hayBase)("CORE-01 (parcial: el plan FREE llega en 1g) · registro y empresa", () => {
  let ctx: Awaited<ReturnType<typeof nuevaApp>>;
  beforeAll(async () => { ctx = await nuevaApp(); });
  afterAll(async () => { await ctx.cerrar(); });

  it("CORE-01 › registra sin RUT ni medio de pago y crea la empresa con el creador como admin", async () => {
    const p = await registrar(ctx.app);
    const empresaId = await crearEmpresa(ctx.app, p, "Taller sintético");
    const yo = await ctx.app.inject({ method: "GET", url: "/api/v1/yo", headers: { cookie: p.cookie } });
    expect(yo.json().empresas).toEqual([{ empresaId, nombre: "Taller sintético", rol: "admin" }]);
  });

  it("normaliza el correo y rechaza duplicados", async () => {
    const email = emailSintetico();
    const a = await ctx.app.inject({ method: "POST", url: "/api/v1/registro", payload: { email: `  ${email.toUpperCase()} `, clave: CLAVE } });
    expect(a.statusCode).toBe(201);
    const b = await ctx.app.inject({ method: "POST", url: "/api/v1/registro", payload: { email, clave: CLAVE } });
    expect(b.statusCode).toBe(409);
  });

  it("rechaza claves cortas con mensaje en español", async () => {
    const r = await ctx.app.inject({ method: "POST", url: "/api/v1/registro", payload: { email: emailSintetico(), clave: "corta" } });
    expect(r.statusCode).toBe(400);
    expect(r.json().error.mensaje).toMatch(/al menos 12 caracteres/);
  });

  it("inicia sesión con la clave correcta y no revela si el correo existe", async () => {
    const p = await registrar(ctx.app);
    const ok = await ctx.app.inject({ method: "POST", url: "/api/v1/sesion", payload: { email: p.email, clave: CLAVE } });
    expect(ok.statusCode).toBe(201);
    const mala = await ctx.app.inject({ method: "POST", url: "/api/v1/sesion", payload: { email: p.email, clave: "otra-clave-cualquiera" } });
    const inexistente = await ctx.app.inject({ method: "POST", url: "/api/v1/sesion", payload: { email: emailSintetico(), clave: CLAVE } });
    expect(mala.statusCode).toBe(401);
    expect(inexistente.json()).toEqual(mala.json());
  });

  it("las rutas privadas exigen sesión", async () => {
    const r = await ctx.app.inject({ method: "GET", url: "/api/v1/yo" });
    expect(r.statusCode).toBe(401);
  });

  it("SEC.R08 › limita los intentos de inicio de sesión por minuto", async () => {
    const limitada = await nuevaApp({ LIMITE_ACCESO_POR_MINUTO: "3" });
    try {
      const codigos = [];
      for (let i = 0; i < 4; i++) {
        const r = await limitada.app.inject({ method: "POST", url: "/api/v1/sesion", payload: { email: emailSintetico(), clave: CLAVE } });
        codigos.push(r.statusCode);
      }
      expect(codigos).toEqual([401, 401, 401, 429]);
      const ultimo = await limitada.app.inject({ method: "POST", url: "/api/v1/sesion", payload: { email: emailSintetico(), clave: CLAVE } });
      expect(ultimo.json().error.codigo).toBe("demasiados_intentos");
    } finally {
      await limitada.cerrar();
    }
  });
});
