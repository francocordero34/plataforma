import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { App } from "../src/App";
import { EMPRESA, PLAN, YO, servidorFalso } from "./servidor-falso";

const B = `/empresas/${EMPRESA}`;
const clp = (monto: string) => ({ monto, moneda: "CLP" });
const CATS = [
  { id: "k1", tipo: "ingreso", nombre: "Ventas", padreId: null, activa: true, version: 1 },
  { id: "k2", tipo: "gasto", nombre: "Gastos operativos", padreId: null, activa: true, version: 1 },
  { id: "k3", tipo: "gasto", nombre: "Arriendo", padreId: "k2", activa: true, version: 1 },
];
const CUENTAS = [{ id: "a1", nombre: "Banco sintético", tipo: "banco", moneda: "CLP", activa: true, version: 1, saldoInicial: clp("1000"), fechaSaldoInicial: "2026-10-01", saldo: clp("980") }];
const CONV = { monedaReporte: "CLP", fecha: "2026-11-30", redondeo: "mitad_arriba", tiposCambio: [] };

function sesion(extra: Record<string, unknown> = {}, entitlements: Record<string, boolean> = {}) {
  return servidorFalso({
    "GET /yo": { cuerpo: YO },
    [`GET ${B}/plan`]: { cuerpo: { plan: { ...PLAN.plan, entitlements: { ...PLAN.plan.entitlements, ...entitlements } } } },
    [`GET ${B}/finanzas/categorias`]: { cuerpo: { categorias: CATS } },
    [`GET ${B}/finanzas/centros-costo`]: { cuerpo: { centros: [{ id: "cc1", nombre: "Operaciones", activo: true, version: 1 }] } },
    [`GET ${B}/finanzas/cuentas`]: { cuerpo: { cuentas: CUENTAS } },
    [`GET ${B}/tipos/clientes/objetos`]: { cuerpo: { objetos: [] } },
    ...(extra as object),
  });
}
const ir = (ruta: string) => { history.replaceState(null, "", ruta); render(<App />); };

