import { readSheet } from "read-excel-file/node";
import { describe, expect, it } from "vitest";
import { aplicarEscenario, clavePeriodo, desviacion, explicarEscenario, periodos, proyectar } from "../../src/finanzas/calculo.js";
import { construirLineas, huellas, normalizarFecha, normalizarMonto, parsearCsv, puntuar, sugerirMapeo } from "../../src/finanzas/importar.js";
import { escribirXlsx } from "../../src/finanzas/xlsx.js";

describe("FIN.R02 › períodos", () => {
  it("claves y recortes de día a año (semana ISO desde el lunes)", () => {
    expect(clavePeriodo("2026-11-04", "semana")).toBe("2026-11-02");
    expect(clavePeriodo("2026-11-04", "trimestre")).toBe("2026-T4");
    expect(clavePeriodo("2026-02-28", "mes")).toBe("2026-02");
    expect(clavePeriodo("2026-02-28", "anio")).toBe("2026");
    expect(periodos("2026-01-15", "2026-03-10", "mes")).toEqual([
      { clave: "2026-01", desde: "2026-01-15", hasta: "2026-01-31" },
      { clave: "2026-02", desde: "2026-02-01", hasta: "2026-02-28" },
      { clave: "2026-03", desde: "2026-03-01", hasta: "2026-03-10" },
    ]);
    expect(periodos("2026-01-01", "2026-12-31", "trimestre").map((p) => p.clave)).toEqual(["2026-T1", "2026-T2", "2026-T3", "2026-T4"]);
    expect(() => periodos("2020-01-01", "2026-01-01", "dia")).toThrow(/períodos/);
  });
});

describe("FIN.R03 › desviación", () => {
  it("monto y porcentaje; con base cero no hay porcentaje", () => {
    expect(desviacion("40", "80")).toEqual({ monto: "-40", porcentaje: "-50" });
    expect(desviacion("7", "0")).toEqual({ monto: "7", porcentaje: null });
    expect(desviacion("0", "0")).toEqual({ monto: "0", porcentaje: null });
    expect(desviacion("1", "3")).toEqual({ monto: "-2", porcentaje: "-66.67" });
  });
});

describe("FIN.R05 › escenarios deterministas", () => {
  const partidas = [
    { fecha: "2026-12-20", sentido: "ingreso" as const, monto: "100", tipo: "cobro_pendiente" as const },
    { fecha: "2026-12-10", sentido: "egreso" as const, monto: "40", tipo: "pago_pendiente" as const },
    { fecha: "2027-01-01", sentido: "ingreso" as const, monto: "200", tipo: "presupuesto" as const },
    { fecha: "2027-01-01", sentido: "egreso" as const, monto: "50", tipo: "presupuesto" as const },
  ];
  it("aplica variables y proyecta por mes con saldo acumulado", () => {
    const v = { ingresosPct: "-10", gastosPct: "10", retrasoCobrosDias: 15, retrasoPagosDias: 0, tasaCobroPct: "50" };
    const aj = aplicarEscenario(partidas, v, "CLP", "mitad_arriba");
    expect(aj.map((p) => [p.fecha, p.monto])).toEqual([["2027-01-04", "50"], ["2026-12-10", "40"], ["2027-01-01", "180"], ["2027-01-01", "55"]]);
    const base = proyectar("1000", partidas, "2026-12-01", 2);
    expect(base.meses).toEqual([
      { clave: "2026-12", ingresos: "100", egresos: "40", neto: "60", saldoFinal: "1060" },
      { clave: "2027-01", ingresos: "200", egresos: "50", neto: "150", saldoFinal: "1210" },
    ]);
    const esc = proyectar("1000", aj, "2026-12-01", 2);
    expect(esc.saldoFinal).toBe("1135");
    expect(explicarEscenario("Prueba", v, base, esc, "CLP")).toMatch(/−10 %.*\+10 %.*50 %.*15 días.*CLP 75 menos que/);
    // Mismas entradas, mismo resultado.
    expect(proyectar("1000", aplicarEscenario(partidas, v, "CLP", "mitad_arriba"), "2026-12-01", 2)).toEqual(esc);
  });
  it("lo que queda fuera del horizonte se informa, y el riesgo de saldo negativo se explica", () => {
    const r = proyectar("10", partidas, "2026-12-01", 1);
    expect(r.fueraDeHorizonte).toBe("150");
    const neg = proyectar("0", [{ fecha: "2026-12-02", sentido: "egreso", monto: "5", tipo: "pago_pendiente" }], "2026-12-01", 1);
    expect(explicarEscenario("X", { ingresosPct: "0", gastosPct: "0", retrasoCobrosDias: 0, retrasoPagosDias: 0, tasaCobroPct: "100" }, neg, neg, "CLP")).toMatch(/Riesgo de liquidez.*2026-12/);
  });
});

