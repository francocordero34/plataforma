import type { z } from "zod";
import type { Cliente } from "../plataforma/db.js";
import { capacidades } from "../politicas/index.js";

/**
 * Pasarela interna de IA (ADR-013, AI.R09–R11). Todos los módulos piden a la IA a través de aquí:
 * un proveedor intercambiable, salida estructurada validada, tiempo máximo, presupuesto por empresa
 * y registro de metadatos de consumo sin contenido. Si algo falla, la tarea degrada a su respaldo.
 */
export interface Proveedor {
  nombre: string;
  modelo: string;
  /** Devuelve datos estructurados para la tarea. El resultado se valida después: nunca se confía en él. */
  generar(tarea: string, entrada: Record<string, unknown>, senal: AbortSignal): Promise<unknown>;
}

export type Resultado<T> =
  | { origen: "ia"; datos: T; proveedor: string; modelo: string }
  | { origen: "respaldo"; datos: T; motivo: "error" | "invalida" | "tiempo_agotado" | "sin_presupuesto" };

export interface Peticion<T> {
  tarea: string;
  entrada: Record<string, unknown>;
  esquema: z.ZodType<T>;
  respaldo: () => T;
  actorId: string;
}

export class Pasarela {
  constructor(private proveedor: Proveedor, private tiempoMaximoMs: number) {}

  /** Solo para pruebas: reemplaza el proveedor (por ejemplo, uno que falla o que tarda). */
  usarProveedor(p: Proveedor) { this.proveedor = p; }

  async pedir<T>(c: Cliente, p: Peticion<T>): Promise<Resultado<T>> {
    const inicio = Date.now();
    const entradaTxt = JSON.stringify(p.entrada);
    const registrar = (resultado: string, salida = 0) =>
      c.query(
        `INSERT INTO app.ia_peticion (tenant_id, actor_id, tarea, proveedor, modelo, resultado, degradada, duracion_ms, caracteres_entrada, caracteres_salida)
         VALUES (app.tenant_actual(), $1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [p.actorId, p.tarea, this.proveedor.nombre, this.proveedor.modelo, resultado, resultado !== "ok", Date.now() - inicio, entradaTxt.length, salida],
      );

    // Presupuesto por empresa (parámetro del plan `creditos_ia`). null = sin límite definido: solo se mide.
    const limite = (await capacidades(c)).parametros.creditos_ia;
    if (typeof limite === "number") {
      const usadas = await c.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM app.ia_peticion p JOIN app.tenant t ON t.id = p.tenant_id
          WHERE p.resultado = 'ok'
            AND p.creado_en >= (date_trunc('month', now() AT TIME ZONE t.zona_horaria) AT TIME ZONE t.zona_horaria)`,
      );
      if (usadas.rows[0]!.n >= limite) {
        await registrar("sin_presupuesto");
        return { origen: "respaldo", datos: p.respaldo(), motivo: "sin_presupuesto" };
      }
    }

    const control = new AbortController();
    let temporizador: NodeJS.Timeout | undefined;
    const limiteTiempo = new Promise<never>((_, rechazar) => {
      temporizador = setTimeout(() => { control.abort(); rechazar(new Error("tiempo_agotado")); }, this.tiempoMaximoMs);
    });
    let crudo: unknown;
    try {
      crudo = await Promise.race([this.proveedor.generar(p.tarea, p.entrada, control.signal), limiteTiempo]);
    } catch (err) {
      const motivo = err instanceof Error && err.message === "tiempo_agotado" ? "tiempo_agotado" : "error";
      await registrar(motivo);
      return { origen: "respaldo", datos: p.respaldo(), motivo };
    } finally {
      clearTimeout(temporizador);
    }
    const v = p.esquema.safeParse(crudo);
    const salida = JSON.stringify(crudo ?? null).length;
    if (!v.success) {
      await registrar("invalida", salida);
      return { origen: "respaldo", datos: p.respaldo(), motivo: "invalida" };
    }
    await registrar("ok", salida);
    return { origen: "ia", datos: v.data, proveedor: this.proveedor.nombre, modelo: this.proveedor.modelo };
  }
}
