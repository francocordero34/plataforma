import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { App } from "../src/App";
import { dec } from "../src/pantallas/comercial/EditorCotizacion";
import { EMPRESA, PLAN, YO, servidorFalso } from "./servidor-falso";

const B = `/empresas/${EMPRESA}`;
const clp = (monto: string) => ({ monto, moneda: "CLP" });
const TOKEN = "T".repeat(43);
const HUELLA = "c".repeat(64);
const COT = {
  id: "q1", numero: 12, clienteId: "c1", oportunidadId: null, moneda: "CLP", estado: "emitida", versionVigente: 1, crearProyecto: false, version: 2,
  vigente: {
    numero: 1, estado: "emitida", emitidaEn: "2026-12-08T10:00:00Z", huella: HUELLA,
    contenido: {
      cliente: { id: "c1", nombre: "Cliente Sintético SpA" }, vigenciaHasta: "2026-12-31", terminos: "Pago a 30 días.", plantilla: {},
      lineas: [{
        productoId: "p1", descripcion: "Taladro sintético", unidad: "unidad", cantidad: "2", precioUnitario: clp("9000"),
        origenPrecio: { nivel: "cliente", nombre: "Precio convenido" }, descuento: null, impuesto: { id: "i1", nombre: "Impuesto sintético", tasa: "19" },
        bruto: "18000", descuentoMonto: "0", neto: "18000",
      }],
    },
    totales: { moneda: "CLP", neto: "18000", descuentos: "0", impuestos: [{ id: "i1", nombre: "Impuesto sintético", tasa: "19", base: "18000", monto: "3420" }], total: "21420" },
    costos: { costoEstimado: "12000", margenEstimado: "6000", lineasSinCosto: 0 },
  },
  versiones: [{ numero: 1, estado: "emitida", emitidaEn: "2026-12-08T10:00:00Z", total: clp("21420") }],
  enlaces: [], respuestas: [], venta: null,
};

function sesion(extra: Record<string, unknown> = {}) {
  return servidorFalso({
    "GET /yo": { cuerpo: YO },
    [`GET ${B}/plan`]: { cuerpo: PLAN },
    [`GET ${B}/comercial/config`]: { cuerpo: { config: { preparado: true, etapaGanada: "Ganada", etapaPerdida: "Perdida", version: 1 } } },
    [`GET ${B}/tipos/clientes/objetos`]: { cuerpo: { objetos: [{ id: "c1", tipo: "clientes", version: 1, atributos: { nombre: "Cliente Sintético SpA" } }] } },
    [`GET ${B}/tipos/productos/objetos`]: { cuerpo: { objetos: [{ id: "p1", tipo: "productos", version: 1, atributos: { nombre: "Taladro sintético" } }] } },
    [`GET ${B}/tipos/oportunidades/objetos`]: { cuerpo: { objetos: [] } },
    [`GET ${B}/impuestos`]: { cuerpo: { impuestos: [{ id: "i1", nombre: "Impuesto sintético", tasa: "19", activo: true, version: 1 }] } },
    ...(extra as object),
  });
}
const ir = (ruta: string) => { history.replaceState(null, "", ruta); render(<App />); };

describe("COM.R04 · números escritos a la chilena", () => {
  it("COM.R04 › punto de miles y coma decimal se convierten sin pasar por float", () => {
    expect(dec("1.500")).toBe("1500");
    expect(dec("1.234.567,89")).toBe("1234567.89");
    expect(dec("12,5")).toBe("12.5");
    expect(dec("1.5")).toBe("1.5");
    expect(dec(" 2 ")).toBe("2");
  });
});

