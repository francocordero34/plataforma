import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { versionEsperada } from "../catalogo/rutas.js";
import { datosInvalidos, leerTipo } from "../catalogo/servicio.js";
import type { Config } from "../config.js";
import { enEmpresa } from "../empresas/contexto.js";
import { exigirActor } from "../identidad/sesiones.js";
import { autorizar } from "../politicas/index.js";
import { auditar } from "../plataforma/auditoria.js";
import type { Pool } from "../plataforma/db.js";
import { D, type Dinero, normalizar, politicaEmpresa, sumarEn, totalesPorMoneda } from "../plataforma/dinero.js";
import { ErrorApp, noEncontrado } from "../plataforma/errores.js";
import { P, decimal, fecha, moneda } from "./comun.js";
import { RUTAS_COTIZACIONES, rutasCotizaciones } from "./cotizaciones.js";
import { GeneradorPdf } from "./pdf.js";
import { TIPO_CLIENTES, TIPO_OPORTUNIDADES, exigirDeTipo, prepararComercial } from "./preparacion.js";
import { rutasPublicas } from "./publico.js";
import { RUTAS_COMPRAS, rutasOrdenesCompra } from "../compras/ordenes.js";
import { rutasPublicasCompras } from "../compras/publico.js";
import { type FilaVenta, RUTAS_VENTAS, SELECT_VENTA, rutasVentas, ventaJson } from "./ventas.js";

const UUID_PRUEBA = "00000000-0000-4000-8000-000000000009";

export const RUTAS_COMERCIAL = [
  { metodo: "POST", url: `${P}/comercial/preparar` },
  { metodo: "GET", url: `${P}/comercial/config` },
  { metodo: "PUT", url: `${P}/comercial/config`, cuerpo: { etapaGanada: null, etapaPerdida: null }, cabeceras: { "if-match": '"1"' } },
  { metodo: "GET", url: `${P}/comercial/indicadores` },
  { metodo: "GET", url: `${P}/clientes/:clienteId/comercial`, params: { clienteId: UUID_PRUEBA } },
  { metodo: "GET", url: `${P}/impuestos` },
  { metodo: "POST", url: `${P}/impuestos`, cuerpo: { nombre: "x", tasa: "1" } },
  { metodo: "PATCH", url: `${P}/impuestos/:impuestoId`, params: { impuestoId: UUID_PRUEBA }, cuerpo: { activo: false }, cabeceras: { "if-match": '"1"' } },
  ...RUTAS_COTIZACIONES,
  ...RUTAS_VENTAS,
  ...RUTAS_COMPRAS,
] as const;

const tasa = decimal.refine((s) => new D(s).gte(0) && new D(s).lte(100), "La tasa es un porcentaje entre 0 y 100.");
const cuerpoImpuesto = z.object({ nombre: z.string().trim().min(1).max(80), tasa });
const cambioImpuesto = z.object({ nombre: z.string().trim().min(1).max(80).optional(), tasa: tasa.optional(), activo: z.boolean().optional() });
const cuerpoConfig = z.object({ etapaGanada: z.string().trim().min(1).max(80).nullable(), etapaPerdida: z.string().trim().min(1).max(80).nullable() });
const consultaIndicadores = z.object({ desde: fecha.optional(), hasta: fecha.optional(), monedaReporte: moneda.optional() });

interface FilaImpuesto { id: string; nombre: string; tasa: string; activo: boolean; version: number }
const impJson = (i: FilaImpuesto) => ({ ...i, tasa: normalizar(i.tasa) });

