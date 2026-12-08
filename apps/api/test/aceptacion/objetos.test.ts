import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Persona, crearEmpresa, hayBase, nuevaApp, registrar } from "../apoyo/entorno.js";

describe.skipIf(!hayBase)("CORE-03 (parcial: vistas en 2b) · tipos de objeto y objetos sin código", () => {
  let ctx: Awaited<ReturnType<typeof nuevaApp>>;
  let p: Persona;
  let empresa: string;
  const pedir = (method: string, ruta: string, payload?: object, headers: Record<string, string> = {}) =>
    ctx.app.inject({ method: method as "GET", url: `/api/v1/empresas/${empresa}${ruta}`, headers: { cookie: p.cookie, ...headers }, ...(payload ? { payload } : {}) });

  beforeAll(async () => {
    ctx = await nuevaApp();
    p = await registrar(ctx.app);
    empresa = await crearEmpresa(ctx.app, p);
    const cliente = await pedir("POST", "/tipos", {
      clave: "cliente",
      nombre: "Cliente",
      campos: [
        { clave: "nombre", nombre: "Nombre", tipo: "texto", obligatorio: true, maxLongitud: 100 },
        { clave: "segmento", nombre: "Segmento", tipo: "opcion", opciones: ["pyme", "micro"], predeterminado: "micro" },
        { clave: "limite_credito", nombre: "Límite de crédito", tipo: "dinero", monedas: ["CLP", "USD"] },
        { clave: "desde", nombre: "Cliente desde", tipo: "fecha" },
      ],
    });
    expect(cliente.statusCode).toBe(201);
  });
  afterAll(async () => { await ctx.cerrar(); });

  it("CORE-03 › crea un tipo con campos tipados, obligatorios y predeterminados, y objetos que lo cumplen", async () => {
    const r = await pedir("POST", "/tipos/cliente/objetos", {
      atributos: { nombre: "Ferretería Sintética", limite_credito: { monto: "1500000", moneda: "CLP" }, desde: "2026-03-01" },
    });
    expect(r.statusCode).toBe(201);
    expect(r.json().objeto.atributos.segmento).toBe("micro");
    expect(r.json().objeto.version).toBe(1);
    expect(r.headers.etag).toBe('"1"');
  });

  it("rechaza datos inválidos con mensajes por campo", async () => {
    const r = await pedir("POST", "/tipos/cliente/objetos", {
      atributos: { segmento: "grande", limite_credito: { monto: "10.5", moneda: "EUR" }, desde: "2026-02-30", otro: 1 },
    });
    expect(r.statusCode).toBe(422);
    const m = r.json().error.mensaje;
    expect(m).toContain("Nombre: es obligatorio.");
    expect(m).toContain("Segmento: valor inválido.");
    expect(m).toContain("Límite de crédito: valor inválido.");
    expect(m).toContain("Campo desconocido: otro.");
  });

  it("rechaza fechas imposibles", async () => {
    const r = await pedir("POST", "/tipos/cliente/objetos", { atributos: { nombre: "X", desde: "2026-02-30" } });
    expect(r.statusCode).toBe(422);
    expect(r.json().error.mensaje).toContain("Cliente desde: fecha inválida.");
  });

  it("los montos se guardan como decimal exacto, sin pasar por float", async () => {
    const r = await pedir("POST", "/tipos/cliente/objetos", { atributos: { nombre: "Y", limite_credito: { monto: "0.1", moneda: "USD" } } });
    expect(r.json().objeto.atributos.limite_credito).toEqual({ monto: "0.1", moneda: "USD" });
    const numero = await pedir("POST", "/tipos/cliente/objetos", { atributos: { nombre: "Z", limite_credito: { monto: 0.1, moneda: "USD" } } });
    expect(numero.statusCode).toBe(422);
  });

  it("CORE-04 › concurrencia optimista: una edición con versión vieja no pisa la otra", async () => {
    const o = (await pedir("POST", "/tipos/cliente/objetos", { atributos: { nombre: "Original" } })).json().objeto;
    const sinVersion = await pedir("PATCH", `/objetos/${o.id}`, { atributos: { nombre: "A" } });
    expect(sinVersion.statusCode).toBe(428);
    const a = await pedir("PATCH", `/objetos/${o.id}`, { atributos: { nombre: "Primera edición" } }, { "if-match": '"1"' });
    expect(a.statusCode).toBe(200);
    expect(a.json().objeto.version).toBe(2);
    const b = await pedir("PATCH", `/objetos/${o.id}`, { atributos: { nombre: "Edición con versión vieja" } }, { "if-match": '"1"' });
    expect(b.statusCode).toBe(409);
    const leido = await pedir("GET", `/objetos/${o.id}`);
    expect(leido.json().objeto.atributos.nombre).toBe("Primera edición");
  });

  it("CORE-04 › el historial guarda cada versión con actor, fecha y causa", async () => {
    const o = (await pedir("POST", "/tipos/cliente/objetos", { atributos: { nombre: "Con historia" } })).json().objeto;
    await pedir("PATCH", `/objetos/${o.id}`, { atributos: { segmento: "pyme" } }, { "if-match": '"1"' });
    const h = (await pedir("GET", `/objetos/${o.id}/historial`)).json().historial;
    expect(h.map((x: { version: number; causa: string }) => [x.version, x.causa])).toEqual([[2, "actualizar"], [1, "crear"]]);
    expect(h[0].atributos.segmento).toBe("pyme");
    expect(h[1].atributos.segmento).toBe("micro");
    expect(h[0].actorId).toBe(p.id);
    expect(h[0].correlacion).toBeTruthy();
  });

  it("CORE.R07 › las referencias validan existencia y tipo, y quedan como relaciones navegables", async () => {
    const creado = await pedir("POST", "/tipos", {
      clave: "oportunidad",
      nombre: "Oportunidad",
      campos: [
        { clave: "titulo", nombre: "Título", tipo: "texto", obligatorio: true },
        { clave: "cliente", nombre: "Cliente", tipo: "referencia", destino: "cliente", obligatorio: true },
        { clave: "valor", nombre: "Valor esperado", tipo: "numero", min: "0" },
      ],
    });
    expect(creado.statusCode).toBe(201);
    const cli = (await pedir("POST", "/tipos/cliente/objetos", { atributos: { nombre: "Cliente con oportunidades" } })).json().objeto;
    const op = await pedir("POST", "/tipos/oportunidad/objetos", { atributos: { titulo: "Proyecto", cliente: cli.id, valor: "250000.50" } });
    expect(op.statusCode).toBe(201);
    const negativo = await pedir("POST", "/tipos/oportunidad/objetos", { atributos: { titulo: "X", cliente: cli.id, valor: "-1" } });
    expect(negativo.json().error.mensaje).toContain("Valor esperado: debe ser al menos 0.");
    const aOtraCosa = await pedir("POST", "/tipos/oportunidad/objetos", { atributos: { titulo: "X", cliente: op.json().objeto.id } });
    expect(aOtraCosa.statusCode).toBe(422);
    const rel = (await pedir("GET", `/objetos/${cli.id}/relaciones`)).json().relaciones;
    expect(rel).toEqual([{ campo: "oportunidad.cliente", origenId: op.json().objeto.id, destinoId: cli.id, sentido: "entrante" }]);
  });

  it("CORE.R05 › una nueva versión compatible se publica y los objetos nuevos la usan", async () => {
    const t = (await pedir("GET", "/tipos/cliente")).json().tipo;
    const r = await pedir("PUT", "/tipos/cliente", {
      campos: [...t.campos, { clave: "rubro", nombre: "Rubro", tipo: "texto", obligatorio: true, predeterminado: "Sin rubro" }],
    });
    expect(r.statusCode).toBe(200);
    expect(r.json().tipo.version).toBe(t.version + 1);
    const o = await pedir("POST", "/tipos/cliente/objetos", { atributos: { nombre: "Con rubro" } });
    expect(o.json().objeto.esquemaVersion).toBe(t.version + 1);
    expect(o.json().objeto.atributos.rubro).toBe("Sin rubro");
  });

  it("CORE.R05 › rechaza cambios que dejarían objetos inválidos", async () => {
    const t = (await pedir("GET", "/tipos/cliente")).json().tipo;
    const cambiarTipo = t.campos.map((c: { clave: string }) => (c.clave === "desde" ? { ...c, tipo: "texto" } : c));
    expect((await pedir("PUT", "/tipos/cliente", { campos: cambiarTipo })).statusCode).toBe(409);

    const obligatorioSinValor = [...t.campos, { clave: "rut", nombre: "RUT", tipo: "texto", obligatorio: true }];
    const r2 = await pedir("PUT", "/tipos/cliente", { campos: obligatorioSinValor });
    expect(r2.statusCode).toBe(409);
    expect(r2.json().error.mensaje).toMatch(/«RUT» no puede ser obligatorio/);

    const quitarOpcion = t.campos.map((c: { clave: string }) => (c.clave === "segmento" ? { ...c, opciones: ["pyme"], predeterminado: "pyme" } : c));
    const r3 = await pedir("PUT", "/tipos/cliente", { campos: quitarOpcion });
    expect(r3.statusCode).toBe(409);
    expect(r3.json().error.mensaje).toContain("micro");
  });

  it("valida la definición de campos", async () => {
    const repetido = await pedir("POST", "/tipos", { clave: "malo", nombre: "Malo", campos: [
      { clave: "a", nombre: "A", tipo: "texto" }, { clave: "a", nombre: "A2", tipo: "texto" },
    ] });
    expect(repetido.statusCode).toBe(400);
    const destinoInexistente = await pedir("POST", "/tipos", { clave: "malo2", nombre: "Malo", campos: [
      { clave: "x", nombre: "X", tipo: "referencia", destino: "no_existe" },
    ] });
    expect(destinoInexistente.statusCode).toBe(422);
    const claveInvalida = await pedir("POST", "/tipos", { clave: "Con Espacios", nombre: "Malo", campos: [] });
    expect(claveInvalida.statusCode).toBe(400);
  });

  it("PLAN.R07 › FREE no limita la cantidad de tipos ni de procesos que se diseñan", async () => {
    for (let i = 0; i < 25; i++) {
      const r = await pedir("POST", "/tipos", { clave: `tipo_${i}`, nombre: `Tipo ${i}`, campos: [] });
      expect(r.statusCode).toBe(201);
    }
  });
});
