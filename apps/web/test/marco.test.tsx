import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { App } from "../src/App";
import { EMPRESA, PLAN, YO, servidorFalso } from "./servidor-falso";

function conSesion(extra: Record<string, unknown> = {}) {
  return servidorFalso({
    "GET /yo": { cuerpo: YO },
    [`GET /empresas/${EMPRESA}/plan`]: { cuerpo: PLAN },
    [`GET /empresas/${EMPRESA}/tipos`]: { cuerpo: { tipos: [] } },
    ...(extra as object),
  });
}

describe("CORE.R22 / CORE.R23 · estructura y accesibilidad de la web", () => {
  it("CORE.R22 › navegación izquierda Inicio / Espacios / Información / IA / Configuración y área central", async () => {
    conSesion();
    render(<App />);
    const nav = await screen.findByRole("navigation", { name: "Principal" });
    const enlaces = within(nav).getAllByRole("link").map((a) => a.textContent);
    expect(enlaces).toEqual(["Inicio", "Espacios", "Información", "IA", "Configuración"]);
    expect(screen.getByRole("main")).toBeTruthy();
    expect(within(nav).getByRole("link", { name: "Inicio" }).getAttribute("aria-current")).toBe("page");
  });

  it("CORE.R23 › hay un enlace para saltar al contenido y la navegación funciona con teclado", async () => {
    conSesion();
    const u = userEvent.setup();
    render(<App />);
    await screen.findByRole("heading", { name: "Hola, Ana" });
    await u.tab();
    expect(document.activeElement?.textContent).toBe("Saltar al contenido");
    const espacios = screen.getByRole("link", { name: "Espacios" });
    espacios.focus();
    await u.keyboard("{Enter}");
    expect(await screen.findByRole("heading", { name: "Aún no tienes espacios" })).toBeTruthy();
    expect(location.pathname).toBe(`/e/${EMPRESA}/espacios`);
    expect(espacios.getAttribute("aria-current")).toBe("page");
  });

  it("CORE.R23 › estados de carga y de error comprensibles, con opción de reintentar", async () => {
    let fallar = true;
    conSesion({
      [`GET /empresas/${EMPRESA}/plan`]: () => (fallar ? { estado: 500, cuerpo: { error: { codigo: "error_interno", mensaje: "Algo salió mal. Inténtalo de nuevo." } } } : { cuerpo: PLAN }),
    });
    const u = userEvent.setup();
    render(<App />);
    expect((await screen.findByRole("alert")).textContent).toContain("Algo salió mal");
    fallar = false;
    await u.click(screen.getByRole("button", { name: "Reintentar" }));
    expect(await screen.findByText(/vigente hasta el 8 de junio de 2027/)).toBeTruthy();
  });

  it("PLAN.R08 › en modo consulta se avisa que no se puede editar", async () => {
    conSesion({ [`GET /empresas/${EMPRESA}/plan`]: { cuerpo: { plan: { ...PLAN.plan, estado: "consulta" } } } });
    render(<App />);
    expect(await screen.findByText(/Puedes ver tu información, pero no editarla/)).toBeTruthy();
  });

  it("CORE.R23 › Información sin datos lo dice claramente y orienta qué hacer", async () => {
    conSesion({
      [`GET /empresas/${EMPRESA}/comercial/indicadores`]: { cuerpo: {
        periodo: { desde: null, hasta: "2026-12-08" }, monedaReporte: "CLP", fechaConversion: "2026-12-08",
        totales: { ventas: 0, neto: "0", cobrado: "0", saldo: "0" }, porCliente: [], porProducto: [], porProyecto: [], porPeriodo: [], porEstadoPago: [],
        cotizaciones: { emitidas: 0, aceptadas: 0, rechazadas: 0, pendientes: 0, tasaAceptacion: null }, pipeline: null,
      } },
    });
    history.replaceState(null, "", `/e/${EMPRESA}/informacion`);
    render(<App />);
    expect(await screen.findByRole("heading", { name: "Aún no hay datos comerciales" })).toBeTruthy();
  });

  it("una ruta de otra empresa o desconocida vuelve al inicio de una empresa propia", async () => {
    conSesion();
    history.replaceState(null, "", "/e/22222222-2222-4222-8222-222222222222/inicio");
    render(<App />);
    await screen.findByRole("heading", { name: "Hola, Ana" });
    expect(location.pathname).toBe(`/e/${EMPRESA}/inicio`);
  });
});
