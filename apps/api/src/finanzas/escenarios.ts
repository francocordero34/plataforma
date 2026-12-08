import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { versionEsperada } from "../catalogo/rutas.js";
import { datosInvalidos } from "../catalogo/servicio.js";
import { P, decimal, fecha, moneda } from "../comercial/comun.js";
import { enEmpresa } from "../empresas/contexto.js";
import { exigirActor } from "../identidad/sesiones.js";
import { autorizar } from "../politicas/index.js";
import { auditar } from "../plataforma/auditoria.js";
import type { Cliente, Pool } from "../plataforma/db.js";
import { D, type Dec, politicaEmpresa, redondear } from "../plataforma/dinero.js";
import { ErrorApp, noEncontrado } from "../plataforma/errores.js";
import { type PartidaEscenario, type VariablesEscenario, aplicarEscenario, conversor, explicarEscenario, primeroDeMes, proyectar, sumarMeses } from "./calculo.js";
import { AVISO_GESTION } from "./reportes.js";

const U = "00000000-0000-4000-8000-00000000000c";

export const RUTAS_ESCENARIOS = [
  { metodo: "GET", url: `${P}/finanzas/escenarios` },
  { metodo: "POST", url: `${P}/finanzas/escenarios`, cuerpo: { nombre: "x", tipo: "otro", meses: 3 } },
  { metodo: "GET", url: `${P}/finanzas/escenarios/comparar` },
  { metodo: "GET", url: `${P}/finanzas/escenarios/:escenarioId`, params: { escenarioId: U } },
  { metodo: "PATCH", url: `${P}/finanzas/escenarios/:escenarioId`, params: { escenarioId: U }, cuerpo: { nombre: "x" }, cabeceras: { "if-match": '"1"' } },
  {
    metodo: "POST", url: `${P}/finanzas/escenarios/:escenarioId/crear-presupuesto`, params: { escenarioId: U },
    cuerpo: { nombre: "x", confirmar: true },
  },
] as const;

const pct = decimal.refine((s) => new D(s).gte(-100) && new D(s).lte(1000), "Porcentaje entre −100 y 1000.");
const variables = z.object({
  ingresosPct: pct.default("0"),
  gastosPct: pct.default("0"),
  retrasoCobrosDias: z.number().int().min(0).max(365).default(0),
  retrasoPagosDias: z.number().int().min(0).max(365).default(0),
  tasaCobroPct: decimal.refine((s) => new D(s).gte(0) && new D(s).lte(100), "Porcentaje entre 0 y 100.").default("100"),
});
const NEUTRAS: VariablesEscenario = { ingresosPct: "0", gastosPct: "0", retrasoCobrosDias: 0, retrasoPagosDias: 0, tasaCobroPct: "100" };
const cuerpoEscenario = z.object({
  nombre: z.string().trim().min(1).max(120), tipo: z.enum(["optimista", "conservador", "pesimista", "otro"]),
  fechaBase: fecha.optional(), meses: z.number().int().min(1).max(36), moneda: moneda.optional(), presupuestoId: z.uuid().optional(),
  variables: variables.default(NEUTRAS),
});
const cambioEscenario = z.object({ nombre: z.string().trim().min(1).max(120).optional(), tipo: cuerpoEscenario.shape.tipo.optional(), variables: variables.optional() });
const consultaComparar = z.object({ ids: z.string().transform((s) => s.split(",").filter(Boolean)).pipe(z.array(z.uuid()).min(1).max(5)) });
const cuerpoCrearPresupuesto = z.object({
  nombre: z.string().trim().min(1).max(120),
  confirmar: z.literal(true, { error: "Confirma que quieres crear un presupuesto real a partir del escenario." }),
});

