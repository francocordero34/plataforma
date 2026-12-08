import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { enTransaccion } from "../../src/plataforma/db.js";
import { CLAVE, URL_BASE, crearEmpresa, hayBase, nuevaApp, registrar } from "../apoyo/entorno.js";

const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe.skipIf(!hayBase)("OPS-03 · telemetría sin contenido privado", () => {
  let ctx: Awaited<ReturnType<typeof nuevaApp>>;
  beforeAll(async () => { ctx = await nuevaApp({ TELEMETRIA_CLAVE_SEUDONIMO: Buffer.alloc(32, 3).toString("base64") }); });
  afterAll(async () => { await ctx.cerrar(); });

  it("OPS-03 › registra ruta como plantilla y resultado, con IDs seudonimizados y sin datos privados", async () => {
    const p = await registrar(ctx.app, "tel");
    const empresa = await crearEmpresa(ctx.app, p, "Nombre privado de la empresa");
    await ctx.app.inject({ method: "GET", url: `/api/v1/empresas/${empresa}`, headers: { cookie: p.cookie } });
    await ctx.app.inject({ method: "POST", url: "/api/v1/sesion", payload: { email: p.email, clave: CLAVE } });
    await esperar(300); // la escritura es asíncrona para no frenar la respuesta

    const c = new pg.Client({ connectionString: URL_BASE });
    await c.connect();
    try {
      const filas = (await c.query("SELECT * FROM app.telemetria_evento WHERE ocurrido_en > now() - interval '1 minute'")).rows;
      const texto = JSON.stringify(filas);
      expect(texto).not.toContain(p.email);
      expect(texto).not.toContain(p.id);
      expect(texto).not.toContain(empresa);
      expect(texto).not.toContain("Nombre privado");
      expect(texto).not.toContain(CLAVE);
      const vista = filas.find((f) => f.evento === "GET /api/v1/empresas/:empresaId" && f.resultado === "ok");
      expect(vista).toBeDefined();
      expect(vista.tenant_seudonimo).toMatch(/^[A-Za-z0-9_-]{22}$/);
      expect(vista.usuario_seudonimo).toMatch(/^[A-Za-z0-9_-]{22}$/);
    } finally {
      await c.end();
    }
  });

  it("la aplicación solo puede insertar telemetría, no leerla ni borrarla", async () => {
    for (const sql of ["SELECT 1 FROM app.telemetria_evento", "DELETE FROM app.telemetria_evento"]) {
      await expect(enTransaccion(ctx.pool, {}, (c) => c.query(sql))).rejects.toThrow(/permission denied/);
    }
  });

  it("la base rechaza texto libre en el nombre del evento", async () => {
    await expect(
      enTransaccion(ctx.pool, {}, (c) =>
        c.query("INSERT INTO app.telemetria_evento (modulo, evento, resultado) VALUES ('x', 'contenido {\"cliente\": 1}', 'ok')"),
      ),
    ).rejects.toThrow(/check constraint/);
  });
});
