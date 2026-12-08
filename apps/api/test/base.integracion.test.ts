import pg from "pg";
import { describe, expect, it } from "vitest";

const url = process.env.DATABASE_URL;

// Solo corre con una base real (CI la provee). Localmente se salta si no hay DATABASE_URL.
describe.skipIf(!url)("base de datos", () => {
  it("tiene las migraciones aplicadas y el rol sin BYPASSRLS", async () => {
    const cliente = new pg.Client({ connectionString: url });
    await cliente.connect();
    try {
      const rol = await cliente.query("select rolbypassrls from pg_roles where rolname = 'plataforma_app'");
      expect(rol.rows[0]?.rolbypassrls).toBe(false);
      const ext = await cliente.query("select 1 from pg_extension where extname = 'pgcrypto'");
      expect(ext.rowCount).toBe(1);
    } finally {
      await cliente.end();
    }
  });
});
