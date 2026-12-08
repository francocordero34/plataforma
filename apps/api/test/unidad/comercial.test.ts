import { describe, expect, it } from "vitest";
import { calcular } from "../../src/comercial/calculo.js";
import { formatoMonto, htmlCotizacion, type DocumentoCotizacion } from "../../src/comercial/pdf.js";

const clp = (monto: string) => ({ monto, moneda: "CLP" });
const iva = { id: "i1", nombre: "Impuesto de prueba", tasa: "19" };

describe("COM.R04 · totales deterministas (unidad)", () => {
  it("COM.R04 › cantidades, descuentos por porcentaje y monto, impuesto sobre la suma de netos", () => {
    const r = calcular([
      { cantidad: "3", precioUnitario: clp("1000"), descuento: { tipo: "porcentaje", valor: "10" }, impuesto: iva, costoUnitario: clp("600") },
      { cantidad: "1.5", precioUnitario: clp("333"), impuesto: iva, costoUnitario: clp("100") },
      { cantidad: "1", precioUnitario: clp("5000"), descuento: { tipo: "monto", valor: "500" }, costoUnitario: clp("0") },
    ], "CLP", "mitad_arriba");
    // 3×1000 −10 % = 2700 · 1,5×333 = 499,5 → 500 · 5000 − 500 = 4500
    expect(r.detalle.map((d) => d.neto)).toEqual(["2700", "500", "4500"]);
    expect(r.totales.neto).toBe("7700");
    expect(r.totales.descuentos).toBe("800");
    // Impuesto una vez sobre 2700 + 500 = 3200 → 608
    expect(r.totales.impuestos).toEqual([{ id: "i1", nombre: "Impuesto de prueba", tasa: "19", base: "3200", monto: "608" }]);
    expect(r.totales.total).toBe("8308");
    expect(r.costos).toEqual({ costoEstimado: "1950", margenEstimado: "5750", lineasSinCosto: 0 });
  });

  it("COM.R04 › mismo cálculo, mismo resultado; el modo de redondeo de la empresa se respeta", () => {
    const l = [{ cantidad: "1", precioUnitario: { monto: "10.005", moneda: "USD" } }];
    expect(calcular(l, "USD", "mitad_arriba").totales.total).toBe("10.01");
    expect(calcular(l, "USD", "mitad_par").totales.total).toBe("10");
    expect(calcular(l, "USD", "truncar").totales.total).toBe("10");
    expect(calcular(l, "USD", "mitad_arriba")).toEqual(calcular(l, "USD", "mitad_arriba"));
  });

  it("COM.R04 › sin costo conocido no se inventa un margen; no se mezclan monedas; el descuento no supera la línea", () => {
    expect(calcular([{ cantidad: "1", precioUnitario: clp("10") }], "CLP", "mitad_arriba").costos).toEqual({ costoEstimado: null, margenEstimado: null, lineasSinCosto: 1 });
    expect(() => calcular([{ cantidad: "1", precioUnitario: { monto: "1", moneda: "USD" } }], "CLP", "mitad_arriba")).toThrow(/USD/);
    expect(() => calcular([{ cantidad: "1", precioUnitario: clp("10"), descuento: { tipo: "monto", valor: "11" } }], "CLP", "mitad_arriba")).toThrow(/descuento/);
  });
});

const doc = (extra: Partial<DocumentoCotizacion> = {}): DocumentoCotizacion => ({
  empresa: "Empresa sintética", numero: 7, version: 2, emitidaEn: "2026-12-08T12:00:00Z", vigenciaHasta: "2026-12-31",
  cliente: { nombre: "Cliente <b>sintético</b>" }, lineas: [{ descripcion: "<script>alert(1)</script>", cantidad: "2", precioUnitario: clp("1500"), neto: "3000" }],
  totales: { moneda: "CLP", neto: "3000", descuentos: "0", impuestos: [], total: "3000" }, terminos: null, plantilla: {}, estado: "emitida", huella: "a".repeat(64),
  ...extra,
});

describe("COM.R05 · plantilla del PDF (unidad)", () => {
  it("COM.R05 › escapa todo el contenido del usuario (sin HTML ni scripts inyectados)", () => {
    const h = htmlCotizacion(doc(), undefined);
    expect(h).not.toContain("<script>");
    expect(h).toContain("&lt;script&gt;");
    expect(h).toContain("Cliente &lt;b&gt;sintético&lt;/b&gt;");
  });

  it("COM.R05 › «Creado con [nombre]» solo cuando hay marca configurada (DP-01 pendiente)", () => {
    expect(htmlCotizacion(doc(), undefined)).not.toContain("Creado con");
    expect(htmlCotizacion(doc(), "MarcaDePrueba")).toContain("Creado con MarcaDePrueba");
  });

  it("COM.R05 › un borrador o una versión reemplazada lo dicen en el documento", () => {
    expect(htmlCotizacion(doc({ estado: "borrador" }), undefined)).toContain("BORRADOR");
    expect(htmlCotizacion(doc({ estado: "reemplazada" }), undefined)).toContain("REEMPLAZADA");
    expect(htmlCotizacion(doc(), undefined)).not.toContain("class=\"aviso\"");
  });

  it("COM.R05 › montos con formato chileno según los decimales de la moneda", () => {
    expect(formatoMonto("1234567", "CLP")).toBe("CLP 1.234.567");
    expect(formatoMonto("1234.5", "USD")).toBe("USD 1.234,50");
  });
});

describe("COM.R05 · configuración de la marca", () => {
  it("COM.R05 › una MARCA_NOMBRE vacía equivale a no tener marca", async () => {
    const { cargarConfig } = await import("../../src/config.js");
    expect(cargarConfig({ MARCA_NOMBRE: "" }).MARCA_NOMBRE).toBeUndefined();
    expect(cargarConfig({ MARCA_NOMBRE: " Marca " }).MARCA_NOMBRE).toBe("Marca");
    expect(cargarConfig({ PDF_NAVEGADOR_RUTA: "" }).PDF_NAVEGADOR_RUTA).toBeUndefined();
  });
});
