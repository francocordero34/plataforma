import { z } from "zod";
import { definicionCampo } from "../catalogo/campos.js";
import { configVista } from "../vistas/definicion.js";

/**
 * Formato estructurado de una propuesta de espacios (AI.R01). Todo lo que devuelve un proveedor de IA
 * se valida contra este esquema: si no calza, se descarta y se usa la plantilla básica.
 */
export const propuestaEspacios = z.object({
  espacios: z
    .array(
      z.object({
        clave: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/),
        nombre: z.string().trim().min(1).max(80),
        descripcion: z.string().max(240).default(""),
        campos: z.array(definicionCampo).min(1).max(40),
        vistas: z.array(z.object({ nombre: z.string().trim().min(1).max(80), config: configVista })).max(10).default([]),
      }),
    )
    .min(1)
    .max(12),
});
export type PropuestaEspacios = z.infer<typeof propuestaEspacios>;
type Espacio = z.input<typeof propuestaEspacios>["espacios"][number];

const texto = (clave: string, nombre: string, obligatorio = false) => ({ clave, nombre, tipo: "texto" as const, obligatorio });
const opcion = (clave: string, nombre: string, opciones: string[]) => ({ clave, nombre, tipo: "opcion" as const, opciones });
const tabla = (columnas: string[]) => ({ nombre: "Todos", config: { tipo: "tabla" as const, columnas } });
const kanban = (nombre: string, agruparPor: string, titulo: string) => ({ nombre, config: { tipo: "kanban" as const, agruparPor, titulo } });

const CLIENTES: Espacio = {
  clave: "clientes", nombre: "Clientes", descripcion: "Personas y empresas a las que vendes o atiendes.",
  campos: [texto("nombre", "Nombre", true), texto("contacto", "Contacto"), texto("correo", "Correo"), opcion("situacion", "Situación", ["Activo", "Potencial", "Inactivo"])],
  vistas: [tabla(["nombre", "contacto", "correo", "situacion"]), kanban("Por situación", "situacion", "nombre")],
};
const TAREAS: Espacio = {
  clave: "tareas", nombre: "Tareas", descripcion: "Lo que hay que hacer, con responsable y plazo.",
  campos: [
    texto("titulo", "Título", true), opcion("estado", "Estado", ["Pendiente", "En curso", "Hecha"]),
    texto("responsable", "Responsable"), { clave: "plazo", nombre: "Plazo", tipo: "fecha" },
  ],
  vistas: [tabla(["titulo", "estado", "responsable", "plazo"]), kanban("Por estado", "estado", "titulo")],
};
const PRODUCTOS: Espacio = {
  clave: "productos", nombre: "Productos y servicios", descripcion: "Lo que vendes, con su precio.",
  campos: [texto("nombre", "Nombre", true), { clave: "precio", nombre: "Precio", tipo: "dinero" }, texto("unidad", "Unidad")],
  vistas: [tabla(["nombre", "precio", "unidad"])],
};
const VENTAS: Espacio = {
  clave: "ventas", nombre: "Ventas", descripcion: "Oportunidades y ventas, de la cotización al cierre.",
  campos: [
    texto("detalle", "Detalle", true), { clave: "cliente", nombre: "Cliente", tipo: "referencia", destino: "clientes" },
    { clave: "monto", nombre: "Monto", tipo: "dinero" }, opcion("etapa", "Etapa", ["Prospecto", "Cotizada", "Ganada", "Perdida"]),
    { clave: "fecha", nombre: "Fecha", tipo: "fecha" },
  ],
  vistas: [tabla(["detalle", "cliente", "monto", "etapa", "fecha"]), kanban("Por etapa", "etapa", "detalle")],
};
const PROYECTOS: Espacio = {
  clave: "proyectos", nombre: "Proyectos", descripcion: "Trabajos con inicio, término y estado.",
  campos: [
    texto("nombre", "Nombre", true), { clave: "cliente", nombre: "Cliente", tipo: "referencia", destino: "clientes" },
    opcion("estado", "Estado", ["Por iniciar", "En curso", "Terminado"]),
    { clave: "inicio", nombre: "Inicio", tipo: "fecha" }, { clave: "termino", nombre: "Término", tipo: "fecha" },
  ],
  vistas: [tabla(["nombre", "cliente", "estado", "inicio", "termino"]), kanban("Por estado", "estado", "nombre")],
};
const ENCARGOS: Espacio = {
  clave: "encargos", nombre: "Encargos", descripcion: "Trabajos de asesoría por cliente y período.",
  campos: [
    texto("detalle", "Detalle", true), { clave: "cliente", nombre: "Cliente", tipo: "referencia", destino: "clientes" },
    texto("periodo", "Período"), opcion("estado", "Estado", ["Por hacer", "En revisión", "Entregado"]),
    { clave: "vence", nombre: "Vence", tipo: "fecha" },
  ],
  vistas: [tabla(["detalle", "cliente", "periodo", "estado", "vence"]), kanban("Por estado", "estado", "detalle")],
};

/** Plantilla básica de respaldo (CORE.R25): sirve para cualquier negocio y no depende de la IA. */
export const PLANTILLA_BASICA: PropuestaEspacios = propuestaEspacios.parse({ espacios: [CLIENTES, TAREAS] });

/** Reglas simples por palabras clave del proveedor simulado. No es IA: es un sustituto determinista para pruebas. */
export function propuestaSimulada(descripcion: string): PropuestaEspacios {
  const t = descripcion.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const tiene = (...p: string[]) => p.some((x) => t.includes(x));
  const espacios: Espacio[] = [CLIENTES];
  if (tiene("venta", "vend", "tienda", "comercio", "producto", "repuesto", "ferreter", "almacen", "distribu")) espacios.push(PRODUCTOS, VENTAS);
  if (tiene("proyecto", "obra", "construcc", "instalac", "diseno", "agencia")) espacios.push(PROYECTOS);
  if (tiene("contab", "contador", "asesor", "consultor", "tributar", "auditor")) espacios.push(ENCARGOS);
  espacios.push(TAREAS);
  return propuestaEspacios.parse({ espacios });
}
