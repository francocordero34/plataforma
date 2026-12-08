import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { versionEsperada } from "../catalogo/rutas.js";
import { actualizarObjeto, crearObjeto, datosInvalidos, leerTipo } from "../catalogo/servicio.js";
import { enEmpresa } from "../empresas/contexto.js";
import { exigirActor } from "../identidad/sesiones.js";
import { autorizar } from "../politicas/index.js";
import { auditar } from "../plataforma/auditoria.js";
import type { Cliente, Pool } from "../plataforma/db.js";
import { D, normalizar, politicaEmpresa, redondear, sumarEn } from "../plataforma/dinero.js";
import { ErrorApp, noEncontrado } from "../plataforma/errores.js";
import { type Evento, publicarEvento, registrarConsumidor } from "../plataforma/eventos.js";
import { conIdempotencia } from "../plataforma/idempotencia.js";
import { anularMovimientos, categoriaVentas, crearMovimiento } from "../finanzas/servicio.js";
import { P, dinero, fecha, positivo, siguienteNumero } from "./comun.js";
import { type Contenido, leerCotizacion } from "./cotizaciones.js";
import { TIPO_CLIENTES, TIPO_PROYECTOS, exigirDeTipo } from "./preparacion.js";

const UUID_PRUEBA = "00000000-0000-4000-8000-000000000008";

export const RUTAS_VENTAS = [
  { metodo: "GET", url: `${P}/ventas` },
  {
    metodo: "POST", url: `${P}/ventas`,
    cuerpo: { clienteId: UUID_PRUEBA, descripcion: "x", neto: { monto: "1", moneda: "CLP" }, fecha: "2026-01-02" },
  },
  { metodo: "GET", url: `${P}/ventas/:ventaId`, params: { ventaId: UUID_PRUEBA } },
  { metodo: "POST", url: `${P}/ventas/:ventaId/anular`, params: { ventaId: UUID_PRUEBA }, cuerpo: { motivo: "x" }, cabeceras: { "if-match": '"1"' } },
  {
    metodo: "POST", url: `${P}/ventas/:ventaId/cobros`, params: { ventaId: UUID_PRUEBA },
    cuerpo: { monto: { monto: "1", moneda: "CLP" }, fecha: "2026-01-02", medio: "x" },
  },
  { metodo: "POST", url: `${P}/ventas/:ventaId/cobros/:cobroId/anular`, params: { ventaId: UUID_PRUEBA, cobroId: UUID_PRUEBA }, cuerpo: { motivo: "x" } },
] as const;

const cuerpoVenta = z.object({
  clienteId: z.uuid(),
  descripcion: z.string().trim().min(1).max(300),
  neto: dinero,
  impuestoId: z.uuid().optional(),
  costoEstimado: dinero.optional(),
  fecha,
  vencimiento: fecha.optional(),
  proyectoId: z.uuid().optional(),
});
const cuerpoCobro = z.object({
  monto: z.object({ monto: positivo, moneda: dinero.shape.moneda }),
  fecha,
  medio: z.string().trim().min(1).max(60),
  referencia: z.string().trim().max(120).optional(),
  /** Cuenta donde entró el dinero (caja, banco…). Sin cuenta, el cobro igual cuenta en la caja total. */
  cuentaId: z.uuid().optional(),
});
const cuerpoMotivo = z.object({ motivo: z.string().trim().min(1, "Indica el motivo.").max(300) });
const consultaVentas = z.object({ clienteId: z.uuid().optional(), estadoPago: z.enum(["pendiente", "parcial", "pagada", "anulada"]).optional() });

