import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { App } from "../src/App";
import { EMPRESA, PLAN, YO, servidorFalso } from "./servidor-falso";

const B = `/empresas/${EMPRESA}`;
const TIPO = {
  id: "t1", clave: "tarea", nombre: "Tareas", version: 1,
  campos: [
    { clave: "titulo", nombre: "Título", tipo: "texto", obligatorio: true },
    { clave: "estado", nombre: "Estado", tipo: "opcion", obligatorio: false, opciones: ["Pendiente", "Hecha"] },
    { clave: "costo", nombre: "Costo", tipo: "dinero", obligatorio: false },
  ],
};
const OBJ = { id: "o1", tipo: "tarea", version: 3, atributos: { titulo: "Cotizar repuestos", estado: "Pendiente", costo: { monto: "15990", moneda: "CLP" } } };
const VISTAS = { vistas: [{ id: "v-tabla", nombre: "Todas", tipoVista: "tabla", version: 1 }, { id: "v-kanban", nombre: "Por estado", tipoVista: "kanban", version: 1 }] };

function servidor(extra: Record<string, unknown> = {}, plan = PLAN) {
  return servidorFalso({
    "GET /yo": { cuerpo: YO },
    [`GET ${B}/plan`]: { cuerpo: plan },
    [`GET ${B}/tipos`]: { cuerpo: { tipos: [{ clave: "tarea", nombre: "Tareas", version: 1 }] } },
    [`GET ${B}/tipos/tarea`]: { cuerpo: { tipo: TIPO } },
    [`GET ${B}/tipos/tarea/vistas`]: { cuerpo: VISTAS },
    [`GET ${B}/vistas/v-tabla`]: { cuerpo: { vista: { config: { tipo: "tabla", columnas: ["titulo", "estado", "costo"] } } } },
    [`GET ${B}/vistas/v-kanban`]: { cuerpo: { vista: { config: { tipo: "kanban", agruparPor: "estado", titulo: "titulo" } } } },
    [`GET ${B}/vistas/v-tabla/datos`]: {
      cuerpo: { datos: { columnas: TIPO.campos.map(({ clave, nombre, tipo }) => ({ clave, nombre, tipo })), filas: [{ id: "o1", version: 3, valores: OBJ.atributos }], truncado: false } },
    },
    [`GET ${B}/vistas/v-kanban/datos`]: {
      cuerpo: { datos: { columnas: [
        { valor: "Pendiente", nombre: "Pendiente", tarjetas: [{ id: "o1", version: 3, titulo: "Cotizar repuestos" }] },
        { valor: "Hecha", nombre: "Hecha", tarjetas: [] },
        { valor: null, nombre: "Sin valor", tarjetas: [] },
      ], truncado: false } },
    },
    [`GET ${B}/objetos/o1`]: { cuerpo: { objeto: OBJ } },
    ...(extra as object),
  });
}

const abrirEspacio = () => { history.replaceState(null, "", `/e/${EMPRESA}/espacios/tarea`); render(<App />); };

