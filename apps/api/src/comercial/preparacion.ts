import type { DefinicionCampo } from "../catalogo/campos.js";
import { crearTipo, datosInvalidos, leerTipo, versionarTipo } from "../catalogo/servicio.js";
import type { Cliente } from "../plataforma/db.js";
import { ErrorApp } from "../plataforma/errores.js";

/**
 * Clientes, productos y oportunidades son tipos del catálogo (COM.R01–R03): la empresa puede agregarles
 * campos, verlos en tabla o Kanban y tienen historial. El módulo comercial solo necesita que existan con
 * unos campos base; si la empresa ya los tiene (por ejemplo, desde el asistente) se agregan los que falten
 * sin tocar los demás. Las etapas del pipeline son un punto de partida editable, no un parámetro comercial.
 */

export const TIPO_CLIENTES = "clientes";
export const TIPO_PRODUCTOS = "productos";
export const TIPO_OPORTUNIDADES = "oportunidades";
export const TIPO_PROYECTOS = "proyectos";

export const t = (clave: string, nombre: string, obligatorio = false): DefinicionCampo => ({ clave, nombre, tipo: "texto", obligatorio, maxLongitud: 2000 });
const ETAPAS = ["Prospecto", "Calificada", "Cotizada", "Ganada", "Perdida"];

const BASE: TipoBase[] = [
  {
    clave: TIPO_CLIENTES,
    nombre: "Clientes",
    campos: [
      t("nombre", "Nombre", true),
      t("identificacion", "Identificación (RUT u otra)"),
      t("contacto", "Contacto"),
      t("correo", "Correo"),
      t("telefono", "Teléfono"),
      t("condicion_pago", "Condiciones de pago"),
      t("moneda", "Moneda habitual (ISO, p. ej. CLP)"),
    ],
  },
  {
    clave: TIPO_PRODUCTOS,
    nombre: "Productos y servicios",
    campos: [
      t("nombre", "Nombre", true),
      { clave: "clase", nombre: "Clase", tipo: "opcion", opciones: ["Producto", "Servicio"], obligatorio: false },
      t("unidad", "Unidad"),
      { clave: "precio", nombre: "Precio", tipo: "dinero", obligatorio: false },
      { clave: "costo", nombre: "Costo", tipo: "dinero", obligatorio: false },
      t("descripcion", "Descripción"),
    ],
  },
  {
    clave: TIPO_OPORTUNIDADES,
    nombre: "Oportunidades",
    campos: [
      t("nombre", "Nombre", true),
      { clave: "cliente", nombre: "Cliente", tipo: "referencia", destino: TIPO_CLIENTES, obligatorio: false },
      { clave: "etapa", nombre: "Etapa", tipo: "opcion", opciones: ETAPAS, predeterminado: "Prospecto", obligatorio: false },
      { clave: "valor_esperado", nombre: "Valor esperado", tipo: "dinero", obligatorio: false },
      t("responsable", "Responsable"),
      { clave: "cierre_estimado", nombre: "Cierre estimado", tipo: "fecha", obligatorio: false },
    ],
  },
];

export async function tipoOpcional(c: Cliente, clave: string) {
  try { return await leerTipo(c, clave); } catch { return null; }
}

export interface TipoBase { clave: string; nombre: string; campos: DefinicionCampo[] }

/** Crea los tipos que falten y agrega a los existentes los campos base que no tengan, sin borrar nada. */
export async function prepararTipos(c: Cliente, actorId: string, tipos: TipoBase[], modulo: string) {
  const resultado: { tipo: string; accion: "creado" | "ampliado" | "sin_cambios"; camposAgregados: string[] }[] = [];
  for (const b of tipos) {
    const actual = await tipoOpcional(c, b.clave);
    if (!actual) {
      await crearTipo(c, actorId, b);
      resultado.push({ tipo: b.clave, accion: "creado", camposAgregados: b.campos.map((x) => x.clave) });
      continue;
    }
    const faltan: DefinicionCampo[] = [];
    for (const campo of b.campos) {
      const existente = actual.campos.find((x) => x.clave === campo.clave);
      if (!existente) { faltan.push({ ...campo, obligatorio: false }); continue; }
      if (existente.tipo !== campo.tipo) {
        throw new ErrorApp(409, "campo_incompatible", `«${actual.nombre}» ya tiene el campo «${existente.nombre}» con otro tipo (${existente.tipo}); ${modulo} lo necesita como ${campo.tipo}.`);
      }
    }
    if (faltan.length) await versionarTipo(c, actorId, b.clave, { campos: [...actual.campos, ...faltan] });
    resultado.push({ tipo: b.clave, accion: faltan.length ? "ampliado" : "sin_cambios", camposAgregados: faltan.map((x) => x.clave) });
  }
  return resultado;
}

export async function prepararComercial(c: Cliente, actorId: string) {
  const resultado = await prepararTipos(c, actorId, BASE, "el módulo comercial");
  // Punto de partida de las etapas ganada/perdida, solo si existen como opción y no hay nada configurado.
  const op = await leerTipo(c, TIPO_OPORTUNIDADES);
  const etapa = op.campos.find((x) => x.clave === "etapa");
  const opciones = etapa?.tipo === "opcion" ? etapa.opciones : [];
  await c.query(
    `INSERT INTO app.config_comercial (tenant_id, etapa_ganada, etapa_perdida) VALUES (app.tenant_actual(), $1, $2)
     ON CONFLICT (tenant_id) DO NOTHING`,
    [opciones.includes("Ganada") ? "Ganada" : null, opciones.includes("Perdida") ? "Perdida" : null],
  );
  return resultado;
}

/** Verifica que un objeto sea del tipo esperado (un cliente es un cliente, no una tarea). */
export async function exigirDeTipo(c: Cliente, id: string, clave: string, que: string) {
  const r = await c.query<{ id: string; atributos: Record<string, unknown>; version: number }>(
    `SELECT o.id, o.atributos, o.version FROM app.objeto o JOIN app.tipo_objeto t ON t.id = o.tipo_objeto_id
      WHERE o.id::text = $1 AND t.clave = $2 AND o.eliminado_en IS NULL`,
    [id, clave],
  );
  const o = r.rows[0];
  if (!o) throw datosInvalidos([`No existe el ${que} indicado.`]);
  return o;
}
