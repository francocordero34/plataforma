import { type Cliente, type Pool, enTransaccion } from "./db.js";

/**
 * Eventos de dominio con outbox transaccional (ADR-005/006). El evento se escribe en la misma
 * transacción que el cambio: si el cambio se revierte, el evento no existe. Un publicador los
 * entrega después a los consumidores, cada uno a lo sumo una vez por evento (CORE-06).
 */

/** Profundidad máxima de eventos encadenados (un consumidor que publica otro evento, etc.). Corta ciclos (T12). */
export const PROFUNDIDAD_MAXIMA = 10;

export interface NuevoEvento {
  tipo: string;
  agregadoId?: string;
  payload: Record<string, unknown>;
  correlacion?: string;
  profundidad?: number;
}

export interface Evento {
  id: string;
  tenantId: string;
  tipo: string;
  agregadoId: string | null;
  payload: Record<string, unknown>;
  correlacion: string | null;
  profundidad: number;
}

export async function publicarEvento(c: Cliente, e: NuevoEvento): Promise<void> {
  const profundidad = e.profundidad ?? 0;
  if (profundidad > PROFUNDIDAD_MAXIMA) {
    throw new Error(`Cadena de eventos demasiado profunda (${profundidad}); posible ciclo de automatización.`);
  }
  await c.query(
    `INSERT INTO app.outbox (tenant_id, tipo, agregado_id, payload, correlacion, profundidad)
     VALUES (app.tenant_actual(), $1, $2, $3, $4, $5)`,
    [e.tipo, e.agregadoId ?? null, JSON.stringify(e.payload), e.correlacion ?? null, profundidad],
  );
}

export interface Consumidor {
  /** Nombre estable: es parte de la clave de idempotencia. */
  nombre: string;
  /** Tipos de evento que le interesan. */
  tipos: string[];
  /** true si produce efectos fuera del sistema (correo, integración): deshacer no los revierte. */
  externo: boolean;
  manejar: (c: Cliente, e: Evento) => Promise<void>;
}

const consumidores: Consumidor[] = [];
export function registrarConsumidor(k: Consumidor) {
  if (consumidores.some((x) => x.nombre === k.nombre)) return;
  consumidores.push(k);
}

/**
 * Entrega un lote de eventos pendientes. Cada evento se procesa en una transacción con el contexto
 * de su empresa; el registro de consumo y los efectos del consumidor se confirman juntos, así que
 * un reintento nunca repite el efecto. Devuelve cuántos eventos cerró.
 */
export async function procesarOutbox(pool: Pool, limite = 50, soloEmpresa?: string): Promise<{ procesados: number; fallidos: number }> {
  const lote = await enTransaccion(pool, {}, (c) =>
    c.query<{ id: string; tenant_id: string }>("SELECT id::text, tenant_id FROM app.reclamar_eventos($1, 60, $2)", [limite, soloEmpresa ?? null]),
  );
  let procesados = 0;
  let fallidos = 0;
  for (const { id, tenant_id } of lote.rows) {
    try {
      await enTransaccion(pool, { tenantId: tenant_id }, async (c) => {
        const r = await c.query<Evento>(
          `SELECT id::text, tenant_id AS "tenantId", tipo, agregado_id AS "agregadoId", payload, correlacion, profundidad
             FROM app.outbox WHERE id = $1`,
          [id],
        );
        const evento = r.rows[0];
        if (!evento) return;
        for (const k of consumidores.filter((x) => x.tipos.includes(evento.tipo))) {
          const nuevo = await c.query(
            `INSERT INTO app.consumo_evento (consumidor, evento_id, tenant_id, externo) VALUES ($1, $2, app.tenant_actual(), $3)
             ON CONFLICT DO NOTHING`,
            [k.nombre, id, k.externo],
          );
          if (nuevo.rowCount === 1) await k.manejar(c, evento);
        }
        await c.query("SELECT app.cerrar_evento($1, NULL)", [id]);
      });
      procesados++;
    } catch (err) {
      fallidos++;
      await enTransaccion(pool, { tenantId: tenant_id }, (c) =>
        c.query("SELECT app.cerrar_evento($1, $2)", [id, err instanceof Error ? err.message : String(err)]),
      ).catch(() => undefined);
    }
  }
  return { procesados, fallidos };
}

/** ¿Algún consumidor externo ya actuó sobre eventos de este agregado desde cierto evento? */
export async function efectosExternos(c: Cliente, agregadoId: string, desdeEvento = "0"): Promise<string[]> {
  const r = await c.query<{ consumidor: string }>(
    `SELECT DISTINCT ce.consumidor FROM app.consumo_evento ce JOIN app.outbox o ON o.id = ce.evento_id
      WHERE o.agregado_id = $1 AND ce.externo AND o.id > $2::bigint`,
    [agregadoId, desdeEvento],
  );
  return r.rows.map((x) => x.consumidor);
}