describe("CORE-03 / CORE.R06 · vistas en pantalla", () => {
  it("CORE-03 › el mismo registro aparece en la tabla y en el Kanban, sin duplicarse", async () => {
    servidor();
    const u = userEvent.setup();
    abrirEspacio();
    const tabla = await screen.findByRole("table", { name: "Todas" });
    expect(within(tabla).getByText("Cotizar repuestos")).toBeTruthy();
    expect(within(tabla).getByText("CLP 15.990")).toBeTruthy();
    await u.click(screen.getByRole("button", { name: /Por estado/ }));
    const columna = await screen.findByRole("region", { name: "Pendiente, 1 registros" });
    expect(within(columna).getByRole("button", { name: "Cotizar repuestos" })).toBeTruthy();
    expect(screen.getAllByText("Cotizar repuestos")).toHaveLength(1);
  });

  it("CORE.R06 › mover una tarjeta en el Kanban cambia el mismo registro, con su versión", async () => {
    const llamadas = servidor({ [`PATCH ${B}/objetos/o1`]: { cuerpo: { objeto: { ...OBJ, version: 4 } } } });
    const u = userEvent.setup();
    abrirEspacio();
    await u.click(await screen.findByRole("button", { name: /Por estado/ }));
    await u.selectOptions(await screen.findByRole("combobox", { name: "Mover «Cotizar repuestos» a" }), "Hecha");
    const patch = llamadas.find((l) => l.metodo === "PATCH")!;
    expect(patch.cuerpo).toEqual({ atributos: { estado: "Hecha" } });
    expect(patch.cabeceras["if-match"]).toBe('"3"');
  });

  it("CORE.R11 › si el proceso no permite el movimiento, se muestra el motivo", async () => {
    servidor({ [`PATCH ${B}/objetos/o1`]: { estado: 409, cuerpo: { error: { codigo: "transicion_invalida", mensaje: "No se puede pasar de Pendiente a Hecha." } } } });
    const u = userEvent.setup();
    abrirEspacio();
    await u.click(await screen.findByRole("button", { name: /Por estado/ }));
    await u.selectOptions(await screen.findByRole("combobox", { name: "Mover «Cotizar repuestos» a" }), "Hecha");
    expect((await screen.findByRole("alert")).textContent).toBe("No se puede pasar de Pendiente a Hecha.");
  });

  it("CORE-06 › crear un registro envía montos como texto exacto y una clave de idempotencia", async () => {
    const llamadas = servidor({ [`POST ${B}/tipos/tarea/objetos`]: { estado: 201, cuerpo: { objeto: { ...OBJ, id: "o2", version: 1 } } } });
    const u = userEvent.setup();
    abrirEspacio();
    await u.click(await screen.findByRole("button", { name: "Nuevo registro" }));
    const form = await screen.findByRole("form", { name: "Nuevo registro de Tareas" });
    await u.click(within(form).getByRole("button", { name: "Guardar" }));
    expect(within(form).getByText("Este campo es obligatorio.")).toBeTruthy();
    expect(llamadas.some((l) => l.metodo === "POST")).toBe(false);
    await u.type(within(form).getByLabelText("Título *"), "Nueva tarea");
    await u.type(within(form).getByLabelText("Costo"), "1500,50");
    await u.click(within(form).getByRole("button", { name: "Guardar" }));
    const post = llamadas.find((l) => l.metodo === "POST")!;
    expect(post.cuerpo).toEqual({ atributos: { titulo: "Nueva tarea", estado: null, costo: { monto: "1500.50", moneda: "CLP" } } });
    expect(post.cabeceras["idempotency-key"]).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("editar usa la versión del registro y muestra el conflicto si otra persona lo cambió", async () => {
    const llamadas = servidor({
      [`PATCH ${B}/objetos/o1`]: { estado: 409, cuerpo: { error: { codigo: "version_desactualizada", mensaje: "Alguien más modificó este registro. Recarga para ver los cambios." } } },
    });
    const u = userEvent.setup();
    abrirEspacio();
    await u.click(await screen.findByRole("button", { name: "Abrir registro" }));
    const form = await screen.findByRole("form", { name: "Editar Tareas" });
    expect((within(form).getByLabelText("Título *") as HTMLInputElement).value).toBe("Cotizar repuestos");
    await u.click(within(form).getByRole("button", { name: "Guardar" }));
    expect(llamadas.find((l) => l.metodo === "PATCH")!.cabeceras["if-match"]).toBe('"3"');
    expect((await within(form).findByRole("alert")).textContent).toContain("Alguien más modificó");
  });

  it("PLAN.R08 › en modo consulta no se ofrece crear ni mover", async () => {
    servidor({}, { plan: { ...PLAN.plan, estado: "consulta" } } as typeof PLAN);
    const u = userEvent.setup();
    abrirEspacio();
    await screen.findByRole("table");
    expect(screen.queryByRole("button", { name: "Nuevo registro" })).toBeNull();
    await u.click(screen.getByRole("button", { name: /Por estado/ }));
    await screen.findByRole("region", { name: "Pendiente, 1 registros" });
    expect(screen.queryByRole("combobox")).toBeNull();
  });
});

describe("CORE.R04 · crear un espacio sin código", () => {
  it("crea el tipo con campos y claves derivadas, más una tabla y un Kanban", async () => {
    const llamadas = servidorFalso({
      "GET /yo": { cuerpo: YO },
      [`GET ${B}/plan`]: { cuerpo: PLAN },
      [`GET ${B}/tipos`]: { cuerpo: { tipos: [] } },
      [`POST ${B}/tipos`]: { estado: 201, cuerpo: { tipo: {} } },
      [`POST ${B}/tipos/clientes/vistas`]: { estado: 201, cuerpo: { vista: { id: "v" } } },
      [`GET ${B}/tipos/clientes`]: { cuerpo: { tipo: { ...TIPO, clave: "clientes", nombre: "Clientes" } } },
      [`GET ${B}/tipos/clientes/vistas`]: { cuerpo: { vistas: [] } },
      [`GET ${B}/tipos/clientes/objetos`]: { cuerpo: { objetos: [] } },
    });
    const u = userEvent.setup();
    history.replaceState(null, "", `/e/${EMPRESA}/espacios/nuevo`);
    render(<App />);
    await u.type(await screen.findByLabelText("Nombre del espacio"), "Clientes");
    await u.click(screen.getByRole("button", { name: "Agregar campo" }));
    const segundo = screen.getByRole("group", { name: "Campo 2" });
    await u.type(within(segundo).getByLabelText("Nombre del campo"), "Situación");
    await u.selectOptions(within(segundo).getByLabelText("Tipo"), "opcion");
    await u.type(within(segundo).getByLabelText("Opciones"), "Activo, En pausa");
    await u.click(screen.getByRole("button", { name: "Crear espacio" }));
    await screen.findByRole("heading", { name: "Clientes" });
    const tipo = llamadas.find((l) => l.metodo === "POST" && l.ruta === `${B}/tipos`)!;
    expect(tipo.cuerpo).toEqual({
      clave: "clientes", nombre: "Clientes",
      campos: [
        { clave: "nombre", nombre: "Nombre", tipo: "texto", obligatorio: true },
        { clave: "situacion", nombre: "Situación", tipo: "opcion", obligatorio: false, opciones: ["Activo", "En pausa"] },
      ],
    });
    const vistas = llamadas.filter((l) => l.ruta === `${B}/tipos/clientes/vistas` && l.metodo === "POST").map((l) => (l.cuerpo as { config: { tipo: string } }).config.tipo);
    expect(vistas).toEqual(["tabla", "kanban"]);
  });
});
