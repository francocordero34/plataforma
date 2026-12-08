import { describe, expect, it } from "vitest";
import { type Candidato, resolver, solapan } from "../../src/resolucion/motor.js";

const clp = (monto: string) => ({ monto, moneda: "CLP" });
const base: Candidato[] = [
  { nivel: "general", valor: clp("70"), prioridad: 0, reglaId: "g" },
  { nivel: "producto", valor: clp("100"), prioridad: 0, objetoId: "p" },
  { nivel: "cliente", valor: clp("90"), prioridad: 0, reglaId: "c" },
  { nivel: "pro", valor: clp("85"), prioridad: 0, reglaId: "r" },
];

describe("CORE-05 · motor de resolución (unidad)", () => {
  it("CORE-05 › PRO 85, FREE 90, manual 120 y 60 prevalecen", () => {
    expect(resolver(base, { moneda: "CLP", reglasAvanzadas: true }).valor).toEqual(clp("85"));
    expect(resolver(base, { moneda: "CLP", reglasAvanzadas: false }).valor).toEqual(clp("90"));
    for (const m of ["120", "60"]) {
      const r = resolver([...base, { nivel: "manual", valor: clp(m), prioridad: 0 }], { moneda: "CLP", reglasAvanzadas: true });
      expect(r).toMatchObject({ valor: clp(m), manual: true });
    }
  });

  it("CORE.R18 › dentro de un nivel gana la prioridad mayor y se explica lo descartado", () => {
    const r = resolver([...base, { nivel: "cliente", valor: clp("80"), prioridad: 2, reglaId: "c2" }], { moneda: "CLP", reglasAvanzadas: false });
    expect(r.origen).toMatchObject({ reglaId: "c2" });
    expect(r.descartados.find((d) => d.reglaId === "r")?.motivo).toMatch(/reglas avanzadas/);
  });

  it("los montos decimales se conservan exactos", () => {
    expect(resolver([{ nivel: "producto", valor: clp("0.100000"), prioridad: 0 }], { moneda: "CLP", reglasAvanzadas: false }).valor).toEqual(clp("0.1"));
  });

  it("solapamiento de condiciones", () => {
    expect(solapan({ clienteId: "a", productoId: null }, { clienteId: "a", productoId: "x" })).toBe(true);
    expect(solapan({ clienteId: "a", productoId: "x" }, { clienteId: "a", productoId: "y" })).toBe(false);
    expect(solapan({ clienteId: null, productoId: null }, { clienteId: "b", productoId: null })).toBe(true);
  });
});
