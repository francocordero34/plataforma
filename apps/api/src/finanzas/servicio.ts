import { datosInvalidos } from "../catalogo/servicio.js";
import { auditar } from "../plataforma/auditoria.js";
import type { Cliente } from "../plataforma/db.js";
import { ErrorApp } from "../plataforma/errores.js";

/**
 * Núcleo de la caja (FIN.R01, FIN.R08). Los movimientos son la única fuente de la caja real: cada
 * cobro de venta y cada pago de cuenta por pagar crea exactamente uno, y anularlos anula ese
 * movimiento. Así el mismo dinero nunca se cuenta dos veces.
 */

export type Sentido = "ingreso" | "egreso";
export type OrigenMovimiento = "manual" | "cobro" | "pago" | "extracto" | "transferencia";

export interface NuevoMovimiento {
  cuentaId: string | null;
  fecha: string;
  sentido: Sentido;
  monto: string;
  moneda: string;
  categoriaId?: string | null;
  centroCostoId?: string | null;
  clienteId?: string | null;
  proyectoId?: string | null;
  descripcion: string;
  referencia?: string | null;
  origen: OrigenMovimiento;
  cobroId?: string;
  pagoId?: string;
  transferenciaId?: string;
}

interface FilaCuenta { id: string; nombre: string; moneda: string; activa: boolean; fecha_saldo_inicial: string }

export async function leerCuenta(c: Cliente, id: string): Promise<FilaCuenta> {
  const r = await c.query<FilaCuenta>(
    "SELECT id, nombre, moneda, activa, to_char(fecha_saldo_inicial, 'YYYY-MM-DD') AS fecha_saldo_inicial FROM app.cuenta_financiera WHERE id::text = $1",
    [id],
  );
  if (!r.rows[0]) throw datosInvalidos(["No existe la cuenta indicada."]);
  return r.rows[0];
}

/** La cuenta debe estar activa, en la moneda del movimiento y con su saldo inicial vigente a la fecha. */
export async function validarCuenta(c: Cliente, id: string, moneda: string, fecha: string) {
  const cuenta = await leerCuenta(c, id);
  if (!cuenta.activa) throw datosInvalidos([`La cuenta «${cuenta.nombre}» está desactivada.`]);
  if (cuenta.moneda !== moneda) throw datosInvalidos([`La cuenta «${cuenta.nombre}» es en ${cuenta.moneda}; el movimiento es en ${moneda}.`]);
  if (fecha < cuenta.fecha_saldo_inicial) {
    throw datosInvalidos([`La fecha es anterior al saldo inicial de «${cuenta.nombre}» (${cuenta.fecha_saldo_inicial}).`]);
  }
  return cuenta;
}

/** Categoría activa y del tipo correcto: ingresos con categorías de ingreso, egresos con categorías de gasto. */
export async function validarCategoria(c: Cliente, id: string, tipo: "ingreso" | "gasto") {
  const r = await c.query<{ tipo: string; activa: boolean; nombre: string }>(
    "SELECT tipo, activa, nombre FROM app.categoria_financiera WHERE id::text = $1", [id]);
  const cat = r.rows[0];
  if (!cat) throw datosInvalidos(["No existe la categoría indicada."]);
  if (!cat.activa) throw datosInvalidos([`La categoría «${cat.nombre}» está desactivada.`]);
  if (cat.tipo !== tipo) throw datosInvalidos([`«${cat.nombre}» es una categoría de ${cat.tipo}, no de ${tipo}.`]);
}

export async function validarCentro(c: Cliente, id: string) {
  const r = await c.query<{ activo: boolean }>("SELECT activo FROM app.centro_costo WHERE id::text = $1", [id]);
  if (!r.rows[0]) throw datosInvalidos(["No existe el centro de costo indicado."]);
  if (!r.rows[0].activo) throw datosInvalidos(["El centro de costo está desactivado."]);
}

export async function crearMovimiento(c: Cliente, actorId: string, m: NuevoMovimiento): Promise<string> {
  if (m.cuentaId) await validarCuenta(c, m.cuentaId, m.moneda, m.fecha);
  const r = await c.query<{ id: string }>(
    `INSERT INTO app.movimiento (tenant_id, cuenta_id, fecha, sentido, monto, moneda, categoria_id, centro_costo_id, cliente_id, proyecto_id,
       descripcion, referencia, origen, cobro_id, pago_id, transferencia_id, creado_por)
     VALUES (app.tenant_actual(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16) RETURNING id`,
    [m.cuentaId, m.fecha, m.sentido, m.monto, m.moneda, m.categoriaId ?? null, m.centroCostoId ?? null, m.clienteId ?? null,
      m.proyectoId ?? null, m.descripcion.slice(0, 300), m.referencia ?? null, m.origen, m.cobroId ?? null, m.pagoId ?? null,
      m.transferenciaId ?? null, actorId],
  );
  return r.rows[0]!.id;
}

/** Un movimiento conciliado con el banco no se anula: primero hay que revertir la conciliación. */
async function exigirSinConciliar(c: Cliente, ids: string[]) {
  const r = await c.query("SELECT 1 FROM app.conciliacion WHERE movimiento_id = ANY($1::uuid[]) AND revertida_en IS NULL LIMIT 1", [ids]);
  if (r.rowCount) {
    throw new ErrorApp(409, "movimiento_conciliado", "El movimiento está conciliado con el extracto bancario. Revierte la conciliación primero.");
  }
}

/**
 * Anula los movimientos vigentes que cumplen la condición (un cobro, un pago, una transferencia o
 * un movimiento manual). Devuelve sus ids.
 */
export async function anularMovimientos(
  c: Cliente, actorId: string, donde: { cobroId: string } | { pagoId: string } | { transferenciaId: string } | { id: string },
  motivo: string, correlacion: string,
): Promise<string[]> {
  const [col, val] = "cobroId" in donde ? ["cobro_id", donde.cobroId] : "pagoId" in donde ? ["pago_id", donde.pagoId]
    : "transferenciaId" in donde ? ["transferencia_id", donde.transferenciaId] : ["id", donde.id];
  const v = await c.query<{ id: string }>(`SELECT id FROM app.movimiento WHERE ${col}::text = $1 AND anulado_en IS NULL FOR UPDATE`, [val]);
  const ids = v.rows.map((x) => x.id);
  if (!ids.length) return [];
  await exigirSinConciliar(c, ids);
  await c.query(
    "UPDATE app.movimiento SET anulado_en = now(), anulado_por = $2, motivo_anulacion = $3 WHERE id = ANY($1::uuid[])",
    [ids, actorId, motivo.slice(0, 300)],
  );
  await auditar(c, { accion: "movimiento.anulado", objetivo: `movimiento:${ids[0]}`, cambios: { movimientos: ids, motivo }, correlacion });
  return ids;
}

/** Categoría de ingreso configurada para las ventas y sus cobros (o null si la empresa no la definió). */
export async function categoriaVentas(c: Cliente): Promise<string | null> {
  const r = await c.query<{ categoria_ventas_id: string | null }>("SELECT categoria_ventas_id FROM app.config_financiera");
  return r.rows[0]?.categoria_ventas_id ?? null;
}
