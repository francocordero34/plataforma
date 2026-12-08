import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { redondear } from "../../src/plataforma/dinero.js";
import { type Persona, URL_BASE, crearEmpresa, hayBase, nuevaApp, registrar } from "../apoyo/entorno.js";

const clp = (monto: string) => ({ monto, moneda: "CLP" });
const usd = (monto: string) => ({ monto, moneda: "USD" });

describe("CORE.R08 · redondeo explícito por moneda (unidad)", () => {
  it("CORE.R08 › CLP sin decimales, USD con 2 y CLF con 4, según el modo", () => {
    expect(redondear("100.5", "CLP", "mitad_arriba")).toBe("101");
    expect(redondear("100.5", "CLP", "mitad_par")).toBe("100");
    expect(redondear("100.99", "CLP", "truncar")).toBe("100");
    expect(redondear("1.005", "USD", "mitad_arriba")).toBe("1.01");
    expect(redondear("38000.123456", "CLF", "mitad_arriba")).toBe("38000.1235");
    expect(redondear("0.1", "USD", "mitad_arriba")).toBe("0.1");
  });
});

describe.skipIf(!hayBase)("CORE.R08 / CORE.R09 / FIN-03 · dinero, tipos de cambio y recursos", () => {
  let ctx: Awaited<ReturnType<typeof nuevaApp>>;
  let p: Persona;
  let empresa: string, proyecto: string;
  const pedir = (method: string, ruta: string, payload?: object, headers: Record<string, string> = {}) =>
    ctx.app.inject({ method: method as "GET", url: `/api/v1/empresas/${empresa}${ruta}`, headers: { cookie: p.cookie, ...headers }, ...(payload ? { payload } : {}) });

  beforeAll(async () => {
    ctx = await nuevaApp();
    p = await registrar(ctx.app);
    empresa = await crearEmpresa(ctx.app, p);
    await pedir("POST", "/tipos", { clave: "proyecto", nombre: "Proyecto", campos: [{ clave: "nombre", nombre: "Nombre", tipo: "texto" }] });
    proyecto = (await pedir("POST", "/tipos/proyecto/objetos", { atributos: { nombre: "Proyecto sintético" } })).json().objeto.id;
    // Tasas sintéticas, registradas a mano con su fuente: no se consulta ningún servicio real.
    for (const [fecha, tasa] of [["2026-11-30", "900"], ["2026-12-01", "950.5"]] as const) {
      const r = await pedir("POST", "/tipos-cambio", { origen: "USD", destino: "CLP", fecha, tasa, fuente: "Dato sintético de prueba" });
      expect(r.statusCode).toBe(201);
    }
  });
  afterAll(async () => { await ctx.cerrar(); });

  it("CORE.R08 › no se suman monedas distintas sin un tipo de cambio registrado", async () => {
    const r = await pedir("POST", "/conversion", { montos: [clp("1000"), { monto: "10", moneda: "EUR" }], monedaReporte: "CLP", fecha: "2026-12-05" });
    expect(r.statusCode).toBe(422);
    expect(r.json().error.codigo).toBe("sin_tipo_cambio");
    expect(r.json().error.mensaje).toContain("EUR→CLP");
  });

  it("FIN-03 › la conversión es verificable: tasa, fecha, fuente, moneda original y de reporte", async () => {
    const r = (await pedir("POST", "/conversion", { montos: [clp("1000"), usd("10.01")], monedaReporte: "CLP", fecha: "2026-12-05" })).json();
    // 10.01 × 950.5 = 9514.505 → 9515 CLP (sin decimales, mitad hacia arriba)
    expect(r.detalle[1]).toMatchObject({ original: usd("10.01"), convertido: clp("9515"), tipoCambio: { tasa: "950.5", fecha: "2026-12-01", fuente: "Dato sintético de prueba" } });
    expect(r.total).toEqual(clp("10515"));
    expect(r.redondeo).toBe("mitad_arriba");
    // Una fecha anterior usa la tasa vigente en ese momento, no la última.
    const antes = (await pedir("POST", "/conversion", { montos: [usd("1")], monedaReporte: "CLP", fecha: "2026-11-30" })).json();
    expect(antes.total).toEqual(clp("900"));
    // Sin tasa anterior a la fecha, no hay conversión.
    expect((await pedir("POST", "/conversion", { montos: [usd("1")], monedaReporte: "CLP", fecha: "2026-11-01" })).statusCode).toBe(422);
  });

  it("CORE.R08 › la política de redondeo es configurable por empresa", async () => {
    const admin = new pg.Client({ connectionString: URL_BASE });
    await admin.connect();
    await admin.query("UPDATE app.tenant SET redondeo = 'mitad_par' WHERE id = $1", [empresa]);
    await admin.end();
    const r = (await pedir("POST", "/conversion", { montos: [usd("1")], monedaReporte: "CLP", fecha: "2026-12-05" })).json();
    expect(r).toMatchObject({ redondeo: "mitad_par", total: clp("950") }); // 950.5 → al par más cercano; con mitad_arriba sería 951
  });

  it("no se registran tasas duplicadas, nulas ni con monedas iguales", async () => {
    expect((await pedir("POST", "/tipos-cambio", { origen: "USD", destino: "CLP", fecha: "2026-12-01", tasa: "1", fuente: "Dato sintético de prueba" })).statusCode).toBe(409);
    expect((await pedir("POST", "/tipos-cambio", { origen: "USD", destino: "CLP", fecha: "2026-12-02", tasa: "0", fuente: "x" })).statusCode).toBe(400);
    expect((await pedir("POST", "/tipos-cambio", { origen: "CLP", destino: "CLP", fecha: "2026-12-02", tasa: "1", fuente: "x" })).statusCode).toBe(400);
    expect((await pedir("POST", "/tipos-cambio", { origen: "USD", destino: "CLP", fecha: "2026-02-30", tasa: "1", fuente: "x" })).statusCode).toBe(400);
  });

  it("recursos › el uso guarda el costo vigente y cambiar el recurso no reescribe el pasado", async () => {
    const rec = (await pedir("POST", "/recursos", { nombre: "Consultora sintética", clase: "persona", unidad: "hora", costoUnitario: clp("25000") })).json().recurso;
    const u1 = await pedir("POST", `/recursos/${rec.id}/usos`, { objetoId: proyecto, tipo: "planificado", cantidad: "10", fechaNegocio: "2026-12-01" });
    expect(u1.statusCode).toBe(201);
    expect(u1.json().uso.costo).toEqual(clp("250000"));
    const cambio = await pedir("PATCH", `/recursos/${rec.id}`, { costoUnitario: clp("30000") }, { "if-match": '"1"' });
    expect(cambio.json().recurso).toMatchObject({ version: 2, costoUnitario: clp("30000") });
    await pedir("POST", `/recursos/${rec.id}/usos`, { objetoId: proyecto, tipo: "real", cantidad: "2.5", fechaNegocio: "2026-12-02" });
    const costos = (await pedir("GET", `/objetos/${proyecto}/costos`)).json();
    expect(costos.usos.map((u: { costo: { monto: string } }) => u.costo.monto)).toEqual(["250000", "75000"]);
    expect(costos.totales).toEqual({ planificado: [clp("250000")], real: [clp("75000")] });
    expect(costos.usos[0].fechaNegocio).toBe("2026-12-01");
  });

  it("recursos › costos en varias monedas se totalizan por separado o convertidos con su tasa", async () => {
    const equipo = (await pedir("POST", "/recursos", { nombre: "Licencia sintética", clase: "servicio", unidad: "mes", costoUnitario: usd("20") })).json().recurso;
    await pedir("POST", `/recursos/${equipo.id}/usos`, { objetoId: proyecto, tipo: "real", cantidad: "1", fechaNegocio: "2026-12-03" });
    const c = (await pedir("GET", `/objetos/${proyecto}/costos`)).json();
    expect(c.totales.real).toEqual([clp("75000"), usd("20")]);
    const rep = (await pedir("GET", `/objetos/${proyecto}/costos?monedaReporte=CLP&fecha=2026-12-05`)).json();
    expect(rep.reporte.real.total).toEqual(clp("94010")); // 75000 + 20 × 950.5
  });

  it("recursos › un recurso desactivado no admite usos nuevos", async () => {
    const rec = (await pedir("POST", "/recursos", { nombre: "Equipo viejo", clase: "equipo", unidad: "día", costoUnitario: clp("1") })).json().recurso;
    await pedir("PATCH", `/recursos/${rec.id}`, { activo: false }, { "if-match": '"1"' });
    const r = await pedir("POST", `/recursos/${rec.id}/usos`, { objetoId: proyecto, tipo: "real", cantidad: "1", fechaNegocio: "2026-12-01" });
    expect(r.statusCode).toBe(409);
  });
});