interface Copia {
  fechaBase: string;
  saldoInicial: string;
  partidas: PartidaEscenario[];
  fuentes: { ventasPendientes: number; cuentasPorPagarPendientes: number; presupuesto: { id: string; nombre: string; version: number } | null };
  conversion: unknown;
}
interface FilaEscenario { id: string; nombre: string; tipo: string; fecha_base: string; meses: number; moneda: string; variables: VariablesEscenario; copia: Copia; version: number; creado_en: Date }

/**
 * Copia lógica a la fecha base (FIN.R05): saldo de caja, cobros y pagos pendientes y, si se indica,
 * las líneas del presupuesto aprobado posteriores a la fecha base. Solo lee: nunca escribe datos reales.
 */
async function copiar(c: Cliente, fechaBase: string, meses: number, reporte: string, presupuestoId?: string): Promise<Copia> {
  const pol = await politicaEmpresa(c);
  const saldos = (await c.query<{ moneda: string; saldo: string }>(
    `SELECT moneda, sum(saldo)::text AS saldo FROM (
       SELECT k.moneda, k.saldo_inicial AS saldo FROM app.cuenta_financiera k WHERE k.fecha_saldo_inicial <= $1
       UNION ALL
       SELECT m.moneda, CASE m.sentido WHEN 'ingreso' THEN m.monto ELSE -m.monto END FROM app.movimiento m
        WHERE m.anulado_en IS NULL AND m.fecha <= $1) x GROUP BY moneda`, [fechaBase])).rows;
  const cobros = (await c.query<{ fecha: string; moneda: string; saldo: string }>(
    `SELECT * FROM (SELECT to_char(coalesce(v.vencimiento, v.fecha), 'YYYY-MM-DD') AS fecha, v.moneda,
            (v.total - coalesce((SELECT sum(b.monto) FROM app.cobro b WHERE b.venta_id = v.id AND b.anulado_en IS NULL AND b.fecha <= $1), 0))::text AS saldo
       FROM app.venta v WHERE v.estado = 'vigente' AND v.fecha <= $1) x WHERE saldo::numeric > 0`, [fechaBase])).rows;
  const pagos = (await c.query<{ fecha: string; moneda: string; saldo: string; categoria_id: string }>(
    `SELECT * FROM (SELECT to_char(coalesce(x.vencimiento, x.fecha), 'YYYY-MM-DD') AS fecha, x.moneda, x.categoria_id,
            (x.total - coalesce((SELECT sum(p.monto) FROM app.pago p WHERE p.cuenta_por_pagar_id = x.id AND p.anulado_en IS NULL AND p.fecha <= $1), 0))::text AS saldo
       FROM app.cuenta_por_pagar x WHERE x.estado = 'vigente' AND x.fecha <= $1) y WHERE saldo::numeric > 0`, [fechaBase])).rows;
  let presupuesto: Copia["fuentes"]["presupuesto"] = null;
  let lineas: { periodo: string; monto: string; tipo: string; categoria_id: string }[] = [];
  let monedaPresupuesto = reporte;
  if (presupuestoId) {
    const p = (await c.query<{ id: string; nombre: string; moneda: string; version_id: string | null; numero: number | null }>(
      `SELECT p.id, p.nombre, p.moneda, v.id AS version_id, v.numero FROM app.presupuesto p
         LEFT JOIN app.presupuesto_version v ON v.presupuesto_id = p.id AND v.estado = 'aprobada' WHERE p.id = $1`, [presupuestoId])).rows[0];
    if (!p) throw datosInvalidos(["No existe el presupuesto indicado."]);
    if (!p.version_id) throw datosInvalidos(["El presupuesto no tiene una versión aprobada."]);
    presupuesto = { id: p.id, nombre: p.nombre, version: p.numero! };
    monedaPresupuesto = p.moneda;
    // Solo los meses posteriores al de la fecha base y dentro del horizonte: lo anterior ya es real.
    lineas = (await c.query<{ periodo: string; monto: string; tipo: string; categoria_id: string }>(
      `SELECT to_char(l.periodo, 'YYYY-MM-DD') AS periodo, l.monto::text, k.tipo, l.categoria_id FROM app.presupuesto_linea l
         JOIN app.categoria_financiera k ON k.id = l.categoria_id
        WHERE l.version_id = $1 AND l.periodo > $2 AND l.periodo < $3 AND l.monto > 0`,
      [p.version_id, primeroDeMes(fechaBase), sumarMeses(primeroDeMes(fechaBase), meses)])).rows;
  }
  const conv = await conversor(c, [...saldos, ...cobros, ...pagos].map((x) => x.moneda).concat(lineas.length ? [monedaPresupuesto] : []), reporte, fechaBase, pol.redondeo);
  const saldoInicial = saldos.reduce((s, x) => s.plus(conv.convertir({ monto: x.saldo, moneda: x.moneda })), new D(0));
  const partidas: PartidaEscenario[] = [
    ...cobros.map((x) => ({ fecha: x.fecha < fechaBase ? fechaBase : x.fecha, sentido: "ingreso" as const, monto: conv.convertir({ monto: x.saldo, moneda: x.moneda }), tipo: "cobro_pendiente" as const })),
    ...pagos.map((x) => ({ fecha: x.fecha < fechaBase ? fechaBase : x.fecha, sentido: "egreso" as const, monto: conv.convertir({ monto: x.saldo, moneda: x.moneda }), tipo: "pago_pendiente" as const, categoriaId: x.categoria_id })),
    ...lineas.map((l) => ({ fecha: l.periodo, sentido: (l.tipo === "ingreso" ? "ingreso" : "egreso") as "ingreso" | "egreso", monto: conv.convertir({ monto: l.monto, moneda: monedaPresupuesto }), tipo: "presupuesto" as const, categoriaId: l.categoria_id })),
  ];
  return {
    fechaBase, saldoInicial: saldoInicial.toFixed(), partidas,
    fuentes: { ventasPendientes: cobros.length, cuentasPorPagarPendientes: pagos.length, presupuesto }, conversion: conv.traza,
  };
}

