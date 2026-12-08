import { type Cliente, type Pool, enTransaccion } from "../plataforma/db.js";
import { noEncontrado } from "../plataforma/errores.js";

export type Rol = "admin" | "operativo" | "consultor";

export interface Membresia {
  id: string;
  rol: Rol;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Abre una transacción dentro de una empresa. Verifica en la misma transacción que el actor
 * tenga una membresía activa y solo entonces fija `app.tenant_id`. Sin membresía responde 404
 * para no revelar si la empresa existe (SEC-01).
 */
export async function enEmpresa<T>(
  pool: Pool,
  actorId: string,
  empresaId: string,
  fn: (c: Cliente, m: Membresia) => Promise<T>,
): Promise<T> {
  if (!UUID.test(empresaId)) throw noEncontrado();
  return enTransaccion(pool, { actorId }, async (c) => {
    const r = await c.query<Membresia>(
      "SELECT id, rol FROM app.membresia WHERE tenant_id = $1 AND usuario_id = $2 AND estado = 'activa'",
      [empresaId, actorId],
    );
    const membresia = r.rows[0];
    if (!membresia) throw noEncontrado();
    await c.query("SELECT set_config('app.tenant_id', $1, true)", [empresaId]);
    return fn(c, membresia);
  });
}