export interface FilaVenta {
  id: string; numero: number; cliente_id: string; cliente: string | null; cotizacion_id: string | null; proyecto_id: string | null;
  origen: string; descripcion: string; moneda: string; neto: string; impuestos: string; total: string; costo_estimado: string | null;
  detalle: unknown[]; fecha: string; vencimiento: string | null; estado: string; factura_solicitada_en: Date | null; version: number;
  cobrado: string; hoy: string;
}
export const SELECT_VENTA = `
  SELECT v.id, v.numero, v.cliente_id, o.atributos ->> 'nombre' AS cliente, v.cotizacion_id, v.proyecto_id, v.origen, v.descripcion, v.moneda,
         v.neto::text, v.impuestos::text, v.total::text, v.costo_estimado::text, v.detalle, to_char(v.fecha, 'YYYY-MM-DD') AS fecha,
         to_char(v.vencimiento, 'YYYY-MM-DD') AS vencimiento, v.estado, v.factura_solicitada_en, v.version,
         coalesce((SELECT sum(b.monto) FROM app.cobro b WHERE b.venta_id = v.id AND b.anulado_en IS NULL), 0)::text AS cobrado,
         to_char((now() AT TIME ZONE t.zona_horaria)::date, 'YYYY-MM-DD') AS hoy
    FROM app.venta v JOIN app.objeto o ON o.id = v.cliente_id JOIN app.tenant t ON t.id = v.tenant_id`;

/** Venta ≠ pago: el saldo es total − cobros vigentes, y el estado de pago se deriva de ahí (COM.R08). */
export function ventaJson(v: FilaVenta) {
  const saldo = new D(v.total).minus(v.cobrado);
  const estadoPago = v.estado === "anulada" ? "anulada" : saldo.lte(0) ? "pagada" : new D(v.cobrado).gt(0) ? "parcial" : "pendiente";
  const m = (x: string | null) => (x === null ? null : { monto: normalizar(x), moneda: v.moneda });
  return {
    id: v.id, numero: v.numero, cliente: { id: v.cliente_id, nombre: v.cliente }, cotizacionId: v.cotizacion_id, proyectoId: v.proyecto_id,
    origen: v.origen, descripcion: v.descripcion, neto: m(v.neto), impuestos: m(v.impuestos), total: m(v.total), costoEstimado: m(v.costo_estimado),
    fecha: v.fecha, vencimiento: v.vencimiento, estado: v.estado, estadoPago, cobrado: m(v.cobrado), saldo: m(saldo.toFixed()),
    vencida: estadoPago !== "pagada" && estadoPago !== "anulada" && v.vencimiento !== null && v.vencimiento < v.hoy,
    facturaSolicitadaEn: v.factura_solicitada_en, detalle: v.detalle, version: v.version,
  };
}

async function leerVenta(c: Cliente, id: string, bloquear = false) {
  if (bloquear) await c.query("SELECT 1 FROM app.venta WHERE id::text = $1 FOR UPDATE", [id]);
  const r = await c.query<FilaVenta>(`${SELECT_VENTA} WHERE v.id::text = $1`, [id]);
  if (!r.rows[0]) throw noEncontrado();
  return r.rows[0];
}

/** Margen estimado (neto − costo estimado) y real (neto − costos reales imputados al proyecto) (COM.R09). */
async function margen(c: Cliente, v: FilaVenta) {
  const estimado = v.costo_estimado === null ? null : { monto: new D(v.neto).minus(v.costo_estimado).toFixed(), moneda: v.moneda };
  if (!v.proyecto_id) return { estimado, real: null, motivoReal: "La venta no tiene un proyecto con costos reales imputados." };
  const usos = await c.query<{ costo: string; moneda: string }>(
    "SELECT costo::text AS costo, moneda FROM app.uso_recurso WHERE objeto_id = $1 AND tipo = 'real'", [v.proyecto_id]);
  const pol = await politicaEmpresa(c);
  try {
    const costo = await sumarEn(c, usos.rows.map((u) => ({ monto: u.costo, moneda: u.moneda })), v.moneda, pol.hoy, pol.redondeo);
    return { estimado, real: { monto: new D(v.neto).minus(costo.total.monto).toFixed(), moneda: v.moneda }, costoReal: costo.total, motivoReal: null };
  } catch (e) {
    if (e instanceof ErrorApp) return { estimado, real: null, motivoReal: e.message };
    throw e;
  }
}

/**
 * Al aceptarse una cotización: venta (y proyecto si se pidió) de forma idempotente, ingreso esperado y
 * solicitud de futura factura como evento interno sin efecto tributario: no se emite ningún DTE (COM.R07).
 * Corre como consumidor del outbox; una venta por cotización está garantizado también por la base.
 */