export function rutasComercial(app: FastifyInstance, pool: Pool, config: Config) {
  const pdf = new GeneradorPdf({ rutaNavegador: config.PDF_NAVEGADOR_RUTA, tiempoMaximoMs: config.PDF_TIEMPO_MAXIMO_MS, simultaneos: config.PDF_SIMULTANEOS });
  app.addHook("onClose", () => pdf.cerrar());
  rutasCotizaciones(app, pool, config, pdf);
  rutasVentas(app, pool);
  rutasPublicas(app, pool, config, pdf);
  // Órdenes de compra: comparten el generador de PDF con las cotizaciones.
  rutasOrdenesCompra(app, pool, config, pdf);
  rutasPublicasCompras(app, pool, config, pdf);

  type Params = { empresaId: string; impuestoId: string; clienteId: string };
  const en = <T>(req: FastifyRequest<{ Params: Partial<Params> }>, fn: Parameters<typeof enEmpresa<T>>[3]) =>
    enEmpresa(pool, exigirActor(req).usuarioId, req.params.empresaId ?? "", fn);

  // Crea o completa los tipos Clientes, Productos y servicios, y Oportunidades (sin borrar nada existente).
  app.post<{ Params: Params }>(`${P}/comercial/preparar`, (req) =>
    en(req, async (c, m) => {
      await autorizar(c, m, "editar");
      const tipos = await prepararComercial(c, exigirActor(req).usuarioId);
      await auditar(c, { accion: "comercial.preparado", cambios: { tipos: tipos.map((t) => `${t.tipo}:${t.accion}`) }, correlacion: req.id });
      return { tipos };
    }),
  );

  app.get<{ Params: Params }>(`${P}/comercial/config`, (req, reply) =>
    en(req, async (c, m) => {
      await autorizar(c, m, "ver");
      const r = await c.query<{ etapa_ganada: string | null; etapa_perdida: string | null; version: number }>(
        "SELECT etapa_ganada, etapa_perdida, version FROM app.config_comercial");
      const cfg = r.rows[0];
      reply.header("etag", `"${cfg?.version ?? 0}"`);
      return { config: { preparado: Boolean(cfg), etapaGanada: cfg?.etapa_ganada ?? null, etapaPerdida: cfg?.etapa_perdida ?? null, version: cfg?.version ?? 0 } };
    }),
  );

  app.put<{ Params: Params }>(`${P}/comercial/config`, (req, reply) => {
    const d = cuerpoConfig.parse(req.body);
    const esperada = versionEsperada(req);
    return en(req, async (c, m) => {
      await autorizar(c, m, "editar");
      const actual = (await c.query<{ version: number }>("SELECT version FROM app.config_comercial FOR UPDATE")).rows[0];
      if (!actual) throw new ErrorApp(409, "comercial_sin_preparar", "Prepara el módulo comercial primero.");
      if (actual.version !== esperada) throw new ErrorApp(409, "version_obsoleta", "Otra persona cambió la configuración. Vuelve a cargarla.");
      const tipo = await leerTipo(c, TIPO_OPORTUNIDADES);
      const etapa = tipo.campos.find((x) => x.clave === "etapa");
      const opciones = etapa?.tipo === "opcion" ? etapa.opciones : [];
      for (const e of [d.etapaGanada, d.etapaPerdida]) {
        if (e !== null && !opciones.includes(e)) throw datosInvalidos([`«${e}» no es una etapa de las oportunidades.`]);
      }
      if (d.etapaGanada !== null && d.etapaGanada === d.etapaPerdida) throw datosInvalidos(["Ganada y perdida deben ser etapas distintas."]);
      const r = await c.query<{ version: number }>(
        "UPDATE app.config_comercial SET etapa_ganada = $1, etapa_perdida = $2, version = version + 1, actualizado_en = now() RETURNING version",
        [d.etapaGanada, d.etapaPerdida],
      );
      await auditar(c, { accion: "comercial.configurado", cambios: d, correlacion: req.id });
      reply.header("etag", `"${r.rows[0]!.version}"`);
      return { config: { preparado: true, ...d, version: r.rows[0]!.version } };
    });
  });

  // Impuestos: los define la empresa. El sistema no trae ninguno ni supone una tasa (COM.R04, DC).
  app.get<{ Params: Params }>(`${P}/impuestos`, (req) =>
    en(req, async (c, m) => {
      await autorizar(c, m, "ver");
      const r = await c.query<FilaImpuesto>("SELECT id, nombre, tasa::text AS tasa, activo, version FROM app.impuesto ORDER BY nombre");
      return { impuestos: r.rows.map(impJson) };
    }),
  );

  app.post<{ Params: Params }>(`${P}/impuestos`, (req, reply) => {
    const d = cuerpoImpuesto.parse(req.body);
    return en(req, async (c, m) => {
      await autorizar(c, m, "editar");
      const r = await c.query<FilaImpuesto>(
        `INSERT INTO app.impuesto (tenant_id, nombre, tasa, creado_por) VALUES (app.tenant_actual(), $1, $2, $3)
         ON CONFLICT (tenant_id, nombre) DO NOTHING RETURNING id, nombre, tasa::text AS tasa, activo, version`,
        [d.nombre, d.tasa, exigirActor(req).usuarioId],
      );
      if (!r.rows[0]) throw new ErrorApp(409, "impuesto_existente", "Ya hay un impuesto con ese nombre.");
      await auditar(c, { accion: "impuesto.creado", objetivo: `impuesto:${r.rows[0].id}`, cambios: { tasa: d.tasa }, correlacion: req.id });
      reply.code(201).header("etag", `"${r.rows[0].version}"`);
      return { impuesto: impJson(r.rows[0]) };
    });
  });

  // Cambiar la tasa solo afecta cálculos nuevos: las versiones emitidas guardan la tasa que usaron.
  app.patch<{ Params: Params }>(`${P}/impuestos/:impuestoId`, (req, reply) => {
    const d = cambioImpuesto.parse(req.body);
    const esperada = versionEsperada(req);
    return en(req, async (c, m) => {
      await autorizar(c, m, "editar");
      const a = (await c.query<FilaImpuesto>("SELECT id, nombre, tasa::text AS tasa, activo, version FROM app.impuesto WHERE id::text = $1 FOR UPDATE", [req.params.impuestoId])).rows[0];
      if (!a) throw noEncontrado();
      if (a.version !== esperada) throw new ErrorApp(409, "version_obsoleta", "Otra persona cambió este impuesto. Vuelve a cargarlo.");
      const r = await c.query<FilaImpuesto>(
        `UPDATE app.impuesto SET nombre = $2, tasa = $3, activo = $4, version = version + 1 WHERE id = $1
         RETURNING id, nombre, tasa::text AS tasa, activo, version`,
        [a.id, d.nombre ?? a.nombre, d.tasa ?? a.tasa, d.activo ?? a.activo],
      );
      await auditar(c, { accion: "impuesto.actualizado", objetivo: `impuesto:${a.id}`, cambios: { version: r.rows[0]!.version }, correlacion: req.id });
      reply.header("etag", `"${r.rows[0]!.version}"`);
      return { impuesto: impJson(r.rows[0]!) };
    });
  });

  // Relación comercial de un cliente: cotizaciones, ventas, cobros y saldo (COM.R01).
  app.get<{ Params: Params }>(`${P}/clientes/:clienteId/comercial`, (req) =>
    en(req, async (c, m) => {
      await autorizar(c, m, "ver");
      try { await exigirDeTipo(c, req.params.clienteId, TIPO_CLIENTES, "cliente"); } catch { throw noEncontrado(); }
      const cot = await c.query(
        `SELECT q.id, q.numero, q.estado, q.moneda, v.totales -> 'total' AS total, q.actualizado_en AS "actualizadoEn"
           FROM app.cotizacion q JOIN app.cotizacion_version v ON v.cotizacion_id = q.id AND v.numero_version = q.version_vigente
          WHERE q.cliente_id::text = $1 ORDER BY q.numero DESC`,
        [req.params.clienteId],
      );
      const ventas = await c.query<FilaVenta>(`${SELECT_VENTA} WHERE v.cliente_id::text = $1 ORDER BY v.numero DESC`, [req.params.clienteId]);
      const vs = ventas.rows.map(ventaJson);
      const vigentes = vs.filter((v) => v.estado === "vigente");
      const historial = await c.query<{ n: number }>("SELECT count(*)::int AS n FROM app.objeto_historial WHERE objeto_id::text = $1", [req.params.clienteId]);
      return {
        cotizaciones: cot.rows.map((x) => ({ ...x, total: { monto: x.total, moneda: x.moneda } })),
        ventas: vs,
        resumen: {
          vendido: totalesPorMoneda(vigentes.map((v) => v.total!)),
          cobrado: totalesPorMoneda(vigentes.map((v) => v.cobrado!)),
          saldo: totalesPorMoneda(vigentes.map((v) => v.saldo!)),
          cambiosEnFicha: historial.rows[0]?.n ?? 0,
        },
      };
    }),
  );

  /**
   * Indicadores comerciales (COM.R03, COM.R09): ventas, cobros y margen estimado por cliente, producto,
   * proyecto, mes y estado de pago, más conversión de cotizaciones y del pipeline. Todo se convierte a
   * la moneda de reporte con tipos de cambio registrados; si falta uno, se dice cuál (no se inventa).
   */
  app.get<{ Params: Params }>(`${P}/comercial/indicadores`, (req) => {
    const q = consultaIndicadores.parse(req.query);
    return en(req, async (c, m) => {
      await autorizar(c, m, "ver");
      const pol = await politicaEmpresa(c);
      const monedaReporte = q.monedaReporte ?? pol.monedaBase;
      const desde = q.desde ?? "0001-01-01";
      const hasta = q.hasta ?? pol.hoy;
      const r = await c.query(
        `SELECT v.id, v.numero, v.cliente_id, o.atributos ->> 'nombre' AS cliente, v.cotizacion_id, v.proyecto_id, v.origen, v.descripcion, v.moneda,
                v.neto::text, v.impuestos::text, v.total::text, v.costo_estimado::text, v.detalle, to_char(v.fecha, 'YYYY-MM-DD') AS fecha,
                to_char(v.vencimiento, 'YYYY-MM-DD') AS vencimiento, v.estado, v.factura_solicitada_en, v.version,
                coalesce((SELECT sum(b.monto) FROM app.cobro b WHERE b.venta_id = v.id AND b.anulado_en IS NULL), 0)::text AS cobrado,
                $3::text AS hoy, p.atributos ->> 'nombre' AS proyecto
           FROM app.venta v JOIN app.objeto o ON o.id = v.cliente_id LEFT JOIN app.objeto p ON p.id = v.proyecto_id
          WHERE v.estado = 'vigente' AND v.fecha BETWEEN $1::date AND $2::date`,
        [desde, hasta, pol.hoy],
      );
      // Un solo pedido de conversión para todos los montos (misma fecha de conversión: el fin del período).
      const montos: Dinero[] = [];
      const idx = (d: Dinero) => montos.push(d) - 1;
      const filas = r.rows.map((x) => {
        const v = ventaJson(x);
        const lineas = (x.detalle as { productoId: string | null; descripcion: string; neto: string; costo: string | null }[]).map((l) => ({
          producto: l.productoId ?? `manual:${l.descripcion}`, nombre: l.descripcion, neto: idx({ monto: l.neto, moneda: x.moneda }),
          costo: l.costo === null ? null : idx({ monto: l.costo, moneda: x.moneda }),
        }));
        return {
          v, proyecto: x.proyecto as string | null, lineas, neto: idx(v.neto!), cobrado: idx(v.cobrado!), saldo: idx(v.saldo!),
          costo: v.costoEstimado ? idx(v.costoEstimado) : null,
        };
      });
      const conv = await sumarEn(c, montos, monedaReporte, hasta, pol.redondeo);
      const val = (i: number) => new D(conv.detalle[i]!.convertido.monto);

      type Grupo = { clave: string; nombre: string; ventas: number; neto: InstanceType<typeof D>; cobrado: InstanceType<typeof D>; costo: InstanceType<typeof D>; sinCosto: number };
      const nuevo = (clave: string, nombre: string): Grupo => ({ clave, nombre, ventas: 0, neto: new D(0), cobrado: new D(0), costo: new D(0), sinCosto: 0 });
      const grupos = { cliente: new Map<string, Grupo>(), proyecto: new Map<string, Grupo>(), periodo: new Map<string, Grupo>(), estadoPago: new Map<string, Grupo>(), producto: new Map<string, Grupo>() };
      const sumar = (mapa: Map<string, Grupo>, clave: string, nombre: string, neto: InstanceType<typeof D>, cobrado: InstanceType<typeof D> | null, costo: number | null) => {
        const g = mapa.get(clave) ?? nuevo(clave, nombre);
        g.ventas++; g.neto = g.neto.plus(neto);
        if (cobrado) g.cobrado = g.cobrado.plus(cobrado);
        if (costo === null) g.sinCosto++; else g.costo = g.costo.plus(val(costo));
        mapa.set(clave, g);
      };
      for (const f of filas) {
        const neto = val(f.neto), cobrado = val(f.cobrado);
        sumar(grupos.cliente, f.v.cliente.id, f.v.cliente.nombre ?? "—", neto, cobrado, f.costo);
        sumar(grupos.proyecto, f.v.proyectoId ?? "sin_proyecto", f.proyecto ?? "Sin proyecto", neto, cobrado, f.costo);
        sumar(grupos.periodo, f.v.fecha.slice(0, 7), f.v.fecha.slice(0, 7), neto, cobrado, f.costo);
        sumar(grupos.estadoPago, f.v.estadoPago, f.v.estadoPago, neto, cobrado, f.costo);
        for (const l of f.lineas) sumar(grupos.producto, l.producto, l.nombre, val(l.neto), null, l.costo);
      }
      const salida = (mapa: Map<string, Grupo>, conCobro = true) => [...mapa.values()].sort((a, b) => b.neto.comparedTo(a.neto)).map((g) => ({
        clave: g.clave, nombre: g.nombre, ventas: g.ventas, neto: g.neto.toFixed(), ...(conCobro ? { cobrado: g.cobrado.toFixed() } : {}),
        costoEstimado: g.sinCosto ? null : g.costo.toFixed(),
        margenEstimado: g.sinCosto ? null : g.neto.minus(g.costo).toFixed(),
        lineasSinCosto: g.sinCosto,
      }));
      const totalNeto = filas.reduce((s, f) => s.plus(val(f.neto)), new D(0));
      const totalCobrado = filas.reduce((s, f) => s.plus(val(f.cobrado)), new D(0));
      const totalSaldo = filas.reduce((s, f) => s.plus(val(f.saldo)), new D(0));

      // Conversión de cotizaciones emitidas en el período: aceptadas / respondidas.
      const cq = await c.query<{ emitidas: number; aceptadas: number; rechazadas: number; pendientes: number }>(
        `SELECT count(*)::int AS emitidas,
                count(*) FILTER (WHERE q.estado = 'aceptada')::int AS aceptadas,
                count(*) FILTER (WHERE q.estado = 'rechazada')::int AS rechazadas,
                count(*) FILTER (WHERE q.estado = 'emitida')::int AS pendientes
           FROM app.cotizacion q
          WHERE EXISTS (SELECT 1 FROM app.cotizacion_version v JOIN app.tenant t ON t.id = v.tenant_id
                         WHERE v.cotizacion_id = q.id AND v.emitida_en IS NOT NULL
                           AND (v.emitida_en AT TIME ZONE t.zona_horaria)::date BETWEEN $1::date AND $2::date)`,
        [desde, hasta],
      );
      const cs = cq.rows[0]!;
      const tasa = (a: number, b: number) => (a + b ? new D(a).div(a + b).times(100).toDecimalPlaces(1).toFixed() : null);

      // Pipeline: oportunidades por etapa y conversión ganadas / (ganadas + perdidas). Montos por moneda, sin mezclar.
      let pipeline = null;
      const cfg = (await c.query<{ etapa_ganada: string | null; etapa_perdida: string | null }>("SELECT etapa_ganada, etapa_perdida FROM app.config_comercial")).rows[0];
      try {
        const tipo = await leerTipo(c, TIPO_OPORTUNIDADES);
        const ops = await c.query<{ etapa: string | null; valor: Dinero | null }>(
          `SELECT atributos ->> 'etapa' AS etapa, atributos -> 'valor_esperado' AS valor FROM app.objeto WHERE tipo_objeto_id = $1 AND eliminado_en IS NULL`,
          [tipo.id],
        );
        const etapaCampo = tipo.campos.find((x) => x.clave === "etapa");
        const orden = etapaCampo?.tipo === "opcion" ? etapaCampo.opciones : [];
        const porEtapa = new Map<string, Dinero[]>();
        const cuenta = new Map<string, number>();
        for (const o of ops.rows) {
          const e = o.etapa ?? "Sin etapa";
          cuenta.set(e, (cuenta.get(e) ?? 0) + 1);
          if (o.valor && typeof o.valor === "object" && "monto" in o.valor) porEtapa.set(e, [...(porEtapa.get(e) ?? []), o.valor]);
        }
        const etapas = [...new Set([...orden, ...cuenta.keys()])].map((e) => ({ etapa: e, oportunidades: cuenta.get(e) ?? 0, valorEsperado: totalesPorMoneda(porEtapa.get(e) ?? []) }));
        const ganadas = cfg?.etapa_ganada ? cuenta.get(cfg.etapa_ganada) ?? 0 : 0;
        const perdidas = cfg?.etapa_perdida ? cuenta.get(cfg.etapa_perdida) ?? 0 : 0;
        pipeline = {
          etapas, etapaGanada: cfg?.etapa_ganada ?? null, etapaPerdida: cfg?.etapa_perdida ?? null,
          tasaConversion: cfg?.etapa_ganada && cfg.etapa_perdida ? tasa(ganadas, perdidas) : null,
        };
      } catch (e) {
        if (!(e instanceof ErrorApp)) throw e;
      }

      return {
        periodo: { desde: q.desde ?? null, hasta }, monedaReporte, fechaConversion: hasta, redondeo: pol.redondeo,
        totales: { ventas: filas.length, neto: totalNeto.toFixed(), cobrado: totalCobrado.toFixed(), saldo: totalSaldo.toFixed() },
        porCliente: salida(grupos.cliente), porProducto: salida(grupos.producto, false), porProyecto: salida(grupos.proyecto),
        porPeriodo: salida(grupos.periodo).sort((a, b) => a.clave.localeCompare(b.clave)), porEstadoPago: salida(grupos.estadoPago),
        cotizaciones: { ...cs, tasaAceptacion: tasa(cs.aceptadas, cs.rechazadas) },
        pipeline,
      };
    });
  });
}
