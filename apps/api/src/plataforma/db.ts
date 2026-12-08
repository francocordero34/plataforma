import pg from "pg";

export type Pool = pg.Pool;
export type Cliente = pg.PoolClient;

export interface Contexto {
  /** Usuario que actúa; undefined en operaciones anónimas (registro, login). */
  actorId?: string | undefined;
  /** Empresa en la que se actúa; undefined fuera de una empresa. */
  tenantId?: string | undefined;
}

/**
 * Ejecuta `fn` en una transacción con el rol sin privilegios `plataforma_app` y el contexto
 * de actor/tenant fijado con SET LOCAL, para que RLS aplique (ADR-004). Ninguna consulta de
 * negocio debe correr fuera de esta función.
 */
export async function enTransaccion<T>(pool: Pool, ctx: Contexto, fn: (c: Cliente) => Promise<T>): Promise<T> {
  const cliente = await pool.connect();
  try {
    await cliente.query("BEGIN");
    await cliente.query("SET LOCAL ROLE plataforma_app");
    await cliente.query("SELECT set_config('app.actor_id', $1, true), set_config('app.tenant_id', $2, true)", [
      ctx.actorId ?? "",
      ctx.tenantId ?? "",
    ]);
    const resultado = await fn(cliente);
    await cliente.query("COMMIT");
    return resultado;
  } catch (e) {
    await cliente.query("ROLLBACK").catch(() => undefined);
    throw e;
  } finally {
    cliente.release();
  }
}