async function ventaDesdeCotizacion(c: Cliente, e: Evento) {
  const cotizacionId = String(e.payload.cotizacionId);
  const ya = await c.query("SELECT 1 FROM app.venta WHERE cotizacion_id = $1", [cotizacionId]);
  if (ya.rowCount) return;
  const cot = await leerCotizacion(c, cotizacionId);
  const v = (await c.query<{ id: string; numero_version: number; contenido: Contenido; totales: { neto: string; total: string; impuestos: { monto: string }[] }; costos: { costoEstimado: string | null; lineas?: { costo: string | null }[] } }>(
    "SELECT id, numero_version, contenido, totales, costos FROM app.cotizacion_version WHERE id = $1", [String(e.payload.versionId)])).rows[0];
  if (!v) throw new Error("Versión de cotización no encontrada.");
  const correlacion = e.correlacion ?? `evento:${e.id}`;
  const rol = (await c.query<{ rol: "admin" | "operativo" | "consultor" }>(
    "SELECT rol FROM app.membresia WHERE tenant_id = app.tenant_actual() AND usuario_id = $1 AND estado = 'activa'", [cot.creado_por])).rows[0]?.rol;
  const ctx = { actorId: cot.creado_por, rol: rol ?? "operativo" as const, correlacion, profundidad: e.profundidad + 1 };

  let proyectoId: string | null = null;
  if (cot.crear_proyecto) {
    // El proyecto es opcional: si no se puede crear (no hay tipo «proyectos», campos obligatorios que
    // faltan o el creador ya no está), la venta se crea igual y queda anotado por qué.
    await c.query("SAVEPOINT proyecto");
    try {
      if (!rol) throw new Error("Quien creó la cotización ya no es miembro de la empresa.");
      const tipo = await leerTipo(c, TIPO_PROYECTOS);
      const atributos: Record<string, unknown> = {};
      if (tipo.campos.some((x) => x.clave === "nombre" && x.tipo === "texto")) atributos.nombre = `Cotización N.º ${cot.numero} · ${v.contenido.cliente.nombre}`;
      if (tipo.campos.some((x) => x.clave === "cliente" && x.tipo === "referencia" && x.destino === TIPO_CLIENTES)) atributos.cliente = cot.cliente_id;
      proyectoId = (await crearObjeto(c, ctx, TIPO_PROYECTOS, atributos)).id;
      await c.query("RELEASE SAVEPOINT proyecto");
    } catch (err) {
      await c.query("ROLLBACK TO SAVEPOINT proyecto");
      await auditar(c, { accion: "venta.proyecto_omitido", objetivo: `cotizacion:${cot.id}`, cambios: { motivo: err instanceof Error ? err.message.slice(0, 200) : "error" }, correlacion });
    }
  }
  const pol = await politicaEmpresa(c);
  const impuestos = v.totales.impuestos.reduce((s, x) => s.plus(x.monto), new D(0)).toFixed();
  const detalle = v.contenido.lineas.map((l, i) => ({ productoId: l.productoId, descripcion: l.descripcion, cantidad: l.cantidad, neto: l.neto, costo: v.costos.lineas?.[i]?.costo ?? null }));
  const numero = await siguienteNumero(c, "venta");
  const r = await c.query<{ id: string }>(
    `INSERT INTO app.venta (tenant_id, numero, cliente_id, cotizacion_id, cotizacion_version_id, proyecto_id, origen, descripcion, moneda,
       neto, impuestos, total, costo_estimado, detalle, fecha, factura_solicitada_en, creado_por)
     VALUES (app.tenant_actual(), $1, $2, $3, $4, $5, 'cotizacion', $6, $7, $8, $9, $10, $11, $12, $13, now(), $14)
     ON CONFLICT (cotizacion_id) DO NOTHING RETURNING id`,
    [numero, cot.cliente_id, cot.id, v.id, proyectoId, `Cotización N.º ${cot.numero} (versión ${v.numero_version})`, cot.moneda,
      v.totales.neto, impuestos, v.totales.total, v.costos.costoEstimado, JSON.stringify(detalle), pol.hoy, cot.creado_por],
  );
  const ventaId = r.rows[0]?.id;
  if (!ventaId) return;
  await auditar(c, { accion: "venta.creada", objetivo: `venta:${ventaId}`, cambios: { origen: "cotizacion", cotizacion: cot.id, proyecto: proyectoId }, correlacion });
  await publicarEvento(c, { tipo: "venta.creada", agregadoId: ventaId, payload: { ventaId, cotizacionId: cot.id, proyectoId }, correlacion, profundidad: e.profundidad + 1 });
  // Solicitud interna de futura factura: no tiene efecto tributario ni se envía a ningún servicio.
  await publicarEvento(c, { tipo: "factura.solicitada", agregadoId: ventaId, payload: { ventaId, efectoTributario: false }, correlacion, profundidad: e.profundidad + 1 });

  // La oportunidad vinculada pasa a la etapa «ganada» configurada, si la hay.
  if (cot.oportunidad_id && rol) {
    const cfg = (await c.query<{ etapa_ganada: string | null }>("SELECT etapa_ganada FROM app.config_comercial")).rows[0];
    if (cfg?.etapa_ganada) {
      await c.query("SAVEPOINT oportunidad");
      try {
        const o = await c.query<{ version: number }>("SELECT version FROM app.objeto WHERE id = $1 AND eliminado_en IS NULL", [cot.oportunidad_id]);
        if (o.rows[0]) await actualizarObjeto(c, ctx, cot.oportunidad_id, o.rows[0].version, { etapa: cfg.etapa_ganada });
        await c.query("RELEASE SAVEPOINT oportunidad");
      } catch {
        await c.query("ROLLBACK TO SAVEPOINT oportunidad");
      }
    }
  }
}

