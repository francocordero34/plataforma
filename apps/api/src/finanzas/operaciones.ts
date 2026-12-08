import { randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { versionEsperada } from "../catalogo/rutas.js";
import { datosInvalidos } from "../catalogo/servicio.js";
import { P, dinero, fecha, moneda, positivo, siguienteNumero } from "../comercial/comun.js";
import { TIPO_CLIENTES, TIPO_PROYECTOS, exigirDeTipo } from "../comercial/preparacion.js";
import { enEmpresa } from "../empresas/contexto.js";
import { exigirActor } from "../identidad/sesiones.js";
import { autorizar } from "../politicas/index.js";
import { auditar } from "../plataforma/auditoria.js";
import type { Cliente, Pool } from "../plataforma/db.js";
import { D, normalizar, politicaEmpresa, redondear } from "../plataforma/dinero.js";
import { ErrorApp, noEncontrado } from "../plataforma/errores.js";
import { publicarEvento } from "../plataforma/eventos.js";
import { conIdempotencia } from "../plataforma/idempotencia.js";
import { anularMovimientos, crearMovimiento, validarCategoria, validarCentro } from "./servicio.js";

const U = "00000000-0000-4000-8000-00000000000a";
const IM = { "if-match": '"1"' };

export const RUTAS_OPERACIONES = [
  { metodo: "GET", url: `${P}/finanzas/categorias` },
  { metodo: "POST", url: `${P}/finanzas/categorias`, cuerpo: { tipo: "gasto", nombre: "x" } },
  { metodo: "PATCH", url: `${P}/finanzas/categorias/:categoriaId`, params: { categoriaId: U }, cuerpo: { activa: false }, cabeceras: IM },
  { metodo: "GET", url: `${P}/finanzas/centros-costo` },
  { metodo: "POST", url: `${P}/finanzas/centros-costo`, cuerpo: { nombre: "x" } },
  { metodo: "PATCH", url: `${P}/finanzas/centros-costo/:centroId`, params: { centroId: U }, cuerpo: { activo: false }, cabeceras: IM },
  { metodo: "GET", url: `${P}/finanzas/cuentas` },
  { metodo: "POST", url: `${P}/finanzas/cuentas`, cuerpo: { nombre: "x", tipo: "caja", moneda: "CLP", saldoInicial: "0", fechaSaldoInicial: "2026-01-01" } },
  { metodo: "PATCH", url: `${P}/finanzas/cuentas/:cuentaId`, params: { cuentaId: U }, cuerpo: { activa: false }, cabeceras: IM },
  { metodo: "GET", url: `${P}/finanzas/config` },
  { metodo: "PUT", url: `${P}/finanzas/config`, cuerpo: { categoriaVentasId: null } },
  { metodo: "GET", url: `${P}/finanzas/movimientos` },
  {
    metodo: "POST", url: `${P}/finanzas/movimientos`,
    cuerpo: { fecha: "2026-01-02", sentido: "egreso", monto: { monto: "1", moneda: "CLP" }, descripcion: "x" },
  },
  { metodo: "POST", url: `${P}/finanzas/movimientos/:movimientoId/anular`, params: { movimientoId: U }, cuerpo: { motivo: "x" } },
  { metodo: "POST", url: `${P}/finanzas/transferencias`, cuerpo: { desdeCuentaId: U, haciaCuentaId: U, fecha: "2026-01-02", monto: "1" } },
  { metodo: "GET", url: `${P}/finanzas/cuentas-por-pagar` },
  {
    metodo: "POST", url: `${P}/finanzas/cuentas-por-pagar`,
    cuerpo: { proveedor: "x", descripcion: "x", categoriaId: U, neto: { monto: "1", moneda: "CLP" }, fecha: "2026-01-02" },
  },
  { metodo: "GET", url: `${P}/finanzas/cuentas-por-pagar/:cxpId`, params: { cxpId: U } },
  { metodo: "POST", url: `${P}/finanzas/cuentas-por-pagar/:cxpId/anular`, params: { cxpId: U }, cuerpo: { motivo: "x" }, cabeceras: IM },
  {
    metodo: "POST", url: `${P}/finanzas/cuentas-por-pagar/:cxpId/pagos`, params: { cxpId: U },
    cuerpo: { monto: { monto: "1", moneda: "CLP" }, fecha: "2026-01-02", medio: "x" },
  },
  { metodo: "POST", url: `${P}/finanzas/cuentas-por-pagar/:cxpId/pagos/:pagoId/anular`, params: { cxpId: U, pagoId: U }, cuerpo: { motivo: "x" } },
] as const;

const nombre = z.string().trim().min(1).max(80);
const motivo = z.object({ motivo: z.string().trim().min(1, "Indica el motivo.").max(300) });
const cuerpoCategoria = z.object({ tipo: z.enum(["ingreso", "gasto"]), nombre, padreId: z.uuid().optional() });
const cambioCategoria = z.object({ nombre: nombre.optional(), activa: z.boolean().optional() });
const cuerpoCentro = z.object({ nombre });
const cambioCentro = z.object({ nombre: nombre.optional(), activo: z.boolean().optional() });
const cuerpoCuenta = z.object({
  nombre, tipo: z.enum(["caja", "banco", "tarjeta", "otra"]), moneda, saldoInicial: z.string().regex(/^-?\d{1,18}(\.\d{1,6})?$/, "Número decimal inválido."),
  fechaSaldoInicial: fecha,
});
const cambioCuenta = z.object({ nombre: nombre.optional(), activa: z.boolean().optional() });
const cuerpoConfig = z.object({ categoriaVentasId: z.uuid().nullable() });
const dimensiones = { categoriaId: z.uuid().optional(), centroCostoId: z.uuid().optional(), clienteId: z.uuid().optional(), proyectoId: z.uuid().optional() };
const cuerpoMovimiento = z.object({
  cuentaId: z.uuid().optional(), fecha, sentido: z.enum(["ingreso", "egreso"]), monto: z.object({ monto: positivo, moneda }),
  descripcion: z.string().trim().min(1).max(300), referencia: z.string().trim().max(120).optional(), ...dimensiones,
});
const consultaMovimientos = z.object({
  desde: fecha.optional(), hasta: fecha.optional(), cuentaId: z.uuid().optional(), categoriaId: z.uuid().optional(),
  origen: z.enum(["manual", "cobro", "pago", "extracto", "transferencia"]).optional(), incluirAnulados: z.enum(["true", "false"]).optional(),
});
const cuerpoTransferencia = z.object({
  desdeCuentaId: z.uuid(), haciaCuentaId: z.uuid(), fecha, monto: positivo, descripcion: z.string().trim().min(1).max(300).optional(),
});
const cuerpoCxp = z.object({
  proveedor: z.string().trim().min(1).max(120), descripcion: z.string().trim().min(1).max(300), categoriaId: z.uuid(),
  centroCostoId: z.uuid().optional(), proyectoId: z.uuid().optional(), neto: dinero, impuestoId: z.uuid().optional(),
  fecha, vencimiento: fecha.optional(), referencia: z.string().trim().max(120).optional(),
});
const cuerpoPago = z.object({
  monto: z.object({ monto: positivo, moneda }), fecha, medio: z.string().trim().min(1).max(60),
  referencia: z.string().trim().max(120).optional(), cuentaId: z.uuid().optional(),
});
const consultaCxp = z.object({ estadoPago: z.enum(["pendiente", "parcial", "pagada", "anulada"]).optional() });


/** Saldo de cada cuenta a una fecha: saldo inicial + movimientos vigentes desde su fecha hasta ese día. */
export async function saldosCuentas(c: Cliente, alDia: string) {
  const r = await c.query<{ id: string; nombre: string; tipo: string; moneda: string; activa: boolean; saldo_inicial: string; fecha_saldo_inicial: string; version: number; saldo: string | null }>(
    `SELECT k.id, k.nombre, k.tipo, k.moneda, k.activa, k.saldo_inicial::text, to_char(k.fecha_saldo_inicial, 'YYYY-MM-DD') AS fecha_saldo_inicial, k.version,
            CASE WHEN k.fecha_saldo_inicial > $1::date THEN NULL ELSE (k.saldo_inicial + coalesce((
              SELECT sum(CASE m.sentido WHEN 'ingreso' THEN m.monto ELSE -m.monto END) FROM app.movimiento m
               WHERE m.cuenta_id = k.id AND m.anulado_en IS NULL AND m.fecha <= $1::date), 0))::text END AS saldo
       FROM app.cuenta_financiera k ORDER BY k.nombre`,
    [alDia],
  );
  return r.rows.map((k) => ({
    id: k.id, nombre: k.nombre, tipo: k.tipo, moneda: k.moneda, activa: k.activa, version: k.version,
    saldoInicial: { monto: normalizar(k.saldo_inicial), moneda: k.moneda }, fechaSaldoInicial: k.fecha_saldo_inicial,
    // null: la cuenta aún no existía a esa fecha.
    saldo: k.saldo === null ? null : { monto: normalizar(k.saldo), moneda: k.moneda },
  }));
}

interface FilaCxp {
  id: string; numero: number; proveedor: string; descripcion: string; categoria_id: string; categoria: string; centro_costo_id: string | null;
  proyecto_id: string | null; moneda: string; neto: string; impuestos: string; total: string; fecha: string; vencimiento: string | null;
  referencia: string | null; estado: string; version: number; pagado: string; hoy: string;
  orden_compra_id: string | null; orden_compra_numero: number | null; proveedor_id: string | null;
}
export const SELECT_CXP = `
  SELECT x.id, x.numero, x.proveedor, x.descripcion, x.categoria_id, k.nombre AS categoria, x.centro_costo_id, x.proyecto_id, x.moneda,
         x.neto::text, x.impuestos::text, x.total::text, to_char(x.fecha, 'YYYY-MM-DD') AS fecha, to_char(x.vencimiento, 'YYYY-MM-DD') AS vencimiento,
         x.referencia, x.estado, x.version, x.orden_compra_id, x.proveedor_id,
         (SELECT o.numero FROM app.orden_compra o WHERE o.id = x.orden_compra_id) AS orden_compra_numero,
         coalesce((SELECT sum(p.monto) FROM app.pago p WHERE p.cuenta_por_pagar_id = x.id AND p.anulado_en IS NULL), 0)::text AS pagado,
         to_char((now() AT TIME ZONE t.zona_horaria)::date, 'YYYY-MM-DD') AS hoy
    FROM app.cuenta_por_pagar x JOIN app.categoria_financiera k ON k.id = x.categoria_id JOIN app.tenant t ON t.id = x.tenant_id`;

/** Gasto ≠ pago: el saldo es total − pagos vigentes y el estado de pago se deriva de ahí (FIN.R01). */
export function cxpJson(x: FilaCxp) {
  const saldo = new D(x.total).minus(x.pagado);
  const estadoPago = x.estado === "anulada" ? "anulada" : saldo.lte(0) ? "pagada" : new D(x.pagado).gt(0) ? "parcial" : "pendiente";
  const m = (v: string) => ({ monto: normalizar(v), moneda: x.moneda });
  return {
    id: x.id, numero: x.numero, proveedor: x.proveedor, descripcion: x.descripcion, categoria: { id: x.categoria_id, nombre: x.categoria },
    centroCostoId: x.centro_costo_id, proyectoId: x.proyecto_id, neto: m(x.neto), impuestos: m(x.impuestos), total: m(x.total),
    fecha: x.fecha, vencimiento: x.vencimiento, referencia: x.referencia, estado: x.estado, estadoPago, pagado: m(x.pagado), saldo: m(saldo.toFixed()),
    vencida: (estadoPago === "pendiente" || estadoPago === "parcial") && x.vencimiento !== null && x.vencimiento < x.hoy, version: x.version,
    proveedorId: x.proveedor_id, ordenCompra: x.orden_compra_id ? { id: x.orden_compra_id, numero: x.orden_compra_numero } : null,
  };
}

export async function leerCxp(c: Cliente, id: string, bloquear = false) {
  if (bloquear) await c.query("SELECT 1 FROM app.cuenta_por_pagar WHERE id::text = $1 FOR UPDATE", [id]);
  const r = await c.query<FilaCxp>(`${SELECT_CXP} WHERE x.id::text = $1`, [id]);
  if (!r.rows[0]) throw noEncontrado();
  return r.rows[0];
}

const SELECT_MOV = `
  SELECT m.id, m.cuenta_id AS "cuentaId", k.nombre AS cuenta, to_char(m.fecha, 'YYYY-MM-DD') AS fecha, m.sentido, m.monto::text AS monto, m.moneda,
         m.categoria_id AS "categoriaId", g.nombre AS categoria, m.centro_costo_id AS "centroCostoId", m.cliente_id AS "clienteId",
         m.proyecto_id AS "proyectoId", m.descripcion, m.referencia, m.origen, m.cobro_id AS "cobroId", m.pago_id AS "pagoId",
         m.transferencia_id AS "transferenciaId", m.anulado_en AS "anuladoEn", m.motivo_anulacion AS "motivoAnulacion",
         (SELECT b.venta_id FROM app.cobro b WHERE b.id = m.cobro_id) AS "ventaId",
         (SELECT p.cuenta_por_pagar_id FROM app.pago p WHERE p.id = m.pago_id) AS "cuentaPorPagarId",
         coalesce((SELECT sum(z.monto) FROM app.conciliacion z WHERE z.movimiento_id = m.id AND z.revertida_en IS NULL), 0)::text AS conciliado
    FROM app.movimiento m LEFT JOIN app.cuenta_financiera k ON k.id = m.cuenta_id LEFT JOIN app.categoria_financiera g ON g.id = m.categoria_id`;
export const movJson = ({ monto, moneda: mon, conciliado, ...x }: Record<string, unknown> & { monto: string; moneda: string; conciliado: string }) =>
  ({ ...x, monto: { monto: normalizar(monto), moneda: mon }, conciliado: { monto: normalizar(conciliado), moneda: mon } });
export async function leerMovimiento(c: Cliente, id: string) {
  const r = await c.query<{ monto: string; moneda: string; conciliado: string }>(`${SELECT_MOV} WHERE m.id::text = $1`, [id]);
  if (!r.rows[0]) throw noEncontrado();
  return movJson(r.rows[0]);
}

export interface NuevaCxp {
  proveedor: string; proveedorId?: string | null; ordenCompraId?: string | null; descripcion: string; categoriaId: string;
  centroCostoId: string | null; proyectoId: string | null; moneda: string; neto: string; impuestos: string; fecha: string;
  vencimiento: string | null; referencia: string | null;
}

/** Inserta una cuenta por pagar con montos ya redondeados; la usan el registro manual y la recepción de una orden de compra. */
export async function insertarCxp(c: Cliente, actorId: string, d: NuevaCxp, correlacion: string): Promise<string> {
  const numero = await siguienteNumero(c, "cuenta_por_pagar");
  const ins = await c.query<{ id: string }>(
    `INSERT INTO app.cuenta_por_pagar (tenant_id, numero, proveedor, proveedor_id, orden_compra_id, descripcion, categoria_id, centro_costo_id,
       proyecto_id, moneda, neto, impuestos, total, fecha, vencimiento, referencia, creado_por)
     VALUES (app.tenant_actual(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16) RETURNING id`,
    [numero, d.proveedor, d.proveedorId ?? null, d.ordenCompraId ?? null, d.descripcion, d.categoriaId, d.centroCostoId, d.proyectoId, d.moneda,
      d.neto, d.impuestos, new D(d.neto).plus(d.impuestos).toFixed(), d.fecha, d.vencimiento, d.referencia, actorId]);
  const id = ins.rows[0]!.id;
  await auditar(c, { accion: "cuenta_por_pagar.creada", objetivo: `cuenta_por_pagar:${id}`, cambios: { proveedor: d.proveedor, ordenCompra: d.ordenCompraId ?? null }, correlacion });
  await publicarEvento(c, { tipo: "cuenta_por_pagar.creada", agregadoId: id, payload: { cuentaPorPagarId: id, ordenCompraId: d.ordenCompraId ?? null }, correlacion });
  return id;
}

export async function validarDimensiones(c: Cliente, d: { centroCostoId?: string | undefined; clienteId?: string | undefined; proyectoId?: string | undefined }) {
  if (d.centroCostoId) await validarCentro(c, d.centroCostoId);
  if (d.clienteId) await exigirDeTipo(c, d.clienteId, TIPO_CLIENTES, "cliente");
  if (d.proyectoId) await exigirDeTipo(c, d.proyectoId, TIPO_PROYECTOS, "proyecto");
}

const conflictoNombre = (e: unknown, que: string) => {
  if ((e as { code?: string }).code === "23505") return new ErrorApp(409, "nombre_repetido", `Ya existe ${que} con ese nombre.`);
  return e;
};

export function rutasOperaciones(app: FastifyInstance, pool: Pool) {
  type Params = { empresaId: string; categoriaId: string; centroId: string; cuentaId: string; movimientoId: string; cxpId: string; pagoId: string };
  const en = <T>(req: FastifyRequest<{ Params: Partial<Params> }>, fn: Parameters<typeof enEmpresa<T>>[3]) =>
    enEmpresa(pool, exigirActor(req).usuarioId, req.params.empresaId ?? "", fn);

  // ── Categorías (con un nivel de subcategorías), centros de costo y cuentas ──
  app.get<{ Params: Params }>(`${P}/finanzas/categorias`, (req) =>
    en(req, async (c, m) => {
      await autorizar(c, m, "ver");
      const r = await c.query(`SELECT id, tipo, nombre, padre_id AS "padreId", activa, version FROM app.categoria_financiera ORDER BY tipo, nombre`);
      return { categorias: r.rows };
    }));

  app.post<{ Params: Params }>(`${P}/finanzas/categorias`, async (req, reply) => {
    const d = cuerpoCategoria.parse(req.body);
    const actorId = exigirActor(req).usuarioId;
    const r = await en(req, async (c, m) => {
      await autorizar(c, m, "editar");
      if (d.padreId) {
        const p = (await c.query<{ tipo: string; padre_id: string | null }>("SELECT tipo, padre_id FROM app.categoria_financiera WHERE id = $1", [d.padreId])).rows[0];
        if (!p) throw datosInvalidos(["No existe la categoría padre."]);
        if (p.tipo !== d.tipo) throw datosInvalidos(["La subcategoría debe ser del mismo tipo que su categoría."]);
        if (p.padre_id) throw datosInvalidos(["Solo se admite un nivel de subcategorías."]);
      }
      try {
        const ins = await c.query(
          `INSERT INTO app.categoria_financiera (tenant_id, tipo, nombre, padre_id, creado_por) VALUES (app.tenant_actual(), $1, $2, $3, $4)
           RETURNING id, tipo, nombre, padre_id AS "padreId", activa, version`, [d.tipo, d.nombre, d.padreId ?? null, actorId]);
        await auditar(c, { accion: "finanzas.categoria_creada", objetivo: `categoria:${ins.rows[0].id}`, cambios: d, correlacion: req.id });
        return ins.rows[0];
      } catch (e) { throw conflictoNombre(e, "una categoría"); }
    });
    return reply.code(201).send({ categoria: r });
  });

  app.patch<{ Params: Params }>(`${P}/finanzas/categorias/:categoriaId`, (req) => {
    const d = cambioCategoria.parse(req.body);
    const esperada = versionEsperada(req);
    return en(req, async (c, m) => {
      await autorizar(c, m, "editar");
      try {
        const r = await c.query(
          `UPDATE app.categoria_financiera SET nombre = coalesce($3, nombre), activa = coalesce($4, activa), version = version + 1
            WHERE id::text = $1 AND version = $2 RETURNING id, tipo, nombre, padre_id AS "padreId", activa, version`,
          [req.params.categoriaId, esperada, d.nombre ?? null, d.activa ?? null]);
        if (!r.rows[0]) {
          const existe = await c.query("SELECT 1 FROM app.categoria_financiera WHERE id::text = $1", [req.params.categoriaId]);
          if (!existe.rowCount) throw noEncontrado();
          throw new ErrorApp(409, "version_obsoleta", "Otra persona cambió esta categoría. Vuelve a cargarla.");
        }
        await auditar(c, { accion: "finanzas.categoria_cambiada", objetivo: `categoria:${r.rows[0].id}`, cambios: d, correlacion: req.id });
        return { categoria: r.rows[0] };
      } catch (e) { throw conflictoNombre(e, "una categoría"); }
    });
  });

  app.get<{ Params: Params }>(`${P}/finanzas/centros-costo`, (req) =>
    en(req, async (c, m) => {
      await autorizar(c, m, "ver");
      return { centros: (await c.query("SELECT id, nombre, activo, version FROM app.centro_costo ORDER BY nombre")).rows };
    }));

  app.post<{ Params: Params }>(`${P}/finanzas/centros-costo`, async (req, reply) => {
    const d = cuerpoCentro.parse(req.body);
    const actorId = exigirActor(req).usuarioId;
    const r = await en(req, async (c, m) => {
      await autorizar(c, m, "editar");
      try {
        const ins = await c.query("INSERT INTO app.centro_costo (tenant_id, nombre, creado_por) VALUES (app.tenant_actual(), $1, $2) RETURNING id, nombre, activo, version", [d.nombre, actorId]);
        await auditar(c, { accion: "finanzas.centro_creado", objetivo: `centro_costo:${ins.rows[0].id}`, cambios: d, correlacion: req.id });
        return ins.rows[0];
      } catch (e) { throw conflictoNombre(e, "un centro de costo"); }
    });
    return reply.code(201).send({ centro: r });
  });

  app.patch<{ Params: Params }>(`${P}/finanzas/centros-costo/:centroId`, (req) => {
    const d = cambioCentro.parse(req.body);
    const esperada = versionEsperada(req);
    return en(req, async (c, m) => {
      await autorizar(c, m, "editar");
      try {
        const r = await c.query(
          `UPDATE app.centro_costo SET nombre = coalesce($3, nombre), activo = coalesce($4, activo), version = version + 1
            WHERE id::text = $1 AND version = $2 RETURNING id, nombre, activo, version`, [req.params.centroId, esperada, d.nombre ?? null, d.activo ?? null]);
        if (!r.rows[0]) {
          if (!(await c.query("SELECT 1 FROM app.centro_costo WHERE id::text = $1", [req.params.centroId])).rowCount) throw noEncontrado();
          throw new ErrorApp(409, "version_obsoleta", "Otra persona cambió este centro de costo. Vuelve a cargarlo.");
        }
        await auditar(c, { accion: "finanzas.centro_cambiado", objetivo: `centro_costo:${r.rows[0].id}`, cambios: d, correlacion: req.id });
        return { centro: r.rows[0] };
      } catch (e) { throw conflictoNombre(e, "un centro de costo"); }
    });
  });

  app.get<{ Params: Params }>(`${P}/finanzas/cuentas`, (req) =>
    en(req, async (c, m) => {
      await autorizar(c, m, "ver");
      const pol = await politicaEmpresa(c);
      return { alDia: pol.hoy, cuentas: await saldosCuentas(c, pol.hoy) };
    }));

  app.post<{ Params: Params }>(`${P}/finanzas/cuentas`, async (req, reply) => {
    const d = cuerpoCuenta.parse(req.body);
    const actorId = exigirActor(req).usuarioId;
    const r = await en(req, async (c, m) => {
      await autorizar(c, m, "editar");
      const pol = await politicaEmpresa(c);
      try {
        const ins = await c.query<{ id: string }>(
          `INSERT INTO app.cuenta_financiera (tenant_id, nombre, tipo, moneda, saldo_inicial, fecha_saldo_inicial, creado_por)
           VALUES (app.tenant_actual(), $1, $2, $3, $4, $5, $6) RETURNING id`,
          [d.nombre, d.tipo, d.moneda, redondear(d.saldoInicial, d.moneda, pol.redondeo), d.fechaSaldoInicial, actorId]);
        const id = ins.rows[0]!.id;
        await auditar(c, { accion: "finanzas.cuenta_creada", objetivo: `cuenta:${id}`, cambios: d, correlacion: req.id });
        return (await saldosCuentas(c, pol.hoy)).find((k) => k.id === id);
      } catch (e) { throw conflictoNombre(e, "una cuenta"); }
    });
    return reply.code(201).send({ cuenta: r });
  });

  app.patch<{ Params: Params }>(`${P}/finanzas/cuentas/:cuentaId`, (req) => {
    const d = cambioCuenta.parse(req.body);
    const esperada = versionEsperada(req);
    return en(req, async (c, m) => {
      await autorizar(c, m, "editar");
      try {
        const r = await c.query<{ id: string }>(
          `UPDATE app.cuenta_financiera SET nombre = coalesce($3, nombre), activa = coalesce($4, activa), version = version + 1
            WHERE id::text = $1 AND version = $2 RETURNING id`, [req.params.cuentaId, esperada, d.nombre ?? null, d.activa ?? null]);
        if (!r.rows[0]) {
          if (!(await c.query("SELECT 1 FROM app.cuenta_financiera WHERE id::text = $1", [req.params.cuentaId])).rowCount) throw noEncontrado();
          throw new ErrorApp(409, "version_obsoleta", "Otra persona cambió esta cuenta. Vuelve a cargarla.");
        }
        await auditar(c, { accion: "finanzas.cuenta_cambiada", objetivo: `cuenta:${r.rows[0].id}`, cambios: d, correlacion: req.id });
        const pol = await politicaEmpresa(c);
        return { cuenta: (await saldosCuentas(c, pol.hoy)).find((k) => k.id === r.rows[0]!.id) };
      } catch (e) { throw conflictoNombre(e, "una cuenta"); }
    });
  });

  app.get<{ Params: Params }>(`${P}/finanzas/config`, (req) =>
    en(req, async (c, m) => {
      await autorizar(c, m, "ver");
      const r = (await c.query<{ categoria_ventas_id: string | null; version: number }>("SELECT categoria_ventas_id, version FROM app.config_financiera")).rows[0];
      return { config: { categoriaVentasId: r?.categoria_ventas_id ?? null, version: r?.version ?? 0 } };
    }));

  app.put<{ Params: Params }>(`${P}/finanzas/config`, (req) => {
    const d = cuerpoConfig.parse(req.body);
    return en(req, async (c, m) => {
      await autorizar(c, m, "editar");
      if (d.categoriaVentasId) await validarCategoria(c, d.categoriaVentasId, "ingreso");
      const r = await c.query<{ categoria_ventas_id: string | null; version: number }>(
        `INSERT INTO app.config_financiera (tenant_id, categoria_ventas_id) VALUES (app.tenant_actual(), $1)
         ON CONFLICT (tenant_id) DO UPDATE SET categoria_ventas_id = EXCLUDED.categoria_ventas_id, version = app.config_financiera.version + 1
         RETURNING categoria_ventas_id, version`, [d.categoriaVentasId]);
      await auditar(c, { accion: "finanzas.config_cambiada", cambios: d, correlacion: req.id });
      return { config: { categoriaVentasId: r.rows[0]!.categoria_ventas_id, version: r.rows[0]!.version } };
    });
  });

  // ── Movimientos de caja y transferencias ──
  app.get<{ Params: Params }>(`${P}/finanzas/movimientos`, (req) => {
    const q = consultaMovimientos.parse(req.query);
    return en(req, async (c, m) => {
      await autorizar(c, m, "ver");
      const r = await c.query<{ monto: string; moneda: string; conciliado: string }>(
        `${SELECT_MOV} WHERE ($1::date IS NULL OR m.fecha >= $1) AND ($2::date IS NULL OR m.fecha <= $2)
            AND ($3::text IS NULL OR m.cuenta_id::text = $3) AND ($4::text IS NULL OR m.categoria_id::text = $4)
            AND ($5::text IS NULL OR m.origen = $5) AND ($6 OR m.anulado_en IS NULL)
          ORDER BY m.fecha DESC, m.creado_en DESC LIMIT 2000`,
        [q.desde ?? null, q.hasta ?? null, q.cuentaId ?? null, q.categoriaId ?? null, q.origen ?? null, q.incluirAnulados === "true"]);
      return { movimientos: r.rows.map(movJson) };
    });
  });

  app.post<{ Params: Params }>(`${P}/finanzas/movimientos`, async (req, reply) => {
    const d = cuerpoMovimiento.parse(req.body);
    const actorId = exigirActor(req).usuarioId;
    const r = await en(req, async (c, m) => {
      await autorizar(c, m, "editar");
      return conIdempotencia(c, req, actorId, 201, async () => {
        if (d.categoriaId) await validarCategoria(c, d.categoriaId, d.sentido === "ingreso" ? "ingreso" : "gasto");
        await validarDimensiones(c, d);
        const pol = await politicaEmpresa(c);
        const monto = redondear(d.monto.monto, d.monto.moneda, pol.redondeo);
        if (new D(monto).lte(0)) throw datosInvalidos(["El monto redondeado a la moneda es cero."]);
        const id = await crearMovimiento(c, actorId, {
          cuentaId: d.cuentaId ?? null, fecha: d.fecha, sentido: d.sentido, monto, moneda: d.monto.moneda, categoriaId: d.categoriaId ?? null,
          centroCostoId: d.centroCostoId ?? null, clienteId: d.clienteId ?? null, proyectoId: d.proyectoId ?? null,
          descripcion: d.descripcion, referencia: d.referencia ?? null, origen: "manual",
        });
        await auditar(c, { accion: "movimiento.registrado", objetivo: `movimiento:${id}`, cambios: { origen: "manual", sentido: d.sentido }, correlacion: req.id });
        await publicarEvento(c, { tipo: "movimiento.registrado", agregadoId: id, payload: { movimientoId: id }, correlacion: req.id });
        return { movimiento: await leerMovimiento(c, id) };
      });
    });
    return reply.code(r.estado).send(r.cuerpo);
  });

  // Los movimientos de cobros y pagos se anulan desde su documento, para que el saldo siga cuadrando.
  app.post<{ Params: Params }>(`${P}/finanzas/movimientos/:movimientoId/anular`, (req) => {
    const d = motivo.parse(req.body);
    const actorId = exigirActor(req).usuarioId;
    return en(req, async (c, m) => {
      await autorizar(c, m, "editar");
      const mov = (await c.query<{ id: string; origen: string; transferencia_id: string | null; anulado_en: Date | null }>(
        "SELECT id, origen, transferencia_id, anulado_en FROM app.movimiento WHERE id::text = $1", [req.params.movimientoId])).rows[0];
      if (!mov) throw noEncontrado();
      if (mov.anulado_en) throw new ErrorApp(409, "movimiento_anulado", "El movimiento ya está anulado.");
      if (mov.origen === "cobro" || mov.origen === "pago") {
        throw new ErrorApp(409, "anular_desde_documento", `Este movimiento viene de un ${mov.origen}: anula el ${mov.origen} desde su documento.`);
      }
      const ids = mov.transferencia_id
        ? await anularMovimientos(c, actorId, { transferenciaId: mov.transferencia_id }, d.motivo, req.id)
        : await anularMovimientos(c, actorId, { id: mov.id }, d.motivo, req.id);
      await publicarEvento(c, { tipo: "movimiento.anulado", agregadoId: mov.id, payload: { movimientos: ids }, correlacion: req.id });
      return { movimiento: await leerMovimiento(c, mov.id), anulados: ids };
    });
  });

  // Una transferencia entre cuentas propias son dos movimientos enlazados; no es ingreso ni gasto.
  app.post<{ Params: Params }>(`${P}/finanzas/transferencias`, async (req, reply) => {
    const d = cuerpoTransferencia.parse(req.body);
    const actorId = exigirActor(req).usuarioId;
    const r = await en(req, async (c, m) => {
      await autorizar(c, m, "editar");
      return conIdempotencia(c, req, actorId, 201, async () => {
        if (d.desdeCuentaId === d.haciaCuentaId) throw datosInvalidos(["Elige dos cuentas distintas."]);
        const desde = await validarCuentaSinMoneda(c, d.desdeCuentaId);
        const hacia = await validarCuentaSinMoneda(c, d.haciaCuentaId);
        if (desde.moneda !== hacia.moneda) throw datosInvalidos(["Las dos cuentas deben tener la misma moneda."]);
        const pol = await politicaEmpresa(c);
        const monto = redondear(d.monto, desde.moneda, pol.redondeo);
        const transferenciaId = randomUUID();
        const desc = d.descripcion ?? `Transferencia de ${desde.nombre} a ${hacia.nombre}`;
        const base = { fecha: d.fecha, monto, moneda: desde.moneda, descripcion: desc, origen: "transferencia" as const, transferenciaId };
        const salida = await crearMovimiento(c, actorId, { ...base, cuentaId: desde.id, sentido: "egreso" });
        const entrada = await crearMovimiento(c, actorId, { ...base, cuentaId: hacia.id, sentido: "ingreso" });
        await auditar(c, { accion: "finanzas.transferencia", objetivo: `transferencia:${transferenciaId}`, cambios: { salida, entrada, monto }, correlacion: req.id });
        return { transferenciaId, movimientos: [await leerMovimiento(c, salida), await leerMovimiento(c, entrada)] };
      });
    });
    return reply.code(r.estado).send(r.cuerpo);
  });

  // ── Cuentas por pagar y pagos ──
  app.get<{ Params: Params }>(`${P}/finanzas/cuentas-por-pagar`, (req) => {
    const q = consultaCxp.parse(req.query);
    return en(req, async (c, m) => {
      await autorizar(c, m, "ver");
      const r = await c.query<FilaCxp>(`${SELECT_CXP} ORDER BY x.numero DESC LIMIT 1000`);
      return { cuentasPorPagar: r.rows.map(cxpJson).filter((x) => !q.estadoPago || x.estadoPago === q.estadoPago) };
    });
  });

  app.post<{ Params: Params }>(`${P}/finanzas/cuentas-por-pagar`, async (req, reply) => {
    const d = cuerpoCxp.parse(req.body);
    const actorId = exigirActor(req).usuarioId;
    const r = await en(req, async (c, m) => {
      await autorizar(c, m, "editar");
      return conIdempotencia(c, req, actorId, 201, async () => {
        await validarCategoria(c, d.categoriaId, "gasto");
        await validarDimensiones(c, d);
        if (d.vencimiento && d.vencimiento < d.fecha) throw datosInvalidos(["El vencimiento no puede ser anterior a la fecha."]);
        const pol = await politicaEmpresa(c);
        const neto = redondear(d.neto.monto, d.neto.moneda, pol.redondeo);
        let impuestos = "0";
        if (d.impuestoId) {
          const t = (await c.query<{ tasa: string }>("SELECT tasa::text AS tasa FROM app.impuesto WHERE id = $1 AND activo", [d.impuestoId])).rows[0];
          if (!t) throw datosInvalidos(["El impuesto no existe o está desactivado."]);
          impuestos = redondear(new D(neto).times(t.tasa).div(100), d.neto.moneda, pol.redondeo);
        }
        const id = await insertarCxp(c, actorId, {
          proveedor: d.proveedor, descripcion: d.descripcion, categoriaId: d.categoriaId, centroCostoId: d.centroCostoId ?? null,
          proyectoId: d.proyectoId ?? null, moneda: d.neto.moneda, neto, impuestos, fecha: d.fecha, vencimiento: d.vencimiento ?? null,
          referencia: d.referencia ?? null,
        }, req.id);
        return { cuentaPorPagar: cxpJson(await leerCxp(c, id)) };
      });
    });
    return reply.code(r.estado).send(r.cuerpo);
  });

  app.get<{ Params: Params }>(`${P}/finanzas/cuentas-por-pagar/:cxpId`, (req, reply) =>
    en(req, async (c, m) => {
      await autorizar(c, m, "ver");
      const x = await leerCxp(c, req.params.cxpId);
      const pagos = await c.query(
        `SELECT id, monto::text AS monto, moneda, to_char(fecha, 'YYYY-MM-DD') AS fecha, medio, referencia, cuenta_id AS "cuentaId",
                anulado_en AS "anuladoEn", motivo_anulacion AS "motivoAnulacion" FROM app.pago WHERE cuenta_por_pagar_id = $1 ORDER BY fecha, creado_en`, [x.id]);
      reply.header("etag", `"${x.version}"`);
      return { cuentaPorPagar: { ...cxpJson(x), pagos: pagos.rows.map(({ monto, moneda: mon, ...p }) => ({ ...p, monto: { monto: normalizar(monto), moneda: mon } })) } };
    }));

  app.post<{ Params: Params }>(`${P}/finanzas/cuentas-por-pagar/:cxpId/anular`, (req, reply) => {
    const d = motivo.parse(req.body);
    const esperada = versionEsperada(req);
    return en(req, async (c, m) => {
      await autorizar(c, m, "editar");
      const x = await leerCxp(c, req.params.cxpId, true);
      if (x.version !== esperada) throw new ErrorApp(409, "version_obsoleta", "Otra persona cambió esta cuenta por pagar. Vuelve a cargarla.");
      if (x.estado === "anulada") throw new ErrorApp(409, "cxp_anulada", "La cuenta por pagar ya está anulada.");
      if (new D(x.pagado).gt(0)) throw new ErrorApp(409, "cxp_con_pagos", "Tiene pagos vigentes. Anúlalos primero.");
      await c.query("UPDATE app.cuenta_por_pagar SET estado = 'anulada', version = version + 1 WHERE id = $1", [x.id]);
      await auditar(c, { accion: "cuenta_por_pagar.anulada", objetivo: `cuenta_por_pagar:${x.id}`, cambios: { motivo: d.motivo }, correlacion: req.id });
      const n = await leerCxp(c, x.id);
      reply.header("etag", `"${n.version}"`);
      return { cuentaPorPagar: cxpJson(n) };
    });
  });

  // Pago parcial o total; nunca supera el saldo, así el mismo gasto no se paga dos veces en los números.
  app.post<{ Params: Params }>(`${P}/finanzas/cuentas-por-pagar/:cxpId/pagos`, async (req, reply) => {
    const d = cuerpoPago.parse(req.body);
    const actorId = exigirActor(req).usuarioId;
    const r = await en(req, async (c, m) => {
      await autorizar(c, m, "editar");
      return conIdempotencia(c, req, actorId, 201, async () => {
        const x = await leerCxp(c, req.params.cxpId, true);
        if (x.estado === "anulada") throw new ErrorApp(409, "cxp_anulada", "La cuenta por pagar está anulada.");
        if (d.monto.moneda !== x.moneda) throw datosInvalidos([`El pago debe estar en ${x.moneda}, la moneda del documento.`]);
        const pol = await politicaEmpresa(c);
        const monto = redondear(d.monto.monto, x.moneda, pol.redondeo);
        const saldo = new D(x.total).minus(x.pagado);
        if (new D(monto).lte(0)) throw datosInvalidos(["El monto redondeado a la moneda es cero."]);
        if (new D(monto).gt(saldo)) throw new ErrorApp(422, "excede_saldo", `El pago supera el saldo pendiente (${x.moneda} ${saldo.toFixed()}).`);
        const ins = await c.query<{ id: string }>(
          `INSERT INTO app.pago (tenant_id, cuenta_por_pagar_id, cuenta_id, monto, moneda, fecha, medio, referencia, registrado_por)
           VALUES (app.tenant_actual(), $1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
          [x.id, d.cuentaId ?? null, monto, x.moneda, d.fecha, d.medio, d.referencia ?? null, actorId]);
        const id = ins.rows[0]!.id;
        await crearMovimiento(c, actorId, {
          cuentaId: d.cuentaId ?? null, fecha: d.fecha, sentido: "egreso", monto, moneda: x.moneda, categoriaId: x.categoria_id,
          centroCostoId: x.centro_costo_id, proyectoId: x.proyecto_id, descripcion: `Pago a ${x.proveedor} (N.º ${x.numero})`,
          referencia: d.referencia ?? null, origen: "pago", pagoId: id,
        });
        await auditar(c, { accion: "pago.registrado", objetivo: `cuenta_por_pagar:${x.id}`, cambios: { pago: id }, correlacion: req.id });
        await publicarEvento(c, { tipo: "pago.registrado", agregadoId: x.id, payload: { cuentaPorPagarId: x.id, pagoId: id }, correlacion: req.id });
        return { pago: { id, monto: { monto: normalizar(monto), moneda: x.moneda }, fecha: d.fecha }, cuentaPorPagar: cxpJson(await leerCxp(c, x.id)) };
      });
    });
    return reply.code(r.estado).send(r.cuerpo);
  });

  app.post<{ Params: Params }>(`${P}/finanzas/cuentas-por-pagar/:cxpId/pagos/:pagoId/anular`, (req) => {
    const d = motivo.parse(req.body);
    const actorId = exigirActor(req).usuarioId;
    return en(req, async (c, m) => {
      await autorizar(c, m, "editar");
      const x = await leerCxp(c, req.params.cxpId, true);
      const vigente = await c.query("SELECT 1 FROM app.pago WHERE id::text = $1 AND cuenta_por_pagar_id = $2 AND anulado_en IS NULL", [req.params.pagoId, x.id]);
      if (!vigente.rowCount) throw noEncontrado();
      await anularMovimientos(c, actorId, { pagoId: req.params.pagoId }, `Pago anulado: ${d.motivo}`, req.id);
      await c.query("UPDATE app.pago SET anulado_en = now(), anulado_por = $2, motivo_anulacion = $3 WHERE id::text = $1", [req.params.pagoId, actorId, d.motivo]);
      await auditar(c, { accion: "pago.anulado", objetivo: `cuenta_por_pagar:${x.id}`, cambios: { pago: req.params.pagoId }, correlacion: req.id });
      await publicarEvento(c, { tipo: "pago.anulado", agregadoId: x.id, payload: { cuentaPorPagarId: x.id, pagoId: req.params.pagoId }, correlacion: req.id });
      return { cuentaPorPagar: cxpJson(await leerCxp(c, x.id)) };
    });
  });
}

async function validarCuentaSinMoneda(c: Cliente, id: string) {
  const r = (await c.query<{ id: string; nombre: string; moneda: string; activa: boolean }>(
    "SELECT id, nombre, moneda, activa FROM app.cuenta_financiera WHERE id::text = $1", [id])).rows[0];
  if (!r) throw datosInvalidos(["No existe la cuenta indicada."]);
  if (!r.activa) throw datosInvalidos([`La cuenta «${r.nombre}» está desactivada.`]);
  return r;
}
