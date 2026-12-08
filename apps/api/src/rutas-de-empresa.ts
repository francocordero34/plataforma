import { RUTAS_AUTOMATIZACIONES } from "./automatizaciones/rutas.js";
import { RUTAS_CATALOGO } from "./catalogo/rutas.js";
import { RUTAS_COMERCIAL } from "./comercial/rutas.js";
import { RUTAS_FINANZAS } from "./finanzas/rutas.js";
import { RUTAS_IA } from "./ia/rutas.js";
import { RUTAS_DE_EMPRESA as RUTAS_EMPRESAS } from "./empresas/rutas.js";
import { RUTAS_PROCESOS } from "./procesos/rutas.js";
import { RUTAS_RECURSOS } from "./recursos/rutas.js";
import { RUTAS_RESOLUCION } from "./resolucion/rutas.js";
import { RUTAS_VISTAS } from "./vistas/rutas.js";

export interface RutaDeEmpresa {
  metodo: string;
  url: string;
  cuerpo?: unknown;
  params?: Record<string, string>;
  cabeceras?: Record<string, string>;
}

/**
 * Inventario de todas las rutas que actúan dentro de una empresa. La suite de acceso cruzado
 * (SEC-01) las recorre todas y falla si la aplicación expone una ruta con :empresaId que no esté aquí.
 */
export const RUTAS_DE_EMPRESA: readonly RutaDeEmpresa[] = [...RUTAS_EMPRESAS, ...RUTAS_CATALOGO, ...RUTAS_VISTAS, ...RUTAS_PROCESOS, ...RUTAS_RESOLUCION, ...RUTAS_RECURSOS, ...RUTAS_AUTOMATIZACIONES, ...RUTAS_IA, ...RUTAS_COMERCIAL, ...RUTAS_FINANZAS];
