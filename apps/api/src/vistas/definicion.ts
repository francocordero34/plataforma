import { z } from "zod";
import type { DefinicionCampo } from "../catalogo/campos.js";

const campo = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/);
const operador = z.enum(["igual", "distinto", "contiene", "mayor", "mayor_igual", "menor", "menor_igual", "vacio", "no_vacio"]);

export const filtro = z.object({ campo, operador, valor: z.union([z.string().max(500), z.boolean()]).optional() });
export type Filtro = z.infer<typeof filtro>;
export const orden = z.object({ campo, direccion: z.enum(["asc", "desc"]).default("asc") });
export type Orden = z.infer<typeof orden>;

const comun = {
  filtros: z.array(filtro).max(20).default([]),
  orden: z.array(orden).max(5).default([]),
};

/** Configuración por tipo de vista. Todas leen los mismos objetos; ninguna duplica datos. */
export const configVista = z.discriminatedUnion("tipo", [
  z.object({ tipo: z.literal("tabla"), columnas: z.array(campo).min(1).max(50), ...comun }),
  z.object({ tipo: z.literal("kanban"), agruparPor: campo, titulo: campo, ...comun }),
  z.object({ tipo: z.literal("calendario"), fecha: campo, titulo: campo, ...comun }),
  z.object({ tipo: z.literal("gantt"), inicio: campo, fin: campo, titulo: campo, ...comun }),
  z.object({ tipo: z.literal("diagrama"), titulo: campo, enlace: campo, ...comun }),
  z.object({
    tipo: z.literal("formulario"),
    secciones: z.array(z.object({ titulo: z.string().max(80), campos: z.array(campo).min(1).max(50) })).min(1).max(20),
  }),
  z.object({ tipo: z.literal("documento"), titulo: campo, campos: z.array(campo).min(1).max(50) }),
]);
export type ConfigVista = z.infer<typeof configVista>;

const OPERADORES_POR_TIPO: Record<DefinicionCampo["tipo"], Filtro["operador"][]> = {
  texto: ["igual", "distinto", "contiene", "vacio", "no_vacio"],
  numero: ["igual", "distinto", "mayor", "mayor_igual", "menor", "menor_igual", "vacio", "no_vacio"],
  dinero: ["mayor", "mayor_igual", "menor", "menor_igual", "vacio", "no_vacio"],
  fecha: ["igual", "distinto", "mayor", "mayor_igual", "menor", "menor_igual", "vacio", "no_vacio"],
  booleano: ["igual", "vacio", "no_vacio"],
  opcion: ["igual", "distinto", "vacio", "no_vacio"],
  referencia: ["igual", "distinto", "vacio", "no_vacio"],
};

/** Comprueba que la vista solo use campos existentes y del tipo adecuado. Devuelve errores legibles. */
export function validarConfig(config: ConfigVista, campos: DefinicionCampo[]): string[] {
  const porClave = new Map(campos.map((c) => [c.clave, c]));
  const errores: string[] = [];
  const exigir = (clave: string, tipos?: DefinicionCampo["tipo"][], papel = "campo") => {
    const c = porClave.get(clave);
    if (!c) {
      errores.push(`La vista usa un campo que no existe: ${clave}.`);
      return;
    }
    if (tipos && !tipos.includes(c.tipo)) errores.push(`«${c.nombre}» no sirve como ${papel}.`);
  };
  switch (config.tipo) {
    case "tabla":
      config.columnas.forEach((k) => exigir(k));
      break;
    case "kanban":
      exigir(config.agruparPor, ["opcion"], "columna de Kanban");
      exigir(config.titulo);
      break;
    case "calendario":
      exigir(config.fecha, ["fecha"], "fecha de calendario");
      exigir(config.titulo);
      break;
    case "gantt":
      exigir(config.inicio, ["fecha"], "inicio");
      exigir(config.fin, ["fecha"], "fin");
      exigir(config.titulo);
      break;
    case "diagrama":
      exigir(config.enlace, ["referencia"], "enlace del diagrama");
      exigir(config.titulo);
      break;
    case "formulario":
      config.secciones.flatMap((s) => s.campos).forEach((k) => exigir(k));
      break;
    case "documento":
      exigir(config.titulo);
      config.campos.forEach((k) => exigir(k));
      break;
  }
  if ("filtros" in config) {
    for (const f of config.filtros) {
      const c = porClave.get(f.campo);
      if (!c) {
        errores.push(`El filtro usa un campo que no existe: ${f.campo}.`);
        continue;
      }
      if (!OPERADORES_POR_TIPO[c.tipo].includes(f.operador)) errores.push(`«${c.nombre}» no admite el filtro «${f.operador}».`);
      if (!["vacio", "no_vacio"].includes(f.operador) && f.valor === undefined) errores.push(`Falta el valor del filtro sobre «${c.nombre}».`);
    }
    for (const o of config.orden) {
      const c = porClave.get(o.campo);
      if (!c) errores.push(`El orden usa un campo que no existe: ${o.campo}.`);
      else if (c.tipo === "referencia") errores.push(`No se puede ordenar por «${c.nombre}».`);
    }
  }
  return errores;
}