describe("FIN.R06 › lectura de extractos", () => {
  it("CSV con punto y coma, comillas y BOM", () => {
    expect(parsearCsv('﻿Fecha;Glosa;Monto\n01-11-2026;"Pago ""A"";B";-1.000\n\n')).toEqual([["Fecha", "Glosa", "Monto"], ["01-11-2026", 'Pago "A";B', "-1.000"]]);
    expect(parsearCsv("a,b\r\n1,2")).toEqual([["a", "b"], ["1", "2"]]);
  });
  it("fechas y montos chilenos", () => {
    expect(normalizarFecha("5/11/26", "dd-mm-aaaa")).toBe("2026-11-05");
    expect(normalizarFecha("2026-11-05", "dd-mm-aaaa")).toBe("2026-11-05");
    expect(normalizarFecha("11-05-2026", "mm-dd-aaaa")).toBe("2026-11-05");
    expect(normalizarFecha("31-02-2026", "dd-mm-aaaa")).toBeNull();
    expect(normalizarMonto("$ 1.234.567", ",")).toBe("1234567");
    expect(normalizarMonto("1.500", ",")).toBe("1500");
    expect(normalizarMonto("1.234,5", ",")).toBe("1234.5");
    expect(normalizarMonto("12.5", ",")).toBe("12.5");
    expect(normalizarMonto("(2.000)", ",")).toBe("-2000");
    expect(normalizarMonto("1,234.50", ".")).toBe("1234.5");
    expect(normalizarMonto("abc", ",")).toBeNull();
  });
  it("mapeo sugerido, cargos/abonos y filas de saldo omitidas", () => {
    const filas = parsearCsv("Fecha;Descripción;Cargo;Abono\n01-11-2026;Pago;1.000;\n02-11-2026;Depósito;;500\nSaldo;;;\n");
    const m = sugerirMapeo(filas[0]!);
    expect(m).toMatchObject({ fecha: 0, descripcion: 1, cargo: 2, abono: 3 });
    const r = construirLineas(filas, { fecha: 0, descripcion: 1, cargo: 2, abono: 3 }, { formatoFecha: "dd-mm-aaaa", separadorDecimal: ",", filaEncabezado: true });
    expect(r.errores).toEqual([]);
    expect(r.lineas.map((l) => l.monto)).toEqual(["-1000", "500"]);
  });
  it("FIN.R07 › huella estable que distingue ocurrencias idénticas", () => {
    const l = { fila: 2, fecha: "2026-11-18", monto: "-1500", descripcion: "Comisión", referencia: null, contraparte: null };
    const a = huellas("cuenta", [l, { ...l, fila: 3 }]);
    expect(a[0]).not.toBe(a[1]);
    expect(huellas("cuenta", [l, { ...l, fila: 9 }])).toEqual(a);
    expect(huellas("otra", [l])[0]).not.toBe(a[0]);
  });
  it("FIN.R07 › puntaje de coincidencia", () => {
    const mov = { id: "m", fecha: "2026-11-05", monto: "40", pendiente: "40", referencia: "OP-555", descripcion: "Cobro venta", cliente: "Cliente SpA" };
    expect(puntuar({ fecha: "2026-11-05", pendiente: "40", referencia: "OP-555", descripcion: "x", contraparte: "Cliente SpA" }, mov).puntaje).toBe(100);
    expect(puntuar({ fecha: "2026-11-12", pendiente: "40", referencia: null, descripcion: "x", contraparte: null }, mov)).toEqual({ puntaje: 55, motivos: ["monto exacto", "7 días de diferencia"] });
    expect(puntuar({ fecha: "2026-12-30", pendiente: "41", referencia: null, descripcion: "x", contraparte: null }, mov).puntaje).toBe(0);
  });
});

describe("FIN.R09 › Excel exportado", () => {
  it("se lee de vuelta; el texto nunca es fórmula y los caracteres especiales se conservan", async () => {
    const x = escribirXlsx([
      { nombre: "Datos", filas: [["Texto", "Monto"], ["=HYPERLINK(\"http://x\")", { numero: "1234.56" }], ["Ñandú & <ok> \u0001", 7]] },
      { nombre: "Filtros", filas: [["Parámetro", "Valor"], ["Desde", "2026-11-01"]] },
    ]);
    const datos = await readSheet(Buffer.from(x), 1, { parseNumber: (s: string) => s });
    expect(datos).toEqual([["Texto", "Monto"], ["=HYPERLINK(\"http://x\")", "1234.56"], ["Ñandú & <ok>", "7"]]);
    expect(await readSheet(Buffer.from(x), "Filtros")).toEqual([["Parámetro", "Valor"], ["Desde", "2026-11-01"]]);
  });
});
