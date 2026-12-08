import { z } from "zod";
import type { DefinicionCampo } from "../catalogo/campos.js";
import { type ContextoAccion, type Objeto, type TipoVigente, datosInvalidos } from "../catalogo/servicio.js";
import type { Cliente } from "../plataforma/db.js";
import { ErrorApp } from "../plataforma/errores.js";

/**
 * Proceso: estados y transiciones sobre un campo de opción de un tipo de objeto (CORE.R11).
 * Cada objeto del tipo es una instancia; cada cambio de estado queda registrado como actividad.
 */
export const definicionProceso = z.object({
  campoEstado: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/),
  estados: z
    .array(z.object({ valor: z.string().min(1).max(80), inicial: z.boolean().default(false), final: z.boolean().default(false) }))
    .min(2)
    .max(50),
  transiciones: z
    .array(
      z.object({
        desde: z.string().min(1).max(80),
        hacia: z.string().min(1).max(80),
        nombre: z.string().trim().min(1).max(80),
        soloAdmin: z.boolean().default(false),
      }),
    )
    .min(1)
    .max(200),
  /** Campo de referencia al mismo tipo: no se llega a un estado final mientras la dependencia no lo esté. */
  dependencia: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/).optional(),
});
export type DefinicionProceso = z.infer<typeof definicionProceso>;

export interface ProcesoActivo {
  id: string;
  version: number;
  definicion: DefinicionProceso;
}

export function validarDefinicion(d: DefinicionProceso, tipo: TipoVigente): string[] {
  const errores: string[] = [];
  const campo = tipo.campos.find((c) => c.clave === d.campoEstado);
  if (!campo || campo.tipo !== "opcion") {
    errores.push("El estado del proceso debe ser un campo de opción del tipo.");
    return errores;
  }
  const valores = d.estados.map((e) => e.valor);
  if (new Set(valores).size !== valores.length) errores.push("Hay estados repetidos.");
  for (const v of valores) if (!campo.opciones.includes(v)) errores.push(`El estado «${v}» no es una opción de «${campo.nombre}».`);
  for (const o of campo.opciones) if (!valores.includes(o)) errores.push(`La opción «${o}» no tiene estado en el proceso.`);
  if (!d.estados.some((e) => e.inicial)) errores.push("Debe haber al menos un estado inicial.");
  if (!d.estados.some((e) => e.final)) errores.push("Debe haber al menos un estado final.");
  for (const t of d.transiciones) {
    if (!valores.includes(t.desde) || !valores.includes(t.hacia)) errores.push(`La transición «${t.nombre}» usa un estado inexistente.`);
    if (t.desde === t.hacia) errores.push(`La transición «${t.nombre}» no cambia de estado.`);
  }
  const pares = d.transiciones.map((t) => `${t.desde}→${t.hacia}`);
  if (new Set(pares).size !== pares.length) errores.push("Hay transiciones repetidas.");
  if (d.dependencia) {
    const dep: DefinicionCampo | undefined = tipo.campos.find((c) => c.clave === d.dependencia);
    if (!dep || dep.tipo !== "referencia" || dep.destino !== tipo.clave) {
      errores.push("La dependencia debe ser un campo de referencia al mismo tipo.");
    }
  }
  return errores;
}

export async function procesoActivo(c: Cliente, tipoId: string): Promise<ProcesoActivo | undefined> {
  const r = await c.query<ProcesoActivo>(
    "SELECT id, version, definicion FROM app.proceso_definicion WHERE tipo_objeto_id = $1 AND activo",
    [tipoId],
  );
  return r.rows[0];
}

/** Siguientes transiciones permitidas para un estado y rol. */
export function transicionesDesde(d: DefinicionProceso, estado: string | null, rol: ContextoAccion["rol"]) {
  return d.transiciones.filter((t) => t.desde === estado && (!t.soloAdmin || rol === "admin"));
}

/**
 * Gancho de objeto: valida el estado inicial y cada transición, impide ciclos de dependencia y
 * cerrar algo cuya dependencia sigue abierta, y registra la actividad.
 */
export async function ganchoProceso(c: Cliente, ctx: ContextoAccion, tipo: TipoVigente, anterior: Objeto | null, nuevo: Objeto) {
  const proceso = await procesoActivo(c, tipo.id);
  if (!proceso) return;
  const d = proceso.definicion;
  const estado = (nuevo.atributos[d.campoEstado] ?? null) as string | null;
  const previo = anterior ? ((anterior.atributos[d.campoEstado] ?? null) as string | null) : null;
  const def = (v: string | null) => d.estados.find((e) => e.valor === v);

  if (!anterior) {
    if (!def(estado)?.inicial) {
      const iniciales = d.estados.filter((e) => e.inicial).map((e) => e.valor).join(", ");
      throw datosInvalidos([`Un registro nuevo debe empezar en un estado inicial: ${iniciales}.`]);
    }
  } else if (estado !== previo) {
    const t = d.transiciones.find((x) => x.desde === previo && x.hacia === estado);
    if (!t) throw new ErrorApp(422, "transicion_invalida", `No se puede pasar de «${previo ?? "sin estado"}» a «${estado ?? "sin estado"}».`);
    if (t.soloAdmin && ctx.rol !== "admin") throw new ErrorApp(403, "prohibido", `Solo el administrador puede «${t.nombre}».`);
  }

  if (d.dependencia) {
    const destino = nuevo.atributos[d.dependencia];
    if (typeof destino === "string") {
      // Ciclos: ¿la dependencia llega, siguiendo la misma relación, de vuelta a este objeto?
      const ciclo = await c.query(
        `WITH RECURSIVE cadena(id, profundidad) AS (
           SELECT $1::uuid, 0
           UNION ALL
           SELECT r.destino_id, cadena.profundidad + 1 FROM app.relacion r JOIN cadena ON r.origen_id = cadena.id
            WHERE r.campo = $3 AND cadena.profundidad < 1000
         ) CYCLE id SET hay_ciclo USING ruta
         SELECT 1 FROM cadena WHERE id = $2 LIMIT 1`,
        [destino, nuevo.id, `${tipo.clave}.${d.dependencia}`],
      );
      if ((ciclo.rowCount ?? 0) > 0) throw datosInvalidos(["Esa dependencia crearía un ciclo."]);
      if (estado !== previo && def(estado)?.final) {
        const dep = await c.query<{ estado: string | null }>("SELECT atributos ->> $2 AS estado FROM app.objeto WHERE id = $1", [destino, d.campoEstado]);
        if (!def(dep.rows[0]?.estado ?? null)?.final) {
          throw new ErrorApp(409, "dependencia_abierta", "No se puede cerrar: depende de un registro que aún no termina.");
        }
      }
    }
  }

  if (!anterior || estado !== previo) {
    await c.query(
      `INSERT INTO app.proceso_transicion (tenant_id, objeto_id, proceso_version, desde, hacia, actor_id, correlacion)
       VALUES (app.tenant_actual(), $1, $2, $3, $4, $5, $6)`,
      [nuevo.id, proceso.version, previo, estado, ctx.actorId, ctx.correlacion],
    );
  }
}
