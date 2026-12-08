import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { enTransaccion } from "../../src/plataforma/db.js";
import { CLAVE, URL_BASE, crearEmpresa, hayBase, nuevaApp, registrar } from "../apoyo/entorno.js";

describe.skipIf(!hayBase)("CORE-04 · auditoría append-only", () => {
  let ctx: Awaited<ReturnType<typeof nuevaApp>>;
  let empresa: string;

  beforeAll(async () => {
    ctx = await nuevaApp();
    const admin = await registrar(ctx.app, "aud");
    const op = await registrar(ctx.app, "aud-op");
    empresa = await crearEmpresa(ctx.app, admin);
    await ctx.app.inject({ method: "POST", url: `/api/v1/empresas/${empresa}/miembros`, headers: { cookie: admin.cookie }, payload: { email: op.email } });
  });
  afterAll(async () => { await ctx.cerrar(); });

  const leer = async (sql: string, params: unknown[] = []) => {
    const c = new pg.Client({ connectionString: URL_BASE });
    await c.connect();
    try { return (await c.query(sql, params)).rows; } finally { await c.end(); }
  };

  it("CORE-04 › registra actor, acción, fecha y correlación de cada cambio de la empresa", async () => {
    const filas = await leer("SELECT accion, actor_id, correlacion, ocurrido_en FROM app.auditoria WHERE tenant_id = $1 ORDER BY id", [empresa]);
    expect(filas.map((f) => f.accion)).toEqual(["empresa.creada", "miembro.agregado"]);
    for (const f of filas) {
      expect(f.actor_id).toBeTruthy();
      expect(f.correlacion).toBeTruthy();
      expect(f.ocurrido_en).toBeInstanceOf(Date);
    }
  });

  it("la cadena de hash de la empresa está íntegra", async () => {
    const [r] = await leer("SELECT app.verificar_auditoria($1) AS roto", [empresa]);
    expect(r.roto).toBeNull();
  });

  it("SEC.R09 › la auditoría no guarda claves ni correos", async () => {
    const filas = await leer("SELECT cambios::text AS c, objetivo FROM app.auditoria");
    for (const f of filas) {
      const texto = `${f.c} ${f.objetivo}`;
      expect(texto).not.toContain("@");
      expect(texto).not.toContain(CLAVE);
      expect(texto).not.toMatch(/hash_clave|argon2/);
    }
  });

  it("la aplicación no puede leer, modificar, borrar ni insertar en la tabla directamente", async () => {
    for (const sql of [
      "SELECT 1 FROM app.auditoria LIMIT 1",
      "UPDATE app.auditoria SET accion = 'x'",
      "DELETE FROM app.auditoria",
      "INSERT INTO app.auditoria (accion, hash) VALUES ('x', '\\x00')",
    ]) {
      await expect(enTransaccion(ctx.pool, { tenantId: empresa }, (c) => c.query(sql))).rejects.toThrow(/permission denied/);
    }
  });

  it("ni el dueño de la tabla puede alterar un registro sin desactivar la protección", async () => {
    await expect(leer("UPDATE app.auditoria SET accion = 'alterada' WHERE tenant_id = $1", [empresa])).rejects.toThrow(/solo anexado/);
  });

  it("una alteración hecha saltando la protección se detecta", async () => {
    const c = new pg.Client({ connectionString: URL_BASE });
    await c.connect();
    try {
      await c.query("BEGIN");
      await c.query("ALTER TABLE app.auditoria DISABLE TRIGGER auditoria_inmutable");
      const r = await c.query("UPDATE app.auditoria SET accion = 'alterada' WHERE tenant_id = $1 AND accion = 'empresa.creada' RETURNING id", [empresa]);
      const [v] = (await c.query("SELECT app.verificar_auditoria($1) AS roto", [empresa])).rows;
      expect(v.roto).toBe(r.rows[0].id);
    } finally {
      await c.query("ROLLBACK");
      await c.end();
    }
  });
});