async function leer(c: Cliente, id: string) {
  const r = await c.query<FilaEscenario>(
    "SELECT id, nombre, tipo, to_char(fecha_base, 'YYYY-MM-DD') AS fecha_base, meses, moneda, variables, copia, version, creado_en FROM app.escenario WHERE id::text = $1", [id]);
  if (!r.rows[0]) throw noEncontrado();
  return r.rows[0];
}

async function resultado(c: Cliente, e: FilaEscenario) {
  const pol = await politicaEmpresa(c);
  const base = proyectar(e.copia.saldoInicial, e.copia.partidas, e.fecha_base, e.meses);
  const ajustadas = aplicarEscenario(e.copia.partidas, e.variables, e.moneda, pol.redondeo);
  const esc = proyectar(e.copia.saldoInicial, ajustadas, e.fecha_base, e.meses);
  return {
    id: e.id, nombre: e.nombre, tipo: e.tipo, fechaBase: e.fecha_base, meses: e.meses, moneda: e.moneda, variables: e.variables, version: e.version,
    creadoEn: e.creado_en, fuentes: e.copia.fuentes, conversion: e.copia.conversion, saldoInicial: e.copia.saldoInicial,
    base, proyeccion: esc, explicacion: explicarEscenario(e.nombre, e.variables, base, esc, e.moneda),
    aviso: "Simulación aislada: no cambia ventas, cobros, pagos ni presupuestos reales.", ajustadas,
  };
}

