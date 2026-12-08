import { readSheet } from "read-excel-file/node";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Persona, URL_BASE, crearEmpresa, hayBase, nuevaApp, registrar } from "../apoyo/entorno.js";

const clp = (monto: string) => ({ monto, moneda: "CLP" });
const masDias = (n: number) => { const d = new Date(); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

/**
 * Finanzas operativas con datos sintéticos: caja, cuentas por cobrar y pagar, flujo, presupuesto,
 * escenarios, conciliación y exportación (FIN-01, FIN-02, FIN-03, PLAN-01).
 */
describe.skipIf(!hayBase)("Finanzas", () => {
  let ctx: Awaited<ReturnType<typeof nuevaApp>>;
  let su: pg.Pool;
  let p: Persona;
  let empresa: string, cliente: string;
  const ids: Record<string, string> = {};
  const pedir = (method: string, ruta: string, payload?: object, headers: Record<string, string> = {}) =>
    ctx.app.inject({ method: method as "GET", url: `/api/v1/empresas/${empresa}${ruta}`, headers: { cookie: p.cookie, ...headers }, ...(payload ? { payload } : {}) });
  const ok = async (method: string, ruta: string, payload?: object, estado = 200, headers: Record<string, string> = {}) => {
    const r = await pedir(method, ruta, payload, headers);
    expect(r.statusCode, `${method} ${ruta}: ${r.body}`).toBe(estado);
    return r.json();
  };
  const habilitar = (clave: string) => su.query(
    "INSERT INTO app.ajuste_plan (tenant_id, tipo, clave, valor, motivo, aprobado_por) VALUES ($1, 'entitlement', $2, 'true', 'Prueba sintética', $3)",
    [empresa, clave, p.id]);

  beforeAll(async () => {
    ctx = await nuevaApp();
    su = new pg.Pool({ connectionString: URL_BASE, max: 1 });
    p = await registrar(ctx.app);
    empresa = await crearEmpresa(ctx.app, p);
    await ok("POST", "/comercial/preparar");
    cliente = (await ok("POST", "/tipos/clientes/objetos", { atributos: { nombre: "Cliente Sintético Finanzas" } }, 201)).objeto.id;
  });
  afterAll(async () => { await su.end(); await ctx.cerrar(); });

  it("FIN.R02 › categorías con un nivel de subcategorías, centros de costo y cuentas con saldo inicial", async () => {
    ids.ventas = (await ok("POST", "/finanzas/categorias", { tipo: "ingreso", nombre: "Ventas" }, 201)).categoria.id;
    ids.gastos = (await ok("POST", "/finanzas/categorias", { tipo: "gasto", nombre: "Gastos operativos" }, 201)).categoria.id;
    ids.arriendo = (await ok("POST", "/finanzas/categorias", { tipo: "gasto", nombre: "Arriendo", padreId: ids.gastos }, 201)).categoria.id;
    ids.insumos = (await ok("POST", "/finanzas/categorias", { tipo: "gasto", nombre: "Insumos", padreId: ids.gastos }, 201)).categoria.id;
    // Un solo nivel, mismo tipo y sin nombres repetidos.
    expect((await pedir("POST", "/finanzas/categorias", { tipo: "gasto", nombre: "Sub-sub", padreId: ids.arriendo })).statusCode).toBe(422);
    expect((await pedir("POST", "/finanzas/categorias", { tipo: "ingreso", nombre: "Mezcla", padreId: ids.gastos })).statusCode).toBe(422);
    expect((await pedir("POST", "/finanzas/categorias", { tipo: "ingreso", nombre: "ventas" })).statusCode).toBe(409);
    ids.centro = (await ok("POST", "/finanzas/centros-costo", { nombre: "Operaciones" }, 201)).centro.id;
    const banco = (await ok("POST", "/finanzas/cuentas", { nombre: "Banco sintético", tipo: "banco", moneda: "CLP", saldoInicial: "1000", fechaSaldoInicial: "2026-10-01" }, 201)).cuenta;
    expect(banco.saldo).toEqual(clp("1000"));
    ids.banco = banco.id;
    ids.caja = (await ok("POST", "/finanzas/cuentas", { nombre: "Caja chica", tipo: "caja", moneda: "CLP", saldoInicial: "0", fechaSaldoInicial: "2026-10-01" }, 201)).cuenta.id;
    ids.usd = (await ok("POST", "/finanzas/cuentas", { nombre: "Cuenta USD", tipo: "banco", moneda: "USD", saldoInicial: "10", fechaSaldoInicial: "2026-10-01" }, 201)).cuenta.id;
    await ok("POST", "/tipos-cambio", { origen: "USD", destino: "CLP", fecha: "2026-10-01", tasa: "950", fuente: "Tasa sintética de prueba" }, 201);
    await ok("PUT", "/finanzas/config", { categoriaVentasId: ids.ventas });
    // La categoría de ventas tiene que ser de ingreso.
    expect((await pedir("PUT", "/finanzas/config", { categoriaVentasId: ids.gastos })).statusCode).toBe(422);
  });

  it("FIN-02 · FIN.R01 / COM.R08 › venta 100, cobro 40 → venta 100, caja 40, saldo 60", async () => {
    const v = (await ok("POST", "/ventas", { clienteId: cliente, descripcion: "Venta sintética", neto: clp("100"), fecha: "2026-11-03", vencimiento: masDias(40) }, 201)).venta;
    ids.venta = v.id;
    const r = await ok("POST", `/ventas/${v.id}/cobros`, { monto: clp("40"), fecha: "2026-11-05", medio: "transferencia", cuentaId: ids.banco, referencia: "OP-555" }, 201);
    expect(r.venta).toMatchObject({ total: clp("100"), cobrado: clp("40"), saldo: clp("60"), estadoPago: "parcial" });
    // El cobro generó exactamente un movimiento de caja, con la categoría de ventas y el cliente.
    const movs = (await ok("GET", "/finanzas/movimientos?origen=cobro")).movimientos;
    expect(movs).toHaveLength(1);
    expect(movs[0]).toMatchObject({ monto: clp("40"), sentido: "ingreso", cuentaId: ids.banco, categoriaId: ids.ventas, clienteId: cliente, ventaId: v.id });
    ids.movCobro = movs[0].id;
    // El cobro no se puede anular desde el movimiento: se anula desde la venta.
    expect((await pedir("POST", `/finanzas/movimientos/${ids.movCobro}/anular`, { motivo: "x" })).statusCode).toBe(409);
    // La cuenta en otra moneda se rechaza.
    expect((await pedir("POST", `/ventas/${v.id}/cobros`, { monto: clp("1"), fecha: "2026-11-05", medio: "x", cuentaId: ids.usd })).statusCode).toBe(422);

    const res = await ok("GET", "/finanzas/resumen?desde=2026-11-01&hasta=2026-11-30");
    expect(res.devengado.ventas).toEqual(clp("100"));
    expect(res.caja.ingresos).toEqual(clp("40"));
    expect(res.saldos.porCobrar).toEqual(clp("60"));
    expect(res.saldos.cuentas.find((k: { id: string }) => k.id === ids.banco).saldo).toEqual(clp("1040"));
    expect(res.aviso).toMatch(/no reemplaza la contabilidad/);
  });

  it("FIN.R01 › gasto ≠ pago: cuenta por pagar, pago parcial y anulación con rastro", async () => {
    const x = (await ok("POST", "/finanzas/cuentas-por-pagar", {
      proveedor: "Proveedor Sintético", descripcion: "Arriendo noviembre", categoriaId: ids.arriendo, centroCostoId: ids.centro,
      neto: clp("30"), fecha: "2026-11-01", vencimiento: masDias(50),
    }, 201)).cuentaPorPagar;
    ids.cxp = x.id;
    expect(x).toMatchObject({ total: clp("30"), estadoPago: "pendiente" });
    // Una categoría de ingreso no sirve para un gasto.
    expect((await pedir("POST", "/finanzas/cuentas-por-pagar", { proveedor: "x", descripcion: "x", categoriaId: ids.ventas, neto: clp("1"), fecha: "2026-11-01" })).statusCode).toBe(422);
    const pago = await ok("POST", `/finanzas/cuentas-por-pagar/${x.id}/pagos`, { monto: clp("10"), fecha: "2026-11-10", medio: "transferencia", cuentaId: ids.banco }, 201);
    expect(pago.cuentaPorPagar).toMatchObject({ pagado: clp("10"), saldo: clp("20"), estadoPago: "parcial" });
    expect((await pedir("POST", `/finanzas/cuentas-por-pagar/${x.id}/pagos`, { monto: clp("21"), fecha: "2026-11-10", medio: "x" })).statusCode).toBe(422);
    // Un pago extra y su anulación: el movimiento queda anulado y el saldo vuelve.
    const extra = await ok("POST", `/finanzas/cuentas-por-pagar/${x.id}/pagos`, { monto: clp("5"), fecha: "2026-11-11", medio: "efectivo", cuentaId: ids.caja }, 201);
    const an = await ok("POST", `/finanzas/cuentas-por-pagar/${x.id}/pagos/${extra.pago.id}/anular`, { motivo: "Error de digitación" });
    expect(an.cuentaPorPagar.saldo).toEqual(clp("20"));
    const anulados = (await ok("GET", "/finanzas/movimientos?origen=pago&incluirAnulados=true")).movimientos;
    expect(anulados.filter((m: { anuladoEn: string | null }) => m.anuladoEn)).toHaveLength(1);
    // Con pagos vigentes no se anula el documento.
    const g = await pedir("GET", `/finanzas/cuentas-por-pagar/${x.id}`);
    expect((await pedir("POST", `/finanzas/cuentas-por-pagar/${x.id}/anular`, { motivo: "x" }, { "if-match": g.headers.etag as string })).statusCode).toBe(409);
  });

  it("FIN.R01 › movimientos manuales y transferencias (que no son ingreso ni gasto)", async () => {
    await ok("POST", "/finanzas/movimientos", { cuentaId: ids.caja, fecha: "2026-11-12", sentido: "egreso", monto: clp("7"), descripcion: "Insumos de oficina", categoriaId: ids.insumos, centroCostoId: ids.centro }, 201);
    // Categoría de ingreso en un egreso: rechazado.
    expect((await pedir("POST", "/finanzas/movimientos", { fecha: "2026-11-12", sentido: "egreso", monto: clp("1"), descripcion: "x", categoriaId: ids.ventas })).statusCode).toBe(422);
    // Antes del saldo inicial de la cuenta: rechazado.
    expect((await pedir("POST", "/finanzas/movimientos", { cuentaId: ids.caja, fecha: "2026-09-30", sentido: "egreso", monto: clp("1"), descripcion: "x" })).statusCode).toBe(422);
    const t = await ok("POST", "/finanzas/transferencias", { desdeCuentaId: ids.banco, haciaCuentaId: ids.caja, fecha: "2026-11-15", monto: "50" }, 201);
    expect(t.movimientos).toHaveLength(2);
    ids.transferencia = t.movimientos[0].id;
    expect((await pedir("POST", "/finanzas/transferencias", { desdeCuentaId: ids.banco, haciaCuentaId: ids.usd, fecha: "2026-11-15", monto: "1" })).statusCode).toBe(422);

    const res = await ok("GET", "/finanzas/resumen?desde=2026-11-01&hasta=2026-11-30");
    // Caja: 40 de cobro; egresos: 10 de pago + 7 manual. La transferencia no suma.
    expect(res.caja).toMatchObject({ ingresos: clp("40"), egresos: clp("17"), neto: clp("23") });
    expect(res.devengado).toMatchObject({ ventas: clp("100"), gastos: clp("30"), otrosEgresos: clp("7") });
    expect(res.rentabilidad).toMatchObject({ ingresosNetos: clp("100"), gastosNetos: clp("37"), resultado: clp("63"), margenPorcentaje: "63" });
    const saldos = Object.fromEntries(res.saldos.cuentas.map((k: { id: string; saldo: unknown }) => [k.id, k.saldo]));
    expect(saldos[ids.banco!]).toEqual(clp("980")); // 1000 + 40 − 10 − 50
    expect(saldos[ids.caja!]).toEqual(clp("43")); // 0 + 50 − 7
    expect(res.saldos.porPagar).toEqual(clp("20"));
  });

  it("FIN-01 · FIN.R02 / FIN.R03 / CORE.R20 › flujo resumido y detallado, períodos, filtros, saldos y drill-down; total = suma del detalle", async () => {
    const desde = "2026-11-01";
    const hasta = masDias(60);
    const resumen = await ok("GET", `/finanzas/flujo?desde=${desde}&hasta=${hasta}&periodo=mes&vista=resumen`);
    const detalle = await ok("GET", `/finanzas/flujo?desde=${desde}&hasta=${hasta}&periodo=mes&vista=detalle`);
    // Resumen: «Gastos operativos» agrupa Arriendo e Insumos; detalle los separa.
    const gastosRes = resumen.categorias.filter((f: { sentido: string }) => f.sentido === "egreso");
    expect(gastosRes.map((f: { nombre: string }) => f.nombre)).toEqual(["Gastos operativos"]);
    const gastosDet = detalle.categorias.filter((f: { sentido: string }) => f.sentido === "egreso").map((f: { nombre: string; padre: string }) => `${f.padre}/${f.nombre}`);
    expect(gastosDet.sort()).toEqual(["Gastos operativos/Arriendo", "Gastos operativos/Insumos"]);
    // Noviembre real: +40 de cobro, −10 de pago y −7 manual. Lo previsto (60 por cobrar, 20 por pagar) cae a futuro.
    const nov = resumen.totales.find((t: { clave: string }) => t.clave === "2026-11");
    expect(nov).toMatchObject({ ingresos: { real: "40" }, egresos: { real: "17" }, neto: { real: "23" } });
    expect(resumen.total.ingresos.previsto).toBe("60");
    expect(resumen.total.egresos.previsto).toBe("20");
    // Total agregado = suma del detalle, en el resumen y en el detalle.
    for (const v of [resumen, detalle]) {
      const suma = (s: string, tipo: "real" | "previsto") => v.categorias.filter((f: { sentido: string }) => f.sentido === s)
        .reduce((a: number, f: { total: Record<string, string> }) => a + Number(f.total[tipo]), 0);
      expect(String(suma("ingreso", "real"))).toBe(v.total.ingresos.real);
      expect(String(suma("egreso", "real"))).toBe(v.total.egresos.real);
      expect(String(suma("egreso", "previsto"))).toBe(v.total.egresos.previsto);
    }
    // Saldos: noviembre parte en 1010 (1000 banco + 10 USD a 950 = 9500) y termina en 1010 + 9500 + 23… comprobado como inicial + neto + aperturas.
    for (const s of resumen.saldos) {
      const t = resumen.totales.find((x: { clave: string }) => x.clave === s.clave);
      expect(Number(s.final)).toBe(Number(s.inicial) + Number(t.neto.real) + Number(s.aperturas));
    }
    expect(resumen.saldos[0]).toMatchObject({ clave: "2026-11", inicial: "10500", final: "10523", aperturas: "0" });
    expect(resumen.conversion.tiposCambio[0]).toMatchObject({ moneda: "USD", tasa: "950", fuente: "Tasa sintética de prueba" });
    // Períodos de día a año.
    for (const periodo of ["dia", "semana", "trimestre", "anio"]) {
      const f = await ok("GET", `/finanzas/flujo?desde=2026-11-01&hasta=2026-11-30&periodo=${periodo}`);
      expect(f.total.neto.real).toBe("23");
    }
    expect((await ok("GET", "/finanzas/flujo?desde=2026-11-01&hasta=2026-11-30&periodo=semana")).periodos[0]).toMatchObject({ clave: "2026-10-26", desde: "2026-11-01" });
    // Filtros: cliente, centro de costo, cuenta (con transferencias) y moneda. Con filtros de dimensión no hay saldos.
    const porCliente = await ok("GET", `/finanzas/flujo?desde=${desde}&hasta=${hasta}&clienteId=${cliente}`);
    expect(porCliente.total).toMatchObject({ ingresos: { real: "40", previsto: "60" }, egresos: { real: "0", previsto: "0" } });
    expect(porCliente.saldos).toBeNull();
    const porCentro = await ok("GET", `/finanzas/flujo?desde=${desde}&hasta=${hasta}&centroCostoId=${ids.centro}`);
    expect(porCentro.total).toMatchObject({ ingresos: { real: "0" }, egresos: { real: "17", previsto: "20" } });
    const porCaja = await ok("GET", `/finanzas/flujo?desde=2026-11-01&hasta=2026-11-30&cuentaId=${ids.caja}`);
    expect(porCaja.total.neto.real).toBe("43");
    expect(porCaja.saldos[0]).toMatchObject({ inicial: "0", final: "43" });
    expect((await ok("GET", `/finanzas/flujo?desde=${desde}&hasta=${hasta}&moneda=USD`)).total.neto.real).toBe("0");
    // Drill-down: las entradas detrás de «Gastos operativos» en noviembre, con su fuente.
    const drill = await ok("GET", `/finanzas/flujo/entradas?desde=${desde}&hasta=${hasta}&periodo=mes&categoriaId=${ids.gastos}&clave=2026-11&tipo=real`);
    expect(drill.total).toEqual(clp("-17"));
    expect(drill.entradas.map((e: { fuente: { tipo: string } }) => e.fuente.tipo)).toEqual(["movimiento", "movimiento"]);
    // Rango inválido y demasiados períodos.
    expect((await pedir("GET", "/finanzas/flujo?desde=2026-12-01&hasta=2026-11-01")).statusCode).toBe(422);
    expect((await pedir("GET", "/finanzas/flujo?desde=2020-01-01&hasta=2026-12-31&periodo=dia")).statusCode).toBe(422);
  });

  it("FIN.R10 › rentabilidad por cliente, centro de costo y producto", async () => {
    const r = await ok("GET", "/finanzas/rentabilidad?dimension=cliente&desde=2026-11-01&hasta=2026-11-30");
    expect(r.filas.find((f: { id: string }) => f.id === cliente)).toMatchObject({ ingresos: clp("100"), resultado: clp("100") });
    const c = await ok("GET", "/finanzas/rentabilidad?dimension=centro_costo&desde=2026-11-01&hasta=2026-11-30");
    expect(c.filas.find((f: { id: string }) => f.id === ids.centro)).toMatchObject({ nombre: "Operaciones", costos: clp("37"), margenPorcentaje: null });
    expect((await ok("GET", "/finanzas/rentabilidad?dimension=producto&desde=2026-11-01&hasta=2026-11-30")).filas).toEqual([]);
  });

  it("FIN.R03 / FIN.R04 › presupuesto con versiones, supuestos y responsables; aprobado vs real vs proyección; base cero sin %", async () => {
    const p = await ok("POST", "/finanzas/presupuestos", { nombre: "Presupuesto sintético", moneda: "CLP", desde: "2026-11-01", hasta: "2027-03-01" }, 201);
    ids.presupuesto = p.presupuesto.id;
    const v1 = p.versiones[0];
    expect(v1).toMatchObject({ numero: 1, estado: "borrador" });
    const ruta = `/finanzas/presupuestos/${ids.presupuesto}`;
    // Doble conteo: la misma categoría, mes y dimensiones dos veces se rechaza.
    const dup = await pedir("PUT", `${ruta}/versiones/${v1.id}`, { lineas: [
      { categoriaId: ids.ventas, periodo: "2026-11-01", monto: "80" }, { categoriaId: ids.ventas, periodo: "2026-11-01", monto: "5" }] });
    expect(dup.statusCode).toBe(422);
    expect(dup.json().error.mensaje).toMatch(/repite/);
    // Multidimensional opcional: arriendo total y por centro de costo son combinaciones distintas.
    await ok("PUT", `${ruta}/versiones/${v1.id}`, {
      supuestos: "Ventas estables; arriendo fijo.", lineas: [
        { categoriaId: ids.ventas, periodo: "2026-11-01", monto: "80" },
        { categoriaId: ids.arriendo, periodo: "2026-11-01", monto: "30", centroCostoId: ids.centro },
        { categoriaId: ids.insumos, periodo: "2026-11-01", monto: "0" },
        { categoriaId: ids.ventas, periodo: "2027-01-01", monto: "200" },
        { categoriaId: ids.arriendo, periodo: "2027-01-01", monto: "30" },
      ] });
    // Sin responsable no se aprueba.
    expect((await pedir("POST", `${ruta}/versiones/${v1.id}/aprobar`, {})).statusCode).toBe(422);
    await ok("PUT", `${ruta}/versiones/${v1.id}`, { supuestos: "Ventas estables; arriendo fijo.", responsable: "Gerencia (sintética)", lineas: (await ok("GET", ruta)).version.lineas.map((l: { monto: { monto: string } }) => ({ ...l, monto: l.monto.monto, id: undefined, centroCostoId: (l as { centroCostoId?: string }).centroCostoId ?? undefined, clienteId: undefined, proyectoId: undefined })) });
    await ok("POST", `${ruta}/versiones/${v1.id}/aprobar`, {});
    // Aprobada no se edita; una nueva versión copia sus líneas y, al aprobarse, la reemplaza.
    expect((await pedir("PUT", `${ruta}/versiones/${v1.id}`, { lineas: [] })).statusCode).toBe(409);
    const v2 = (await ok("POST", `${ruta}/versiones`, {}, 201)).version;
    expect(v2).toMatchObject({ numero: 2, estado: "borrador", origen: "Copia de la versión 1" });
    expect(v2.lineas).toHaveLength(5);
    expect((await pedir("POST", `${ruta}/versiones`, {})).statusCode).toBe(409);

    const cmp = await ok("GET", `${ruta}/comparacion`);
    expect(cmp.version.numero).toBe(1);
    const ventas = cmp.categorias.find((f: { categoriaId: string }) => f.categoriaId === ids.ventas);
    expect(ventas.meses["2026-11"]).toMatchObject({ presupuesto: "80", real: "40", desviacionReal: { monto: "-40", porcentaje: "-50" } });
    const gastos = cmp.categorias.find((f: { categoriaId: string }) => f.categoriaId === ids.gastos);
    expect(gastos.meses["2026-11"]).toMatchObject({ presupuesto: "30", real: "17" });
    // En detalle, «Insumos» tiene presupuesto 0 y real 7: la desviación existe, el porcentaje no.
    const det = await ok("GET", `${ruta}/comparacion?vista=detalle`);
    const insumos = det.categorias.find((f: { categoriaId: string }) => f.categoriaId === ids.insumos);
    expect(insumos.meses["2026-11"].desviacionReal).toEqual({ monto: "7", porcentaje: null });
    // Proyección = real + previsto (60 por cobrar, con vencimiento a 40 días).
    expect(Number(cmp.totales.ingresos.proyeccion)).toBe(100);
    // Filtro por centro: solo cuenta la línea de arriendo de ese centro.
    const cc = await ok("GET", `${ruta}/comparacion?centroCostoId=${ids.centro}`);
    expect(cc.totales.egresos.presupuesto).toBe("30");
  });

  it("FIN-03 · FIN.R05 / CORE.R08 › escenarios aislados: comparan, explican y no alteran datos reales", async () => {
    const contar = async () => (await su.query(
      `SELECT (SELECT count(*) FROM app.venta WHERE tenant_id = $1) v, (SELECT count(*) FROM app.cobro WHERE tenant_id = $1) c,
              (SELECT count(*) FROM app.movimiento WHERE tenant_id = $1) m, (SELECT count(*) FROM app.cuenta_por_pagar WHERE tenant_id = $1) x,
              (SELECT count(*) FROM app.presupuesto WHERE tenant_id = $1) p, (SELECT count(*) FROM app.presupuesto_linea WHERE tenant_id = $1) l,
              (SELECT string_agg(version::text || estado, ',' ORDER BY id) FROM app.venta WHERE tenant_id = $1) e`, [empresa])).rows[0];
    const antes = await contar();
    const base = { fechaBase: "2026-12-01", meses: 3, presupuestoId: ids.presupuesto };
    const opt = (await ok("POST", "/finanzas/escenarios", { ...base, nombre: "Optimista", tipo: "optimista", variables: { ingresosPct: "10" } }, 201)).escenario;
    const pes = (await ok("POST", "/finanzas/escenarios", {
      ...base, nombre: "Pesimista", tipo: "pesimista", variables: { ingresosPct: "-50", gastosPct: "20", tasaCobroPct: "50", retrasoCobrosDias: 30 } }, 201)).escenario;
    // Copia lógica a la fecha base: saldo de caja (con USD convertido y trazado), pendientes y presupuesto aprobado.
    expect(opt.saldoInicial).toBe("10523");
    expect(opt.conversion.tiposCambio[0]).toMatchObject({ moneda: "USD", tasa: "950" });
    expect(opt.fuentes).toMatchObject({ ventasPendientes: 1, cuentasPorPagarPendientes: 1, presupuesto: { version: 1 } });
    // Base (sin ajustes): 10523 + 60 − 20 + 200 − 30 = 10733. Optimista: +20 de ventas presupuestadas.
    expect(opt.base.saldoFinal).toBe("10733");
    expect(opt.proyeccion.saldoFinal).toBe("10753");
    expect(pes.proyeccion.saldoFinal).toBe(String(10523 + 30 - 20 + 100 - 36));
    expect(pes.explicacion).toMatch(/Pesimista.*−50 %.*\+20 %.*50 %.*30 días/);
    const cmp = await ok("GET", `/finanzas/escenarios/comparar?ids=${opt.id},${pes.id}`);
    expect(cmp.explicacion).toMatch(/Pesimista.*Optimista/);
    // Editar variables recalcula sobre la misma copia.
    const g = await pedir("GET", `/finanzas/escenarios/${opt.id}`);
    const ed = await ok("PATCH", `/finanzas/escenarios/${opt.id}`, { variables: { ingresosPct: "0" } }, 200, { "if-match": g.headers.etag as string });
    expect(ed.escenario.proyeccion.saldoFinal).toBe("10733");
    expect(await contar()).toEqual(antes);
    // Nada real sin acción explícita: sin confirmar se rechaza; confirmado, crea un presupuesto en borrador.
    expect((await pedir("POST", `/finanzas/escenarios/${pes.id}/crear-presupuesto`, { nombre: "Desde escenario" })).statusCode).toBe(400);
    const nuevo = await ok("POST", `/finanzas/escenarios/${pes.id}/crear-presupuesto`, { nombre: "Desde escenario pesimista", confirmar: true }, 201);
    expect(nuevo).toMatchObject({ estado: "borrador", lineas: 2 });
    const det = await ok("GET", `/finanzas/presupuestos/${nuevo.presupuestoId}`);
    expect(det.version.lineas.map((l: { monto: { monto: string } }) => l.monto.monto).sort()).toEqual(["100", "36"]);
  });

  it("PLAN-01 · FIN.R06 / FIN.R09 / PLAN.R04 › FREE no importa extractos ni exporta; el registro manual sigue disponible", async () => {
    const csv = Buffer.from("Fecha;Descripción;Cargo;Abono\n05-11-2026;Abono OP-555;;40\n").toString("base64");
    const imp = await pedir("POST", `/finanzas/cuentas/${ids.banco}/extractos`, { archivo: "banco.csv", contenido: csv, mapeo: { fecha: 0, descripcion: 1, cargo: 2, abono: 3 } });
    expect(imp.statusCode).toBe(403);
    expect(imp.json().error.mensaje).toMatch(/importación masiva/);
    expect((await pedir("POST", `/finanzas/cuentas/${ids.banco}/extractos/previsualizar`, { archivo: "banco.csv", contenido: csv })).statusCode).toBe(403);
    const exp = await pedir("GET", "/finanzas/exportar?tipo=movimientos");
    expect(exp.statusCode).toBe(403);
    expect(exp.json().error.mensaje).toMatch(/exportación general/);
    // FREE mantiene el registro manual.
    expect((await pedir("POST", "/finanzas/movimientos", { fecha: "2026-11-20", sentido: "ingreso", monto: clp("1"), descripcion: "Registro manual FREE" })).statusCode).toBe(201);
  });

  it("FIN-02 · FIN.R06 / FIN.R07 › extracto importado sin duplicar, sugerencias, conciliación parcial, ambiguos y reversión", async () => {
    await habilitar("importar.masivo");
    const csv = [
      "Fecha;Descripción;N° Documento;Cargo;Abono;Nombre",
      "05-11-2026;Transferencia recibida OP-555;OP-555;;40;Cliente Sintético Finanzas",
      "10-11-2026;Pago proveedor;;10;;Proveedor Sintético",
      "15-11-2026;Traspaso a caja;;50;;",
      "18-11-2026;Comisión mantención;;1.500;;Banco",
      "18-11-2026;Comisión mantención;;1.500;;Banco",
      "20-11-2026;Abono sin identificar;;;25;",
      "Saldo final;;;;;",
    ].join("\n");
    const contenido = Buffer.from(csv, "latin1").toString("base64");
    const prev = await ok("POST", `/finanzas/cuentas/${ids.banco}/extractos/previsualizar`, { archivo: "cartola.csv", contenido });
    expect(prev.mapeoSugerido).toMatchObject({ fecha: 0, descripcion: 1, referencia: 2, cargo: 3, abono: 4, contraparte: 5 });
    expect(prev.lectura).toMatchObject({ validas: 6, errores: [] });
    const cuerpo = { archivo: "cartola.csv", contenido, mapeo: prev.mapeoSugerido };
    const i1 = (await ok("POST", `/finanzas/cuentas/${ids.banco}/extractos`, cuerpo, 201)).importacion;
    // Dos comisiones idénticas el mismo día son dos líneas distintas; reimportar no duplica nada.
    expect(i1).toMatchObject({ filas: 6, nuevas: 6, duplicadas: 0 });
    expect((await ok("POST", `/finanzas/cuentas/${ids.banco}/extractos`, cuerpo, 201)).importacion).toMatchObject({ nuevas: 0, duplicadas: 6 });
    // Una fila con fecha inválida rechaza todo el archivo e indica la fila.
    const malo = Buffer.from("Fecha;Descripción;Monto\n31-02-2026;x;5\n").toString("base64");
    const r = await pedir("POST", `/finanzas/cuentas/${ids.banco}/extractos`, { archivo: "malo.csv", contenido: malo, mapeo: { fecha: 0, descripcion: 1, monto: 2 } });
    expect(r.statusCode).toBe(422);
    expect(r.json().error.mensaje).toMatch(/Fila 2/);

    const lineas = (await ok("GET", `/finanzas/cuentas/${ids.banco}/extractos`)).lineas as { id: string; descripcion: string; monto: { monto: string }; estado: string }[];
    expect(lineas).toHaveLength(6);
    const linea = (d: string) => lineas.find((l) => l.descripcion.startsWith(d))!;
    // Las líneas del extracto no son caja: el saldo del banco no cambió.
    expect((await ok("GET", "/finanzas/cuentas")).cuentas.find((k: { id: string }) => k.id === ids.banco).saldo).toEqual(clp("980"));
    // Sugerencia: el cobro OP-555 calza por monto, referencia, fecha y contraparte.
    const sug = await ok("GET", `/finanzas/lineas-extracto/${linea("Transferencia").id}/sugerencias`);
    expect(sug.sugerencias[0]).toMatchObject({ movimiento: { id: ids.movCobro }, puntaje: 100 });
    expect(sug.ambigua).toBe(false);
    // Conciliación automática solo de lo claro: cobro, pago y transferencia.
    const auto = await ok("POST", `/finanzas/cuentas/${ids.banco}/conciliar-sugeridas`);
    expect(auto.conciliadas.map((x: { movimientoId: string }) => x.movimientoId)).toContain(ids.movCobro);
    expect(auto.conciliadas).toHaveLength(3);
    // Un movimiento conciliado no se anula: primero se revierte. El cobro tampoco.
    const tr = await pedir("POST", `/finanzas/movimientos/${ids.transferencia}/anular`, { motivo: "x" });
    expect(tr.statusCode).toBe(409);
    expect(tr.json().error.codigo).toBe("movimiento_conciliado");
    const cobro = (await ok("GET", `/ventas/${ids.venta}`)).venta.cobros[0];
    expect((await pedir("POST", `/ventas/${ids.venta}/cobros/${cobro.id}/anular`, { motivo: "x" })).statusCode).toBe(409);
    // Ambigua: dos comisiones iguales contra dos movimientos iguales.
    for (const _ of [1, 2]) await ok("POST", "/finanzas/movimientos", { cuentaId: ids.banco, fecha: "2026-11-18", sentido: "egreso", monto: clp("1500"), descripcion: "Comisión bancaria", categoriaId: ids.gastos }, 201);
    const amb = await ok("GET", `/finanzas/lineas-extracto/${linea("Comisión").id}/sugerencias`);
    expect(amb.ambigua).toBe(true);
    const auto2 = await ok("POST", `/finanzas/cuentas/${ids.banco}/conciliar-sugeridas`);
    expect(auto2.conciliadas).toHaveLength(0);
    expect(auto2.ambiguas).toHaveLength(2);
    // La persona confirma: conciliación parcial (1000 de 1500) y luego el resto.
    const com = lineas.filter((l) => l.descripcion.startsWith("Comisión"));
    const c1 = await ok("POST", `/finanzas/lineas-extracto/${com[0]!.id}/conciliar`, { movimientoId: amb.sugerencias[0].movimiento.id, monto: "1000" });
    expect(c1.linea).toMatchObject({ estado: "parcial", pendiente: clp("500") });
    // No se concilia más de lo pendiente.
    expect((await pedir("POST", `/finanzas/lineas-extracto/${com[0]!.id}/conciliar`, { movimientoId: amb.sugerencias[1].movimiento.id, monto: "600" })).statusCode).toBe(422);
    const c2 = await ok("POST", `/finanzas/lineas-extracto/${com[0]!.id}/conciliar`, { movimientoId: amb.sugerencias[1].movimiento.id, monto: "500" });
    expect(c2.linea.estado).toBe("conciliada");
    // Revertir deja rastro y la línea vuelve a parcial.
    const rev = await ok("POST", `/finanzas/conciliaciones/${c2.conciliacionId}/revertir`);
    expect(rev.linea.estado).toBe("parcial");
    expect((await su.query("SELECT revertida_en IS NOT NULL AS r FROM app.conciliacion WHERE id = $1", [c2.conciliacionId])).rows[0].r).toBe(true);
    // Abono sin movimiento: se registra desde el extracto y queda conciliado; la otra comisión se ignora.
    const reg = await ok("POST", `/finanzas/lineas-extracto/${linea("Abono sin").id}/registrar`, { categoriaId: ids.ventas, descripcion: "Abono identificado" }, 201);
    expect(reg.linea.estado).toBe("conciliada");
    expect((await ok("POST", `/finanzas/lineas-extracto/${com[1]!.id}/ignorar`, { ignorada: true })).linea.estado).toBe("ignorada");
    // El banco ahora suma el abono registrado (25) y las comisiones (−3000).
    expect((await ok("GET", "/finanzas/cuentas")).cuentas.find((k: { id: string }) => k.id === ids.banco).saldo).toEqual(clp(String(980 + 25 - 3000)));
  });

  it("FIN.R09 / PLAN.R20 › exportación a Excel estructurada con derecho, legible de vuelta", async () => {
    await habilitar("exportar.general");
    const r = await pedir("GET", "/finanzas/exportar?tipo=movimientos&desde=2026-11-01&hasta=2026-11-30");
    expect(r.statusCode, r.body).toBe(200);
    expect(r.headers["content-type"]).toContain("spreadsheetml");
    const datos = await readSheet(r.rawPayload, 1, { parseNumber: (s: string) => s });
    expect(datos[0]).toEqual(expect.arrayContaining(["ID movimiento", "Categoría", "Categoría padre", "Origen", "ID venta"]));
    const cobro = datos.find((f) => f[0] === ids.movCobro)!;
    expect(cobro[3]).toBe("40");
    const filtros = await readSheet(r.rawPayload, 2);
    expect(filtros).toEqual(expect.arrayContaining([["Desde", "2026-11-01"], ["Exportación", "Movimientos"]]));
    const flujo = await pedir("GET", `/finanzas/exportar?tipo=flujo&desde=2026-11-01&hasta=2026-11-30`);
    const filas = await readSheet(flujo.rawPayload, 1, { parseNumber: (s: string) => s });
    expect(filas[0]).toEqual(expect.arrayContaining(["Monto original", "Moneda de reporte", "Fuente", "ID fuente"]));
    for (const tipo of ["cuentas-por-pagar", "cuentas-por-cobrar"]) expect((await pedir("GET", `/finanzas/exportar?tipo=${tipo}`)).statusCode).toBe(200);
  });
});
