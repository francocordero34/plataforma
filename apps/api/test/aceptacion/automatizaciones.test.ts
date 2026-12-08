import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PROFUNDIDAD_MAXIMA, procesarOutbox } from "../../src/plataforma/eventos.js";
import { type Persona, URL_BASE, crearEmpresa, hayBase, nuevaApp, registrar } from "../apoyo/entorno.js";

async function comoOperacion(sql: string, params: unknown[]) {
  const c = new pg.Client({ connectionString: URL_BASE });
  await c.connect();
  try { return await c.query(sql, params); } finally { await c.end(); }
}

describe.skipIf(!hayBase)("CORE.R12 / CORE.R13 · automatizaciones simples", () => {
  let ctx: Awaited<ReturnType<typeof nuevaApp>>;
  let p: Persona;
  let empresa: string;
  const pedir = (method: string, ruta: string, payload?: object, headers: Record<string, string> = {}) =>
    ctx.app.inject({ method: method as "GET", url: `/api/v1/empresas/${empresa}${ruta}`, headers: { cookie: p.cookie, ...headers }, ...(payload ? { payload } : {}) });
  const crearTarea = async (atributos: object) => (await pedir("POST", "/tipos/tarea/objetos", { atributos })).json().objeto;
  const leer = async (id: string) => (await pedir("GET", `/objetos/${id}`)).json().objeto;
  const ejecuciones = async (id: string) => (await pedir("GET", `/automatizaciones/${id}/ejecuciones`)).json().ejecuciones;
  /** Entrega eventos hasta que no quede ninguno (con tope, para que un ciclo no cuelgue la prueba). */
  const drenar = async () => {
    for (let i = 0; i < 30; i++) if ((await procesarOutbox(ctx.pool, 500, empresa)).procesados === 0) return i;
    throw new Error("El outbox no se vació");
  };
  const urgenteSiAlta = {
    disparador: { evento: "objeto.creado", tipo: "tarea" },
    condiciones: [{ campo: "prioridad", operador: "igual", valor: "alta" }],
    acciones: [{ tipo: "asignar_campo", campo: "urgente", valor: true }],
  };

  beforeAll(async () => {
    ctx = await nuevaApp();
    p = await registrar(ctx.app);
    empresa = await crearEmpresa(ctx.app, p);
    await pedir("POST", "/tipos", {
      clave: "tarea", nombre: "Tarea",
      campos: [
        { clave: "titulo", nombre: "Título", tipo: "texto" },
        { clave: "prioridad", nombre: "Prioridad", tipo: "opcion", opciones: ["baja", "alta"] },
        { clave: "urgente", nombre: "Urgente", tipo: "booleano" },
        { clave: "a", nombre: "A", tipo: "texto" },
        { clave: "b", nombre: "B", tipo: "texto" },
      ],
    });
    await drenar();
  });
  afterAll(async () => { await ctx.cerrar(); });

  it("CORE.R13 › una automatización nueva no se aplica a eventos anteriores a su publicación", async () => {
    const vieja = await crearTarea({ titulo: "Anterior", prioridad: "alta" });
    const a = await pedir("POST", "/automatizaciones", { nombre: "Marcar urgentes", definicion: urgenteSiAlta });
    expect(a.statusCode).toBe(201);
    await drenar();
    const v = await leer(vieja.id);
    expect(v.version).toBe(1);
    expect(v.atributos.urgente ?? null).toBeNull();
  });

  it("CORE.R12 › disparador, condición y acción: marca urgente una tarea de prioridad alta", async () => {
    const auto = (await pedir("GET", "/automatizaciones")).json().automatizaciones.find((x: { nombre: string }) => x.nombre === "Marcar urgentes");
    const alta = await crearTarea({ titulo: "Alta", prioridad: "alta" });
    const baja = await crearTarea({ titulo: "Baja", prioridad: "baja" });
    await drenar();
    expect(await leer(alta.id)).toMatchObject({ version: 2, atributos: { urgente: true } });
    expect(await leer(baja.id)).toMatchObject({ version: 1 });
    const ej = await ejecuciones(auto.id);
    expect(ej.find((e: { objetoId: string }) => e.objetoId === alta.id)).toMatchObject({ resultado: "aplicada", version: 1 });
    expect(ej.find((e: { objetoId: string }) => e.objetoId === baja.id)).toMatchObject({ resultado: "no_cumple" });
  });

  it("CORE.R12 › vista previa: muestra el cambio sin guardarlo", async () => {
    const t = await crearTarea({ titulo: "Para simular", prioridad: "alta" });
    const s = (await pedir("POST", "/automatizaciones/simular", { definicion: urgenteSiAlta, objetoId: t.id })).json();
    expect(s).toMatchObject({ simulacion: true, coincide: true, cambios: { urgente: { antes: null, despues: true } }, errores: [] });
    expect((await leer(t.id)).version).toBe(1);
    await drenar();
  });

  it("CORE.R12 › se rechaza una acción que cambia el campo que la dispara, y campos inexistentes", async () => {
    const ciclo = await pedir("POST", "/automatizaciones", {
      nombre: "Ciclo",
      definicion: { disparador: { evento: "objeto.actualizado", tipo: "tarea", campos: ["a"] }, acciones: [{ tipo: "asignar_campo", campo: "a", valor: "x" }] },
    });
    expect(ciclo.statusCode).toBe(422);
    const raro = await pedir("POST", "/automatizaciones", {
      nombre: "Raro", definicion: { disparador: { evento: "objeto.creado", tipo: "tarea" }, acciones: [{ tipo: "asignar_campo", campo: "no_existe", valor: 1 }] },
    });
    expect(raro.statusCode).toBe(422);
    const codigo = await pedir("POST", "/automatizaciones", {
      nombre: "Código", definicion: { disparador: { evento: "objeto.creado", tipo: "tarea" }, acciones: [{ tipo: "ejecutar_js", codigo: "process.exit()" }] },
    });
    expect(codigo.statusCode).toBe(400);
  });

  it("CORE.R12 › dos automatizaciones que se alimentan entre sí se detienen solas", async () => {
    await pedir("POST", "/automatizaciones", {
      nombre: "A→B", definicion: { disparador: { evento: "objeto.actualizado", tipo: "tarea", campos: ["a"] }, acciones: [{ tipo: "asignar_campo", campo: "b", valor: "1" }] },
    });
    await pedir("POST", "/automatizaciones", {
      nombre: "B→A", definicion: { disparador: { evento: "objeto.actualizado", tipo: "tarea", campos: ["b"] }, acciones: [{ tipo: "asignar_campo", campo: "a", valor: "2" }] },
    });
    const t = await crearTarea({ titulo: "Ping", prioridad: "baja" });
    await pedir("PATCH", `/objetos/${t.id}`, { atributos: { a: "0" } }, { "if-match": '"1"' });
    expect(await drenar()).toBeLessThan(10);
    expect((await leer(t.id)).atributos).toMatchObject({ a: "2", b: "1" });
  });

  it("CORE.R12 › una cadena demasiado profunda se corta y queda registrada como error", async () => {
    const auto = (await pedir("GET", "/automatizaciones")).json().automatizaciones.find((x: { nombre: string }) => x.nombre === "Marcar urgentes");
    const t = await crearTarea({ titulo: "Profunda", prioridad: "baja" });
    await drenar();
    await pedir("PATCH", `/objetos/${t.id}`, { atributos: { prioridad: "alta" } }, { "if-match": '"1"' });
    await drenar();
    // Simula un evento que llega ya al límite de profundidad (como el de una cadena larga).
    await comoOperacion(
      `INSERT INTO app.outbox (tenant_id, tipo, agregado_id, payload, profundidad) VALUES ($1, 'objeto.creado', $2, $3, $4)`,
      [empresa, t.id, JSON.stringify({ tipo: "tarea", version: 2, campos: [] }), PROFUNDIDAD_MAXIMA],
    );
    const r = await procesarOutbox(ctx.pool, 500, empresa);
    expect(r.fallidos).toBe(0);
    const ej = (await ejecuciones(auto.id)).find((e: { objetoId: string }) => e.objetoId === t.id);
    expect(ej).toMatchObject({ resultado: "error" });
    expect(ej.detalle).toMatch(/posible ciclo/);
    expect((await leer(t.id)).atributos.urgente ?? null).toBeNull();
  });

  it("CORE.R12 › un fallo en la acción se registra sin bloquear el resto, y la vista previa lo anticipa", async () => {
    const mala = { disparador: { evento: "objeto.creado", tipo: "tarea" }, acciones: [{ tipo: "asignar_campo", campo: "prioridad", valor: "media" }] };
    const t0 = await crearTarea({ titulo: "Previa" });
    const s = (await pedir("POST", "/automatizaciones/simular", { definicion: mala, objetoId: t0.id })).json();
    expect(s.errores.length).toBe(1);
    await drenar();
    const a = (await pedir("POST", "/automatizaciones", { nombre: "Mala", definicion: mala })).json().automatizacion;
    const t = await crearTarea({ titulo: "Con falla", prioridad: "alta" });
    const r = await procesarOutbox(ctx.pool, 500, empresa);
    expect(r.fallidos).toBe(0);
    expect((await ejecuciones(a.id))[0]).toMatchObject({ resultado: "error" });
    // La otra automatización sí actuó sobre el mismo evento.
    expect((await leer(t.id)).atributos).toMatchObject({ prioridad: "alta", urgente: true });
    // Desactivar crea una versión nueva y deja de actuar.
    const off = await pedir("PATCH", `/automatizaciones/${a.id}`, { activa: false }, { "if-match": '"1"' });
    expect(off.json().automatizacion).toMatchObject({ version: 2, activa: false });
    await crearTarea({ titulo: "Después" });
    await drenar();
    expect(await ejecuciones(a.id)).toHaveLength(1);
  });

  it("CORE.R12 › la cuota del plan se respeta cuando está definida", async () => {
    await comoOperacion(
      `INSERT INTO app.ajuste_plan (tenant_id, tipo, clave, valor, motivo, aprobado_por)
       VALUES ($1, 'parametro', 'ejecuciones_automatizadas', '0', 'prueba sintética', 'operador-de-prueba')`,
      [empresa],
    );
    const t = await crearTarea({ titulo: "Sin cuota", prioridad: "alta" });
    await drenar();
    expect((await leer(t.id)).atributos.urgente ?? null).toBeNull();
    const auto = (await pedir("GET", "/automatizaciones")).json().automatizaciones.find((x: { nombre: string }) => x.nombre === "Marcar urgentes");
    expect((await ejecuciones(auto.id)).find((e: { objetoId: string }) => e.objetoId === t.id)).toMatchObject({ resultado: "omitida" });
    await comoOperacion("DELETE FROM app.ajuste_plan WHERE tenant_id = $1 AND clave = 'ejecuciones_automatizadas'", [empresa]);
  });
});
