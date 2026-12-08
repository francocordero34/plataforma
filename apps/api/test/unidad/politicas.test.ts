import { describe, expect, it } from "vitest";
import type { Membresia } from "../../src/empresas/contexto.js";
import { type Accion, type Capacidades, decidir } from "../../src/politicas/index.js";

const FREE: Capacidades = {
  plan: { clave: "free", etiqueta: "FREE", version: 1 },
  tipo: "free",
  estado: "activo",
  fechaInicio: "2026-12-08",
  fechaFin: "2027-06-08",
  entitlements: {
    editar: true, eliminar: false, "cotizacion.pdf": true, "importar.masivo": false, "exportar.general": false,
    "descargar.completa": false, "permisos.granulares": false, "reglas.avanzadas": false, "f29.presentacion": false,
  },
  parametros: { max_usuarios: 2 },
};
const admin: Membresia = { id: "a", rol: "admin" };
const operativo: Membresia = { id: "o", rol: "operativo" };
const permite = (m: Membresia, cap: Capacidades, a: Accion) => decidir(m, cap, a).permitido;

describe("PLAN-01 · restricciones FREE en el servicio de políticas", () => {
  it.each<Accion>(["eliminar", "importar.masivo", "exportar.general", "descargar.completa", "permisos.granulares", "reglas.avanzadas", "f29.presentacion"])(
    "PLAN-01 › FREE niega %s, también al administrador",
    (accion) => {
      expect(permite(admin, FREE, accion)).toBe(false);
      expect(permite(operativo, FREE, accion)).toBe(false);
    },
  );

  it("PLAN-01 › FREE permite la cotización PDF individual", () => {
    expect(permite(operativo, FREE, "cotizacion.pdf")).toBe(true);
  });

  it("PLAN-03 › en FREE ambos usuarios ven y editan; solo el admin gestiona usuarios", () => {
    for (const m of [admin, operativo]) {
      expect(permite(m, FREE, "ver")).toBe(true);
      expect(permite(m, FREE, "editar")).toBe(true);
    }
    expect(permite(admin, FREE, "miembros.gestionar")).toBe(true);
    expect(permite(operativo, FREE, "miembros.gestionar")).toBe(false);
  });

  it("deniega por defecto una capacidad que el plan no declara", () => {
    const sinDeclarar = { ...FREE, entitlements: {} };
    expect(permite(admin, sinDeclarar, "exportar.general")).toBe(false);
    expect(permite(admin, sinDeclarar, "editar")).toBe(false);
  });

  it("PLAN-02 › en modo consulta se puede ver pero no editar; el admin conserva la gestión de usuarios", () => {
    const consulta: Capacidades = { ...FREE, estado: "consulta" };
    expect(permite(operativo, consulta, "ver")).toBe(true);
    expect(permite(operativo, consulta, "editar")).toBe(false);
    expect(permite(admin, consulta, "cotizacion.pdf")).toBe(false);
    expect(permite(admin, consulta, "miembros.gestionar")).toBe(true);
  });

  it("con eliminar habilitado (plan pagado), sin permisos granulares solo elimina el admin", () => {
    const pagado: Capacidades = { ...FREE, tipo: "pagado", entitlements: { ...FREE.entitlements, eliminar: true } };
    expect(permite(admin, pagado, "eliminar")).toBe(true);
    expect(permite(operativo, pagado, "eliminar")).toBe(false);
  });
});
