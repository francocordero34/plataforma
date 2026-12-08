import type { FastifyInstance } from "fastify";
import type { Config } from "../config.js";
import type { Pool } from "../plataforma/db.js";
import { RUTAS_ESCENARIOS, rutasEscenarios } from "./escenarios.js";
import { RUTAS_EXPORTAR, rutasExportar } from "./exportar.js";
import { RUTAS_EXTRACTOS, rutasExtractos } from "./extractos.js";
import { RUTAS_OPERACIONES, rutasOperaciones } from "./operaciones.js";
import { RUTAS_PRESUPUESTO, rutasPresupuesto } from "./presupuesto.js";
import { RUTAS_REPORTES, rutasReportes } from "./reportes.js";

/** Finanzas operativas (fase 5, 03§3, ADR-022). No es contabilidad formal ni se conecta a bancos. */
export const RUTAS_FINANZAS = [
  ...RUTAS_OPERACIONES, ...RUTAS_REPORTES, ...RUTAS_PRESUPUESTO, ...RUTAS_ESCENARIOS, ...RUTAS_EXTRACTOS, ...RUTAS_EXPORTAR,
];

export function rutasFinanzas(app: FastifyInstance, pool: Pool, config: Config) {
  rutasOperaciones(app, pool);
  rutasReportes(app, pool);
  rutasPresupuesto(app, pool);
  rutasEscenarios(app, pool);
  rutasExtractos(app, pool, config);
  rutasExportar(app, pool);
}