describe("FIN · pantallas de finanzas", () => {
  it("FIN.R01 › el resumen separa caja, lo vendido, saldos y rentabilidad, y aclara que no es contabilidad formal", async () => {
    sesion({
      [`GET ${B}/finanzas/resumen`]: { cuerpo: {
        desde: "2026-12-01", hasta: "2026-12-31", alDia: "2026-12-08", monedaReporte: "CLP", conversion: CONV, aviso: "x",
        devengado: { ventas: clp("100"), gastos: clp("30"), otrosIngresos: clp("0"), otrosEgresos: clp("7"), explicacion: "Lo vendido…" },
        caja: { ingresos: clp("40"), egresos: clp("17"), neto: clp("23"), explicacion: "El dinero que efectivamente entró…" },
        saldos: { porCobrar: clp("60"), porCobrarVencido: clp("0"), porPagar: clp("20"), porPagarVencido: clp("0"), disponible: clp("1023"), cuentas: [{ id: "a1", nombre: "Banco sintético", saldo: clp("980") }] },
        rentabilidad: { ingresosNetos: clp("100"), gastosNetos: clp("37"), resultado: clp("63"), margenPorcentaje: "63", explicacion: "Ingresos menos gastos…" },
      } },
    });
    ir(`/e/${EMPRESA}/espacios/finanzas`);
    expect(await screen.findByText(/no reemplaza la contabilidad formal/)).toBeTruthy();
    const caja = await screen.findByRole("region", { name: /Caja/ });
    expect(within(caja).getByText("CLP 40")).toBeTruthy();
    expect(within(caja).getByText("CLP 1.023")).toBeTruthy();
    const saldos = screen.getByRole("region", { name: /Saldos/ });
    expect(within(saldos).getByRole("link", { name: "CLP 60" })).toBeTruthy();
    expect(within(screen.getByRole("region", { name: /Rentabilidad/ })).getByText("63 %")).toBeTruthy();
  });

  it("FIN.R02 / CORE.R20 › el flujo muestra categorías y subcategorías, y una cifra abre las entradas que la forman", async () => {
    const llamadas = sesion({
      [`GET ${B}/finanzas/flujo`]: { cuerpo: {
        monedaReporte: "CLP", conversion: CONV, periodos: [{ clave: "2026-11", desde: "2026-11-01", hasta: "2026-11-30" }],
        categorias: [
          { clave: "ingreso|k1", sentido: "ingreso", categoriaId: "k1", nombre: "Ventas", padre: null, padreId: null, montos: { "2026-11": { real: "40", previsto: "60" } }, total: { real: "40", previsto: "60" } },
          { clave: "egreso|k2", sentido: "egreso", categoriaId: "k2", nombre: "Gastos operativos", padre: null, padreId: null, montos: { "2026-11": { real: "17", previsto: "0" } }, total: { real: "17", previsto: "0" } },
        ],
        totales: [{ clave: "2026-11", ingresos: { real: "40", previsto: "60" }, egresos: { real: "17", previsto: "0" }, neto: { real: "23", previsto: "60" } }],
        total: { ingresos: { real: "40", previsto: "60" }, egresos: { real: "17", previsto: "0" }, neto: { real: "23", previsto: "60" } },
        saldos: [{ clave: "2026-11", inicial: "500", final: "1023", aperturas: "500", finalProyectado: "1083" }], motivoSinSaldos: null,
      } },
      [`GET ${B}/finanzas/flujo/entradas`]: { cuerpo: {
        entradas: [{ tipo: "real", fecha: "2026-11-12", sentido: "egreso", original: clp("7"), convertido: clp("7"), descripcion: "Insumos de oficina", fuente: { tipo: "movimiento", id: "m1" } },
          { tipo: "real", fecha: "2026-11-10", sentido: "egreso", original: clp("10"), convertido: clp("10"), descripcion: "Pago a Proveedor", fuente: { tipo: "movimiento", id: "m2" } }],
        total: clp("-17"), cantidad: 2, conversion: CONV,
      } },
    });
    const u = userEvent.setup();
    ir(`/e/${EMPRESA}/espacios/finanzas/flujo`);
    const tabla = await screen.findByRole("table", { name: /Flujo de caja/ });
    expect(within(tabla).getByText("Saldo final proyectado")).toBeTruthy();
    expect(within(tabla).getByText("1.083")).toBeTruthy();
    // Una cuenta que abre dentro del período: su saldo de apertura se muestra para que inicial + neto + apertura = final.
    expect(within(tabla).getByRole("row", { name: /Saldo de apertura de cuentas/ })).toBeTruthy();
    await u.selectOptions(screen.getByLabelText("Vista"), "detalle");
    expect(llamadas.some((x) => x.ruta.includes("/finanzas/flujo?") && x.ruta.includes("vista=detalle"))).toBe(true);
    const fila = within(await screen.findByRole("table", { name: /Flujo de caja/ })).getByRole("row", { name: /Gastos operativos/ });
    await u.click(within(fila).getAllByRole("button", { name: "17" })[0]!);
    const drill = await screen.findByRole("region", { name: /Gastos operativos · 2026-11 · real/ });
    expect(within(drill).getByText("Insumos de oficina")).toBeTruthy();
    expect(within(drill).getByText("CLP −17")).toBeTruthy();
    const pedido = llamadas.find((x) => x.ruta.includes("/flujo/entradas"))!;
    expect(pedido.ruta).toMatch(/categoriaId=k2.*clave=2026-11.*tipo=real/);
  });

  it("FIN.R01 › registrar un gasto manual manda el monto exacto, la categoría y una clave de idempotencia", async () => {
    const llamadas = sesion({
      [`GET ${B}/finanzas/movimientos`]: { cuerpo: { movimientos: [] } },
      [`POST ${B}/finanzas/movimientos`]: { estado: 201, cuerpo: { movimiento: {} } },
    });
    const u = userEvent.setup();
    ir(`/e/${EMPRESA}/espacios/finanzas/movimientos`);
    await u.click(await screen.findByRole("button", { name: "Registrar movimiento" }));
    await screen.findByRole("option", { name: "Gastos operativos › Arriendo" });
    await u.selectOptions(screen.getByLabelText("Cuenta"), "a1");
    await u.type(screen.getByLabelText("Monto (CLP)"), "1.234.567");
    await u.type(screen.getByLabelText("Descripción"), "Arriendo diciembre");
    await u.selectOptions(screen.getByLabelText("Categoría"), "k3");
    await u.click(screen.getByRole("button", { name: "Registrar" }));
    const post = await vi_esperar(() => llamadas.find((x) => x.metodo === "POST" && x.ruta === `${B}/finanzas/movimientos`));
    expect(post.cuerpo).toMatchObject({ sentido: "egreso", monto: clp("1234567"), cuentaId: "a1", categoriaId: "k3", descripcion: "Arriendo diciembre" });
    expect(post.cabeceras["idempotency-key"]).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("PLAN-01 · FIN.R06 › sin importación masiva en el plan, Banco lo explica y no ofrece subir archivos", async () => {
    sesion({ [`GET ${B}/finanzas/cuentas/a1/extractos`]: { cuerpo: { cuenta: { nombre: "Banco sintético", moneda: "CLP" }, lineas: [], importaciones: [] } } });
    ir(`/e/${EMPRESA}/espacios/finanzas/banco/a1`);
    expect(await screen.findByText(/Tu plan no incluye importación masiva/)).toBeTruthy();
    expect(screen.queryByLabelText("Archivo")).toBeNull();
    // Tampoco hay botón de exportar sin el derecho.
    expect(screen.queryByRole("button", { name: "Exportar a Excel" })).toBeNull();
  });

  it("FIN.R07 › con importación: previsualiza, sugiere columnas e importa sin duplicar", async () => {
    const llamadas = sesion({
      [`GET ${B}/finanzas/cuentas/a1/extractos`]: { cuerpo: { cuenta: { nombre: "Banco sintético", moneda: "CLP" }, lineas: [], importaciones: [] } },
      [`POST ${B}/finanzas/cuentas/a1/extractos/previsualizar`]: { cuerpo: {
        encabezados: ["Fecha", "Descripción", "Cargo", "Abono"], filas: [["Fecha", "Descripción", "Cargo", "Abono"], ["05-11-2026", "Abono", null, "40"]],
        totalFilas: 2, columnas: 4, mapeoSugerido: { fecha: 0, descripcion: 1, cargo: 2, abono: 3 }, lectura: { validas: 1, errores: [] },
      } },
      [`POST ${B}/finanzas/cuentas/a1/extractos`]: { estado: 201, cuerpo: { importacion: { id: "i1", archivo: "c.csv", filas: 1, nuevas: 1, duplicadas: 0 } } },
    }, { "importar.masivo": true });
    const u = userEvent.setup();
    ir(`/e/${EMPRESA}/espacios/finanzas/banco/a1`);
    const archivo = new File(["Fecha;Descripción;Cargo;Abono\n05-11-2026;Abono;;40\n"], "cartola.csv", { type: "text/csv" });
    await u.upload(await screen.findByLabelText("Archivo"), archivo);
    expect(await screen.findByText(/se leen 1 movimientos/)).toBeTruthy();
    expect((screen.getByLabelText("Abonos (entradas)") as HTMLSelectElement).value).toBe("3");
    await u.click(screen.getByRole("button", { name: "Importar" }));
    expect(await screen.findByText(/Importadas 1 líneas nuevas/)).toBeTruthy();
    const post = llamadas.find((x) => x.metodo === "POST" && x.ruta === `${B}/finanzas/cuentas/a1/extractos`)!;
    expect(post.cuerpo).toMatchObject({ archivo: "cartola.csv", mapeo: { fecha: 0, descripcion: 1, cargo: 2, abono: 3 } });
    expect(Buffer.from((post.cuerpo as { contenido: string }).contenido, "base64").toString()).toContain("05-11-2026;Abono");
  });

  it("FIN.R05 › crear un presupuesto desde un escenario exige confirmación explícita", async () => {
    const ESC = {
      id: "e1", nombre: "Pesimista", tipo: "pesimista", fechaBase: "2026-12-01", meses: 2, moneda: "CLP", version: 1, saldoInicial: "1000",
      variables: { ingresosPct: "-50", gastosPct: "0", retrasoCobrosDias: 0, retrasoPagosDias: 0, tasaCobroPct: "100" },
      fuentes: { ventasPendientes: 1, cuentasPorPagarPendientes: 0, presupuesto: { id: "p1", nombre: "Presupuesto 2027", version: 1 } },
      base: { meses: [{ clave: "2026-12", ingresos: "0", egresos: "0", neto: "0", saldoFinal: "1000" }, { clave: "2027-01", ingresos: "200", egresos: "0", neto: "200", saldoFinal: "1200" }], saldoFinal: "1200", minimo: { clave: "2026-12", saldo: "1000" }, fueraDeHorizonte: "0" },
      proyeccion: { meses: [{ clave: "2026-12", ingresos: "0", egresos: "0", neto: "0", saldoFinal: "1000" }, { clave: "2027-01", ingresos: "100", egresos: "0", neto: "100", saldoFinal: "1100" }], saldoFinal: "1100", minimo: { clave: "2026-12", saldo: "1000" }, fueraDeHorizonte: "0" },
      explicacion: "«Pesimista» supone ingresos presupuestados −50 %…", aviso: "Simulación aislada: no cambia ventas, cobros, pagos ni presupuestos reales.",
    };
    const llamadas = sesion({
      [`GET ${B}/finanzas/escenarios/e1`]: { cuerpo: { escenario: ESC } },
      [`POST ${B}/finanzas/escenarios/e1/crear-presupuesto`]: { estado: 201, cuerpo: { presupuestoId: "p9", versionId: "v9", estado: "borrador", lineas: 1 } },
    });
    const u = userEvent.setup();
    ir(`/e/${EMPRESA}/espacios/finanzas/escenarios/e1`);
    expect(await screen.findByText(/Simulación aislada/)).toBeTruthy();
    await u.click(screen.getByRole("button", { name: "Crear presupuesto desde el escenario" }));
    const crear = screen.getByRole("button", { name: "Crear presupuesto" }) as HTMLButtonElement;
    expect(crear.disabled).toBe(true);
    await u.click(screen.getByLabelText("Confirmo que quiero crear este presupuesto"));
    await u.click(crear);
    expect(await screen.findByText(/Presupuesto creado en borrador/)).toBeTruthy();
    expect(llamadas.find((x) => x.ruta.endsWith("/crear-presupuesto"))!.cuerpo).toMatchObject({ confirmar: true });
  });
});

async function vi_esperar<T>(fn: () => T | undefined): Promise<T> {
  for (let i = 0; i < 50; i++) { const r = fn(); if (r) return r; await new Promise((ok) => setTimeout(ok, 10)); }
  throw new Error("No llegó la llamada esperada.");
}
