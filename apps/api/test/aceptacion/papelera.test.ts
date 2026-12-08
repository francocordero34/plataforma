import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Persona, URL_BASE, crearEmpresa, hayBase, nuevaApp, registrar } from "../apoyo/entorno.js";

async function comoOperacion(sql: string, params: unknown[]) {
  const c = new pg.Client({ connectionString: URL_BASE });
  await c.connect();
  try { return await c.query(sql, params); } finally { await c.end(); }
}

describe.skipIf(!hayBase)("CORE.R15 / PLAN.R06 · papelera recuperable", () => {
  let ctx: Awaited<ReturnType<typeof nuevaApp>>;
  let p: Persona;
  let empresa: string;
  const pedir = (method: string, ruta: string, payload?: object, headers: Record<string, string> = {}) =>
    ctx.app.inject({ method: method as "GET", url: `/api/v1/empresas/${empresa}${ruta}`, headers: { cookie: p.cookie, ...headers }, ...(payload ? { payload } : {}) });
  const crear = async (clave: string, atributos: object) => (await pedir("POST", `/tipos/${clave}/objetos`, { atributos })).json().objeto;
  const aPapelera = (id: string, version = 1) => pedir("POST", `/objetos/${id}/papelera`, undefined, { "if-match": `"${version}"` });

  beforeAll(async () => {
    ctx = await nuevaApp();
    p = await registrar(ctx.app);
    empresa = await crearEmpresa(ctx.app, p);
    await pedir("POST", "/tipos", { clave: "cliente", nombre: "Cliente", campos: [{ clave: "nombre", nombre: "Nombre", tipo: "texto" }] });
    await pedir("POST", "/tipos", {
      clave: "venta", nombre: "Venta",
      campos: [{ clave: "detalle", nombre: "Detalle", tipo: "texto" }, { clave: "cliente", nombre: "Cliente", tipo: "referencia", destino: "cliente" }],
    });
  });
  afterAll(async () => { await ctx.cerrar(); });

  it("PLAN.R06 › en FREE no se puede eliminar, ni siquiera a la papelera", async () => {
    const o = await crear("cliente", { nombre: "Cliente FREE" });
    const r = await aPapelera(o.id);
    expect(r.statusCode).toBe(403);
    expect((await pedir("GET", `/objetos/${o.id}`)).statusCode).toBe(200);
  });

  describe("con el permiso de eliminar (plan que lo incluye)", () => {
    beforeAll(async () => {
      await comoOperacion(
        `INSERT INTO app.ajuste_plan (tenant_id, tipo, clave, valor, motivo, aprobado_por)
         VALUES ($1, 'entitlement', 'eliminar', 'true', 'prueba sintética: simula plan pagado', 'operador-de-prueba')`,
        [empresa],
      );
    });

    it("CORE.R15 › enviar a la papelera oculta el registro y restaurarlo lo devuelve intacto", async () => {
      const o = await crear("cliente", { nombre: "Recuperable" });
      const r = await aPapelera(o.id);
      expect(r.statusCode).toBe(200);
      expect((await pedir("GET", `/objetos/${o.id}`)).statusCode).toBe(404);
      expect((await pedir("GET", "/tipos/cliente/objetos")).json().objetos.map((x: { id: string }) => x.id)).not.toContain(o.id);
      const papelera = (await pedir("GET", "/papelera")).json().objetos;
      expect(papelera.find((x: { id: string }) => x.id === o.id)).toMatchObject({ eliminadoPor: p.id });

      const back = await pedir("POST", `/objetos/${o.id}/restaurar`);
      expect(back.statusCode).toBe(200);
      expect(back.json().objeto).toMatchObject({ version: 3, atributos: { nombre: "Recuperable" } });
      expect((await pedir("GET", "/papelera")).json().objetos.map((x: { id: string }) => x.id)).not.toContain(o.id);
      const historial = (await pedir("GET", `/objetos/${o.id}/historial`)).json().historial.map((h: { causa: string }) => h.causa);
      expect(historial).toEqual(["restaurar", "eliminar", "crear"]);
    });

    it("CORE.R07 › no se puede enviar a la papelera algo que otro registro activo usa", async () => {
      const cliente = await crear("cliente", { nombre: "Con ventas" });
      const venta = await crear("venta", { detalle: "Venta sintética", cliente: cliente.id });
      const bloqueado = await aPapelera(cliente.id);
      expect(bloqueado.statusCode).toBe(409);
      expect(bloqueado.json().error).toMatchObject({ codigo: "tiene_referencias" });
      expect(bloqueado.json().error.mensaje).toContain("1 registro(s)");

      // Primero la venta, luego el cliente.
      expect((await aPapelera(venta.id)).statusCode).toBe(200);
      expect((await aPapelera(cliente.id)).statusCode).toBe(200);
      // Restaurar la venta mientras su cliente sigue en la papelera rompería la referencia.
      const r = await pedir("POST", `/objetos/${venta.id}/restaurar`);
      expect(r.statusCode).toBe(409);
      expect(r.json().error.codigo).toBe("referencias_en_papelera");
      expect((await pedir("POST", `/objetos/${cliente.id}/restaurar`)).statusCode).toBe(200);
      expect((await pedir("POST", `/objetos/${venta.id}/restaurar`)).statusCode).toBe(200);
      // Un registro nuevo no puede apuntar a algo en la papelera.
      await aPapelera(venta.id, 3);
      await aPapelera(cliente.id, 3);
      expect((await pedir("POST", "/tipos/venta/objetos", { atributos: { cliente: cliente.id } })).statusCode).toBe(422);
    });

    it("una versión vieja no envía a la papelera, y solo el administrador puede hacerlo", async () => {
      const o = await crear("cliente", { nombre: "Versionado" });
      await pedir("PATCH", `/objetos/${o.id}`, { atributos: { nombre: "Cambiado" } }, { "if-match": '"1"' });
      expect((await aPapelera(o.id, 1)).statusCode).toBe(409);
      const otro = await registrar(ctx.app, "op");
      await pedir("POST", "/miembros", { email: otro.email });
      const r = await ctx.app.inject({ method: "POST", url: `/api/v1/empresas/${empresa}/objetos/${o.id}/papelera`, headers: { cookie: otro.cookie, "if-match": '"2"' } });
      expect(r.statusCode).toBe(403);
    });

    it("CORE.R15 › no existe eliminación definitiva mientras no haya política autorizada", async () => {
      const o = await crear("cliente", { nombre: "Permanente" });
      await aPapelera(o.id);
      const r = await pedir("DELETE", `/objetos/${o.id}`);
      expect(r.statusCode).toBe(404);
      expect((await pedir("POST", `/objetos/${o.id}/restaurar`)).statusCode).toBe(200);
    });
  });
});
