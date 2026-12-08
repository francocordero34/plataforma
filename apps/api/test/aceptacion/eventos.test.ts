import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { enTransaccion } from "../../src/plataforma/db.js";
import { type Evento, PROFUNDIDAD_MAXIMA, procesarOutbox, publicarEvento, registrarConsumidor } from "../../src/plataforma/eventos.js";
import { type Persona, URL_BASE, crearEmpresa, hayBase, nuevaApp, registrar } from "../apoyo/entorno.js";

describe.skipIf(!hayBase)("CORE-06 / CORE-04 · eventos, idempotencia y deshacer", () => {
  let ctx: Awaited<ReturnType<typeof nuevaApp>>;
  let p: Persona;
  let empresa: string;
  const pedir = (method: string, ruta: string, payload?: object, headers: Record<string, string> = {}) =>
    ctx.app.inject({ method: method as "GET", url: `/api/v1/empresas/${empresa}${ruta}`, headers: { cookie: p.cookie, ...headers }, ...(payload ? { payload } : {}) });
  const eventosDe = (agregado: string) =>
    enTransaccion(ctx.pool, { tenantId: empresa }, (c) =>
      c.query<{ tipo: string; payload: Record<string, unknown> }>("SELECT tipo, payload FROM app.outbox WHERE agregado_id = $1 ORDER BY id", [agregado]),
    ).then((r) => r.rows);

  // Consumidor de prueba: cuenta efectos por evento, para comprobar que no se repiten.
  const efectos = new Map<string, number>();
  let fallarUnaVez = new Set<string>();
  registrarConsumidor({
    nombre: "prueba.contador",
    tipos: ["objeto.creado", "objeto.actualizado"],
    externo: false,
    manejar: async (_c, e: Evento) => {
      if (fallarUnaVez.has(e.agregadoId ?? "")) {
        fallarUnaVez.delete(e.agregadoId ?? "");
        throw new Error("falla simulada");
      }
      efectos.set(e.id, (efectos.get(e.id) ?? 0) + 1);
    },
  });
  // Consumidor «externo» simulado (como un correo): solo para tareas marcadas.
  registrarConsumidor({
    nombre: "prueba.correo_simulado",
    tipos: ["objeto.actualizado"],
    externo: true,
    manejar: async () => undefined,
  });

  beforeAll(async () => {
    ctx = await nuevaApp();
    p = await registrar(ctx.app);
    empresa = await crearEmpresa(ctx.app, p);
    await pedir("POST", "/tipos", {
      clave: "venta",
      nombre: "Venta",
      campos: [
        { clave: "detalle", nombre: "Detalle", tipo: "texto", obligatorio: true },
        { clave: "monto", nombre: "Monto", tipo: "dinero" },
      ],
    });
  });
  afterAll(async () => { await ctx.cerrar(); });

  it("CORE-06 › reintentar la creación con la misma clave no duplica la venta", async () => {
    const clave = randomUUID();
    const cuerpo = { atributos: { detalle: "Venta sintética", monto: { monto: "100", moneda: "CLP" } } };
    const r1 = await pedir("POST", "/tipos/venta/objetos", cuerpo, { "idempotency-key": clave });
    const r2 = await pedir("POST", "/tipos/venta/objetos", cuerpo, { "idempotency-key": clave });
    expect(r1.statusCode).toBe(201);
    expect(r2.statusCode).toBe(201);
    expect(r2.headers["idempotent-replayed"]).toBe("true");
    expect(r2.json().objeto.id).toBe(r1.json().objeto.id);
    const lista = (await pedir("GET", "/tipos/venta/objetos")).json().objetos.filter((o: { atributos: { detalle: string } }) => o.atributos.detalle === "Venta sintética");
    expect(lista).toHaveLength(1);
    expect(await eventosDe(r1.json().objeto.id)).toHaveLength(1);

    const otra = await pedir("POST", "/tipos/venta/objetos", { atributos: { detalle: "Otra" } }, { "idempotency-key": clave });
    expect(otra.statusCode).toBe(422);
  });

  it("CORE-06 › dos reintentos simultáneos con la misma clave crean un solo registro", async () => {
    const clave = randomUUID();
    const cuerpo = { atributos: { detalle: "Simultánea" } };
    const [a, b] = await Promise.all([
      pedir("POST", "/tipos/venta/objetos", cuerpo, { "idempotency-key": clave }),
      pedir("POST", "/tipos/venta/objetos", cuerpo, { "idempotency-key": clave }),
    ]);
    expect(a.json().objeto.id).toBe(b.json().objeto.id);
  });

  it("CORE.R10 › el evento se escribe con el cambio; si el cambio falla, no hay evento", async () => {
    const antes = await enTransaccion(ctx.pool, { tenantId: empresa }, (c) => c.query<{ n: number }>("SELECT count(*)::int AS n FROM app.outbox"));
    const malo = await pedir("POST", "/tipos/venta/objetos", { atributos: { monto: { monto: "1", moneda: "CLP" } } });
    expect(malo.statusCode).toBe(422);
    const despues = await enTransaccion(ctx.pool, { tenantId: empresa }, (c) => c.query<{ n: number }>("SELECT count(*)::int AS n FROM app.outbox"));
    expect(despues.rows[0]!.n).toBe(antes.rows[0]!.n);
  });

  it("CORE-06 › un evento entregado de nuevo no repite el efecto del consumidor", async () => {
    const o = (await pedir("POST", "/tipos/venta/objetos", { atributos: { detalle: "Para consumir" } })).json().objeto;
    await procesarOutbox(ctx.pool, 500, empresa);
    const [ev] = (await enTransaccion(ctx.pool, { tenantId: empresa }, (c) => c.query<{ id: string }>("SELECT id::text FROM app.outbox WHERE agregado_id = $1", [o.id]))).rows;
    expect(efectos.get(ev!.id)).toBe(1);
    // Simula una entrega duplicada: el publicador vuelve a ver el evento como pendiente.
    const admin = new pg.Client({ connectionString: URL_BASE });
    await admin.connect();
    await admin.query("UPDATE app.outbox SET publicado_en = NULL, reclamado_hasta = NULL WHERE id = $1", [ev!.id]);
    await admin.end();
    await procesarOutbox(ctx.pool, 500, empresa);
    expect(efectos.get(ev!.id)).toBe(1);
  });

  it("un consumidor que falla se reintenta, y su efecto queda una sola vez", async () => {
    const o = (await pedir("POST", "/tipos/venta/objetos", { atributos: { detalle: "Falla primero" } })).json().objeto;
    fallarUnaVez = new Set([o.id]);
    await procesarOutbox(ctx.pool, 500, empresa);
    const [ev] = (await enTransaccion(ctx.pool, { tenantId: empresa }, (c) =>
      c.query<{ id: string; publicado_en: Date | null; ultimo_error: string | null }>("SELECT id::text, publicado_en, ultimo_error FROM app.outbox WHERE agregado_id = $1", [o.id]),
    )).rows;
    expect(ev!.publicado_en).toBeNull();
    expect(ev!.ultimo_error).toBe("falla simulada");
    expect(efectos.get(ev!.id)).toBeUndefined();
    await procesarOutbox(ctx.pool, 500, empresa);
    expect(efectos.get(ev!.id)).toBe(1);
  });

  it("T12 › una cadena de eventos demasiado profunda se corta", async () => {
    await expect(
      enTransaccion(ctx.pool, { tenantId: empresa }, (c) => publicarEvento(c, { tipo: "x", payload: {}, profundidad: PROFUNDIDAD_MAXIMA + 1 })),
    ).rejects.toThrow(/posible ciclo/);
  });

  it("CORE-04 › deshacer vuelve a la versión anterior como una versión nueva, conservando la historia", async () => {
    const o = (await pedir("POST", "/tipos/venta/objetos", { atributos: { detalle: "Original", monto: { monto: "100", moneda: "CLP" } } })).json().objeto;
    await pedir("PATCH", `/objetos/${o.id}`, { atributos: { detalle: "Cambiado", monto: null } }, { "if-match": '"1"' });
    const d = await pedir("POST", `/objetos/${o.id}/deshacer`, undefined, { "if-match": '"2"' });
    expect(d.statusCode).toBe(200);
    expect(d.json().objeto).toMatchObject({ version: 3, atributos: { detalle: "Original", monto: { monto: "100", moneda: "CLP" } } });
    expect(d.json().irreversibles).toEqual([]);
    const h = (await pedir("GET", `/objetos/${o.id}/historial`)).json().historial.map((x: { causa: string }) => x.causa);
    expect(h).toEqual(["deshacer", "actualizar", "crear"]);
    const viejo = await pedir("POST", `/objetos/${o.id}/deshacer`, undefined, { "if-match": '"2"' });
    expect(viejo.statusCode).toBe(409);
  });

  it("CORE-04 › deshacer informa si el cambio ya produjo un efecto externo irreversible", async () => {
    const o = (await pedir("POST", "/tipos/venta/objetos", { atributos: { detalle: "Con aviso" } })).json().objeto;
    await pedir("PATCH", `/objetos/${o.id}`, { atributos: { detalle: "Notificado" } }, { "if-match": '"1"' });
    await procesarOutbox(ctx.pool, 500, empresa); // el «correo simulado» consume el cambio
    const d = await pedir("POST", `/objetos/${o.id}/deshacer`, undefined, { "if-match": '"2"' });
    expect(d.statusCode).toBe(200);
    expect(d.json().irreversibles[0]).toContain("prueba.correo_simulado");
  });

  it("no hay nada que deshacer en un registro recién creado", async () => {
    const o = (await pedir("POST", "/tipos/venta/objetos", { atributos: { detalle: "Nuevo" } })).json().objeto;
    const d = await pedir("POST", `/objetos/${o.id}/deshacer`, undefined, { "if-match": '"1"' });
    expect(d.statusCode).toBe(409);
    expect(d.json().error.codigo).toBe("nada_que_deshacer");
  });
});
