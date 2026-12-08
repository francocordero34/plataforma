import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { datosInvalidos } from "../catalogo/servicio.js";
import { P } from "../comercial/comun.js";
import type { Config } from "../config.js";
import { enEmpresa } from "../empresas/contexto.js";
import { exigirActor } from "../identidad/sesiones.js";
import { autorizar } from "../politicas/index.js";
import { auditar } from "../plataforma/auditoria.js";
import type { Cliente, Pool } from "../plataforma/db.js";
import { D, normalizar } from "../plataforma/dinero.js";
import { ErrorApp, noEncontrado } from "../plataforma/errores.js";
import { FORMATOS_FECHA, type Candidato, construirLineas, huellas, leerArchivo, puntuar, sugerirMapeo } from "./importar.js";
import { leerCuenta, crearMovimiento, validarCategoria, validarCentro } from "./servicio.js";

const U = "00000000-0000-4000-8000-00000000000d";
const ARCHIVO = { archivo: "x.csv", contenido: "" };

export const RUTAS_EXTRACTOS = [
  { metodo: "POST", url: `${P}/finanzas/cuentas/:cuentaId/extractos/previsualizar`, params: { cuentaId: U }, cuerpo: ARCHIVO },
  { metodo: "POST", url: `${P}/finanzas/cuentas/:cuentaId/extractos`, params: { cuentaId: U }, cuerpo: { ...ARCHIVO, mapeo: { fecha: 0, descripcion: 1, monto: 2 } } },
  { metodo: "GET", url: `${P}/finanzas/cuentas/:cuentaId/extractos` },
  { metodo: "POST", url: `${P}/finanzas/cuentas/:cuentaId/conciliar-sugeridas`, params: { cuentaId: U } },
  { metodo: "GET", url: `${P}/finanzas/lineas-extracto/:lineaId/sugerencias`, params: { lineaId: U } },
  { metodo: "POST", url: `${P}/finanzas/lineas-extracto/:lineaId/conciliar`, params: { lineaId: U }, cuerpo: { movimientoId: U } },
  { metodo: "POST", url: `${P}/finanzas/lineas-extracto/:lineaId/registrar`, params: { lineaId: U }, cuerpo: {} },
  { metodo: "POST", url: `${P}/finanzas/lineas-extracto/:lineaId/ignorar`, params: { lineaId: U }, cuerpo: { ignorada: true } },
  { metodo: "POST", url: `${P}/finanzas/conciliaciones/:conciliacionId/revertir`, params: { conciliacionId: U } },
].map((r) => ({ ...r, params: { cuentaId: U, ...(r.params ?? {}) } }));

const archivo = { archivo: z.string().trim().min(1).max(200), contenido: z.string().max(20_000_000) };
const opciones = {
  formatoFecha: z.enum(FORMATOS_FECHA).default("dd-mm-aaaa"), separadorDecimal: z.enum([",", "."]).default(","), filaEncabezado: z.boolean().default(true),
};
const col = z.number().int().min(0).max(200);
const cuerpoPrevia = z.object({ ...archivo, ...opciones });
const cuerpoImportar = z.object({
  ...archivo, ...opciones,
  mapeo: z.object({ fecha: col, descripcion: col, monto: col.optional(), cargo: col.optional(), abono: col.optional(), referencia: col.optional(), contraparte: col.optional() })
    .refine((m) => m.monto !== undefined || (m.cargo !== undefined && m.abono !== undefined), "Indica la columna del monto, o las de cargos y abonos."),
});
const consultaLineas = z.object({ estado: z.enum(["pendiente", "parcial", "conciliada", "ignorada"]).optional() });
const cuerpoConciliar = z.object({ movimientoId: z.uuid(), monto: z.string().regex(/^\d{1,18}(\.\d{1,6})?$/).optional() });
const cuerpoRegistrar = z.object({
  categoriaId: z.uuid().optional(), centroCostoId: z.uuid().optional(), descripcion: z.string().trim().min(1).max(300).optional(),
});
const cuerpoIgnorar = z.object({ ignorada: z.boolean() });