describe("COM-01 · pantallas comerciales", () => {
  it("COM.R04 › crear una cotización: el precio lo resuelve el servidor y uno manual viaja como texto decimal", async () => {
    const llamadas = sesion({
      [`POST ${B}/cotizaciones`]: { estado: 201, cuerpo: { cotizacion: { ...COT, estado: "borrador" } } },
      [`GET ${B}/cotizaciones/q1`]: { cuerpo: { cotizacion: COT } },
    });
    const u = userEvent.setup();
    ir(`/e/${EMPRESA}/espacios/comercial/cotizaciones/nueva`);
    await screen.findByRole("option", { name: "Cliente Sintético SpA" });
    await screen.findByRole("option", { name: "Taladro sintético" });
    await u.selectOptions(screen.getByLabelText("Cliente"), "c1");
    const l1 = screen.getByRole("group", { name: "Línea 1" });
    await u.selectOptions(within(l1).getByLabelText("Producto o servicio"), "p1");
    await u.clear(within(l1).getByLabelText("Cantidad"));
    await u.type(within(l1).getByLabelText("Cantidad"), "2");
    await u.click(screen.getByRole("button", { name: "Agregar línea" }));
    const l2 = screen.getByRole("group", { name: "Línea 2" });
    await u.type(within(l2).getByLabelText("Descripción"), "Instalación");
    await u.type(within(l2).getByLabelText("Precio unitario"), "1.500");
    await u.selectOptions(within(l2).getByLabelText("Impuesto"), "i1");
    await u.click(screen.getByRole("button", { name: "Guardar borrador" }));
    await screen.findByRole("heading", { name: "Cotización N.º 12" });
    const post = llamadas.find((x) => x.metodo === "POST" && x.ruta === `${B}/cotizaciones`)!;
    expect(post.cuerpo).toMatchObject({
      clienteId: "c1",
      lineas: [{ productoId: "p1", cantidad: "2" }, { descripcion: "Instalación", cantidad: "1", precioManual: clp("1500"), impuestoId: "i1" }],
    });
    // La primera línea no manda precio: lo decide el motor de reglas en el servidor.
    expect((post.cuerpo as { lineas: object[] }).lineas[0]).not.toHaveProperty("precioManual");
  });

  it("COM.R04 / COM.R09 › el detalle muestra el origen de cada precio, los totales y el margen interno", async () => {
    sesion({ [`GET ${B}/cotizaciones/q1`]: { cuerpo: { cotizacion: COT } } });
    ir(`/e/${EMPRESA}/espacios/comercial/cotizaciones/q1`);
    await screen.findByRole("heading", { name: "Cotización N.º 12" });
    const tabla = screen.getByRole("table", { name: /Líneas de la cotización/ });
    expect(within(tabla).getByText("Condición del cliente («Precio convenido»)")).toBeTruthy();
    expect(within(tabla).getByText("CLP 21.420")).toBeTruthy();
    expect(screen.getByText(/Margen CLP 6.000/)).toBeTruthy();
    expect(screen.getByRole("heading", { name: /Margen estimado/ }).textContent).toContain("solo lo ve tu equipo");
  });

  it("COM.R06 › crear el enlace lo muestra una sola vez, listo para copiar", async () => {
    const llamadas = sesion({
      [`GET ${B}/cotizaciones/q1`]: { cuerpo: { cotizacion: COT } },
      [`POST ${B}/cotizaciones/q1/enlaces`]: { estado: 201, cuerpo: { enlace: { id: "e1", token: TOKEN, ruta: `/c/${TOKEN}`, version: 1, expiraEn: "2026-12-31T03:00:00Z" } } },
    });
    const u = userEvent.setup();
    ir(`/e/${EMPRESA}/espacios/comercial/cotizaciones/q1`);
    await u.click(await screen.findByRole("button", { name: "Crear enlace" }));
    const campo = await screen.findByLabelText(/Enlace para el cliente/);
    expect((campo as HTMLInputElement).value).toBe(`${location.origin}/c/${TOKEN}`);
    expect(llamadas.some((x) => x.metodo === "POST" && x.ruta === `${B}/cotizaciones/q1/enlaces`)).toBe(true);
  });

  it("COM.R08 › registrar un cobro manda una clave de idempotencia y el monto exacto", async () => {
    const VENTA = {
      id: "v1", numero: 3, cliente: { id: "c1", nombre: "Cliente Sintético SpA" }, cotizacionId: "q1", proyectoId: null, origen: "cotizacion",
      descripcion: "Cotización N.º 12 (versión 1)", neto: clp("18000"), impuestos: clp("3420"), total: clp("21420"), costoEstimado: clp("12000"),
      fecha: "2026-12-08", vencimiento: null, estado: "vigente", estadoPago: "pendiente", cobrado: clp("0"), saldo: clp("21420"), vencida: false, version: 1,
      facturaSolicitadaEn: "2026-12-08T10:00:00Z", cobros: [], margen: { estimado: clp("6000"), real: null, motivoReal: "La venta no tiene un proyecto con costos reales imputados." },
    };
    const llamadas = sesion({
      [`GET ${B}/ventas/v1`]: { cuerpo: { venta: VENTA } },
      [`POST ${B}/ventas/v1/cobros`]: { estado: 201, cuerpo: { cobro: { id: "b1" }, venta: VENTA } },
    });
    const u = userEvent.setup();
    ir(`/e/${EMPRESA}/espacios/comercial/ventas/v1`);
    await screen.findByRole("heading", { name: "Venta N.º 3" });
    expect(screen.getByText(/Registrar la venta no registra un pago/)).toBeTruthy();
    expect(screen.getByText(/no emite documentos tributarios/)).toBeTruthy();
    await u.type(screen.getByLabelText("Monto (CLP)"), "10.000");
    await u.click(screen.getByRole("button", { name: "Registrar cobro" }));
    await u.click(await screen.findByRole("button", { name: "Registrar cobro" }));
    const posts = llamadas.filter((x) => x.metodo === "POST" && x.ruta === `${B}/ventas/v1/cobros`);
    expect(posts[0]!.cuerpo).toMatchObject({ monto: clp("10000"), medio: "Transferencia" });
    expect(posts[0]!.cabeceras["idempotency-key"]).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe("COM.R06 · página pública de la cotización", () => {
  const PUBLICA = {
    cotizacion: {
      empresa: "Ferretería Sintética", numero: 12, version: 1, estado: "emitida", emitidaEn: "2026-12-08T10:00:00Z", vigenciaHasta: "2026-12-31",
      cliente: { nombre: "Cliente Sintético SpA" }, titulo: null, terminos: null, huella: HUELLA, puedeResponder: true, respuesta: null,
      lineas: [{ descripcion: "Taladro sintético", cantidad: "2", precioUnitario: clp("9000"), neto: "18000" }],
      totales: COT.vigente.totales,
    },
    aviso: "La aceptación por este medio no equivale a una firma electrónica certificada.",
  };

  it("COM.R06 › se ve y se acepta sin cuenta; la respuesta va ligada a la versión vista", async () => {
    const llamadas = servidorFalso({
      [`GET /publico/cotizaciones/${TOKEN}`]: { cuerpo: PUBLICA },
      [`POST /publico/cotizaciones/${TOKEN}/respuesta`]: { estado: 201, cuerpo: { respuesta: { decision: "aceptada", version: 1 } } },
    });
    const u = userEvent.setup();
    ir(`/c/${TOKEN}`);
    await screen.findByRole("heading", { name: "Cotización N.º 12" });
    expect(screen.getByText("CLP 21.420")).toBeTruthy();
    expect(llamadas.some((x) => x.ruta === "/yo")).toBe(false);
    await u.click(screen.getByRole("button", { name: "Aceptar cotización" }));
    expect(screen.getByText(/no equivale a una firma electrónica certificada/)).toBeTruthy();
    await u.type(screen.getByLabelText("Tu nombre"), "Comprador Sintético");
    await u.click(screen.getByRole("button", { name: "Confirmar aceptación" }));
    const post = await vi_esperar(() => llamadas.find((x) => x.metodo === "POST"));
    expect(post.cuerpo).toEqual({ decision: "aceptada", nombre: "Comprador Sintético", huella: HUELLA });
  });

  it("SEC-04 › un enlace vencido o revocado lo explica sin revelar nada", async () => {
    servidorFalso({});
    ir(`/c/${TOKEN}`);
    expect((await screen.findByRole("alert")).textContent).toContain("Este enlace no está disponible");
  });
});

async function vi_esperar<T>(fn: () => T | undefined): Promise<T> {
  for (let i = 0; i < 50; i++) {
    const r = fn();
    if (r) return r;
    await new Promise((res) => setTimeout(res, 10));
  }
  throw new Error("no ocurrió");
}
