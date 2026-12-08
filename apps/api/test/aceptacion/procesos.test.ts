import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Persona, crearEmpresa, hayBase, nuevaApp, registrar } from "../apoyo/entorno.js";

describe.skipIf(!hayBase)("CORE.R11 · procesos con estados y transiciones", () => {
  let ctx: Awaited<ReturnType<typeof nuevaApp>>;
  let admin: Persona;
  let op: Persona;
  let empresa: string;
  const pedir = (quien: Persona, method: string, ruta: string, payload?: object, headers: Record<string, string> = {}) =>
    ctx.app.inject({ method: method as "GET", url: `/api/v1/empresas/${empresa}${ruta}`, headers: { cookie: quien.cookie, ...headers }, ...(payload ? { payload } : {}) });
  const mover = (quien: Persona, id: string, version: number, estado: string) =>
    pedir(quien, "PATCH", `/objetos/${id}`, { atributos: { estado } }, { "if-match": `"${version}"` });

  beforeAll(async () => {
    ctx = await nuevaApp();
    admin = await registrar(ctx.app, "adm");
    op = await registrar(ctx.app, "op");
    empresa = await crearEmpresa(ctx.app, admin);
    await ctx.app.inject({ method: "POST", url: `/api/v1/empresas/${empresa}/miembros`, headers: { cookie: admin.cookie }, payload: { email: op.email } });
    await pedir(admin, "POST", "/tipos", {
      clave: "tarea",
      nombre: "Tarea",
      campos: [
        { clave: "titulo", nombre: "Título", tipo: "texto", obligatorio: true },
        { clave: "estado", nombre: "Estado", tipo: "opcion", opciones: ["pendiente", "en_curso", "hecha", "cancelada"], predeterminado: "pendiente" },
        { clave: "depende_de", nombre: "Depende de", tipo: "referencia", destino: "tarea" },
      ],
    });
    const p = await pedir(admin, "PUT", "/tipos/tarea/proceso", {
      campoEstado: "estado",
      dependencia: "depende_de",
      estados: [{ valor: "pendiente", inicial: true }, { valor: "en_curso" }, { valor: "hecha", final: true }, { valor: "cancelada", final: true }],
      transiciones: [
        { desde: "pendiente", hacia: "en_curso", nombre: "Empezar" },
        { desde: "en_curso", hacia: "hecha", nombre: "Terminar" },
        { desde: "pendiente", hacia: "cancelada", nombre: "Cancelar", soloAdmin: true },
      ],
    });
    expect(p.statusCode).toBe(200);
  });
  afterAll(async () => { await ctx.cerrar(); });

  it("solo permite transiciones definidas y registra cada actividad", async () => {
    const t = (await pedir(op, "POST", "/tipos/tarea/objetos", { atributos: { titulo: "A" } })).json().objeto;
    const salto = await mover(op, t.id, 1, "hecha");
    expect(salto.statusCode).toBe(422);
    expect(salto.json().error.mensaje).toBe("No se puede pasar de «pendiente» a «hecha».");
    expect((await mover(op, t.id, 1, "en_curso")).statusCode).toBe(200);
    expect((await mover(op, t.id, 2, "hecha")).statusCode).toBe(200);
    const tr = (await pedir(op, "GET", `/objetos/${t.id}/transiciones`)).json();
    expect(tr.estado).toBe("hecha");
    expect(tr.disponibles).toEqual([]);
    expect(tr.actividad.map((a: { desde: string | null; hacia: string }) => [a.desde, a.hacia])).toEqual([
      [null, "pendiente"], ["pendiente", "en_curso"], ["en_curso", "hecha"],
    ]);
  });

  it("un registro nuevo debe empezar en un estado inicial", async () => {
    const r = await pedir(op, "POST", "/tipos/tarea/objetos", { atributos: { titulo: "B", estado: "en_curso" } });
    expect(r.statusCode).toBe(422);
  });

  it("respeta transiciones reservadas al administrador", async () => {
    const t = (await pedir(op, "POST", "/tipos/tarea/objetos", { atributos: { titulo: "C" } })).json().objeto;
    expect((await pedir(op, "GET", `/objetos/${t.id}/transiciones`)).json().disponibles.map((x: { nombre: string }) => x.nombre)).toEqual(["Empezar"]);
    expect((await mover(op, t.id, 1, "cancelada")).statusCode).toBe(403);
    expect((await mover(admin, t.id, 1, "cancelada")).statusCode).toBe(200);
  });

  it("PROY.R03 › no permite cerrar una tarea cuya dependencia sigue abierta, ni crear ciclos", async () => {
    const a = (await pedir(op, "POST", "/tipos/tarea/objetos", { atributos: { titulo: "Cimientos" } })).json().objeto;
    const b = (await pedir(op, "POST", "/tipos/tarea/objetos", { atributos: { titulo: "Muros", depende_de: a.id } })).json().objeto;
    expect((await mover(op, b.id, 1, "en_curso")).statusCode).toBe(200);
    const cerrar = await mover(op, b.id, 2, "hecha");
    expect(cerrar.statusCode).toBe(409);
    expect(cerrar.json().error.codigo).toBe("dependencia_abierta");

    const ciclo = await pedir(op, "PATCH", `/objetos/${a.id}`, { atributos: { depende_de: b.id } }, { "if-match": '"1"' });
    expect(ciclo.statusCode).toBe(422);
    expect(ciclo.json().error.mensaje).toContain("ciclo");

    expect((await mover(op, a.id, 1, "en_curso")).statusCode).toBe(200);
    expect((await mover(op, a.id, 2, "hecha")).statusCode).toBe(200);
    expect((await mover(op, b.id, 2, "hecha")).statusCode).toBe(200);
  });

  it("un cambio rechazado por el proceso no deja rastros (se revierte entero)", async () => {
    const t = (await pedir(op, "POST", "/tipos/tarea/objetos", { atributos: { titulo: "D" } })).json().objeto;
    await pedir(op, "PATCH", `/objetos/${t.id}`, { atributos: { titulo: "D cambiado", estado: "hecha" } }, { "if-match": '"1"' });
    const leido = (await pedir(op, "GET", `/objetos/${t.id}`)).json().objeto;
    expect(leido).toMatchObject({ version: 1, atributos: { titulo: "D", estado: "pendiente" } });
    expect((await pedir(op, "GET", `/objetos/${t.id}/historial`)).json().historial).toHaveLength(1);
  });

  it("valida la definición del proceso contra el tipo", async () => {
    const r = await pedir(admin, "PUT", "/tipos/tarea/proceso", {
      campoEstado: "titulo",
      estados: [{ valor: "x", inicial: true }, { valor: "y", final: true }],
      transiciones: [{ desde: "x", hacia: "y", nombre: "Ir" }],
    });
    expect(r.statusCode).toBe(422);
    const r2 = await pedir(admin, "PUT", "/tipos/tarea/proceso", {
      campoEstado: "estado",
      estados: [{ valor: "pendiente", inicial: true }, { valor: "hecha", final: true }],
      transiciones: [{ desde: "pendiente", hacia: "hecha", nombre: "Ir" }],
    });
    expect(r2.statusCode).toBe(422);
    expect(r2.json().error.mensaje).toContain("La opción «en_curso» no tiene estado en el proceso.");
  });
});
