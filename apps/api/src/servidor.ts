import pg from "pg";
import { construirApp } from "./app.js";
import { cargarConfig } from "./config.js";

const config = cargarConfig();
const pool = config.DATABASE_URL ? new pg.Pool({ connectionString: config.DATABASE_URL, max: 10 }) : undefined;

const app = await construirApp(
  config,
  pool ? { pool, verificarBase: async () => void (await pool.query("select 1")) } : {},
);

await app.listen({ port: config.PORT, host: "0.0.0.0" });

for (const senal of ["SIGINT", "SIGTERM"] as const) {
  process.on(senal, async () => {
    await app.close();
    await pool?.end();
    process.exit(0);
  });
}
