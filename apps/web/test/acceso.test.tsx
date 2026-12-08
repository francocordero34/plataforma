import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { App } from "../src/App";
import { EMPRESA, PLAN, YO, servidorFalso } from "./servidor-falso";

const NO_AUTENTICADO = { estado: 401, cuerpo: { error: { codigo: "no_autenticado", mensaje: "Debes iniciar sesión." } } };

describe("CORE.R01 · acceso a la web", () => {
  it("sin sesión muestra el inicio de sesión, con etiquetas visibles", async () => {
    servidorFalso({ "GET /yo": NO_AUTENTICADO });
    render(<App />);
    expect(await screen.findByRole("heading", { name: "Inicia sesión" })).toBeTruthy();
    expect(screen.getByLabelText("Correo")).toBeTruthy();
    expect(screen.getByLabelText("Clave")).toBeTruthy();
  });

  it("CORE.R23 › un error de la API se anuncia con un mensaje comprensible", async () => {
    servidorFalso({
      "GET /yo": NO_AUTENTICADO,
      "POST /sesion": { estado: 401, cuerpo: { error: { codigo: "credenciales_invalidas", mensaje: "Correo o clave incorrectos." } } },
    });
    const u = userEvent.setup();
    render(<App />);
    await u.type(await screen.findByLabelText("Correo"), "ana@ejemplo.test");
    await u.type(screen.getByLabelText("Clave"), "clave-equivocada");
    await u.click(screen.getByRole("button", { name: "Entrar" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Correo o clave incorrectos.");
  });

  it("CORE.R01 › el registro no pide RUT ni medio de pago", async () => {
    const llamadas = servidorFalso({ "GET /yo": NO_AUTENTICADO, "POST /registro": { estado: 201, cuerpo: {} } });
    const u = userEvent.setup();
    render(<App />);
    await u.click(await screen.findByRole("button", { name: "Crear cuenta" }));
    expect(screen.getByText("No pedimos RUT ni medio de pago para empezar.")).toBeTruthy();
    expect(screen.queryByLabelText(/RUT|tarjeta/i)).toBeNull();
    await u.type(screen.getByLabelText("Correo"), "nueva@ejemplo.test");
    await u.type(screen.getByLabelText("Clave"), "una-clave-larga-sintetica");
    await u.click(screen.getAllByRole("button", { name: "Crear cuenta" }).at(-1)!);
    expect(llamadas.find((l) => l.ruta === "/registro")?.cuerpo).toEqual({ email: "nueva@ejemplo.test", clave: "una-clave-larga-sintetica" });
  });

  it("SEC.R02 › con MFA activo pide el código antes de entrar", async () => {
    let conSesion = false;
    servidorFalso({
      "GET /yo": () => (conSesion ? { cuerpo: YO } : NO_AUTENTICADO),
      "POST /sesion": { cuerpo: { mfaRequerido: true, desafio: "desafio-sintetico" } },
      "POST /sesion/mfa": () => { conSesion = true; return { estado: 201, cuerpo: { ok: true } }; },
      [`GET /empresas/${EMPRESA}/plan`]: { cuerpo: PLAN },
    });
    const u = userEvent.setup();
    render(<App />);
    await u.type(await screen.findByLabelText("Correo"), "ana@ejemplo.test");
    await u.type(screen.getByLabelText("Clave"), "una-clave-larga-sintetica");
    await u.click(screen.getByRole("button", { name: "Entrar" }));
    await u.type(await screen.findByLabelText("Código de verificación"), "123456");
    await u.click(screen.getByRole("button", { name: "Verificar" }));
    expect(await screen.findByRole("heading", { name: "Hola, Ana" })).toBeTruthy();
  });

  it("sin empresas, lleva a crear la primera", async () => {
    servidorFalso({ "GET /yo": { cuerpo: { ...YO, empresas: [] } } });
    render(<App />);
    expect(await screen.findByRole("heading", { name: "Tu negocio" })).toBeTruthy();
    expect(location.pathname).toBe("/empresas/nueva");
  });
});

describe("CORE.R01 · primera empresa", () => {
  it("CORE.R24 › al crear la empresa pasa directo al asistente de bienvenida (sin volver al formulario)", async () => {
    let creada = false;
    const conEmpresa = { ...YO };
    servidorFalso({
      "GET /yo": () => ({ cuerpo: creada ? conEmpresa : { ...YO, empresas: [] } }),
      "POST /empresas": () => { creada = true; return { estado: 201, cuerpo: { empresa: { id: EMPRESA } } }; },
      [`GET /empresas/${EMPRESA}/plan`]: { cuerpo: PLAN },
    });
    const u = userEvent.setup();
    render(<App />);
    await u.type(await screen.findByLabelText("Nombre del negocio"), "Ferretería Sintética");
    await u.click(screen.getByRole("button", { name: "Crear empresa" }));
    expect(await screen.findByRole("heading", { name: "Preparemos tu espacio de trabajo" })).toBeTruthy();
    expect(location.pathname).toBe(`/e/${EMPRESA}/bienvenida`);
  });
});
