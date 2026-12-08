import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Persona, URL_BASE, crearEmpresa, hayBase, nuevaApp, registrar } from "../apoyo/entorno.js";

async function comoOperacion(sql: string, params: unknown[]) {
  const c = new pg.Client({ connectionString: URL_BASE });
  await c.connect();
  try { return await c.query(sql, params); } finally { await c.end(); }
}

const clp = (monto: string) => ({ monto, moneda: "CLP" });

describe.skipIf(!hayBase)("CORE-05 · motor de resolución de valores", () => {
  let ctx: Awaited<ReturnType<typeof nuevaApp>>;
  let p: Persona;
  let empresa: string, producto: string, cliente: string, otroCliente: string;
  const pedir = (method: string, ruta: string, payload?: object, headers: Record<string, string> = {}) =>
    ctx.app.inject({ method: method as "GET", url: `/api/v1/empresas/${empresa}${ruta}`, headers: { cookie: p.cookie, ...headers }, ...(payload ? { payload } : {}) });
  const resolver = (extra: object = {}) => pedir("POST", "/resolucion", { campo: "precio", productoId: producto, clienteId: cliente, ...extra });
  const conPro = () =>
    comoOperacion(
      `INSERT INTO app.ajuste_plan (tenant_id, tipo, clave, valor, motivo, aprobado_por)
       VALUES ($1, 'entitlement', 'reglas.avanzadas', 'true', 'prueba sintética: simula plan PRO', 'operador-de-prueba')`,
      [empresa],
    );
  const sinPro = () => comoOperacion("DELETE FROM app.ajuste_plan WHERE tenant_id = $1 AND clave = 'reglas.avanzadas'", [empresa]);

  beforeAll(async () => {
    ctx = await nuevaApp();
    p = await registrar(ctx.app);
    empresa = await crearEmpresa(ctx.app, p);
    await pedir("POST", "/tipos", { clave: "producto", nombre: "Producto", campos: [{ clave: "nombre", nombre: "Nombre", tipo: "texto" }, { clave: "precio", nombre: "Precio", tipo: "dinero" }] });
    await pedir("POST", "/tipos", { clave: "cliente", nombre: "Cliente", campos: [{ clave: "nombre", nombre: "Nombre", tipo: "texto" }] });
    producto = (await pedir("POST", "/tipos/producto/objetos", { atributos: { nombre: "Producto sintético", precio: clp("100") } })).json().objeto.id;
    cliente = (await pedir("POST", "/tipos/cliente/objetos", { atributos: { nombre: "Cliente sintético" } })).json().objeto.id;
    otroCliente = (await pedir("POST", "/tipos/cliente/objetos", { atributos: { nombre: "Otro cliente" } })).json().objeto.id;
    const r = await pedir("POST", "/reglas-valor", { campo: "precio", nivel: "cliente", clienteId: cliente, productoId: producto, nombre: "Precio especial", valor: clp("90") });
    expect(r.statusCode).toBe(201);
  });
  afterAll(async () => { await ctx.cerrar(); });

  it("CORE-05 › en FREE no se puede crear una regla del panel avanzado, y el panel no se ve", async () => {
    const r = await pedir("POST", "/reglas-valor", { campo: "precio", nivel: "pro", nombre: "Campaña", valor: clp("85") });
    expect(r.statusCode).toBe(403);
  });

  it("CORE-05 › producto 100, cliente 90 y regla PRO 85: con PRO se aplica 85, en FREE 90", async () => {
    await conPro();
    const creada = await pedir("POST", "/reglas-valor", { campo: "precio", nivel: "pro", nombre: "Campaña", valor: clp("85") });
    expect(creada.statusCode).toBe(201);
    const pro = (await resolver()).json();
    expect(pro.resultado.valor).toEqual(clp("85"));
    expect(pro.resultado.origen).toMatchObject({ nivel: "pro", reglaId: creada.json().regla.id, version: 1 });
    expect(pro.instantanea.reglasAplicadas).toEqual([{ reglaId: creada.json().regla.id, version: 1, nivel: "pro" }]);

    await sinPro(); // la empresa vuelve a FREE: la regla existe, pero no aplica ni se ve
    const free = (await resolver()).json();
    expect(free.resultado.valor).toEqual(clp("90"));
    expect(free.resultado.origen).toMatchObject({ nivel: "cliente" });
    const lista = (await pedir("GET", "/reglas-valor")).json().reglas;
    expect(lista.map((x: { nivel: string }) => x.nivel)).not.toContain("pro");
    const tocar = await pedir("PATCH", `/reglas-valor/${creada.json().regla.id}`, { activa: false }, { "if-match": '"1"' });
    expect(tocar.statusCode).toBe(404);
  });

  it("CORE-05 › un valor manual de 120 o de 60 prevalece y las fichas quedan intactas", async () => {
    await conPro();
    for (const monto of ["120", "60"]) {
      const r = (await resolver({ manual: clp(monto) })).json();
      expect(r.resultado.valor).toEqual(clp(monto));
      expect(r.resultado).toMatchObject({ manual: true, origen: { nivel: "manual" } });
    }
    const ficha = (await pedir("GET", `/objetos/${producto}`)).json().objeto;
    expect(ficha).toMatchObject({ version: 1, atributos: { precio: clp("100") } });
    const reglas = (await pedir("GET", "/reglas-valor")).json().reglas;
    expect(reglas.map((x: { valor: { monto: string } }) => x.valor.monto).sort()).toEqual(["85", "90"]);
    await sinPro();
  });

  it("CORE-05 › restaurar al automático, y un cero manual no es lo mismo que la ausencia de valor", async () => {
    expect((await resolver({ manual: null })).json().resultado).toMatchObject({ manual: false, valor: clp("90") });
    expect((await resolver({ manual: clp("0") })).json().resultado).toMatchObject({ manual: true, valor: clp("0") });
    expect((await resolver({ manual: clp("") })).statusCode).toBe(400);
    expect((await resolver({ manual: clp("-5") })).statusCode).toBe(422);
  });

  it("CORE.R17 › sin regla de cliente se usa la ficha; sin ficha, la configuración general", async () => {
    const r = (await pedir("POST", "/resolucion", { campo: "precio", productoId: producto, clienteId: otroCliente })).json();
    expect(r.resultado).toMatchObject({ valor: clp("100"), origen: { nivel: "producto", objetoId: producto } });
    const sinPrecio = (await pedir("POST", "/tipos/producto/objetos", { atributos: { nombre: "Sin precio" } })).json().objeto.id;
    expect((await pedir("POST", "/resolucion", { campo: "precio", productoId: sinPrecio })).json().resultado.valor).toBeNull();
    await pedir("POST", "/reglas-valor", { campo: "precio", nivel: "general", nombre: "Precio base", valor: clp("50") });
    expect((await pedir("POST", "/resolucion", { campo: "precio", productoId: sinPrecio })).json().resultado).toMatchObject({ valor: clp("50"), origen: { nivel: "general" } });
  });

  it("CORE.R18 › un conflicto ambiguo se rechaza antes de publicar; la prioridad explícita lo resuelve", async () => {
    const dup = await pedir("POST", "/reglas-valor", { campo: "precio", nivel: "cliente", clienteId: cliente, nombre: "Otra", valor: clp("95") });
    expect(dup.statusCode).toBe(409);
    expect(dup.json().error.codigo).toBe("conflicto_ambiguo");
    const conPrioridad = await pedir("POST", "/reglas-valor", { campo: "precio", nivel: "cliente", clienteId: cliente, prioridad: 5, nombre: "Prioritaria", valor: clp("88") });
    expect(conPrioridad.statusCode).toBe(201);
    expect((await resolver()).json().resultado).toMatchObject({ valor: clp("88") });
    const off = await pedir("PATCH", `/reglas-valor/${conPrioridad.json().regla.id}`, { activa: false }, { "if-match": '"1"' });
    expect(off.json().regla).toMatchObject({ activa: false, version: 2 });
    expect((await resolver()).json().resultado.valor).toEqual(clp("90"));
  });

  it("una regla en otra moneda no se mezcla sin conversión", async () => {
    const r = (await resolver({ moneda: "USD" })).json();
    expect(r.resultado.valor).toBeNull();
    expect(r.resultado.descartados.every((d: { motivo: string }) => d.motivo.includes("conversión"))).toBe(true);
  });
});
