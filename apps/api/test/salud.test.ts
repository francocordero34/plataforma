import { describe, expect, it } from "vitest";
import { construirApp } from "../src/app.js";
import { cargarConfig } from "../src/config.js";

const config = cargarConfig({ NODE_ENV: "pruebas", LOG_LEVEL: "fatal" });

describe("GET /api/v1/salud", () => {
  it("responde ok sin base configurada", async () => {
    const app = await construirApp(config);
    const res = await app.inject({ method: "GET", url: "/api/v1/salud" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ estado: "ok", base: "sin_configurar", entorno: "pruebas" });
  });

  it("responde 503 si la base falla", async () => {
    const app = await construirApp(config, { verificarBase: async () => { throw new Error("caída"); } });
    const res = await app.inject({ method: "GET", url: "/api/v1/salud" });
    expect(res.statusCode).toBe(503);
    expect(res.json().base).toBe("error");
  });
});

describe("cargarConfig", () => {
  it("rechaza un entorno desconocido", () => {
    expect(() => cargarConfig({ NODE_ENV: "otro" })).toThrow(/Configuración inválida/);
  });
});