export function rutasVentas(app: FastifyInstance, pool: Pool) {
  type Params = { empresaId: string; ventaId: string; cobroId: string };
  const en = <T>(req: FastifyRequest<{ Params: Partial<Params> }>, fn: Parameters<typeof enEmpresa<T>>[3]) =>
    enEmpresa(pool, exigirActor(req).usuarioId, req.params.empresaId ?? "", fn);

  registrarConsumidor({ nombre: "comercial.venta_desde_cotizacion", tipos: ["cotizacion.aceptada"], externo: false, manejar: ventaDesdeCotizacion });

  app.get<{ Params: Params }>(`${P}/ventas`, (req) => {
    const q = consultaVentas.parse(req.query);
    return en(req, async (c, m) => {
      await autorizar(c, m, "ver");
      const r = await c.query<FilaVenta>(`${SELECT_VENTA} WHERE ($1::text IS NULL OR v.cliente_id::text = $1) ORDER BY v.numero DESC LIMIT 1000`, [q.clienteId ?? null]);
      const ventas = r.rows.map(ventaJson).filter((v) => !q.estadoPago || v.estadoPago === q.estadoPago);
      return { ventas };
    });
  });

  app.post<{ Params: Params }>(`${P}/ventas`, async (req, reply) => {
    const d = cuerpoVenta.parse(req.body);
    const actorId = exigirActor(req).usuarioId;
    const r = await en(req, async (c, m) => {
      await autorizar(c, m, "editar");
      return conIdempotencia(c, req, actorId, 201, async () => {
        await exigirDeTipo(c, d.clienteId, TIPO_CLIENTES, "cliente");
        if (d.proyectoId) await exigirDeTipo(c, d.proyectoId, TIPO_PROYECTOS, "proyecto");
        if (d.costoEstimado && d.costoEstimado.moneda !== d.neto.moneda) throw datosInvalidos(["El costo estimado debe estar en la moneda de la venta."]);
        if (d.vencimiento && d.vencimiento < d.fecha) throw datosInvalidos(["El vencimiento no puede ser anterior a la fecha de la venta."]);
        const pol = await politicaEmpresa(c);
        const neto = redondear(d.neto.monto, d.neto.moneda, pol.redondeo);
        let impuestos = "0";
        if (d.impuestoId) {
          const t = (await c.query<{ tasa: string }>("SELECT tasa::text AS tasa FROM app.impuesto WHERE id = $1 AND activo", [d.impuestoId])).rows[0];
          if (!t) throw datosInvalidos(["El impuesto no existe o está desactivado."]);
          impuestos = redondear(new D(neto).times(t.tasa).div(100), d.neto.moneda, pol.redondeo);
        }
        const numero = await siguienteNumero(c, "venta");
        const ins = await c.query<{ id: string }>(
          `INSERT INTO app.venta (tenant_id, numero, cliente_id, proyecto_id, origen, descripcion, moneda, neto, impuestos, total, costo_estimado, fecha, vencimiento, creado_por)
           VALUES (app.tenant_actual(), $1, $2, $3, 'manual', $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id`,
          [numero, d.clienteId, d.proyectoId ?? null, d.descripcion, d.neto.moneda, neto, impuestos, new D(neto).plus(impuestos).toFixed(),
            d.costoEstimado ? redondear(d.costoEstimado.monto, d.neto.moneda, pol.redondeo) : null, d.fecha, d.vencimiento ?? null, actorId],
        );
        const id = ins.rows[0]!.id;
        await auditar(c, { accion: "venta.creada", objetivo: `venta:${id}`, cambios: { origen: "manual" }, correlacion: req.id });
        await publicarEvento(c, { tipo: "venta.creada", agregadoId: id, payload: { ventaId: id }, correlacion: req.id });
        return { venta: ventaJson(await leerVenta(c, id)) };
      });
    });
    return reply.code(r.estado).send(r.cuerpo);
  });

  app.get<{ Params: Params }>(`${P}/ventas/:ventaId`, (req, reply) =>
    en(req, async (c, m) => {
      await autorizar(c, m, "ver");
      const v = await leerVenta(c, req.params.ventaId);
      const cobros = await c.query(
        `SELECT id, monto::text AS monto, moneda, to_char(fecha, 'YYYY-MM-DD') AS fecha, medio, referencia, cuenta_id AS "cuentaId", anulado_en AS "anuladoEn",
                motivo_anulacion AS "motivoAnulacion", creado_en AS "registradoEn"
           FROM app.cobro WHERE venta_id = $1 ORDER BY fecha, creado_en`,
        [v.id],
      );
      reply.header("etag", `"${v.version}"`);
      return {
        venta: {
          ...ventaJson(v),
          cobros: cobros.rows.map(({ monto, moneda, ...x }) => ({ ...x, monto: { monto: normalizar(monto), moneda } })),
          margen: await margen(c, v),
        },
      };
    }),
  );

  app.post<{ Params: Params }>(`${P}/ventas/:ventaId/anular`, (req, reply) => {
    const d = cuerpoMotivo.parse(req.body);
    const esperada = versionEsperada(req);
    return en(req, async (c, m) => {
      await autorizar(c, m, "editar");
      const v = await leerVenta(c, req.params.ventaId, true);
      if (v.version !== esperada) throw new ErrorApp(409, "version_obsoleta", "Otra persona cambió esta venta. Vuelve a cargarla.");
      if (v.estado === "anulada") throw new ErrorApp(409, "venta_anulada", "La venta ya está anulada.");
      if (new D(v.cobrado).gt(0)) throw new ErrorApp(409, "venta_con_cobros", "La venta tiene cobros vigentes. Anúlalos primero.");
      await c.query("UPDATE app.venta SET estado = 'anulada', version = version + 1 WHERE id = $1", [v.id]);
      await auditar(c, { accion: "venta.anulada", objetivo: `venta:${v.id}`, cambios: { motivo: d.motivo }, correlacion: req.id });
      await publicarEvento(c, { tipo: "venta.anulada", agregadoId: v.id, payload: { ventaId: v.id }, correlacion: req.id });
      const n = await leerVenta(c, v.id);
      reply.header("etag", `"${n.version}"`);
      return { venta: ventaJson(n) };
    });
  });

  // Cobro parcial o total. Nunca supera el saldo: así el mismo ingreso no se cuenta dos veces.
  app.post<{ Params: Params }>(`${P}/ventas/:ventaId/cobros`, async (req, reply) => {
    const d = cuerpoCobro.parse(req.body);
    const actorId = exigirActor(req).usuarioId;
    const r = await en(req, async (c, m) => {
      await autorizar(c, m, "editar");
      return conIdempotencia(c, req, actorId, 201, async () => {
        const v = await leerVenta(c, req.params.ventaId, true);
        if (v.estado === "anulada") throw new ErrorApp(409, "venta_anulada", "La venta está anulada.");
        if (d.monto.moneda !== v.moneda) throw datosInvalidos([`El cobro debe estar en ${v.moneda}, la moneda de la venta.`]);
        const pol = await politicaEmpresa(c);
        const monto = redondear(d.monto.monto, v.moneda, pol.redondeo);
        const saldo = new D(v.total).minus(v.cobrado);
        if (new D(monto).lte(0)) throw datosInvalidos(["El monto redondeado a la moneda es cero."]);
        if (new D(monto).gt(saldo)) throw new ErrorApp(422, "excede_saldo", `El cobro supera el saldo pendiente (${v.moneda} ${saldo.toFixed()}).`);
        const ins = await c.query<{ id: string }>(
          `INSERT INTO app.cobro (tenant_id, venta_id, monto, moneda, fecha, medio, referencia, registrado_por, cuenta_id)
           VALUES (app.tenant_actual(), $1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
          [v.id, monto, v.moneda, d.fecha, d.medio, d.referencia ?? null, actorId, d.cuentaId ?? null],
        );
        const id = ins.rows[0]!.id;
        // El cobro es el dinero que entró: genera su único movimiento de caja (FIN.R01, FIN.R08).
        await crearMovimiento(c, actorId, {
          cuentaId: d.cuentaId ?? null, fecha: d.fecha, sentido: "ingreso", monto, moneda: v.moneda, categoriaId: await categoriaVentas(c),
          clienteId: v.cliente_id, proyectoId: v.proyecto_id, descripcion: `Cobro venta N.º ${v.numero}`, referencia: d.referencia ?? null,
          origen: "cobro", cobroId: id,
        });
        await auditar(c, { accion: "cobro.registrado", objetivo: `venta:${v.id}`, cambios: { cobro: id }, correlacion: req.id });
        await publicarEvento(c, { tipo: "cobro.registrado", agregadoId: v.id, payload: { ventaId: v.id, cobroId: id }, correlacion: req.id });
        return { cobro: { id, monto: { monto: normalizar(monto), moneda: v.moneda }, fecha: d.fecha, medio: d.medio }, venta: ventaJson(await leerVenta(c, v.id)) };
      });
    });
    return reply.code(r.estado).send(r.cuerpo);
  });

  // Anular un cobro es un movimiento compensatorio con motivo: el cobro sigue en el historial.
  app.post<{ Params: Params }>(`${P}/ventas/:ventaId/cobros/:cobroId/anular`, (req) => {
    const d = cuerpoMotivo.parse(req.body);
    const actorId = exigirActor(req).usuarioId;
    return en(req, async (c, m) => {
      await autorizar(c, m, "editar");
      const v = await leerVenta(c, req.params.ventaId, true);
      const vigente = await c.query("SELECT 1 FROM app.cobro WHERE id::text = $1 AND venta_id = $2 AND anulado_en IS NULL", [req.params.cobroId, v.id]);
      if (!vigente.rowCount) throw noEncontrado();
      await anularMovimientos(c, actorId, { cobroId: req.params.cobroId }, `Cobro anulado: ${d.motivo}`, req.id);
      const r = await c.query<{ id: string }>(
        `UPDATE app.cobro SET anulado_en = now(), anulado_por = $3, motivo_anulacion = $4
          WHERE id::text = $1 AND venta_id = $2 AND anulado_en IS NULL RETURNING id`,
        [req.params.cobroId, v.id, actorId, d.motivo],
      );
      if (!r.rows[0]) throw noEncontrado();
      await auditar(c, { accion: "cobro.anulado", objetivo: `venta:${v.id}`, cambios: { cobro: r.rows[0].id }, correlacion: req.id });
      await publicarEvento(c, { tipo: "cobro.anulado", agregadoId: v.id, payload: { ventaId: v.id, cobroId: r.rows[0].id }, correlacion: req.id });
      return { venta: ventaJson(await leerVenta(c, v.id)) };
    });
  });
}
