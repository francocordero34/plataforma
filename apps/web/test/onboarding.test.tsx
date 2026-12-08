import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { App } from "../src/App";
import { EMPRESA, PLAN, YO, servidorFalso } from "./servidor-falso";

const B = `/empresas/${EMPRESA}`;
const PROPUESTA = {
  espacios: [
    { clave: "clientes", nombre: "Clientes", descripcion: "Personas a las que vendes.", campos: [{ clave: "nombre", nombre: "Nombre", tipo: "texto", obligatorio: true }], vistas: [] },
    { clave: "tareas", nombre: "Tareas", descripcion: "Lo que hay que hacer.", campos: [{ clave: "titulo", nombre: "Título", tipo: "texto", obligatorio: true }], vistas: [] },
  ],
};
const AVISO = "Propuesta de prueba: la generó un asistente simulado, no un modelo de IA real. Revísala y cámbiala a tu gusto.";

function servidor(aplicar: (cuerpo: unknown) => { estado?: number; cuerpo?: unknown }) {
  return servidorFalso({
    "GET /yo": { cuerpo: YO },
    [`GET ${B}/plan`]: { cuerpo: PLAN },
    [`GET ${B}/tipos`]: { cuerpo: { tipos: [] } },
    [`POST ${B}/ia/propuesta-espacios`]: { cuerpo: { propuesta: PROPUESTA, origen: "simulado", aviso: AVISO } },
    [`POST ${B}/ia/propuesta-espacios/aplicar`]: aplicar,
  });
}
const irABienvenida = () => { history.replaceState(null, "", `/e/${EMPRESA}/bienvenida`); render(<App />); };

describe("CORE-02 / CORE.R24 / CORE.R25 · onboarding asistido", () => {
  it("CORE-02 › propone espacios editables, avisa que es simulado y los crea con lo elegido", async () => {
    const llamadas = servidor(() => ({ estado: 201, cuerpo: { creados: [{ clave: "clientes", nombre: "Clientes" }], omitidos: [], ajustes: [] } }));
    const u = userEvent.setup();
    irABienvenida();
    await u.type(await screen.findByLabelText("¿Qué hace tu negocio y qué quieres ordenar?"), "Ferretería");
    await u.click(screen.getByRole("checkbox", { name: "Ventas" }));
    await u.click(screen.getByRole("button", { name: "Ver propuesta" }));
    expect(llamadas.find((l) => l.ruta.endsWith("/propuesta-espacios"))!.cuerpo).toEqual({ descripcion: "Ferretería Quiero gestionar: Ventas." });
    const propuesta = await screen.findByRole("region", { name: "Te proponemos estos espacios" });
    expect(within(propuesta).getByText(AVISO)).toBeTruthy();
    await u.click(within(propuesta).getByRole("checkbox", { name: "Tareas" }));
    await u.click(within(propuesta).getByRole("button", { name: "Crear 1 espacios" }));
    expect(await screen.findByRole("heading", { name: "Listo" })).toBeTruthy();
    expect(screen.getByText("Creamos: Clientes.")).toBeTruthy();
    expect((llamadas.find((l) => l.ruta.endsWith("/aplicar"))!.cuerpo as { incluir: string[] }).incluir).toEqual(["clientes"]);
  });

  it("CORE.R25 › muestra el mensaje de espera mientras crea, y un reintento usa la misma clave (sin duplicados)", async () => {
    let intentos = 0;
    let liberar: () => void = () => undefined;
    const llamadas = servidorFalso({
      "GET /yo": { cuerpo: YO },
      [`GET ${B}/plan`]: { cuerpo: PLAN },
      [`POST ${B}/ia/propuesta-espacios`]: { cuerpo: { propuesta: PROPUESTA, origen: "simulado", aviso: AVISO } },
    });
    // Envuelve fetch para retener la primera creación y hacerla fallar.
    const base = globalThis.fetch;
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      if (String(url).endsWith("/aplicar")) {
        intentos++;
        llamadas.push({ metodo: "POST", ruta: String(url), cuerpo: null, cabeceras: init!.headers as Record<string, string> });
        if (intentos === 1) {
          await new Promise<void>((r) => { liberar = r; });
          return new Response(JSON.stringify({ error: { codigo: "sin_conexion", mensaje: "Se cortó la conexión." } }), { status: 503 });
        }
        return new Response(JSON.stringify({ creados: [], omitidos: ["Clientes", "Tareas"], ajustes: [] }), { status: 201 });
      }
      return base(url, init);
    }) as typeof fetch;
    const u = userEvent.setup();
    irABienvenida();
    await u.click(await screen.findByRole("button", { name: "Ver propuesta" }));
    await u.click(await screen.findByRole("button", { name: "Crear 2 espacios" }));
    expect(await screen.findByText("¡Ve por un café o al baño, estamos preparando la casa!")).toBeTruthy();
    liberar();
    expect((await screen.findByRole("alert")).textContent).toBe("Se cortó la conexión.");
    await u.click(screen.getByRole("button", { name: "Crear 2 espacios" }));
    expect(await screen.findByText("Ya tenías: Clientes, Tareas.")).toBeTruthy();
    const claves = llamadas.filter((l) => l.ruta.endsWith("/aplicar")).map((l) => l.cabeceras["idempotency-key"]);
    expect(claves).toHaveLength(2);
    expect(claves[0]).toBe(claves[1]);
  });

  it("CORE.R26 › se puede saltar el asistente y empezar desde cero", async () => {
    servidor(() => ({ estado: 201 }));
    const u = userEvent.setup();
    irABienvenida();
    await u.click(await screen.findByRole("button", { name: "Prefiero empezar desde cero" }));
    expect(await screen.findByRole("heading", { name: "Aún no tienes espacios" })).toBeTruthy();
  });
});