interface FilaLinea {
  id: string; cuenta_id: string; moneda: string; fecha: string; monto: string; descripcion: string; referencia: string | null; contraparte: string | null;
  ignorada: boolean; conciliado: string; importacion_id: string; conciliaciones: { id: string; movimientoId: string; monto: string; descripcion: string }[];
}
const SELECT_LINEA = `
  SELECT l.id, l.cuenta_id, k.moneda, to_char(l.fecha, 'YYYY-MM-DD') AS fecha, l.monto::text, l.descripcion, l.referencia, l.contraparte, l.ignorada, l.importacion_id,
         coalesce((SELECT sum(z.monto) FROM app.conciliacion z WHERE z.linea_id = l.id AND z.revertida_en IS NULL), 0)::text AS conciliado,
         coalesce((SELECT json_agg(json_build_object('id', z.id, 'movimientoId', z.movimiento_id, 'monto', z.monto::text, 'descripcion', m.descripcion) ORDER BY z.creado_en)
                     FROM app.conciliacion z JOIN app.movimiento m ON m.id = z.movimiento_id WHERE z.linea_id = l.id AND z.revertida_en IS NULL), '[]') AS conciliaciones
    FROM app.linea_extracto l JOIN app.cuenta_financiera k ON k.id = l.cuenta_id`;
function lineaJson(l: FilaLinea) {
  const abs = new D(l.monto).abs();
  const pendiente = abs.minus(l.conciliado);
  const estado = l.ignorada ? "ignorada" : pendiente.lte(0) ? "conciliada" : new D(l.conciliado).gt(0) ? "parcial" : "pendiente";
  return {
    id: l.id, cuentaId: l.cuenta_id, fecha: l.fecha, monto: { monto: normalizar(l.monto), moneda: l.moneda }, sentido: new D(l.monto).gt(0) ? "ingreso" : "egreso",
    descripcion: l.descripcion, referencia: l.referencia, contraparte: l.contraparte, estado, importacionId: l.importacion_id,
    conciliado: { monto: normalizar(l.conciliado), moneda: l.moneda }, pendiente: { monto: pendiente.toFixed(), moneda: l.moneda },
    conciliaciones: l.conciliaciones.map((z) => ({ ...z, monto: { monto: normalizar(z.monto), moneda: l.moneda } })),
  };
}
async function leerLinea(c: Cliente, id: string, bloquear = false) {
  if (bloquear) await c.query("SELECT 1 FROM app.linea_extracto WHERE id::text = $1 FOR UPDATE", [id]);
  const r = await c.query<FilaLinea>(`${SELECT_LINEA} WHERE l.id::text = $1`, [id]);
  if (!r.rows[0]) throw noEncontrado();
  return r.rows[0];
}

/** Movimientos que pueden calzar con una línea: misma cuenta (o sin cuenta), moneda y sentido, ±30 días, con monto por conciliar. */
async function candidatos(c: Cliente, l: FilaLinea): Promise<Candidato[]> {
  const sentido = new D(l.monto).gt(0) ? "ingreso" : "egreso";
  const r = await c.query<Candidato>(
    `SELECT * FROM (
       SELECT m.id, to_char(m.fecha, 'YYYY-MM-DD') AS fecha, m.monto::text AS monto, m.referencia, m.descripcion, o.atributos ->> 'nombre' AS cliente,
              (m.monto - coalesce((SELECT sum(z.monto) FROM app.conciliacion z WHERE z.movimiento_id = m.id AND z.revertida_en IS NULL), 0))::text AS pendiente
         FROM app.movimiento m LEFT JOIN app.objeto o ON o.id = m.cliente_id
        WHERE m.anulado_en IS NULL AND m.moneda = $2 AND m.sentido = $3 AND (m.cuenta_id = $1 OR m.cuenta_id IS NULL)
          AND m.fecha BETWEEN $4::date - 30 AND $4::date + 30) x
      WHERE pendiente::numeric > 0`,
    [l.cuenta_id, l.moneda, sentido, l.fecha]);
  return r.rows;
}
async function sugerencias(c: Cliente, l: FilaLinea) {
  const j = lineaJson(l);
  const lista = (await candidatos(c, l)).map((m) => ({
    movimiento: { id: m.id, fecha: m.fecha, monto: { monto: normalizar(m.monto), moneda: l.moneda }, pendiente: { monto: normalizar(m.pendiente), moneda: l.moneda }, descripcion: m.descripcion, referencia: m.referencia },
    ...puntuar({ fecha: l.fecha, pendiente: j.pendiente.monto, referencia: l.referencia, descripcion: l.descripcion, contraparte: l.contraparte }, m),
  })).filter((s) => s.puntaje > 0).sort((a, b) => b.puntaje - a.puntaje || a.movimiento.fecha.localeCompare(b.movimiento.fecha)).slice(0, 5);
  const ambigua = lista.length > 1 && lista[0]!.puntaje === lista[1]!.puntaje;
  return { sugerencias: lista, ambigua };
}

