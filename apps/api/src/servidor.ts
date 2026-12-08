import pg from "pg";
import { construirApp } from "./app.js";
import { cargarConfig } from "./config.js";
import { procesarOutbox } from "./plataforma/eventos.js";

const config = cargarConfig();
const pool = config.DATABASE_URL ? new pg.Pool({ connectionString: config.DATABASE_URL, max: 10 }) : undefined;

const app = await construirApp(
  config,
  pool ? { pool, verificarBase: async () => void (await pool.query("select 1")) } : {},
);

await app.listen({ port: config.PORT, host: config.HOST });

// Publicador del outbox: entrega los eventos pendientes a sus consumidores (automatizaciones, ventas
// desde cotizaciones aceptadas). Cada evento se procesa una sola vez; si hay varios servidores, la
// base reparte los eventos sin duplicarlos (reclamar_eventos con SKIP LOCKED).
let publicando = false;
const publicador = pool && config.OUTBOX_INTERVALO_MS > 0
  ? setInterval(async () => {
      if (publicando) return;
      publicando = true;
      try {
        await procesarOutbox(pool);
      } catch (err) {
        app.log.error({ err }, "falló la entrega de eventos");
      } finally {
        publicando = false;
      }
    }, config.OUTBOX_INTERVALO_MS)
  : undefined;

for (const senal of ["SIGINT", "SIGTERM"] as const) {
  process.on(senal, async () => {
    if (publicador) clearInterval(publicador);
    await app.close();
    await pool?.end();
    process.exit(0);
  });
}
