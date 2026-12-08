import { createHash, randomBytes } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { versionEsperada } from "../catalogo/rutas.js";
import { datosInvalidos } from "../catalogo/servicio.js";
import type { Config } from "../config.js";
import { enEmpresa } from "../empresas/contexto.js";
import { exigirActor } from "../identidad/sesiones.js";
import { type Capacidades, autorizar } from "../politicas/index.js";
import { auditar } from "../plataforma/auditoria.js";
import type { Cliente, Pool } from "../plataforma/db.js";
import { type Dinero, normalizar, politicaEmpresa } from "../plataforma/dinero.js";
import { ErrorApp, noEncontrado } from "../plataforma/errores.js";
import { publicarEvento } from "../plataforma/eventos.js";
import { resolverCampo } from "../resolucion/rutas.js";
import { type Descuento, ErrorCalculo, calcular, type Totales } from "./calculo.js";
import { P, dinero, fecha, moneda, noNegativo, positivo, siguienteNumero, texto } from "./comun.js";
import { type DocumentoCotizacion, type GeneradorPdf, htmlCotizacion } from "./pdf.js";
import { TIPO_CLIENTES, TIPO_OPORTUNIDADES, TIPO_PRODUCTOS, exigirDeTipo } from "./preparacion.js";

const UUID_PRUEBA = "00000000-0000-4000-8000-000000000007";

