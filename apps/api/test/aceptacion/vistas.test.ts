import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Persona, crearEmpresa, hayBase, nuevaApp, registrar } from "../apoyo/entorno.js";

describe.skipIf(!hayBase)("CORE-03 · un objeto, muchas vistas, sin duplicar", () => {
  let ctx: Awaited<ReturnType<typeof nuevaApp>>;
  let p: Persona;
  let empresa: string;
  const vistas: Record<string, string> = {};
  const pedir = (method: string, ruta: string, payload?: object, headers: Record<string, string> = {}) =>
    ctx.app.inject({ method: method as "GET", url: `/api/v1/empresas/${empresa}${ruta}`, headers: { cookie: p.cookie, ...headers }, ...(payload ? { payload } : {}) });
  const datos = async (vista: string, extra = "") => (await pedir("GET", `/vistas/${vistas[vista]}/datos${extra}`)).json().datos;

  beforeAll(async () => {
    ctx = await nuevaApp();
    p = await registrar(ctx.app);
    empresa = await crearEmpresa(ctx.app, p);
    const tipo = await pedir("POST", "/tipos", {
      clave: "tarea",
      nombre: "Tarea",
      campos: [
        { clave: "titulo", nombre: "Título", tipo: "texto", obligatorio: true },
        { clave: "estado", nombre: "Estado", tipo: "opcion", opciones: ["pendiente", "en_curso", "hecha"], predeterminado: "pendiente" },
        { clave: "inicio", nombre: "Inicio", tipo: "fecha" },
        { clave: "fin", nombre: "Fin", tipo: "fecha" },
        { clave: "horas", nombre: "Horas estimadas", tipo: "numero" },
        { clave: "depende_de", nombre: "Depende de", tipo: "referencia", destino: "tarea" },
      ],
    });
    expect(tipo.statusCode).toBe(201);
    const definiciones = {
      tabla: { tipo: "tabla", columnas: ["titulo", "estado", "horas"], orden: [{ campo: "horas", direccion: "desc" }] },
      kanban: { tipo: "kanban", agruparPor: "estado", titulo: "titulo" },
      calendario: { tipo: "calendario", fecha: "inicio", titulo: "titulo" },
      gantt: { tipo: "gantt", inicio: "inicio", fin: "fin", titulo: "titulo" },
      diagrama: { tipo: "diagrama", titulo: "titulo", enlace: "depende_de" },
      formulario: { tipo: "formulario", secciones: [{ titulo: "Principal", campos: ["titulo", "estado"] }] },
      documento: { tipo: "documento", titulo: "titulo", campos: ["estado", "inicio", "fin"] },
    };
    for (const [nombre, config] of Object.entries(definiciones)) {
      const r = await pedir("POST", "/tipos/tarea/vistas", { nombre, config });
      expect(r.statusCode, nombre).toBe(201);
      vistas[nombre] = r.json().vista.id;
    }
  });
  afterAll(async () => { await ctx.cerrar(); });

  it("CORE-03 › una tarea aparece con el mismo ID en tabla, Kanban, calendario, Gantt, diagrama, formulario y documento; al editarla una vez, todas lo reflejan", async () => {
    const a = (await pedir("POST", "/tipos/tarea/objetos", { atributos: { titulo: "Diseño", inicio: "2027-01-04", fin: "2027-01-08", horas: "12" } })).json().objeto;
    const b = (await pedir("POST", "/tipos/tarea/objetos", { atributos: { titulo: "Construcción", inicio: "2027-01-11", fin: "2027-01-20", horas: "40", depende_de: a.id } })).json().objeto;

    const tabla = await datos("tabla");
    expect(tabla.filas.map((f: { id: string }) => f.id)).toEqual([b.id, a.id]); // orden por horas desc
    const kanban = await datos("kanban");
    expect(kanban.columnas.find((col: { valor: string }) => col.valor === "pendiente").tarjetas.map((t: { id: string }) => t.id).sort()).toEqual([a.id, b.id].sort());
    expect((await datos("calendario")).eventos.map((e: { id: string }) => e.id).sort()).toEqual([a.id, b.id].sort());
    expect((await datos("gantt")).barras.find((x: { id: string }) => x.id === a.id)).toMatchObject({ inicio: "2027-01-04", fin: "2027-01-08", inconsistente: false });
    expect((await datos("diagrama")).enlaces).toEqual([{ origen: b.id, destino: a.id }]);
    expect((await datos("formulario", `?objetoId=${a.id}`)).objeto.id).toBe(a.id);
    expect((await datos("documento", `?objetoId=${a.id}`)).id).toBe(a.id);

    // Una sola edición, desde cualquier lugar.
    const editado = await pedir("PATCH", `/objetos/${a.id}`, { atributos: { estado: "en_curso", titulo: "Diseño final" } }, { "if-match": '"1"' });
    expect(editado.statusCode).toBe(200);

    const k2 = await datos("kanban");
    const enCurso = k2.columnas.find((col: { valor: string }) => col.valor === "en_curso").tarjetas;
    expect(enCurso).toEqual([{ id: a.id, version: 2, titulo: "Diseño final" }]);
    expect(k2.columnas.find((col: { valor: string }) => col.valor === "pendiente").tarjetas.map((t: { id: string }) => t.id)).toEqual([b.id]);
    expect((await datos("tabla")).filas.find((f: { id: string }) => f.id === a.id).valores.estado).toBe("en_curso");
    expect((await datos("documento", `?objetoId=${a.id}`)).titulo).toBe("Diseño final");
    expect((await datos("diagrama")).nodos.find((n: { id: string }) => n.id === a.id).titulo).toBe("Diseño final");

    // No hay copias: sigue habiendo exactamente dos objetos.
    const lista = (await pedir("GET", "/tipos/tarea/objetos")).json().objetos;
    expect(lista).toHaveLength(2);
  });

  it("filtra con valores parametrizados, incluso con caracteres especiales", async () => {
    await pedir("POST", "/tipos/tarea/objetos", { atributos: { titulo: "100% listo'; DROP TABLE app.objeto; --", horas: "1" } });
    const r = await pedir("POST", "/tipos/tarea/vistas", {
      nombre: "Filtrada",
      config: { tipo: "tabla", columnas: ["titulo"], filtros: [{ campo: "titulo", operador: "contiene", valor: "100%" }, { campo: "horas", operador: "menor", valor: "5" }] },
    });
    expect(r.statusCode).toBe(201);
    const d = (await pedir("GET", `/vistas/${r.json().vista.id}/datos`)).json().datos;
    expect(d.filas.map((f: { valores: { titulo: string } }) => f.valores.titulo)).toEqual(["100% listo'; DROP TABLE app.objeto; --"]);
    expect((await pedir("GET", "/tipos/tarea/objetos")).statusCode).toBe(200);
  });

  it("rechaza vistas que usan campos inexistentes o del tipo equivocado", async () => {
    const malas = [
      { tipo: "kanban", agruparPor: "titulo", titulo: "titulo" },
      { tipo: "gantt", inicio: "horas", fin: "fin", titulo: "titulo" },
      { tipo: "tabla", columnas: ["no_existe"] },
      { tipo: "tabla", columnas: ["titulo"], filtros: [{ campo: "estado", operador: "mayor", valor: "x" }] },
    ];
    for (const config of malas) {
      const r = await pedir("POST", "/tipos/tarea/vistas", { nombre: "Mala", config });
      expect(r.statusCode, JSON.stringify(config)).toBe(422);
    }
  });

  it("el Gantt marca tareas con fin anterior al inicio en lugar de ocultarlas", async () => {
    const o = (await pedir("POST", "/tipos/tarea/objetos", { atributos: { titulo: "Al revés", inicio: "2027-02-10", fin: "2027-02-01" } })).json().objeto;
    const barra = (await datos("gantt")).barras.find((x: { id: string }) => x.id === o.id);
    expect(barra.inconsistente).toBe(true);
  });
});
