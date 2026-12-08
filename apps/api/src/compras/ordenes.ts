import { createHash, randomBytes } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { versionEsperada } from "../catalogo/rutas.js";
import { datosInvalidos } from "../catalogo/servicio.js";
import { type Descuento, ErrorCalculo, type Totales, calcular } from "../comercial/calculo.js";
import { P, dinero, fecha, moneda, noNegativo, positivo, siguienteNumero, texto } from "../comercial/comun.js";
import { hashToken } from "../comercial/cotizaciones.js";
import type { GeneradorPdf } from "../comercial/pdf.js";
import { TIPO_PRODUCTOS, exigirDeTipo, prepararTipos, t, tipoOpcional } from "../comercial/preparacion.js";
import type { Config } from "../config.js";
import { enEmpresa } from "../empresas/contexto.js";
import { cxpJson, insertarCxp, leerCxp, validarDimensiones } from "../finanzas/operaciones.js";
import { validarCategoria } from "../finanzas/servicio.js";
import { exigirActor } from "../identidad/sesiones.js";
import { autorizar } from "../politicas/index.js";
import { auditar } from "../plataforma/auditoria.js";
import type { Cliente, Pool } from "../plataforma/db.js";
import { D, type Dinero, normalizar, politicaEmpresa } from "../plataforma/dinero.js";
import { ErrorApp, noEncontrado } from "../plataforma/errores.js";
import { publicarEvento } from "../plataforma/eventos.js";
import { type DatosProveedor, type DocumentoOrdenCompra, htmlOrdenCompra } from "./pdf.js";

/**
 * Órdenes de compra a proveedores (COM.R11). Es la cotización vista desde el otro lado: la empresa
 * pide algo a un proveedor con sus datos, le comparte un PDF o un enlace para que lo confirme y, al
 * recibir lo comprado, la orden pasa sola a cuentas por pagar (gasto ≠ pago, FIN.R01).
 */

export const TIPO_PROVEEDORES = "proveedores";

const PROVEEDORES = {
  clave: TIPO_PROVEEDORES,
  nombre: "Proveedores",
  campos: [
    t("nombre", "Nombre o razón social", true),
    t("identificacion", "Identificación (RUT u otra)"),
    t("giro", "Giro"),
    t("direccion", "Dirección"),
    t("contacto", "Contacto"),
    t("correo", "Correo"),
    t("telefono", "Teléfono"),
    t("condicion_pago", "Condiciones de pago"),
    t("moneda", "Moneda habitual (ISO, p. ej. CLP)"),
  ],
};

const U = "00000000-0000-4000-8000-00000000000c";
const IM = { "if-match": '"1"' };
const LINEA_PRUEBA = { descripcion: "x", cantidad: "1", precio: { monto: "1", moneda: "CLP" } };

export const RUTAS_COMPRAS = [
  { metodo: "POST", url: `${P}/compras/preparar` },
  { metodo: "GET", url: `${P}/compras/config` },
  { metodo: "GET", url: `${P}/ordenes-compra` },
  { metodo: "POST", url: `${P}/ordenes-compra`, cuerpo: { proveedorId: U, lineas: [LINEA_PRUEBA] } },
  { metodo: "GET", url: `${P}/ordenes-compra/:ordenId`, params: { ordenId: U } },
  { metodo: "PUT", url: `${P}/ordenes-compra/:ordenId`, params: { ordenId: U }, cabeceras: IM, cuerpo: { lineas: [LINEA_PRUEBA] } },
  { metodo: "POST", url: `${P}/ordenes-compra/:ordenId/emitir`, params: { ordenId: U }, cabeceras: IM },
  { metodo: "POST", url: `${P}/ordenes-compra/:ordenId/anular`, params: { ordenId: U }, cabeceras: IM },
  { metodo: "POST", url: `${P}/ordenes-compra/:ordenId/duplicar`, params: { ordenId: U } },
  { metodo: "POST", url: `${P}/ordenes-compra/:ordenId/respuesta`, params: { ordenId: U }, cuerpo: { decision: "confirmada", nombre: "x" } },
  { metodo: "POST", url: `${P}/ordenes-compra/:ordenId/recibir`, params: { ordenId: U }, cabeceras: IM, cuerpo: { fecha: "2026-01-02", categoriaId: U } },
  { metodo: "GET", url: `${P}/ordenes-compra/:ordenId/pdf`, params: { ordenId: U } },
  { metodo: "POST", url: `${P}/ordenes-compra/:ordenId/enlaces`, params: { ordenId: U } },
  { metodo: "POST", url: `${P}/ordenes-compra/:ordenId/enlaces/:enlaceId/revocar`, params: { ordenId: U, enlaceId: U } },
] as const;