export const RUTAS_COTIZACIONES = [
  { metodo: "GET", url: `${P}/cotizaciones` },
  { metodo: "POST", url: `${P}/cotizaciones`, cuerpo: { clienteId: UUID_PRUEBA, lineas: [{ descripcion: "x", cantidad: "1", precioManual: { monto: "1", moneda: "CLP" } }] } },
  { metodo: "GET", url: `${P}/cotizaciones/:cotizacionId`, params: { cotizacionId: UUID_PRUEBA } },
  {
    metodo: "PUT", url: `${P}/cotizaciones/:cotizacionId`, params: { cotizacionId: UUID_PRUEBA }, cabeceras: { "if-match": '"1"' },
    cuerpo: { lineas: [{ descripcion: "x", cantidad: "1", precioManual: { monto: "1", moneda: "CLP" } }] },
  },
  { metodo: "POST", url: `${P}/cotizaciones/:cotizacionId/emitir`, params: { cotizacionId: UUID_PRUEBA }, cabeceras: { "if-match": '"1"' } },
  { metodo: "POST", url: `${P}/cotizaciones/:cotizacionId/anular`, params: { cotizacionId: UUID_PRUEBA }, cabeceras: { "if-match": '"1"' } },
  { metodo: "POST", url: `${P}/cotizaciones/:cotizacionId/respuesta`, params: { cotizacionId: UUID_PRUEBA }, cuerpo: { decision: "aceptada", nombre: "x" } },
  { metodo: "GET", url: `${P}/cotizaciones/:cotizacionId/pdf`, params: { cotizacionId: UUID_PRUEBA } },
  { metodo: "POST", url: `${P}/cotizaciones/:cotizacionId/enlaces`, params: { cotizacionId: UUID_PRUEBA } },
  { metodo: "POST", url: `${P}/cotizaciones/:cotizacionId/enlaces/:enlaceId/revocar`, params: { cotizacionId: UUID_PRUEBA, enlaceId: UUID_PRUEBA } },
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
  /** Precio escrito a mano: gana sobre las reglas (nivel manual). null o ausente = precio automático. */
  precioManual: dinero.nullable().optional(),
  descuento: descuento.nullable().optional(),
  impuestoId: z.uuid().nullable().optional(),
});
const plantilla = z.object({
  titulo: z.string().trim().max(80).optional(),
  nota: z.string().trim().max(1000).optional(),
  colorAcento: z.string().regex(/^#[0-9a-fA-F]{6}$/, "Color en formato #RRGGBB.").optional(),
});
const contenidoEntrada = {
  oportunidadId: z.uuid().nullable().optional(),
  lineas: z.array(lineaEntrada).min(1, "La cotización necesita al menos una línea.").max(200),
  vigenciaHasta: fecha.nullable().optional(),
  terminos: z.string().trim().max(5000).nullable().optional(),
  plantilla: plantilla.optional(),
  crearProyecto: z.boolean().optional(),
};
const cuerpoNueva = z.object({ clienteId: z.uuid(), moneda: moneda.optional(), ...contenidoEntrada });
const cuerpoCambio = z.object(contenidoEntrada);
const cuerpoRespuestaInterna = z.object({
  decision: z.enum(["aceptada", "rechazada"]),
  nombre: z.string().trim().min(1).max(120),
  comentario: z.string().trim().max(1000).optional(),
});
const consultaVersion = z.object({ version: z.coerce.number().int().min(1).optional() });
const consultaLista = z.object({ estado: z.enum(["borrador", "emitida", "aceptada", "rechazada", "anulada"]).optional(), clienteId: z.uuid().optional() });

type Entrada = z.infer<typeof cuerpoCambio>;

export interface FilaCotizacion {
  id: string; numero: number; cliente_id: string; oportunidad_id: string | null; moneda: string; estado: string;
  version_vigente: number; crear_proyecto: boolean; version: number; creado_por: string;
}
export interface FilaVersion {
  id: string; numero_version: number; estado: string; contenido: Contenido; totales: Totales; costos: Record<string, unknown>;
  huella: string | null; emitida_en: Date | null;
}
export interface LineaGuardada {
  productoId: string | null; descripcion: string; unidad: string | null; cantidad: string; precioUnitario: Dinero;
  origenPrecio: Record<string, unknown>; reglasAplicadas: unknown[]; descuento: Descuento | null;
  impuesto: { id: string; nombre: string; tasa: string } | null; bruto: string; descuentoMonto: string; neto: string;
}
export interface Contenido {
  cliente: { id: string; nombre: string; identificacion: string | null; contacto: string | null; correo: string | null };
  lineas: LineaGuardada[];
  vigenciaHasta: string | null;
  terminos: string | null;
  plantilla: z.infer<typeof plantilla>;
  redondeo: string;
  calculadoEn: string;
  calculadoPor: string;
}

const COL_COT = "id, numero, cliente_id, oportunidad_id, moneda, estado, version_vigente, crear_proyecto, version, creado_por";
const COL_VER = "id, numero_version, estado, contenido, totales, costos, huella, emitida_en";

export async function leerCotizacion(c: Cliente, id: string, bloquear = false): Promise<FilaCotizacion> {
  const r = await c.query<FilaCotizacion>(`SELECT ${COL_COT} FROM app.cotizacion WHERE id::text = $1 ${bloquear ? "FOR UPDATE" : ""}`, [id]);
  if (!r.rows[0]) throw noEncontrado();
  return r.rows[0];
}
export async function leerVersion(c: Cliente, cotizacionId: string, numero: number): Promise<FilaVersion> {
  const r = await c.query<FilaVersion>(`SELECT ${COL_VER} FROM app.cotizacion_version WHERE cotizacion_id = $1 AND numero_version = $2`, [cotizacionId, numero]);
  if (!r.rows[0]) throw noEncontrado();
  return r.rows[0];
}
/** Última versión emitida que sigue vigente (emitida o ya respondida), si la hay. */
async function versionEmitida(c: Cliente, cotizacionId: string): Promise<FilaVersion | null> {
  const r = await c.query<FilaVersion>(
    `SELECT ${COL_VER} FROM app.cotizacion_version WHERE cotizacion_id = $1 AND estado IN ('emitida', 'aceptada', 'rechazada')
      ORDER BY numero_version DESC LIMIT 1`,
    [cotizacionId],
  );
  return r.rows[0] ?? null;
}

/**
 * Calcula una versión completa: resuelve el precio de cada línea con el motor de valores (manual > pro >
 * cliente > producto > general), toma el costo de la ficha del producto y congela todo en una instantánea.
 * No modifica ninguna ficha (CORE.R19).
 */
async function construirVersion(c: Cliente, cap: Capacidades, actorId: string, cot: { clienteId: string; moneda: string }, e: Entrada) {
  const cli = await exigirDeTipo(c, cot.clienteId, TIPO_CLIENTES, "cliente");
  if (e.oportunidadId) await exigirDeTipo(c, e.oportunidadId, TIPO_OPORTUNIDADES, "oportunidad");
  const pol = await politicaEmpresa(c);
  if (e.vigenciaHasta && e.vigenciaHasta < pol.hoy) throw datosInvalidos(["La vigencia no puede terminar antes de hoy."]);
  const imp = await c.query<{ id: string; nombre: string; tasa: string }>("SELECT id, nombre, tasa::text AS tasa FROM app.impuesto WHERE activo");
  const impuestos = new Map(imp.rows.map((x) => [x.id, { ...x, tasa: normalizar(x.tasa) }]));

  const lineas: (Omit<LineaGuardada, "bruto" | "descuentoMonto" | "neto"> & { costoUnitario: Dinero | null })[] = [];
  for (const [i, l] of e.lineas.entries()) {
    const n = i + 1;
    if (l.precioManual && l.precioManual.moneda !== cot.moneda) throw datosInvalidos([`Línea ${n}: el precio debe estar en ${cot.moneda}.`]);
    const impuesto = l.impuestoId ? impuestos.get(l.impuestoId) : null;
    if (l.impuestoId && !impuesto) throw datosInvalidos([`Línea ${n}: el impuesto no existe o está desactivado.`]);
    if (!l.productoId) {
      if (!l.precioManual || !l.descripcion) throw datosInvalidos([`Línea ${n}: una línea sin producto necesita descripción y precio.`]);
      lineas.push({
        productoId: null, descripcion: l.descripcion, unidad: l.unidad ?? null, cantidad: normalizar(l.cantidad),
        precioUnitario: { monto: normalizar(l.precioManual.monto), moneda: cot.moneda }, origenPrecio: { nivel: "manual" }, reglasAplicadas: [],
        descuento: l.descuento ?? null, impuesto: impuesto ?? null, costoUnitario: null,
      });
      continue;
    }
    const prod = await exigirDeTipo(c, l.productoId, TIPO_PRODUCTOS, "producto");
    const r = await resolverCampo(c, cap, { campo: "precio", productoId: l.productoId, clienteId: cot.clienteId, moneda: cot.moneda, manual: l.precioManual ?? null, actorId });
    if (!r.instantanea) throw datosInvalidos([`Línea ${n}: «${texto(prod.atributos, "nombre") ?? "el producto"}» no tiene precio en ${cot.moneda}. Escribe un precio manual.`]);
    const costo = prod.atributos.costo as Dinero | null | undefined;
    lineas.push({
      productoId: l.productoId,
      descripcion: l.descripcion ?? texto(prod.atributos, "nombre") ?? "Producto",
      unidad: l.unidad ?? texto(prod.atributos, "unidad"),
      cantidad: normalizar(l.cantidad),
      precioUnitario: r.instantanea.valor,
      origenPrecio: r.instantanea.origen ?? {},
      reglasAplicadas: r.instantanea.reglasAplicadas,
      descuento: l.descuento ?? null,
      impuesto: impuesto ?? null,
      costoUnitario: costo && typeof costo === "object" && costo.moneda === cot.moneda ? { monto: normalizar(costo.monto), moneda: costo.moneda } : null,
    });
  }
  let calc: ReturnType<typeof calcular>;
  try { calc = calcular(lineas, cot.moneda, pol.redondeo); } catch (err) {
    if (err instanceof ErrorCalculo) throw datosInvalidos([err.message]);
    throw err;
  }
  const a = cli.atributos;
  const contenido: Contenido = {
    cliente: { id: cli.id, nombre: texto(a, "nombre") ?? "Cliente", identificacion: texto(a, "identificacion"), contacto: texto(a, "contacto"), correo: texto(a, "correo") },
    lineas: lineas.map(({ costoUnitario: _c, ...l }, i) => ({ ...l, bruto: calc.detalle[i]!.bruto, descuentoMonto: calc.detalle[i]!.descuento, neto: calc.detalle[i]!.neto })),
    vigenciaHasta: e.vigenciaHasta ?? null,
    terminos: e.terminos ?? null,
    plantilla: e.plantilla ?? {},
    redondeo: pol.redondeo,
    calculadoEn: new Date().toISOString(),
    calculadoPor: actorId,
  };
  // Los costos son internos: se guardan aparte y nunca salen por el enlace público ni en el PDF.
  const costos = { ...calc.costos, lineas: lineas.map((l, i) => ({ costoUnitario: l.costoUnitario, costo: calc.detalle[i]!.costo })) };
  return { contenido, totales: calc.totales, costos };
}

function versionJson(v: FilaVersion, conCostos: boolean) {
  return {
    numero: v.numero_version, estado: v.estado, emitidaEn: v.emitida_en, huella: v.huella,
    contenido: v.contenido, totales: v.totales, ...(conCostos ? { costos: v.costos } : {}),
  };
}
const cotJson = (x: FilaCotizacion) => ({
  id: x.id, numero: x.numero, clienteId: x.cliente_id, oportunidadId: x.oportunidad_id, moneda: x.moneda, estado: x.estado,
  versionVigente: x.version_vigente, crearProyecto: x.crear_proyecto, version: x.version,
});

/** Datos para el PDF o la vista pública de una versión: sin costos ni datos internos. */
export async function documentoDeVersion(c: Cliente, cot: FilaCotizacion, v: FilaVersion): Promise<DocumentoCotizacion> {
  const e = await c.query<{ nombre: string }>("SELECT nombre FROM app.tenant WHERE id = app.tenant_actual()");
  return {
    empresa: e.rows[0]!.nombre, numero: cot.numero, version: v.numero_version, emitidaEn: v.emitida_en?.toISOString() ?? null,
    vigenciaHasta: v.contenido.vigenciaHasta, cliente: v.contenido.cliente,
    lineas: v.contenido.lineas.map((l) => ({ descripcion: l.descripcion, cantidad: l.cantidad, unidad: l.unidad, precioUnitario: l.precioUnitario, descuento: l.descuento, impuesto: l.impuesto, neto: l.neto })),
    totales: v.totales, terminos: v.contenido.terminos, plantilla: v.contenido.plantilla, estado: v.estado, huella: v.huella,
  };
}

export interface DatosRespuesta {
  decision: "aceptada" | "rechazada";
  canal: "enlace" | "interno";
  nombre: string;
  comentario?: string | undefined;
  enlaceId?: string | undefined;
  registradaPor?: string | undefined;
  /** Huella de la versión que la persona vio: si la versión cambió, la respuesta no aplica. */
  huellaVista?: string | undefined;
  versionId?: string | undefined;
  ip?: string | undefined;
  agente?: string | undefined;
  correlacion: string;
}

/**
 * Registra la aceptación o el rechazo de la versión emitida, una sola vez (COM.R06). Con aceptación
 * publica `cotizacion.aceptada`: la venta y el proyecto se generan después, de forma idempotente (COM.R07).
 */
export async function registrarRespuesta(c: Cliente, cotizacionId: string, d: DatosRespuesta) {
  const cot = await leerCotizacion(c, cotizacionId, true);
  if (cot.estado === "aceptada" || cot.estado === "rechazada") throw new ErrorApp(409, "ya_respondida", "Esta cotización ya fue respondida.");
  if (cot.estado !== "emitida") throw new ErrorApp(409, "no_emitida", "Esta cotización no está esperando respuesta.");
  const v = await versionEmitida(c, cot.id);
  if (!v || v.estado !== "emitida") throw new ErrorApp(409, "no_emitida", "Esta cotización no está esperando respuesta.");
  if ((d.versionId && d.versionId !== v.id) || (d.huellaVista && d.huellaVista !== v.huella)) {
    throw new ErrorApp(409, "version_cambiada", "La cotización cambió desde que la abriste. Vuelve a cargarla antes de responder.");
  }
  const pol = await politicaEmpresa(c);
  if (v.contenido.vigenciaHasta && v.contenido.vigenciaHasta < pol.hoy) throw new ErrorApp(409, "cotizacion_vencida", "La vigencia de esta cotización terminó.");
  const r = await c.query<{ id: string; creado_en: Date }>(
    `INSERT INTO app.respuesta_cotizacion (tenant_id, cotizacion_id, version_id, decision, canal, enlace_id, registrada_por, nombre_declarado,
       comentario, huella_version, ip, agente)
     VALUES (app.tenant_actual(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) ON CONFLICT DO NOTHING RETURNING id, creado_en`,
    [cot.id, v.id, d.decision, d.canal, d.enlaceId ?? null, d.registradaPor ?? null, d.nombre, d.comentario ?? null, v.huella, d.ip ?? null, d.agente?.slice(0, 300) ?? null],
  );
  if (!r.rows[0]) throw new ErrorApp(409, "ya_respondida", "Esta cotización ya fue respondida.");
  await c.query("UPDATE app.cotizacion_version SET estado = $2, actualizado_en = now() WHERE id = $1", [v.id, d.decision]);
  // Al aceptar, un borrador posterior queda anulado: lo aceptado es la versión que vio el cliente.
  if (d.decision === "aceptada") {
    await c.query("UPDATE app.cotizacion_version SET estado = 'anulada', actualizado_en = now() WHERE cotizacion_id = $1 AND estado = 'borrador'", [cot.id]);
  }
  await c.query("UPDATE app.cotizacion SET estado = $2, version_vigente = $3, version = version + 1, actualizado_en = now() WHERE id = $1", [cot.id, d.decision, v.numero_version]);
  await auditar(c, {
    accion: `cotizacion.${d.decision}`, objetivo: `cotizacion:${cot.id}`,
    cambios: { version: v.numero_version, canal: d.canal, respuesta: r.rows[0].id }, correlacion: d.correlacion,
  });
  await publicarEvento(c, {
    tipo: `cotizacion.${d.decision}`, agregadoId: cot.id,
    payload: { cotizacionId: cot.id, versionId: v.id, numeroVersion: v.numero_version }, correlacion: d.correlacion,
  });
  return { respuesta: { id: r.rows[0].id, decision: d.decision, version: v.numero_version, huella: v.huella, registradaEn: r.rows[0].creado_en } };
}

export const hashToken = (token: string) => createHash("sha256").update(token).digest();

export async function enviarPdf(reply: FastifyReply, pdf: GeneradorPdf, doc: DocumentoCotizacion, marca: string | undefined) {
  const buffer = await pdf.generar(htmlCotizacion(doc, marca));
  return reply
    .header("content-type", "application/pdf")
    .header("content-disposition", `inline; filename="cotizacion-${doc.numero}-v${doc.version}.pdf"`)
    .header("cache-control", "private, no-store")
    .send(buffer);
}

export function rutasCotizaciones(app: FastifyInstance, pool: Pool, config: Config, pdf: GeneradorPdf) {
  type Params = { empresaId: string; cotizacionId: string; enlaceId: string };
  const en = <T>(req: FastifyRequest<{ Params: Partial<Params> }>, fn: Parameters<typeof enEmpresa<T>>[3]) =>
    enEmpresa(pool, exigirActor(req).usuarioId, req.params.empresaId ?? "", fn);

  app.get<{ Params: Params }>(`${P}/cotizaciones`, (req) => {
    const q = consultaLista.parse(req.query);
    return en(req, async (c, m) => {
      await autorizar(c, m, "ver");
      const r = await c.query(
        `SELECT q.id, q.numero, q.estado, q.moneda, q.version_vigente AS "versionVigente", q.version, q.actualizado_en AS "actualizadoEn",
                json_build_object('id', q.cliente_id, 'nombre', o.atributos ->> 'nombre') AS cliente,
                v.totales -> 'total' AS total, v.contenido ->> 'vigenciaHasta' AS "vigenciaHasta"
           FROM app.cotizacion q
           JOIN app.objeto o ON o.id = q.cliente_id
           JOIN app.cotizacion_version v ON v.cotizacion_id = q.id AND v.numero_version = q.version_vigente
          WHERE ($1::text IS NULL OR q.estado = $1) AND ($2::text IS NULL OR q.cliente_id::text = $2)
          ORDER BY q.numero DESC LIMIT 500`,
        [q.estado ?? null, q.clienteId ?? null],
      );
      return { cotizaciones: r.rows.map((x) => ({ ...x, total: { monto: x.total, moneda: x.moneda } })) };
    });
  });

  app.post<{ Params: Params }>(`${P}/cotizaciones`, (req, reply) => {
    const d = cuerpoNueva.parse(req.body);
    const actorId = exigirActor(req).usuarioId;
    return en(req, async (c, m) => {
      const cap = await autorizar(c, m, "editar");
      const cli = await exigirDeTipo(c, d.clienteId, TIPO_CLIENTES, "cliente");
      const habitual = texto(cli.atributos, "moneda")?.toUpperCase();
      const monedaDoc = d.moneda ?? (habitual && moneda.safeParse(habitual).success ? habitual : (await politicaEmpresa(c)).monedaBase);
      const v = await construirVersion(c, cap, actorId, { clienteId: d.clienteId, moneda: monedaDoc }, d);
      const numero = await siguienteNumero(c, "cotizacion");
      const q = await c.query<FilaCotizacion>(
        `INSERT INTO app.cotizacion (tenant_id, numero, cliente_id, oportunidad_id, moneda, crear_proyecto, creado_por)
         VALUES (app.tenant_actual(), $1, $2, $3, $4, $5, $6) RETURNING ${COL_COT}`,
        [numero, d.clienteId, d.oportunidadId ?? null, monedaDoc, d.crearProyecto ?? false, actorId],
      );
      const cot = q.rows[0]!;
      const ver = await c.query<FilaVersion>(
        `INSERT INTO app.cotizacion_version (tenant_id, cotizacion_id, numero_version, contenido, totales, costos)
         VALUES (app.tenant_actual(), $1, 1, $2, $3, $4) RETURNING ${COL_VER}`,
        [cot.id, JSON.stringify(v.contenido), JSON.stringify(v.totales), JSON.stringify(v.costos)],
      );
      await auditar(c, { accion: "cotizacion.creada", objetivo: `cotizacion:${cot.id}`, cambios: { numero }, correlacion: req.id });
      reply.code(201).header("etag", `"${cot.version}"`);
      return { cotizacion: { ...cotJson(cot), vigente: versionJson(ver.rows[0]!, true) } };
    });
  });

  app.get<{ Params: Params }>(`${P}/cotizaciones/:cotizacionId`, (req, reply) => {
    const q = consultaVersion.parse(req.query);
    return en(req, async (c, m) => {
      await autorizar(c, m, "ver");
      const cot = await leerCotizacion(c, req.params.cotizacionId);
      const vigente = await leerVersion(c, cot.id, q.version ?? cot.version_vigente);
      const versiones = await c.query(
        `SELECT numero_version AS numero, estado, emitida_en AS "emitidaEn", huella, totales -> 'total' AS total
           FROM app.cotizacion_version WHERE cotizacion_id = $1 ORDER BY numero_version`,
        [cot.id],
      );
      const enlaces = await c.query(
        `SELECT e.id, v.numero_version AS version, e.expira_en AS "expiraEn", e.revocado_en AS "revocadoEn", e.usos, e.ultimo_uso AS "ultimoUso",
                (e.revocado_en IS NULL AND e.expira_en > now()) AS activo
           FROM app.enlace_cotizacion e JOIN app.cotizacion_version v ON v.id = e.version_id
          WHERE e.cotizacion_id = $1 ORDER BY e.creado_en DESC`,
        [cot.id],
      );
      const respuestas = await c.query(
        `SELECT r.id, v.numero_version AS version, r.decision, r.canal, r.nombre_declarado AS nombre, r.comentario,
                r.huella_version AS huella, r.creado_en AS "registradaEn"
           FROM app.respuesta_cotizacion r JOIN app.cotizacion_version v ON v.id = r.version_id
          WHERE r.cotizacion_id = $1 ORDER BY r.creado_en`,
        [cot.id],
      );
      const venta = await c.query<{ id: string; numero: number }>("SELECT id, numero FROM app.venta WHERE cotizacion_id = $1", [cot.id]);
      reply.header("etag", `"${cot.version}"`);
      return {
        cotizacion: {
          ...cotJson(cot),
          vigente: versionJson(vigente, true),
          versiones: versiones.rows.map((x) => ({ ...x, total: { monto: x.total, moneda: cot.moneda } })),
          enlaces: enlaces.rows,
          respuestas: respuestas.rows,
          venta: venta.rows[0] ?? null,
        },
      };
    });
  });

  // Editar: si la versión vigente es un borrador se reemplaza; si ya se emitió, nace una versión nueva.
  app.put<{ Params: Params }>(`${P}/cotizaciones/:cotizacionId`, (req, reply) => {
    const d = cuerpoCambio.parse(req.body);
    const esperada = versionEsperada(req);
    const actorId = exigirActor(req).usuarioId;
    return en(req, async (c, m) => {
      const cap = await autorizar(c, m, "editar");
      const cot = await leerCotizacion(c, req.params.cotizacionId, true);
      if (cot.version !== esperada) throw new ErrorApp(409, "version_obsoleta", "Otra persona cambió esta cotización. Vuelve a cargarla.");
      if (cot.estado === "aceptada" || cot.estado === "anulada") {
        throw new ErrorApp(409, "cotizacion_cerrada", "Una cotización aceptada o anulada no se puede cambiar. Crea una nueva.");
      }
      const v = await construirVersion(c, cap, actorId, { clienteId: cot.cliente_id, moneda: cot.moneda }, d);
      const actual = await leerVersion(c, cot.id, cot.version_vigente);
      let numeroVersion = actual.numero_version;
      if (actual.estado === "borrador") {
        await c.query("UPDATE app.cotizacion_version SET contenido = $2, totales = $3, costos = $4, actualizado_en = now() WHERE id = $1",
          [actual.id, JSON.stringify(v.contenido), JSON.stringify(v.totales), JSON.stringify(v.costos)]);
      } else {
        numeroVersion = actual.numero_version + 1;
        await c.query(
          `INSERT INTO app.cotizacion_version (tenant_id, cotizacion_id, numero_version, contenido, totales, costos)
           VALUES (app.tenant_actual(), $1, $2, $3, $4, $5)`,
          [cot.id, numeroVersion, JSON.stringify(v.contenido), JSON.stringify(v.totales), JSON.stringify(v.costos)],
        );
      }
      // Tras un rechazo, la nueva versión vuelve a ser borrador; si había una emitida esperando, sigue emitida.
      const estado = cot.estado === "rechazada" ? "borrador" : cot.estado;
      const r = await c.query<FilaCotizacion>(
        `UPDATE app.cotizacion SET version_vigente = $2, oportunidad_id = $3, crear_proyecto = $4, estado = $5, version = version + 1, actualizado_en = now()
          WHERE id = $1 RETURNING ${COL_COT}`,
        [cot.id, numeroVersion, d.oportunidadId === undefined ? cot.oportunidad_id : d.oportunidadId, d.crearProyecto ?? cot.crear_proyecto, estado],
      );
      const n = r.rows[0]!;
      await auditar(c, { accion: "cotizacion.editada", objetivo: `cotizacion:${cot.id}`, cambios: { version: numeroVersion }, correlacion: req.id });
      reply.header("etag", `"${n.version}"`);
      return { cotizacion: { ...cotJson(n), vigente: versionJson(await leerVersion(c, cot.id, numeroVersion), true) } };
    });
  });

  // Emitir congela la versión borrador: su contenido ya no puede cambiar (lo impide también la base).
  app.post<{ Params: Params }>(`${P}/cotizaciones/:cotizacionId/emitir`, (req, reply) => {
    const esperada = versionEsperada(req);
    const actorId = exigirActor(req).usuarioId;
    return en(req, async (c, m) => {
      await autorizar(c, m, "editar");
      const cot = await leerCotizacion(c, req.params.cotizacionId, true);
      if (cot.version !== esperada) throw new ErrorApp(409, "version_obsoleta", "Otra persona cambió esta cotización. Vuelve a cargarla.");
      const v = await leerVersion(c, cot.id, cot.version_vigente);
      if (v.estado !== "borrador") throw new ErrorApp(409, "sin_borrador", "No hay un borrador para emitir. Edita la cotización para crear una versión nueva.");
      const pol = await politicaEmpresa(c);
      if (v.contenido.vigenciaHasta && v.contenido.vigenciaHasta < pol.hoy) throw datosInvalidos(["La vigencia ya terminó. Cámbiala antes de emitir."]);
      const huella = createHash("sha256").update(JSON.stringify({ c: v.contenido, t: v.totales, n: cot.numero, v: v.numero_version })).digest("hex");
      // La versión emitida anterior queda reemplazada y sus enlaces dejan de servir.
      const previas = await c.query<{ id: string }>(
        "UPDATE app.cotizacion_version SET estado = 'reemplazada', actualizado_en = now() WHERE cotizacion_id = $1 AND estado = 'emitida' RETURNING id",
        [cot.id],
      );
      if (previas.rowCount) {
        await c.query("UPDATE app.enlace_cotizacion SET revocado_en = now() WHERE cotizacion_id = $1 AND revocado_en IS NULL", [cot.id]);
      }
      await c.query("UPDATE app.cotizacion_version SET estado = 'emitida', huella = $2, emitida_en = now(), emitida_por = $3, actualizado_en = now() WHERE id = $1",
        [v.id, huella, actorId]);
      const r = await c.query<FilaCotizacion>(
        `UPDATE app.cotizacion SET estado = 'emitida', version = version + 1, actualizado_en = now() WHERE id = $1 RETURNING ${COL_COT}`, [cot.id]);
      await auditar(c, { accion: "cotizacion.emitida", objetivo: `cotizacion:${cot.id}`, cambios: { version: v.numero_version, huella }, correlacion: req.id });
      await publicarEvento(c, { tipo: "cotizacion.emitida", agregadoId: cot.id, payload: { cotizacionId: cot.id, numeroVersion: v.numero_version }, correlacion: req.id });
      reply.header("etag", `"${r.rows[0]!.version}"`);
      return { cotizacion: { ...cotJson(r.rows[0]!), vigente: versionJson(await leerVersion(c, cot.id, v.numero_version), true) } };
    });
  });

  app.post<{ Params: Params }>(`${P}/cotizaciones/:cotizacionId/anular`, (req, reply) => {
    const esperada = versionEsperada(req);
    return en(req, async (c, m) => {
      await autorizar(c, m, "editar");
      const cot = await leerCotizacion(c, req.params.cotizacionId, true);
      if (cot.version !== esperada) throw new ErrorApp(409, "version_obsoleta", "Otra persona cambió esta cotización. Vuelve a cargarla.");
      if (cot.estado === "aceptada") throw new ErrorApp(409, "cotizacion_aceptada", "Una cotización aceptada no se anula: anula la venta si corresponde.");
      if (cot.estado === "anulada") throw new ErrorApp(409, "cotizacion_cerrada", "La cotización ya está anulada.");
      await c.query("UPDATE app.cotizacion_version SET estado = 'anulada', actualizado_en = now() WHERE cotizacion_id = $1 AND estado IN ('borrador', 'emitida')", [cot.id]);
      await c.query("UPDATE app.enlace_cotizacion SET revocado_en = now() WHERE cotizacion_id = $1 AND revocado_en IS NULL", [cot.id]);
      const r = await c.query<FilaCotizacion>(
        `UPDATE app.cotizacion SET estado = 'anulada', version = version + 1, actualizado_en = now() WHERE id = $1 RETURNING ${COL_COT}`, [cot.id]);
      await auditar(c, { accion: "cotizacion.anulada", objetivo: `cotizacion:${cot.id}`, correlacion: req.id });
      reply.header("etag", `"${r.rows[0]!.version}"`);
      return { cotizacion: cotJson(r.rows[0]!) };
    });
  });

  // Respuesta registrada por la empresa (p. ej. el cliente aceptó por teléfono). Queda como canal «interno».
  app.post<{ Params: Params }>(`${P}/cotizaciones/:cotizacionId/respuesta`, (req, reply) => {
    const d = cuerpoRespuestaInterna.parse(req.body);
    const actorId = exigirActor(req).usuarioId;
    return en(req, async (c, m) => {
      await autorizar(c, m, "editar");
      const r = await registrarRespuesta(c, req.params.cotizacionId, { ...d, canal: "interno", registradaPor: actorId, correlacion: req.id });
      reply.code(201);
      return r;
    });
  });

  app.get<{ Params: Params }>(`${P}/cotizaciones/:cotizacionId/pdf`, async (req, reply) => {
    const q = consultaVersion.parse(req.query);
    const doc = await en(req, async (c, m) => {
      await autorizar(c, m, "cotizacion.pdf");
      const cot = await leerCotizacion(c, req.params.cotizacionId);
      return documentoDeVersion(c, cot, await leerVersion(c, cot.id, q.version ?? cot.version_vigente));
    });
    return enviarPdf(reply, pdf, doc, config.MARCA_NOMBRE);
  });

  // Enlace público: el token se muestra una sola vez; se guarda solo su hash.
  app.post<{ Params: Params }>(`${P}/cotizaciones/:cotizacionId/enlaces`, (req, reply) => {
    const actorId = exigirActor(req).usuarioId;
    return en(req, async (c, m) => {
      await autorizar(c, m, "editar");
      const cot = await leerCotizacion(c, req.params.cotizacionId, true);
      const v = await versionEmitida(c, cot.id);
      if (cot.estado !== "emitida" || !v || v.estado !== "emitida") throw new ErrorApp(409, "no_emitida", "Emite la cotización antes de compartirla.");
      const token = randomBytes(32).toString("base64url");
      // Vence al terminar la vigencia (día completo en la zona de la empresa) o al plazo máximo técnico, lo que ocurra antes.
      const r = await c.query<{ id: string; expira_en: Date }>(
        `INSERT INTO app.enlace_cotizacion (tenant_id, cotizacion_id, version_id, token_hash, expira_en, creado_por)
         SELECT app.tenant_actual(), $1, $2, $3,
                least(now() + make_interval(days => $4),
                      coalesce((($5::date + 1)::timestamp AT TIME ZONE t.zona_horaria), 'infinity'::timestamptz)), $6
           FROM app.tenant t WHERE t.id = app.tenant_actual()
         RETURNING id, expira_en`,
        [cot.id, v.id, hashToken(token), config.ENLACE_COTIZACION_DIAS_MAXIMO, v.contenido.vigenciaHasta, actorId],
      );
      const enlace = r.rows[0]!;
      await auditar(c, { accion: "cotizacion.enlace_creado", objetivo: `cotizacion:${cot.id}`, cambios: { enlace: enlace.id, version: v.numero_version }, correlacion: req.id });
      reply.code(201);
      return { enlace: { id: enlace.id, token, ruta: `/c/${token}`, version: v.numero_version, expiraEn: enlace.expira_en } };
    });
  });

  app.post<{ Params: Params }>(`${P}/cotizaciones/:cotizacionId/enlaces/:enlaceId/revocar`, (req) =>
    en(req, async (c, m) => {
      await autorizar(c, m, "editar");
      const cot = await leerCotizacion(c, req.params.cotizacionId);
      const r = await c.query<{ id: string; revocado_en: Date }>(
        `UPDATE app.enlace_cotizacion SET revocado_en = coalesce(revocado_en, now())
          WHERE id::text = $1 AND cotizacion_id = $2 RETURNING id, revocado_en`,
        [req.params.enlaceId, cot.id],
      );
      if (!r.rows[0]) throw noEncontrado();
      await auditar(c, { accion: "cotizacion.enlace_revocado", objetivo: `cotizacion:${cot.id}`, cambios: { enlace: r.rows[0].id }, correlacion: req.id });
      return { enlace: { id: r.rows[0].id, revocadoEn: r.rows[0].revocado_en } };
    }),
  );
}