async function conciliar(c: Cliente, actorId: string, linea: FilaLinea, movimientoId: string, montoPedido: string | undefined, correlacion: string) {
  const j = lineaJson(linea);
  if (j.estado === "ignorada") throw new ErrorApp(409, "linea_ignorada", "La línea está marcada como ignorada.");
  await c.query("SELECT 1 FROM app.movimiento WHERE id::text = $1 FOR UPDATE", [movimientoId]);
  const m = (await c.query<{ id: string; cuenta_id: string | null; moneda: string; sentido: string; monto: string; anulado_en: Date | null; conciliado: string; fecha: string }>(
    `SELECT id, cuenta_id, moneda, sentido, monto::text, anulado_en, to_char(fecha, 'YYYY-MM-DD') AS fecha,
            coalesce((SELECT sum(z.monto) FROM app.conciliacion z WHERE z.movimiento_id = m.id AND z.revertida_en IS NULL), 0)::text AS conciliado
       FROM app.movimiento m WHERE id::text = $1`, [movimientoId])).rows[0];
  if (!m) throw datosInvalidos(["No existe el movimiento indicado."]);
  if (m.anulado_en) throw datosInvalidos(["El movimiento está anulado."]);
  if (m.moneda !== linea.moneda) throw datosInvalidos(["El movimiento está en otra moneda que la cuenta."]);
  if (m.sentido !== j.sentido) throw datosInvalidos([`La línea es un ${j.sentido === "ingreso" ? "abono" : "cargo"}; el movimiento es un ${m.sentido}.`]);
  if (m.cuenta_id && m.cuenta_id !== linea.cuenta_id) throw datosInvalidos(["El movimiento pertenece a otra cuenta."]);
  const pendMov = new D(m.monto).minus(m.conciliado);
  const pendLinea = new D(j.pendiente.monto);
  const monto = montoPedido ? new D(montoPedido) : D.min(pendMov, pendLinea);
  if (monto.lte(0)) throw new ErrorApp(409, "nada_que_conciliar", "No queda monto por conciliar.");
  // Nunca se concilia más de lo que tiene la línea ni el movimiento: evita duplicar (FIN.R07).
  if (monto.gt(pendLinea) || monto.gt(pendMov)) throw new ErrorApp(422, "excede_pendiente", `El monto supera lo pendiente (línea ${pendLinea.toFixed()}, movimiento ${pendMov.toFixed()}).`);
  if (!m.cuenta_id) {
    // Un cobro o pago registrado sin cuenta queda asignado a la cuenta del extracto al conciliarlo.
    await c.query("UPDATE app.movimiento SET cuenta_id = $2 WHERE id = $1", [m.id, linea.cuenta_id]);
    await auditar(c, { accion: "movimiento.cuenta_asignada", objetivo: `movimiento:${m.id}`, cambios: { cuenta: linea.cuenta_id, por: "conciliacion" }, correlacion });
  }
  try {
    const r = await c.query<{ id: string }>(
      `INSERT INTO app.conciliacion (tenant_id, linea_id, movimiento_id, monto, creado_por) VALUES (app.tenant_actual(), $1, $2, $3, $4) RETURNING id`,
      [linea.id, m.id, monto.toFixed(), actorId]);
    await auditar(c, { accion: "conciliacion.creada", objetivo: `linea_extracto:${linea.id}`, cambios: { movimiento: m.id, monto: monto.toFixed(), conciliacion: r.rows[0]!.id }, correlacion });
    return r.rows[0]!.id;
  } catch (e) {
    if ((e as { code?: string }).code === "23505") throw new ErrorApp(409, "ya_conciliado", "La línea ya está conciliada con ese movimiento.");
    throw e;
  }
}

