import { generate } from "otplib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cargarConfig } from "../../src/config.js";
import { CLAVE, type Persona, hayBase, nuevaApp, registrar } from "../apoyo/entorno.js";

const ahora = () => Math.floor(Date.now() / 1000);

describe("configuración de MFA", () => {
  it("SEC.R02 › producción exige clave de cifrado para MFA", () => {
    expect(() => cargarConfig({ NODE_ENV: "produccion" })).toThrow(/MFA_CLAVE_CIFRADO/);
  });
});

describe.skipIf(!hayBase)("SEC-04 · MFA con TOTP", () => {
  let ctx: Awaited<ReturnType<typeof nuevaApp>>;
  let p: Persona;
  let secreto: string;
  let recuperacion: string[];

  const iniciar = () =>
    ctx.app.inject({ method: "POST", url: "/api/v1/sesion", payload: { email: p.email, clave: CLAVE } });
  const segundoPaso = (desafio: string, codigo: string) =>
    ctx.app.inject({ method: "POST", url: "/api/v1/sesion/mfa", payload: { desafio, codigo } });

  beforeAll(async () => {
    ctx = await nuevaApp({ LIMITE_ACCESO_POR_MINUTO: "100" });
    p = await registrar(ctx.app, "mfa");
  });
  afterAll(async () => { await ctx.cerrar(); });

  it("SEC-04 › activa MFA solo tras confirmar un código válido", async () => {
    const alta = await ctx.app.inject({ method: "POST", url: "/api/v1/mfa/alta", headers: { cookie: p.cookie } });
    expect(alta.statusCode).toBe(200);
    secreto = alta.json().secreto;
    expect(alta.json().uri).toMatch(/^otpauth:\/\/totp\//);

    const malo = await ctx.app.inject({ method: "POST", url: "/api/v1/mfa/confirmar", headers: { cookie: p.cookie }, payload: { codigo: "000000" } });
    expect(malo.statusCode).toBe(400);

    const codigo = await generate({ secret: secreto });
    const ok = await ctx.app.inject({ method: "POST", url: "/api/v1/mfa/confirmar", headers: { cookie: p.cookie }, payload: { codigo } });
    expect(ok.statusCode).toBe(200);
    recuperacion = ok.json().codigosRecuperacion;
    expect(recuperacion).toHaveLength(10);

    const yo = await ctx.app.inject({ method: "GET", url: "/api/v1/yo", headers: { cookie: p.cookie } });
    expect(yo.json().usuario.mfaActivo).toBe(true);
  });

  it("SEC-04 › con MFA, la clave sola no abre sesión", async () => {
    const r = await iniciar();
    expect(r.statusCode).toBe(200);
    expect(r.json().mfaRequerido).toBe(true);
    expect(r.cookies.find((c) => c.name === "sesion")).toBeUndefined();
  });

  it("SEC-04 › un código válido abre sesión y no puede reutilizarse", async () => {
    // El código del paso actual ya se usó al confirmar; el del paso siguiente cae dentro de la tolerancia.
    const codigo = await generate({ secret: secreto, epoch: ahora() + 30 });
    const d1 = (await iniciar()).json().desafio;
    const ok = await segundoPaso(d1, codigo);
    expect(ok.statusCode).toBe(201);
    expect(ok.cookies.find((c) => c.name === "sesion")).toBeDefined();

    const d2 = (await iniciar()).json().desafio;
    const repetido = await segundoPaso(d2, codigo);
    expect(repetido.statusCode).toBe(401);
  });

  it("SEC-04 › un desafío ya usado no sirve otra vez", async () => {
    const d = (await iniciar()).json().desafio;
    expect((await segundoPaso(d, recuperacion[0]!)).statusCode).toBe(201);
    expect((await segundoPaso(d, recuperacion[1]!)).statusCode).toBe(401);
  });

  it("SEC-04 › cada código de recuperación sirve una sola vez", async () => {
    const d1 = (await iniciar()).json().desafio;
    expect((await segundoPaso(d1, recuperacion[0]!)).statusCode).toBe(401); // ya usado en la prueba anterior
    expect((await segundoPaso(d1, recuperacion[2]!.toUpperCase())).statusCode).toBe(201);
  });

  it("SEC-04 › el desafío se bloquea tras 5 intentos fallidos", async () => {
    const d = (await iniciar()).json().desafio;
    for (let i = 0; i < 5; i++) expect((await segundoPaso(d, "111111")).statusCode).toBe(401);
    const tarde = await segundoPaso(d, recuperacion[3]!);
    expect(tarde.statusCode).toBe(401);
    expect(tarde.json().error.codigo).toBe("desafio_invalido");
  });

  it("SEC-04 › desactivar MFA exige un código válido", async () => {
    const sinCodigo = await ctx.app.inject({ method: "POST", url: "/api/v1/mfa/desactivar", headers: { cookie: p.cookie }, payload: { codigo: "222222" } });
    expect(sinCodigo.statusCode).toBe(400);
    const ok = await ctx.app.inject({ method: "POST", url: "/api/v1/mfa/desactivar", headers: { cookie: p.cookie }, payload: { codigo: recuperacion[4] } });
    expect(ok.statusCode).toBe(200);
    expect((await iniciar()).statusCode).toBe(201);
  });
});