export function rutasEscenarios(app: FastifyInstance, pool: Pool) {
  type Params = { empresaId: string; escenarioId: string };
  const en = <T>(req: FastifyRequest<{ Params: Partial<Params> }>, fn: Parameters<typeof enEmpresa<T>>[3]) =>
    enEmpresa(pool, exigirActor(req).usuarioId, req.params.empresaId ?? "", fn);
  const sinPartidas = ({ ajustadas: _a, ...r }: Awaited<ReturnType<typeof resultado>>) => r;

  app.get<{ Params: Params }>(`${P}/finanzas/escenarios`, (req) =>
    en(req, async (c, m) => {
      await autorizar(c, m, "ver");
      const r = await c.query(
        `SELECT id, nombre, tipo, to_char(fecha_base, 'YYYY-MM-DD') AS "fechaBase", meses, moneda, version, creado_en AS "creadoEn"
           FROM app.escenario ORDER BY creado_en DESC LIMIT 200`);
      return { escenarios: r.rows };
    }));

  app.post<{ Params: Params }>(`${P}/finanzas/escenarios`, async (req, reply) => {
    const d = cuerpoEscenario.parse(req.body);
    const actorId = exigirActor(req).usuarioId;
    const r = await en(req, async (c, m) => {
      await autorizar(c, m, "editar");
      const pol = await politicaEmpresa(c);
      const fechaBase = d.fechaBase ?? pol.hoy;
      const reporte = d.moneda ?? pol.monedaBase;
      const copia = await copiar(c, fechaBase, d.meses, reporte, d.presupuestoId);
      const ins = await c.query<{ id: string }>(
        `INSERT INTO app.escenario (tenant_id, nombre, tipo, fecha_base, meses, moneda, variables, copia, creado_por)
         VALUES (app.tenant_actual(), $1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
        [d.nombre, d.tipo, fechaBase, d.meses, reporte, JSON.stringify(d.variables), JSON.stringify(copia), actorId]);
      const id = ins.rows[0]!.id;
      await auditar(c, { accion: "escenario.creado", objetivo: `escenario:${id}`, cambios: { tipo: d.tipo, fechaBase }, correlacion: req.id });
      return { escenario: sinPartidas(await resultado(c, await leer(c, id))) };
    });
    return reply.code(201).send(r);
  });

  // Comparación lado a lado de varios escenarios, con su explicación determinista.
  app.get<{ Params: Params }>(`${P}/finanzas/escenarios/comparar`, (req) => {
    return en(req, async (c, m) => {
      await autorizar(c, m, "ver");
      // Se valida dentro de la empresa: quien no es miembro recibe 404 y no un error de datos.
      const q = consultaComparar.parse(req.query);
      const lista = [];
      for (const id of q.ids) lista.push(sinPartidas(await resultado(c, await leer(c, id))));
      const monedas = new Set(lista.map((e) => e.moneda));
      if (monedas.size > 1) throw datosInvalidos(["Compara escenarios en la misma moneda."]);
      const mejor = lista.reduce((a, b) => (new D(b.proyeccion.saldoFinal).gt(a.proyeccion.saldoFinal) ? b : a));
      const peor = lista.reduce((a, b) => (new D(b.proyeccion.saldoFinal).lt(a.proyeccion.saldoFinal) ? b : a));
      const mon = lista[0]!.moneda;
      const resumen = lista.length === 1 ? lista[0]!.explicacion
        : `El saldo final va de ${mon} ${peor.proyeccion.saldoFinal} («${peor.nombre}») a ${mon} ${mejor.proyeccion.saldoFinal} («${mejor.nombre}»); `
          + `la diferencia es ${mon} ${new D(mejor.proyeccion.saldoFinal).minus(peor.proyeccion.saldoFinal).toFixed()}.`;
      return { escenarios: lista, explicacion: resumen, aviso: AVISO_GESTION };
    });
  });

  app.get<{ Params: Params }>(`${P}/finanzas/escenarios/:escenarioId`, (req, reply) =>
    en(req, async (c, m) => {
      await autorizar(c, m, "ver");
      const e = await leer(c, req.params.escenarioId);
      reply.header("etag", `"${e.version}"`);
      return { escenario: sinPartidas(await resultado(c, e)) };
    }));

  // Editar variables recalcula la simulación sobre la misma copia: los datos reales no se tocan.
  app.patch<{ Params: Params }>(`${P}/finanzas/escenarios/:escenarioId`, (req, reply) => {
    const d = cambioEscenario.parse(req.body);
    const esperada = versionEsperada(req);
    return en(req, async (c, m) => {
      await autorizar(c, m, "editar");
      const e = await leer(c, req.params.escenarioId);
      if (e.version !== esperada) throw new ErrorApp(409, "version_obsoleta", "Otra persona cambió este escenario. Vuelve a cargarlo.");
      await c.query("UPDATE app.escenario SET nombre = coalesce($2, nombre), tipo = coalesce($3, tipo), variables = coalesce($4, variables), version = version + 1 WHERE id = $1",
        [e.id, d.nombre ?? null, d.tipo ?? null, d.variables ? JSON.stringify(d.variables) : null]);
      await auditar(c, { accion: "escenario.cambiado", objetivo: `escenario:${e.id}`, cambios: d, correlacion: req.id });
      const n = await leer(c, e.id);
      reply.header("etag", `"${n.version}"`);
      return { escenario: sinPartidas(await resultado(c, n)) };
    });
  });

  /**
   * Única salida del simulador a datos reales: crea un presupuesto NUEVO en borrador con las líneas de
   * presupuesto ajustadas por el escenario. Exige confirmación explícita y no aprueba nada (FIN.R05).
   */
  app.post<{ Params: Params }>(`${P}/finanzas/escenarios/:escenarioId/crear-presupuesto`, async (req, reply) => {
    const d = cuerpoCrearPresupuesto.parse(req.body);
    const actorId = exigirActor(req).usuarioId;
    const r = await en(req, async (c, m) => {
      await autorizar(c, m, "editar");
      const e = await leer(c, req.params.escenarioId);
      const res = await resultado(c, e);
      const lineas = res.ajustadas.filter((x) => x.tipo === "presupuesto" && x.categoriaId);
      if (!lineas.length) throw datosInvalidos(["El escenario no tiene líneas de presupuesto: créalo indicando un presupuesto aprobado."]);
      const pol = await politicaEmpresa(c);
      const acc = new Map<string, Dec>();
      for (const l of lineas) {
        const k = `${l.categoriaId}|${primeroDeMes(l.fecha)}`;
        acc.set(k, (acc.get(k) ?? new D(0)).plus(l.monto));
      }
      const periodosL = [...acc.keys()].map((k) => k.split("|")[1]!).sort();
      const p = await c.query<{ id: string }>(
        "INSERT INTO app.presupuesto (tenant_id, nombre, moneda, desde, hasta, creado_por) VALUES (app.tenant_actual(), $1, $2, $3, $4, $5) RETURNING id",
        [d.nombre, e.moneda, periodosL[0], periodosL[periodosL.length - 1], actorId]);
      const presupuestoId = p.rows[0]!.id;
      const v = await c.query<{ id: string }>(
        `INSERT INTO app.presupuesto_version (tenant_id, presupuesto_id, numero, supuestos, origen, creado_por)
         VALUES (app.tenant_actual(), $1, 1, $2, $3, $4) RETURNING id`,
        [presupuestoId, res.explicacion.slice(0, 5000), `Escenario «${e.nombre}» (${e.fecha_base})`.slice(0, 200), actorId]);
      for (const [k, monto] of acc) {
        const [categoriaId, periodo] = k.split("|");
        await c.query(
          "INSERT INTO app.presupuesto_linea (tenant_id, version_id, categoria_id, periodo, monto) VALUES (app.tenant_actual(), $1, $2, $3, $4)",
          [v.rows[0]!.id, categoriaId, periodo, redondear(monto, e.moneda, pol.redondeo)]);
      }
      await auditar(c, { accion: "escenario.presupuesto_creado", objetivo: `escenario:${e.id}`, cambios: { presupuesto: presupuestoId, lineas: acc.size }, correlacion: req.id });
      return { presupuestoId, versionId: v.rows[0]!.id, estado: "borrador", lineas: acc.size };
    });
    return reply.code(201).send(r);
  });
}

