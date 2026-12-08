import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { proveedorSimulado } from "../../src/ia/rutas.js";
import { type Persona, URL_BASE, crearEmpresa, hayBase, nuevaApp, registrar } from "../apoyo/entorno.js";

async function comoOperacion(sql: string, params: unknown[]) {
  const c = new pg.Client({ connectionString: URL_BASE });
  await c.connect();
  try { return await c.query(sql, params); } finally { await c.end(); }
}

describe.skipIf(!hayBase)("CORE-02 / AI.R01 / ADR-013 · pasarela de IA con proveedor simulado", () => {
  let ctx: Awaited<ReturnType<typeof nuevaApp>>;
  let p: Persona;
  const pedir = (empresa: string, method: string, ruta: string, payload?: object, headers: Record<string, string> = {}) =>
    ctx.app.inject({ method: method as "GET", url: `/api/v1/empresas/${empresa}${ruta}`, headers: { cookie: p.cookie, ...headers }, ...(payload ? { payload } : {}) });
  const nueva = async () => crearEmpresa(ctx.app, p);
  const proponer = (e: string, descripcion: string) => pedir(e, "POST", "/ia/propuesta-espacios", { descripcion });

  beforeAll(async () => {
    ctx = await nuevaApp({ IA_TIEMPO_MAXIMO_MS: "200" });
    p = await registrar(ctx.app);
  });
  afterEach(() => ctx.app.pasarelaIa.usarProveedor(proveedorSimulado));
  afterAll(async () => { await ctx.cerrar(); });

  it("AI.R01 › propone espacios según el negocio, avisa que es simulado y no crea nada todavía", async () => {
    const e = await nueva();
    const r = await proponer(e, "Ferretería de barrio, vendemos repuestos y herramientas");
    expect(r.statusCode).toBe(200);
    expect(r.json().origen).toBe("simulado");
    expect(r.json().aviso).toMatch(/asistente simulado, no un modelo de IA real/);
    expect(r.json().propuesta.espacios.map((x: { clave: string }) => x.clave)).toEqual(["clientes", "productos", "ventas", "tareas"]);
    expect((await pedir(e, "GET", "/tipos")).json().tipos).toEqual([]);
  });

  it("CORE-02 › aplicar crea espacios y vistas editables; repetir no duplica", async () => {
    const e = await nueva();
    const { propuesta } = (await proponer(e, "Constructora: obras e instalaciones")).json();
    const clave = randomUUID();
    const a = await pedir(e, "POST", "/ia/propuesta-espacios/aplicar", { propuesta }, { "idempotency-key": clave });
    expect(a.statusCode).toBe(201);
    expect(a.json().creados.map((x: { clave: string }) => x.clave)).toEqual(["clientes", "proyectos", "tareas"]);
    const b = await pedir(e, "POST", "/ia/propuesta-espacios/aplicar", { propuesta }, { "idempotency-key": clave });
    expect(b.headers["idempotent-replayed"]).toBe("true");
    const c = await pedir(e, "POST", "/ia/propuesta-espacios/aplicar", { propuesta });
    expect(c.json()).toMatchObject({ creados: [], omitidos: ["Clientes", "Proyectos", "Tareas"] });
    expect((await pedir(e, "GET", "/tipos")).json().tipos).toHaveLength(3);
    const vistas = (await pedir(e, "GET", "/tipos/proyectos/vistas")).json().vistas.map((v: { tipoVista: string }) => v.tipoVista);
    expect(vistas).toEqual(["tabla", "kanban"]);
    // Lo creado es editable como cualquier espacio.
    expect((await pedir(e, "POST", "/tipos/proyectos/objetos", { atributos: { nombre: "Obra sintética", estado: "En curso" } })).statusCode).toBe(201);
  });

  it("CORE-02 › elegir solo algunos espacios quita los vínculos a los que no se crean", async () => {
    const e = await nueva();
    const { propuesta } = (await proponer(e, "venta de repuestos")).json();
    const r = (await pedir(e, "POST", "/ia/propuesta-espacios/aplicar", { propuesta, incluir: ["ventas"] })).json();
    expect(r.creados).toEqual([{ clave: "ventas", nombre: "Ventas" }]);
    expect(r.ajustes[0]).toMatch(/«Ventas» quedó sin el campo «Cliente»/);
  });

  it("CORE.R25 › si la IA falla, tarda demasiado o responde algo inválido, se ofrece la plantilla básica", async () => {
    const e = await nueva();
    const casos = [
      { nombre: "falla", generar: async () => { throw new Error("caída simulada"); }, resultado: "error" },
      { nombre: "lento", generar: () => new Promise((r) => setTimeout(r, 2000)), resultado: "tiempo_agotado" },
      { nombre: "basura", generar: async () => ({ espacios: [{ clave: "DROP TABLE", campos: [] }] }), resultado: "invalida" },
    ];
    for (const caso of casos) {
      ctx.app.pasarelaIa.usarProveedor({ nombre: caso.nombre, modelo: "prueba", generar: caso.generar });
      const inicio = Date.now();
      const r = await proponer(e, "cualquier cosa");
      expect(Date.now() - inicio).toBeLessThan(1500);
      expect(r.json()).toMatchObject({ origen: "plantilla_basica" });
      expect(r.json().aviso).toMatch(/plantilla básica/);
      expect(r.json().propuesta.espacios.map((x: { clave: string }) => x.clave)).toEqual(["clientes", "tareas"]);
    }
    const reg = await comoOperacion("SELECT proveedor, resultado, degradada FROM app.ia_peticion WHERE tenant_id = $1 ORDER BY id", [e]);
    expect(reg.rows.map((x) => x.resultado)).toEqual(["error", "tiempo_agotado", "invalida"]);
    expect(reg.rows.every((x) => x.degradada)).toBe(true);
  });

  it("AI.R11 › se registran metadatos de consumo, nunca el texto que escribió la persona", async () => {
    const e = await nueva();
    const secreto = "texto-que-no-debe-quedar-guardado-7f3a";
    await proponer(e, `venta de repuestos ${secreto}`);
    const reg = await comoOperacion("SELECT * FROM app.ia_peticion WHERE tenant_id = $1", [e]);
    expect(reg.rows[0]).toMatchObject({ tarea: "proponer_espacios", proveedor: "simulado", modelo: "reglas-v1", resultado: "ok", degradada: false });
    expect(reg.rows[0].caracteres_entrada).toBeGreaterThan(secreto.length);
    expect(JSON.stringify(reg.rows)).not.toContain(secreto);
    const aud = await comoOperacion("SELECT cambios::text FROM app.auditoria WHERE tenant_id = $1", [e]);
    expect(JSON.stringify(aud.rows)).not.toContain(secreto);
  });

  it("AI.R10 › con presupuesto definido y agotado, degrada sin llamar al proveedor", async () => {
    const e = await nueva();
    await comoOperacion(
      `INSERT INTO app.ajuste_plan (tenant_id, tipo, clave, valor, motivo, aprobado_por)
       VALUES ($1, 'parametro', 'creditos_ia', '0', 'prueba sintética', 'operador-de-prueba')`,
      [e],
    );
    let llamado = false;
    ctx.app.pasarelaIa.usarProveedor({ nombre: "espia", modelo: "x", generar: async () => { llamado = true; return null; } });
    const r = await proponer(e, "venta");
    expect(r.json().origen).toBe("plantilla_basica");
    expect(llamado).toBe(false);
  });
});