const descuento = z.discriminatedUnion("tipo", [
  z.object({ tipo: z.literal("porcentaje"), valor: noNegativo.refine((s) => Number(s) <= 100, "Máximo 100 %.") }),
  z.object({ tipo: z.literal("monto"), valor: noNegativo }),
]);
const lineaEntrada = z.object({
  productoId: z.uuid().optional(),
  descripcion: z.string().trim().min(1).max(300).optional(),
  unidad: z.string().trim().max(40).optional(),
  cantidad: positivo,
  /** Precio unitario de compra. Ausente en una línea de producto = el costo de su ficha. */
  precio: dinero.nullable().optional(),
  descuento: descuento.nullable().optional(),
  impuestoId: z.uuid().nullable().optional(),
});
const textoOpcional = (max: number) => z.string().trim().max(max).nullable().optional();
const contenidoEntrada = {
  lineas: z.array(lineaEntrada).min(1, "La orden necesita al menos una línea.").max(200),
  fechaEntrega: fecha.nullable().optional(),
  lugarEntrega: textoOpcional(300),
  condicionesPago: textoOpcional(300),
  referencia: textoOpcional(120),
  notas: textoOpcional(5000),
  plantilla: z.object({
    titulo: z.string().trim().max(80).optional(),
    colorAcento: z.string().regex(/^#[0-9a-fA-F]{6}$/, "Color en formato #RRGGBB.").optional(),
  }).optional(),
};
const cuerpoNueva = z.object({ proveedorId: z.uuid(), moneda: moneda.optional(), ...contenidoEntrada });
const cuerpoCambio = z.object(contenidoEntrada);
const cuerpoRespuestaInterna = z.object({
  decision: z.enum(["confirmada", "rechazada"]),
  nombre: z.string().trim().min(1).max(120),
  comentario: z.string().trim().max(1000).optional(),
});
const cuerpoAnular = z.object({ motivo: z.string().trim().max(300).optional() }).optional();
const cuerpoRecibir = z.object({
  fecha,
  categoriaId: z.uuid(),
  centroCostoId: z.uuid().optional(),
  proyectoId: z.uuid().optional(),
  vencimiento: fecha.optional(),
  /** Por ejemplo, el número de la factura del proveedor. */
  referencia: z.string().trim().max(120).optional(),
});
const consultaLista = z.object({
  estado: z.enum(["borrador", "emitida", "confirmada", "rechazada", "recibida", "anulada"]).optional(),
  proveedorId: z.uuid().optional(),
});

type Entrada = z.infer<typeof cuerpoCambio>;

export interface LineaOrden {
  productoId: string | null; descripcion: string; unidad: string | null; cantidad: string; precioUnitario: Dinero;
  origenPrecio: "manual" | "costo_producto"; descuento: Descuento | null; impuesto: { id: string; nombre: string; tasa: string } | null;
  bruto: string; descuentoMonto: string; neto: string;
}
export interface ContenidoOrden {
  proveedor: DatosProveedor & { id: string };
  lineas: LineaOrden[];
  entrega: { fecha: string | null; lugar: string | null };
  condicionesPago: string | null;
  referencia: string | null;
  notas: string | null;
  plantilla: { titulo?: string | undefined; colorAcento?: string | undefined };
  redondeo: string;
  calculadoEn: string;
  calculadoPor: string;
}
export interface FilaOrden {
  id: string; numero: number; proveedor_id: string; moneda: string; estado: string; contenido: ContenidoOrden; totales: Totales;
  huella: string | null; emitida_en: Date | null; recibida_en: string | null; origen_id: string | null; version: number;
}

const COL = `id, numero, proveedor_id, moneda, estado, contenido, totales, huella, emitida_en, to_char(recibida_en, 'YYYY-MM-DD') AS recibida_en,
  origen_id, version`;

export async function leerOrden(c: Cliente, id: string, bloquear = false): Promise<FilaOrden> {
  const r = await c.query<FilaOrden>(`SELECT ${COL} FROM app.orden_compra WHERE id::text = $1 ${bloquear ? "FOR UPDATE" : ""}`, [id]);
  if (!r.rows[0]) throw noEncontrado();
  return r.rows[0];
}

const ordenJson = (x: FilaOrden) => ({
  id: x.id, numero: x.numero, proveedorId: x.proveedor_id, moneda: x.moneda, estado: x.estado, contenido: x.contenido, totales: x.totales,
  huella: x.huella, emitidaEn: x.emitida_en, recibidaEn: x.recibida_en, origenId: x.origen_id, version: x.version,
});

/**
 * Arma el contenido completo: datos del proveedor al momento de la orden, líneas con su precio de
 * compra (escrito o tomado del costo de la ficha del producto) y totales deterministas. No modifica fichas.
 */
async function construir(c: Cliente, actorId: string, o: { proveedorId: string; moneda: string }, e: Entrada, anterior?: ContenidoOrden) {
  const prov = await exigirDeTipo(c, o.proveedorId, TIPO_PROVEEDORES, "proveedor");
  const pol = await politicaEmpresa(c);
  if (e.fechaEntrega && e.fechaEntrega < pol.hoy) throw datosInvalidos(["La fecha de entrega no puede ser anterior a hoy."]);
  const imp = await c.query<{ id: string; nombre: string; tasa: string }>("SELECT id, nombre, tasa::text AS tasa FROM app.impuesto WHERE activo");
  const impuestos = new Map(imp.rows.map((x) => [x.id, { ...x, tasa: normalizar(x.tasa) }]));

  const lineas: Omit<LineaOrden, "bruto" | "descuentoMonto" | "neto">[] = [];
  for (const [i, l] of e.lineas.entries()) {
    const n = i + 1;
    if (l.precio && l.precio.moneda !== o.moneda) throw datosInvalidos([`Línea ${n}: el precio debe estar en ${o.moneda}.`]);
    const impuesto = l.impuestoId ? impuestos.get(l.impuestoId) : null;
    if (l.impuestoId && !impuesto) throw datosInvalidos([`Línea ${n}: el impuesto no existe o está desactivado.`]);
    const comun = { cantidad: normalizar(l.cantidad), descuento: l.descuento ?? null, impuesto: impuesto ?? null };
    if (!l.productoId) {
      if (!l.precio || !l.descripcion) throw datosInvalidos([`Línea ${n}: una línea sin producto necesita descripción y precio.`]);
      lineas.push({ productoId: null, descripcion: l.descripcion, unidad: l.unidad ?? null, precioUnitario: { monto: normalizar(l.precio.monto), moneda: o.moneda }, origenPrecio: "manual", ...comun });
      continue;
    }
    const prod = await exigirDeTipo(c, l.productoId, TIPO_PRODUCTOS, "producto");
    const nombreProd = texto(prod.atributos, "nombre") ?? "Producto";
    let precio: Dinero | null = l.precio ? { monto: normalizar(l.precio.monto), moneda: o.moneda } : null;
    const costo = prod.atributos.costo as Dinero | null | undefined;
    if (!precio && costo && typeof costo === "object" && costo.moneda === o.moneda) precio = { monto: normalizar(costo.monto), moneda: o.moneda };
    if (!precio) throw datosInvalidos([`Línea ${n}: «${nombreProd}» no tiene costo en ${o.moneda}. Escribe el precio de compra.`]);
    lineas.push({
      productoId: l.productoId, descripcion: l.descripcion ?? nombreProd, unidad: l.unidad ?? texto(prod.atributos, "unidad"),
      precioUnitario: precio, origenPrecio: l.precio ? "manual" : "costo_producto", ...comun,
    });
  }
  let calc: ReturnType<typeof calcular>;
  try { calc = calcular(lineas, o.moneda, pol.redondeo); } catch (err) {
    if (err instanceof ErrorCalculo) throw datosInvalidos([err.message.replace("la cotización", "la orden")]);
    throw err;
  }
  const a = prov.atributos;
  // Las condiciones de pago parten de la ficha del proveedor si no se escriben.
  const condiciones = e.condicionesPago !== undefined ? e.condicionesPago : (anterior ? anterior.condicionesPago : texto(a, "condicion_pago"));
  const contenido: ContenidoOrden = {
    proveedor: {
      id: prov.id, nombre: texto(a, "nombre") ?? "Proveedor", identificacion: texto(a, "identificacion"), giro: texto(a, "giro"),
      direccion: texto(a, "direccion"), contacto: texto(a, "contacto"), correo: texto(a, "correo"), telefono: texto(a, "telefono"),
    },
    lineas: lineas.map((l, i) => ({ ...l, bruto: calc.detalle[i]!.bruto, descuentoMonto: calc.detalle[i]!.descuento, neto: calc.detalle[i]!.neto })),
    entrega: { fecha: e.fechaEntrega ?? null, lugar: e.lugarEntrega ?? null },
    condicionesPago: condiciones || null,
    referencia: e.referencia ?? null,
    notas: e.notas ?? null,
    plantilla: e.plantilla ?? {},
    redondeo: pol.redondeo,
    calculadoEn: new Date().toISOString(),
    calculadoPor: actorId,
  };
  return { contenido, totales: calc.totales };
}

/** Lo que ve el proveedor (PDF y enlace): sin identificadores internos. */
export async function documentoDeOrden(c: Cliente, o: FilaOrden): Promise<DocumentoOrdenCompra> {
  const e = await c.query<{ nombre: string }>("SELECT nombre FROM app.tenant WHERE id = app.tenant_actual()");
  const { id: _id, ...proveedor } = o.contenido.proveedor;
  return {
    empresa: e.rows[0]!.nombre, numero: o.numero, emitidaEn: o.emitida_en?.toISOString() ?? null, estado: o.estado, proveedor,
    lineas: o.contenido.lineas.map((l) => ({ descripcion: l.descripcion, cantidad: l.cantidad, unidad: l.unidad, precioUnitario: l.precioUnitario, descuento: l.descuento, impuesto: l.impuesto, neto: l.neto })),
    totales: o.totales, entrega: o.contenido.entrega, condicionesPago: o.contenido.condicionesPago, referencia: o.contenido.referencia,
    notas: o.contenido.notas, plantilla: o.contenido.plantilla, huella: o.huella,
  };
}

export async function enviarPdfOrden(reply: FastifyReply, pdf: GeneradorPdf, doc: DocumentoOrdenCompra, marca: string | undefined) {
  const buffer = await pdf.generar(htmlOrdenCompra(doc, marca));
  return reply
    .header("content-type", "application/pdf")
    .header("content-disposition", `inline; filename="orden-compra-${doc.numero}.pdf"`)
    .header("cache-control", "private, no-store")
    .send(buffer);
}

export interface DatosRespuestaOrden {
  decision: "confirmada" | "rechazada";
  canal: "enlace" | "interno";
  nombre: string;
  comentario?: string | undefined;
  enlaceId?: string | undefined;
  registradaPor?: string | undefined;
  /** Huella del documento que vio el proveedor. */
  huellaVista?: string | undefined;
  ip?: string | undefined;
  agente?: string | undefined;
  correlacion: string;
}

/** Registra la confirmación o el rechazo del proveedor, una sola vez. */
export async function registrarRespuestaOrden(c: Cliente, ordenId: string, d: DatosRespuestaOrden) {
  const o = await leerOrden(c, ordenId, true);
  if (o.estado === "confirmada" || o.estado === "rechazada") throw new ErrorApp(409, "ya_respondida", "Esta orden de compra ya fue respondida.");
  if (o.estado !== "emitida") throw new ErrorApp(409, "no_emitida", "Esta orden de compra no está esperando respuesta.");
  if (d.huellaVista && d.huellaVista !== o.huella) throw new ErrorApp(409, "orden_cambiada", "La orden cambió desde que la abriste. Vuelve a cargarla.");
  const r = await c.query<{ id: string; creado_en: Date }>(
    `INSERT INTO app.respuesta_orden_compra (tenant_id, orden_compra_id, decision, canal, enlace_id, registrada_por, nombre_declarado, comentario,
       huella, ip, agente)
     VALUES (app.tenant_actual(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10) ON CONFLICT DO NOTHING RETURNING id, creado_en`,
    [o.id, d.decision, d.canal, d.enlaceId ?? null, d.registradaPor ?? null, d.nombre, d.comentario ?? null, o.huella, d.ip ?? null, d.agente?.slice(0, 300) ?? null],
  );
  if (!r.rows[0]) throw new ErrorApp(409, "ya_respondida", "Esta orden de compra ya fue respondida.");
  await c.query("UPDATE app.orden_compra SET estado = $2, version = version + 1, actualizado_en = now() WHERE id = $1", [o.id, d.decision]);
  await auditar(c, { accion: `orden_compra.${d.decision}`, objetivo: `orden_compra:${o.id}`, cambios: { canal: d.canal, respuesta: r.rows[0].id }, correlacion: d.correlacion });
  await publicarEvento(c, { tipo: `orden_compra.${d.decision}`, agregadoId: o.id, payload: { ordenCompraId: o.id }, correlacion: d.correlacion });
  return { respuesta: { id: r.rows[0].id, decision: d.decision, registradaEn: r.rows[0].creado_en } };
}

const descripcionCxp = (o: FilaOrden) => {
  const ls = o.contenido.lineas;
  const resto = ls.length > 1 ? ` y ${ls.length - 1} más` : "";
  return `Orden de compra N.º ${o.numero} · ${ls[0]?.descripcion ?? ""}${resto}`.slice(0, 300);
};

export function rutasOrdenesCompra(app: FastifyInstance, pool: Pool, config: Config, pdf: GeneradorPdf) {
  type Params = { empresaId: string; ordenId: string; enlaceId: string };
  const en = <T>(req: FastifyRequest<{ Params: Partial<Params> }>, fn: Parameters<typeof enEmpresa<T>>[3]) =>
    enEmpresa(pool, exigirActor(req).usuarioId, req.params.empresaId ?? "", fn);
  const obsoleta = () => new ErrorApp(409, "version_obsoleta", "Otra persona cambió esta orden de compra. Vuelve a cargarla.");

  // Crea o completa el tipo Proveedores (sin borrar nada existente).
  app.post<{ Params: Params }>(`${P}/compras/preparar`, (req) =>
    en(req, async (c, m) => {
      await autorizar(c, m, "editar");
      const tipos = await prepararTipos(c, exigirActor(req).usuarioId, [PROVEEDORES], "el módulo de compras");
      await auditar(c, { accion: "compras.preparado", cambios: { tipos: tipos.map((x) => `${x.tipo}:${x.accion}`) }, correlacion: req.id });
      return { tipos };
    }),
  );

  app.get<{ Params: Params }>(`${P}/compras/config`, (req) =>
    en(req, async (c, m) => {
      await autorizar(c, m, "ver");
      const tipo = await tipoOpcional(c, TIPO_PROVEEDORES);
      const preparado = Boolean(tipo && PROVEEDORES.campos.every((x) => tipo.campos.some((y) => y.clave === x.clave)));
      return { config: { preparado } };
    }),
  );

  app.get<{ Params: Params }>(`${P}/ordenes-compra`, (req) => {
    const q = consultaLista.parse(req.query);
    return en(req, async (c, m) => {
      await autorizar(c, m, "ver");
      const r = await c.query(
        `SELECT o.id, o.numero, o.estado, o.moneda, o.version, o.actualizado_en AS "actualizadoEn",
                json_build_object('id', o.proveedor_id, 'nombre', o.contenido -> 'proveedor' ->> 'nombre') AS proveedor,
                o.totales ->> 'total' AS total, o.contenido -> 'entrega' ->> 'fecha' AS "fechaEntrega",
                (SELECT x.id FROM app.cuenta_por_pagar x WHERE x.orden_compra_id = o.id) AS "cuentaPorPagarId"
           FROM app.orden_compra o
          WHERE ($1::text IS NULL OR o.estado = $1) AND ($2::text IS NULL OR o.proveedor_id::text = $2)
          ORDER BY o.numero DESC LIMIT 500`,
        [q.estado ?? null, q.proveedorId ?? null],
      );
      return { ordenes: r.rows.map((x) => ({ ...x, total: { monto: x.total, moneda: x.moneda } })) };
    });
  });

  app.post<{ Params: Params }>(`${P}/ordenes-compra`, (req, reply) => {
    const d = cuerpoNueva.parse(req.body);
    const actorId = exigirActor(req).usuarioId;
    return en(req, async (c, m) => {
      await autorizar(c, m, "editar");
      const prov = await exigirDeTipo(c, d.proveedorId, TIPO_PROVEEDORES, "proveedor");
      const habitual = texto(prov.atributos, "moneda")?.toUpperCase();
      const monedaDoc = d.moneda ?? (habitual && moneda.safeParse(habitual).success ? habitual : (await politicaEmpresa(c)).monedaBase);
      const v = await construir(c, actorId, { proveedorId: d.proveedorId, moneda: monedaDoc }, d);
      const numero = await siguienteNumero(c, "orden_compra");
      const r = await c.query<FilaOrden>(
        `INSERT INTO app.orden_compra (tenant_id, numero, proveedor_id, moneda, contenido, totales, creado_por)
         VALUES (app.tenant_actual(), $1, $2, $3, $4, $5, $6) RETURNING ${COL}`,
        [numero, d.proveedorId, monedaDoc, JSON.stringify(v.contenido), JSON.stringify(v.totales), actorId],
      );
      const o = r.rows[0]!;
      await auditar(c, { accion: "orden_compra.creada", objetivo: `orden_compra:${o.id}`, cambios: { numero }, correlacion: req.id });
      reply.code(201).header("etag", `"${o.version}"`);
      return { ordenCompra: ordenJson(o) };
    });
  });

  app.get<{ Params: Params }>(`${P}/ordenes-compra/:ordenId`, (req, reply) =>
    en(req, async (c, m) => {
      await autorizar(c, m, "ver");
      const o = await leerOrden(c, req.params.ordenId);
      const enlaces = await c.query(
        `SELECT id, expira_en AS "expiraEn", revocado_en AS "revocadoEn", usos, ultimo_uso AS "ultimoUso",
                (revocado_en IS NULL AND expira_en > now()) AS activo
           FROM app.enlace_orden_compra WHERE orden_compra_id = $1 ORDER BY creado_en DESC`,
        [o.id],
      );
      const respuesta = await c.query(
        `SELECT id, decision, canal, nombre_declarado AS nombre, comentario, creado_en AS "registradaEn"
           FROM app.respuesta_orden_compra WHERE orden_compra_id = $1`,
        [o.id],
      );
      const cxp = await c.query<{ id: string; numero: number }>("SELECT id, numero FROM app.cuenta_por_pagar WHERE orden_compra_id = $1", [o.id]);
      const copias = await c.query<{ id: string; numero: number }>("SELECT id, numero FROM app.orden_compra WHERE origen_id = $1 ORDER BY numero", [o.id]);
      const origen = o.origen_id ? (await c.query<{ id: string; numero: number }>("SELECT id, numero FROM app.orden_compra WHERE id = $1", [o.origen_id])).rows[0] ?? null : null;
      reply.header("etag", `"${o.version}"`);
      return {
        ordenCompra: {
          ...ordenJson(o), enlaces: enlaces.rows, respuesta: respuesta.rows[0] ?? null, cuentaPorPagar: cxp.rows[0] ?? null,
          copias: copias.rows, origen,
        },
      };
    }),
  );

  // Solo un borrador se edita. Una orden emitida se anula y se duplica para corregirla.
  app.put<{ Params: Params }>(`${P}/ordenes-compra/:ordenId`, (req, reply) => {
    const d = cuerpoCambio.parse(req.body);
    const esperada = versionEsperada(req);
    const actorId = exigirActor(req).usuarioId;
    return en(req, async (c, m) => {
      await autorizar(c, m, "editar");
      const o = await leerOrden(c, req.params.ordenId, true);
      if (o.version !== esperada) throw obsoleta();
      if (o.estado !== "borrador") throw new ErrorApp(409, "orden_emitida", "Esta orden ya se emitió y no cambia. Anúlala y duplícala para corregirla.");
      const v = await construir(c, actorId, { proveedorId: o.proveedor_id, moneda: o.moneda }, d, o.contenido);
      const r = await c.query<FilaOrden>(
        `UPDATE app.orden_compra SET contenido = $2, totales = $3, version = version + 1, actualizado_en = now() WHERE id = $1 RETURNING ${COL}`,
        [o.id, JSON.stringify(v.contenido), JSON.stringify(v.totales)],
      );
      await auditar(c, { accion: "orden_compra.editada", objetivo: `orden_compra:${o.id}`, correlacion: req.id });
      reply.header("etag", `"${r.rows[0]!.version}"`);
      return { ordenCompra: ordenJson(r.rows[0]!) };
    });
  });

  // Emitir fija el contenido (también lo impide la base) y le da una huella verificable.
  app.post<{ Params: Params }>(`${P}/ordenes-compra/:ordenId/emitir`, (req, reply) => {
    const esperada = versionEsperada(req);
    const actorId = exigirActor(req).usuarioId;
    return en(req, async (c, m) => {
      await autorizar(c, m, "editar");
      const o = await leerOrden(c, req.params.ordenId, true);
      if (o.version !== esperada) throw obsoleta();
      if (o.estado !== "borrador") throw new ErrorApp(409, "sin_borrador", "Esta orden ya se emitió.");
      const pol = await politicaEmpresa(c);
      if (o.contenido.entrega.fecha && o.contenido.entrega.fecha < pol.hoy) throw datosInvalidos(["La fecha de entrega ya pasó. Cámbiala antes de emitir."]);
      const huella = createHash("sha256").update(JSON.stringify({ c: o.contenido, t: o.totales, n: o.numero })).digest("hex");
      const r = await c.query<FilaOrden>(
        `UPDATE app.orden_compra SET estado = 'emitida', huella = $2, emitida_en = now(), emitida_por = $3, version = version + 1, actualizado_en = now()
          WHERE id = $1 RETURNING ${COL}`,
        [o.id, huella, actorId],
      );
      await auditar(c, { accion: "orden_compra.emitida", objetivo: `orden_compra:${o.id}`, cambios: { huella }, correlacion: req.id });
      await publicarEvento(c, { tipo: "orden_compra.emitida", agregadoId: o.id, payload: { ordenCompraId: o.id }, correlacion: req.id });
      reply.header("etag", `"${r.rows[0]!.version}"`);
      return { ordenCompra: ordenJson(r.rows[0]!) };
    });
  });

  app.post<{ Params: Params }>(`${P}/ordenes-compra/:ordenId/anular`, (req, reply) => {
    const d = cuerpoAnular.parse(req.body ?? undefined);
    const esperada = versionEsperada(req);
    return en(req, async (c, m) => {
      await autorizar(c, m, "editar");
      const o = await leerOrden(c, req.params.ordenId, true);
      if (o.version !== esperada) throw obsoleta();
      if (o.estado === "recibida") throw new ErrorApp(409, "orden_recibida", "Una orden recibida no se anula: anula su cuenta por pagar si corresponde.");
      if (o.estado === "anulada") throw new ErrorApp(409, "orden_anulada", "La orden ya está anulada.");
      await c.query("UPDATE app.enlace_orden_compra SET revocado_en = now() WHERE orden_compra_id = $1 AND revocado_en IS NULL", [o.id]);
      const r = await c.query<FilaOrden>(
        `UPDATE app.orden_compra SET estado = 'anulada', version = version + 1, actualizado_en = now() WHERE id = $1 RETURNING ${COL}`, [o.id]);
      await auditar(c, { accion: "orden_compra.anulada", objetivo: `orden_compra:${o.id}`, cambios: { motivo: d?.motivo ?? null }, correlacion: req.id });
      await publicarEvento(c, { tipo: "orden_compra.anulada", agregadoId: o.id, payload: { ordenCompraId: o.id }, correlacion: req.id });
      reply.header("etag", `"${r.rows[0]!.version}"`);
      return { ordenCompra: ordenJson(r.rows[0]!) };
    });
  });

  // Copia como borrador nuevo (otro número), con los datos actuales del proveedor y los impuestos vigentes.
  app.post<{ Params: Params }>(`${P}/ordenes-compra/:ordenId/duplicar`, (req, reply) => {
    const actorId = exigirActor(req).usuarioId;
    return en(req, async (c, m) => {
      await autorizar(c, m, "editar");
      const o = await leerOrden(c, req.params.ordenId);
      const pol = await politicaEmpresa(c);
      const entrada: Entrada = {
        lineas: o.contenido.lineas.map((l) => ({
          ...(l.productoId ? { productoId: l.productoId } : {}), descripcion: l.descripcion, ...(l.unidad ? { unidad: l.unidad } : {}),
          cantidad: l.cantidad, precio: l.precioUnitario, descuento: l.descuento, impuestoId: l.impuesto?.id ?? null,
        })),
        // Una fecha de entrega ya pasada no se copia.
        fechaEntrega: o.contenido.entrega.fecha && o.contenido.entrega.fecha >= pol.hoy ? o.contenido.entrega.fecha : null,
        lugarEntrega: o.contenido.entrega.lugar, condicionesPago: o.contenido.condicionesPago, referencia: o.contenido.referencia,
        notas: o.contenido.notas, plantilla: o.contenido.plantilla,
      };
      const v = await construir(c, actorId, { proveedorId: o.proveedor_id, moneda: o.moneda }, entrada);
      const numero = await siguienteNumero(c, "orden_compra");
      const r = await c.query<FilaOrden>(
        `INSERT INTO app.orden_compra (tenant_id, numero, proveedor_id, moneda, contenido, totales, origen_id, creado_por)
         VALUES (app.tenant_actual(), $1, $2, $3, $4, $5, $6, $7) RETURNING ${COL}`,
        [numero, o.proveedor_id, o.moneda, JSON.stringify(v.contenido), JSON.stringify(v.totales), o.id, actorId],
      );
      await auditar(c, { accion: "orden_compra.duplicada", objetivo: `orden_compra:${r.rows[0]!.id}`, cambios: { origen: o.id, numero }, correlacion: req.id });
      reply.code(201).header("etag", `"${r.rows[0]!.version}"`);
      return { ordenCompra: ordenJson(r.rows[0]!) };
    });
  });

  // Respuesta registrada por la empresa (p. ej. el proveedor confirmó por teléfono).
  app.post<{ Params: Params }>(`${P}/ordenes-compra/:ordenId/respuesta`, (req, reply) => {
    const d = cuerpoRespuestaInterna.parse(req.body);
    const actorId = exigirActor(req).usuarioId;
    return en(req, async (c, m) => {
      await autorizar(c, m, "editar");
      const r = await registrarRespuestaOrden(c, req.params.ordenId, { ...d, canal: "interno", registradaPor: actorId, correlacion: req.id });
      reply.code(201);
      return r;
    });
  });

  /**
   * Recibir lo comprado: la orden queda «recibida» y nace su cuenta por pagar, en la misma transacción.
   * Una orden genera a lo sumo una cuenta por pagar (lo garantiza también un índice único).
   */
  app.post<{ Params: Params }>(`${P}/ordenes-compra/:ordenId/recibir`, (req, reply) => {
    const d = cuerpoRecibir.parse(req.body);
    const esperada = versionEsperada(req);
    const actorId = exigirActor(req).usuarioId;
    return en(req, async (c, m) => {
      await autorizar(c, m, "editar");
      const o = await leerOrden(c, req.params.ordenId, true);
      if (o.version !== esperada) throw obsoleta();
      if (o.estado === "recibida") throw new ErrorApp(409, "orden_recibida", "Esta orden ya se recibió.");
      if (o.estado !== "emitida" && o.estado !== "confirmada") {
        throw new ErrorApp(409, "orden_no_recibible", o.estado === "borrador" ? "Emite la orden antes de recibirla." : "Una orden rechazada o anulada no se puede recibir.");
      }
      await validarCategoria(c, d.categoriaId, "gasto");
      await validarDimensiones(c, d);
      if (d.vencimiento && d.vencimiento < d.fecha) throw datosInvalidos(["El vencimiento del pago no puede ser anterior a la fecha de recepción."]);
      const impuestos = o.totales.impuestos.reduce((s, x) => s.plus(x.monto), new D(0)).toFixed();
      const cxpId = await insertarCxp(c, actorId, {
        proveedor: o.contenido.proveedor.nombre.slice(0, 120), proveedorId: o.proveedor_id, ordenCompraId: o.id, descripcion: descripcionCxp(o),
        categoriaId: d.categoriaId, centroCostoId: d.centroCostoId ?? null, proyectoId: d.proyectoId ?? null, moneda: o.moneda,
        neto: o.totales.neto, impuestos, fecha: d.fecha, vencimiento: d.vencimiento ?? null, referencia: d.referencia ?? `OC N.º ${o.numero}`,
      }, req.id);
      const r = await c.query<FilaOrden>(
        `UPDATE app.orden_compra SET estado = 'recibida', recibida_en = $2, recibida_por = $3, version = version + 1, actualizado_en = now()
          WHERE id = $1 RETURNING ${COL}`,
        [o.id, d.fecha, actorId],
      );
      await auditar(c, { accion: "orden_compra.recibida", objetivo: `orden_compra:${o.id}`, cambios: { cuentaPorPagar: cxpId }, correlacion: req.id });
      await publicarEvento(c, { tipo: "orden_compra.recibida", agregadoId: o.id, payload: { ordenCompraId: o.id, cuentaPorPagarId: cxpId }, correlacion: req.id });
      reply.header("etag", `"${r.rows[0]!.version}"`);
      return { ordenCompra: ordenJson(r.rows[0]!), cuentaPorPagar: cxpJson(await leerCxp(c, cxpId)) };
    });
  });

  app.get<{ Params: Params }>(`${P}/ordenes-compra/:ordenId/pdf`, async (req, reply) => {
    const doc = await en(req, async (c, m) => {
      await autorizar(c, m, "ver");
      return documentoDeOrden(c, await leerOrden(c, req.params.ordenId));
    });
    return enviarPdfOrden(reply, pdf, doc, config.MARCA_NOMBRE);
  });

  // Enlace privado para el proveedor: el token se muestra una sola vez; se guarda solo su hash.
  app.post<{ Params: Params }>(`${P}/ordenes-compra/:ordenId/enlaces`, (req, reply) => {
    const actorId = exigirActor(req).usuarioId;
    return en(req, async (c, m) => {
      await autorizar(c, m, "editar");
      const o = await leerOrden(c, req.params.ordenId, true);
      if (o.estado === "borrador" || o.estado === "anulada") throw new ErrorApp(409, "no_emitida", "Emite la orden antes de compartirla.");
      const token = randomBytes(32).toString("base64url");
      const r = await c.query<{ id: string; expira_en: Date }>(
        `INSERT INTO app.enlace_orden_compra (tenant_id, orden_compra_id, token_hash, expira_en, creado_por)
         VALUES (app.tenant_actual(), $1, $2, now() + make_interval(days => $3), $4) RETURNING id, expira_en`,
        [o.id, hashToken(token), config.ENLACE_ORDEN_COMPRA_DIAS_MAXIMO, actorId],
      );
      const enlace = r.rows[0]!;
      await auditar(c, { accion: "orden_compra.enlace_creado", objetivo: `orden_compra:${o.id}`, cambios: { enlace: enlace.id }, correlacion: req.id });
      reply.code(201);
      return { enlace: { id: enlace.id, token, ruta: `/oc/${token}`, expiraEn: enlace.expira_en } };
    });
  });

  app.post<{ Params: Params }>(`${P}/ordenes-compra/:ordenId/enlaces/:enlaceId/revocar`, (req) =>
    en(req, async (c, m) => {
      await autorizar(c, m, "editar");
      const o = await leerOrden(c, req.params.ordenId);
      const r = await c.query<{ id: string; revocado_en: Date }>(
        `UPDATE app.enlace_orden_compra SET revocado_en = coalesce(revocado_en, now())
          WHERE id::text = $1 AND orden_compra_id = $2 RETURNING id, revocado_en`,
        [req.params.enlaceId, o.id],
      );
      if (!r.rows[0]) throw noEncontrado();
      await auditar(c, { accion: "orden_compra.enlace_revocado", objetivo: `orden_compra:${o.id}`, cambios: { enlace: r.rows[0].id }, correlacion: req.id });
      return { enlace: { id: r.rows[0].id, revocadoEn: r.rows[0].revocado_en } };
    }),
  );
}
