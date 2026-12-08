import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { capacidades, registrarConsumo } from "../../src/politicas/index.js";
import { enTransaccion } from "../../src/plataforma/db.js";
import { URL_BASE, crearEmpresa, hayBase, nuevaApp, registrar } from "../apoyo/entorno.js";

/** Simula a la operación interna, que cambia planes sin deploy (la consola llega en la fase 10). */
async function comoOperacion(sql: string, params: unknown[]) {
  const c = new pg.Client({ connectionString: URL_BASE });
  await c.connect();
  try { return await c.query(sql, params); } finally { await c.end(); }
}

describe.skipIf(!hayBase)("CORE-01 / PLAN-01 / PLAN-04 · plan FREE", () => {
  let ctx: Awaited<ReturnType<typeof nuevaApp>>;
  beforeAll(async () => { ctx = await nuevaApp({ LIMITE_ACCESO_POR_MINUTO: "100" }); });
  afterAll(async () => { await ctx.cerrar(); });

  it("CORE-01 › la empresa nueva queda en FREE por seis meses calendario, sin medio de pago", async () => {
    const p = await registrar(ctx.app);
    const empresa = await crearEmpresa(ctx.app, p);
    const r = await ctx.app.inject({ method: "GET", url: `/api/v1/empresas/${empresa}/plan`, headers: { cookie: p.cookie } });
    const plan = r.json().plan;
    expect(plan.plan.clave).toBe("free");
    expect(plan.estado).toBe("activo");
    const [esperado] = (await comoOperacion("SELECT to_char($1::date + interval '6 months', 'YYYY-MM-DD') AS f", [plan.fechaInicio])).rows;
    expect(plan.fechaFin).toBe(esperado.f);
    expect(plan.entitlements["f29.presentacion"]).toBe(false);
  });

  it("CORE-01 › seis meses se cuentan por calendario (31 de agosto → 28 de febrero)", async () => {
    const [r] = (await comoOperacion("SELECT to_char(date '2026-08-31' + make_interval(months => 6), 'YYYY-MM-DD') AS f", [])).rows;
    expect(r.f).toBe("2027-02-28");
  });

  it("CORE-01 › FREE admite hasta dos usuarios; el tercero se rechaza con mensaje claro", async () => {
    const admin = await registrar(ctx.app, "adm");
    const segundo = await registrar(ctx.app, "dos");
    const tercero = await registrar(ctx.app, "tres");
    const empresa = await crearEmpresa(ctx.app, admin);
    const alta = (email: string) =>
      ctx.app.inject({ method: "POST", url: `/api/v1/empresas/${empresa}/miembros`, headers: { cookie: admin.cookie }, payload: { email } });
    expect((await alta(segundo.email)).statusCode).toBe(201);
    const r = await alta(tercero.email);
    expect(r.statusCode).toBe(409);
    expect(r.json().error.mensaje).toBe("Tu plan permite hasta 2 usuarios.");
  });

  it("PLAN-04 › un ajuste de la operación cambia el límite sin deploy y con efecto inmediato", async () => {
    const admin = await registrar(ctx.app, "adm");
    const otros = [await registrar(ctx.app, "x"), await registrar(ctx.app, "y")];
    const empresa = await crearEmpresa(ctx.app, admin);
    const alta = (email: string) =>
      ctx.app.inject({ method: "POST", url: `/api/v1/empresas/${empresa}/miembros`, headers: { cookie: admin.cookie }, payload: { email } });
    expect((await alta(otros[0]!.email)).statusCode).toBe(201);
    expect((await alta(otros[1]!.email)).statusCode).toBe(409);
    await comoOperacion(
      `INSERT INTO app.ajuste_plan (tenant_id, tipo, clave, valor, motivo, aprobado_por)
       VALUES ($1, 'parametro', 'max_usuarios', '3', 'prueba sintética', 'operador-de-prueba')`,
      [empresa],
    );
    expect((await alta(otros[1]!.email)).statusCode).toBe(201);
  });

  it("SII.R16 › ningún ajuste habilita la presentación de F29 en FREE", async () => {
    const p = await registrar(ctx.app);
    const empresa = await crearEmpresa(ctx.app, p);
    await comoOperacion(
      `INSERT INTO app.ajuste_plan (tenant_id, tipo, clave, valor, motivo, aprobado_por)
       VALUES ($1, 'entitlement', 'f29.presentacion', 'true', 'prueba sintética', 'operador-de-prueba')`,
      [empresa],
    );
    const r = await ctx.app.inject({ method: "GET", url: `/api/v1/empresas/${empresa}/plan`, headers: { cookie: p.cookie } });
    expect(r.json().plan.entitlements["f29.presentacion"]).toBe(false);
  });

  it("PLAN-02 › al vencer el FREE la empresa pasa a modo consulta", async () => {
    const p = await registrar(ctx.app);
    const empresa = await crearEmpresa(ctx.app, p);
    await comoOperacion("UPDATE app.suscripcion SET fecha_fin = current_date - 1 WHERE tenant_id = $1", [empresa]);
    const r = await ctx.app.inject({ method: "GET", url: `/api/v1/empresas/${empresa}/plan`, headers: { cookie: p.cookie } });
    expect(r.json().plan.estado).toBe("consulta");
  });

  it("PLAN-04 › el consumo reintentado con la misma clave se registra una sola vez", async () => {
    const p = await registrar(ctx.app);
    const empresa = await crearEmpresa(ctx.app, p);
    const evento = { claveIdempotencia: "trabajo-1:intento", tipo: "ia.tokens", cantidad: "1500", unidad: "token" };
    const resultados = [];
    for (let i = 0; i < 3; i++) {
      resultados.push(await enTransaccion(ctx.pool, { actorId: p.id, tenantId: empresa }, (c) => registrarConsumo(c, evento)));
    }
    expect(resultados).toEqual([true, false, false]);
    const total = await enTransaccion(ctx.pool, { tenantId: empresa }, (c) =>
      c.query("SELECT sum(cantidad)::text AS t FROM app.evento_consumo"),
    );
    expect(total.rows[0].t).toBe("1500.000000");
  });

  it("los límites de consumo sin decisión comercial quedan sin definir (null), no inventados", async () => {
    const p = await registrar(ctx.app);
    const empresa = await crearEmpresa(ctx.app, p);
    const cap = await enTransaccion(ctx.pool, { actorId: p.id, tenantId: empresa }, (c) => capacidades(c));
    for (const k of ["almacenamiento_mb", "creditos_ia", "ejecuciones_automatizadas", "objetos", "frecuencia_sync_externa"]) {
      expect(cap.parametros[k]).toBeNull();
    }
  });
});