export function rutasExtractos(app: FastifyInstance, pool: Pool, config: Config) {
  type Params = { empresaId: string; cuentaId: string; lineaId: string; conciliacionId: string };
  const en = <T>(req: FastifyRequest<{ Params: Partial<Params> }>, fn: Parameters<typeof enEmpresa<T>>[3]) =>
    enEmpresa(pool, exigirActor(req).usuarioId, req.params.empresaId ?? "", fn);
  const limite = { bodyLimit: Math.ceil(config.IMPORTACION_BYTES_MAXIMO * 1.4) + 10_000 };
  const decodificar = (contenido: string) => {
    const b = Buffer.from(contenido, "base64");
    if (b.length > config.IMPORTACION_BYTES_MAXIMO) throw new ErrorApp(413, "archivo_grande", `El archivo supera el tamaño máximo configurado (${Math.round(config.IMPORTACION_BYTES_MAXIMO / 1_048_576)} MB).`);
    return b;
  };
  const leer = async (nombre: string, contenido: string) => {
    try { return await leerArchivo(nombre, decodificar(contenido)); } catch (e) {
      if (e instanceof ErrorApp) throw e;
      throw datosInvalidos([e instanceof Error && e.message.startsWith("Formato") ? e.message : "No pudimos leer el archivo. Revisa que sea un Excel (.xlsx) o CSV válido."]);
    }
  };

  // Importar extractos es importación masiva: solo con el derecho «importar.masivo» (FIN.R06, PLAN.R04).
  app.post<{ Params: Params }>(`${P}/finanzas/cuentas/:cuentaId/extractos/previsualizar`, limite, (req) =>
    en(req, async (c, m) => {
      await autorizar(c, m, "editar");
      await autorizar(c, m, "importar.masivo");
      const d = cuerpoPrevia.parse(req.body);
      await leerCuenta(c, req.params.cuentaId);
      const filas = await leer(d.archivo, d.contenido);
      const encabezados = d.filaEncabezado ? filas[0] ?? [] : [];
      const mapeo = sugerirMapeo(encabezados);
      const prueba = mapeo.fecha !== undefined && mapeo.descripcion !== undefined
        ? construirLineas(filas, mapeo as Parameters<typeof construirLineas>[1], d) : null;
      return {
        columnas: Math.max(0, ...filas.map((f) => f.length)), encabezados, filas: filas.slice(0, 20), totalFilas: filas.length, mapeoSugerido: mapeo,
        lectura: prueba ? { lineas: prueba.lineas.slice(0, 20), validas: prueba.lineas.length, errores: prueba.errores.slice(0, 20) } : null,
      };
    }));

  app.post<{ Params: Params }>(`${P}/finanzas/cuentas/:cuentaId/extractos`, limite, async (req, reply) => {
    const actorId = exigirActor(req).usuarioId;
    const r = await en(req, async (c, m) => {
      await autorizar(c, m, "editar");
      await autorizar(c, m, "importar.masivo");
      const d = cuerpoImportar.parse(req.body);
      const cuenta = await leerCuenta(c, req.params.cuentaId);
      if (!cuenta.activa) throw datosInvalidos([`La cuenta «${cuenta.nombre}» está desactivada.`]);
      const filas = await leer(d.archivo, d.contenido);
      if (filas.length > config.IMPORTACION_FILAS_MAXIMO) throw datosInvalidos([`El archivo tiene más de ${config.IMPORTACION_FILAS_MAXIMO} filas (máximo configurado).`]);
      const { lineas, errores } = construirLineas(filas, d.mapeo, d);
      // Todo o nada: si una fila no se entiende, no se importa nada y se dice cuál corregir.
      if (errores.length) throw datosInvalidos([...errores.slice(0, 20), ...(errores.length > 20 ? [`Y ${errores.length - 20} errores más.`] : [])]);
      if (!lineas.length) throw datosInvalidos(["El archivo no tiene movimientos con fecha y monto."]);
      const hs = huellas(cuenta.id, lineas);
      const imp = await c.query<{ id: string }>(
        `INSERT INTO app.importacion_extracto (tenant_id, cuenta_id, archivo, filas, nuevas, duplicadas, creado_por)
         VALUES (app.tenant_actual(), $1, $2, $3, 0, 0, $4) RETURNING id`, [cuenta.id, d.archivo, lineas.length, actorId]);
      const importacionId = imp.rows[0]!.id;
      let nuevas = 0;
      for (const [i, l] of lineas.entries()) {
        const ins = await c.query(
          `INSERT INTO app.linea_extracto (tenant_id, cuenta_id, importacion_id, fecha, monto, descripcion, referencia, contraparte, huella)
           VALUES (app.tenant_actual(), $1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT (cuenta_id, huella) DO NOTHING`,
          [cuenta.id, importacionId, l.fecha, l.monto, l.descripcion, l.referencia, l.contraparte, hs[i]]);
        nuevas += ins.rowCount ?? 0;
      }
      const duplicadas = lineas.length - nuevas;
      await c.query("UPDATE app.importacion_extracto SET nuevas = $2, duplicadas = $3 WHERE id = $1", [importacionId, nuevas, duplicadas]);
      await auditar(c, { accion: "extracto.importado", objetivo: `cuenta:${cuenta.id}`, cambios: { importacion: importacionId, archivo: d.archivo, nuevas, duplicadas }, correlacion: req.id });
      return { importacion: { id: importacionId, archivo: d.archivo, filas: lineas.length, nuevas, duplicadas } };
    });
    return reply.code(201).send(r);
  });

  app.get<{ Params: Params }>(`${P}/finanzas/cuentas/:cuentaId/extractos`, (req) =>
    en(req, async (c, m) => {
      await autorizar(c, m, "ver");
      const q = consultaLineas.parse(req.query);
      const cuenta = await leerCuenta(c, req.params.cuentaId);
      const r = await c.query<FilaLinea>(`${SELECT_LINEA} WHERE l.cuenta_id = $1 ORDER BY l.fecha DESC, l.creado_en DESC LIMIT 5000`, [cuenta.id]);
      const lineas = r.rows.map(lineaJson).filter((l) => !q.estado || l.estado === q.estado);
      const importaciones = await c.query(
        `SELECT id, archivo, filas, nuevas, duplicadas, creado_en AS "creadoEn" FROM app.importacion_extracto WHERE cuenta_id = $1 ORDER BY creado_en DESC LIMIT 50`, [cuenta.id]);
      return { cuenta: { id: cuenta.id, nombre: cuenta.nombre, moneda: cuenta.moneda }, lineas, importaciones: importaciones.rows };
    }));

  app.get<{ Params: Params }>(`${P}/finanzas/lineas-extracto/:lineaId/sugerencias`, (req) =>
    en(req, async (c, m) => {
      await autorizar(c, m, "ver");
      const l = await leerLinea(c, req.params.lineaId);
      return { linea: lineaJson(l), ...(await sugerencias(c, l)) };
    }));

  app.post<{ Params: Params }>(`${P}/finanzas/lineas-extracto/:lineaId/conciliar`, (req) => {
    const d = cuerpoConciliar.parse(req.body);
    const actorId = exigirActor(req).usuarioId;
    return en(req, async (c, m) => {
      await autorizar(c, m, "editar");
      const l = await leerLinea(c, req.params.lineaId, true);
      const id = await conciliar(c, actorId, l, d.movimientoId, d.monto, req.id);
      return { conciliacionId: id, linea: lineaJson(await leerLinea(c, l.id)) };
    });
  });

  // Concilia solo las coincidencias claras (monto exacto y otra señal, sin empate); lo ambiguo queda para la persona.
  app.post<{ Params: Params }>(`${P}/finanzas/cuentas/:cuentaId/conciliar-sugeridas`, (req) => {
    const actorId = exigirActor(req).usuarioId;
    return en(req, async (c, m) => {
      await autorizar(c, m, "editar");
      const cuenta = await leerCuenta(c, req.params.cuentaId);
      const pendientes = (await c.query<FilaLinea>(`${SELECT_LINEA} WHERE l.cuenta_id = $1 AND NOT l.ignorada ORDER BY l.fecha`, [cuenta.id])).rows
        .filter((l) => new D(lineaJson(l).pendiente.monto).gt(0));
      const conciliadas: { lineaId: string; movimientoId: string; puntaje: number }[] = [];
      const ambiguas: string[] = [];
      const usados = new Set<string>();
      for (const l of pendientes) {
        const s = await sugerencias(c, l);
        const top = s.sugerencias.filter((x) => !usados.has(x.movimiento.id));
        const [a, b] = top;
        // Claro = monto exacto y al menos fecha cercana o referencia (≥ 65), sin empate.
        if (!a || a.puntaje < 65 || !a.motivos.includes("monto exacto")) continue;
        if (b && b.puntaje === a.puntaje) { ambiguas.push(l.id); continue; }
        await conciliar(c, actorId, await leerLinea(c, l.id, true), a.movimiento.id, undefined, req.id);
        usados.add(a.movimiento.id);
        conciliadas.push({ lineaId: l.id, movimientoId: a.movimiento.id, puntaje: a.puntaje });
      }
      return { conciliadas, ambiguas, revisadas: pendientes.length };
    });
  });

  // La línea del banco sin movimiento registrado: crear el movimiento desde ella y conciliarlo de inmediato.
  app.post<{ Params: Params }>(`${P}/finanzas/lineas-extracto/:lineaId/registrar`, async (req, reply) => {
    const d = cuerpoRegistrar.parse(req.body ?? {});
    const actorId = exigirActor(req).usuarioId;
    const r = await en(req, async (c, m) => {
      await autorizar(c, m, "editar");
      const l = await leerLinea(c, req.params.lineaId, true);
      const j = lineaJson(l);
      if (j.estado === "ignorada" || j.estado === "conciliada") throw new ErrorApp(409, "linea_cerrada", "La línea ya está conciliada o ignorada.");
      if (d.categoriaId) await validarCategoria(c, d.categoriaId, j.sentido === "ingreso" ? "ingreso" : "gasto");
      if (d.centroCostoId) await validarCentro(c, d.centroCostoId);
      const movimientoId = await crearMovimiento(c, actorId, {
        cuentaId: l.cuenta_id, fecha: l.fecha, sentido: j.sentido as "ingreso" | "egreso", monto: j.pendiente.monto, moneda: l.moneda,
        categoriaId: d.categoriaId ?? null, centroCostoId: d.centroCostoId ?? null, descripcion: d.descripcion ?? (l.descripcion || "Movimiento del extracto"),
        referencia: l.referencia, origen: "extracto",
      });
      await auditar(c, { accion: "movimiento.registrado", objetivo: `movimiento:${movimientoId}`, cambios: { origen: "extracto", linea: l.id }, correlacion: req.id });
      await conciliar(c, actorId, l, movimientoId, undefined, req.id);
      return { movimientoId, linea: lineaJson(await leerLinea(c, l.id)) };
    });
    return reply.code(201).send(r);
  });

  app.post<{ Params: Params }>(`${P}/finanzas/lineas-extracto/:lineaId/ignorar`, (req) => {
    const d = cuerpoIgnorar.parse(req.body);
    return en(req, async (c, m) => {
      await autorizar(c, m, "editar");
      const l = await leerLinea(c, req.params.lineaId, true);
      if (d.ignorada && new D(l.conciliado).gt(0)) throw new ErrorApp(409, "linea_conciliada", "La línea tiene conciliaciones vigentes. Reviértelas primero.");
      await c.query("UPDATE app.linea_extracto SET ignorada = $2 WHERE id = $1", [l.id, d.ignorada]);
      await auditar(c, { accion: d.ignorada ? "extracto.linea_ignorada" : "extracto.linea_reactivada", objetivo: `linea_extracto:${l.id}`, correlacion: req.id });
      return { linea: lineaJson(await leerLinea(c, l.id)) };
    });
  });

  // Revertir deja el vínculo en el historial con quién y cuándo lo revirtió.
  app.post<{ Params: Params }>(`${P}/finanzas/conciliaciones/:conciliacionId/revertir`, (req) => {
    const actorId = exigirActor(req).usuarioId;
    return en(req, async (c, m) => {
      await autorizar(c, m, "editar");
      const r = await c.query<{ linea_id: string; movimiento_id: string }>(
        "UPDATE app.conciliacion SET revertida_en = now(), revertida_por = $2 WHERE id::text = $1 AND revertida_en IS NULL RETURNING linea_id, movimiento_id",
        [req.params.conciliacionId, actorId]);
      if (!r.rows[0]) throw noEncontrado();
      await auditar(c, { accion: "conciliacion.revertida", objetivo: `linea_extracto:${r.rows[0].linea_id}`, cambios: { conciliacion: req.params.conciliacionId, movimiento: r.rows[0].movimiento_id }, correlacion: req.id });
      return { linea: lineaJson(await leerLinea(c, r.rows[0].linea_id)) };
    });
  });
}
