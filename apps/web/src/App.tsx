import { type ReactNode, useEffect, useState } from "react";
import { api, ErrorApi, type Yo } from "./api";
import { Cargando, MensajeError } from "./componentes/basicos";
import { Marco, SECCIONES } from "./componentes/Marco";
import { navegar, rutaDeEmpresa, useRuta } from "./navegacion";
import { Acceso } from "./pantallas/Acceso";
import { Asistente } from "./pantallas/Asistente";
import { Comercial } from "./pantallas/comercial/Comercial";
import { Finanzas } from "./pantallas/finanzas/Finanzas";
import { Compras } from "./pantallas/compras/Compras";
import { OrdenCompraPublica } from "./pantallas/OrdenCompraPublica";
import { CotizacionPublica } from "./pantallas/CotizacionPublica";
import { Informacion } from "./pantallas/Informacion";
import { Configuracion } from "./pantallas/Configuracion";
import { Espacio } from "./pantallas/Espacio";
import { Espacios } from "./pantallas/Espacios";
import { NuevoEspacio } from "./pantallas/NuevoEspacio";
import { PanelContexto } from "./panel";
import { Inicio } from "./pantallas/Inicio";
import { NuevaEmpresa } from "./pantallas/NuevaEmpresa";
import { useCarga } from "./useCarga";

/** Las páginas públicas de cotización y de orden de compra no necesitan cuenta: se atiende antes que todo lo demás. */
export function App() {
  const ruta = useRuta();
  const publica = /^\/c\/([A-Za-z0-9_-]{20,})\/?$/.exec(ruta);
  if (publica) return <CotizacionPublica token={publica[1]!} />;
  const ordenPublica = /^\/oc\/([A-Za-z0-9_-]{20,})\/?$/.exec(ruta);
  if (ordenPublica) return <OrdenCompraPublica token={ordenPublica[1]!} />;
  return <AppPrivada />;
}

function AppPrivada() {
  const ruta = useRuta();
  const [panel, setPanel] = useState<ReactNode>(null);
  useEffect(() => setPanel(null), [ruta]);
  const yo = useCarga(
    () => api<Yo>("GET", "/yo").catch((e) => { if (e instanceof ErrorApi && e.estado === 401) return null; throw e; }),
    [],
  );
  const datos = yo.datos;
  const enEmpresa = rutaDeEmpresa(ruta);
  const empresa = datos && enEmpresa ? datos.empresas.find((e) => e.empresaId === enEmpresa.empresaId) : undefined;
  // «bienvenida» es el onboarding: no aparece en el menú, pero vive dentro del marco de la empresa.
  const seccion = enEmpresa?.seccion === "bienvenida" ? { clave: "bienvenida", nombre: "Bienvenida" } : SECCIONES.find((s) => s.clave === enEmpresa?.seccion);

  // Redirecciones: sin empresa → crearla; ruta desconocida → primera empresa.
  useEffect(() => {
    // Mientras se recargan los datos (por ejemplo, tras crear una empresa) no se redirige con datos viejos.
    if (!datos || yo.cargando || ruta === "/empresas/nueva") return;
    if (datos.empresas.length === 0) navegar("/empresas/nueva", true);
    else if (!empresa || !seccion) navegar(`/e/${datos.empresas[0]!.empresaId}/inicio`, true);
  }, [datos, yo.cargando, empresa, seccion, ruta]);

  // El título de la pestaña acompaña a la sección, para lectores de pantalla y para el historial.
  useEffect(() => {
    document.title = [seccion?.nombre, empresa?.nombre].filter(Boolean).join(" · ") || document.title;
  }, [seccion, empresa]);

  if (yo.cargando && !datos) return <Cargando />;
  if (yo.error) return <main id="contenido" className="acceso"><MensajeError>{yo.error}</MensajeError></main>;
  if (!datos) return <Acceso alEntrar={yo.recargar} />;

  if (ruta === "/empresas/nueva" || datos.empresas.length === 0) {
    return (
      <NuevaEmpresa
        alCrear={(id) => { navegar(`/e/${id}/bienvenida`); yo.recargar(); }}
        {...(datos.empresas.length ? { alCancelar: () => history.back() } : {})}
      />
    );
  }
  if (!empresa || !seccion) return <Cargando />;

  const salir = async () => {
    await api("DELETE", "/sesion").catch(() => undefined);
    navegar("/", true);
    yo.recargar();
  };

  return (
    <PanelContexto.Provider value={setPanel}>
    <Marco empresa={empresa} empresas={datos.empresas} seccion={seccion.clave} alSalir={salir} panel={panel}>
      {seccion.clave === "inicio" && <Inicio empresaId={empresa.empresaId} nombre={datos.usuario.nombre ?? empresa.nombre} />}
      {seccion.clave === "espacios" && !enEmpresa?.resto && <Espacios empresaId={empresa.empresaId} />}
      {seccion.clave === "espacios" && enEmpresa?.resto === "nuevo" && <NuevoEspacio empresaId={empresa.empresaId} />}
      {seccion.clave === "espacios" && enEmpresa?.resto && (enEmpresa.resto === "comercial" || enEmpresa.resto.startsWith("comercial/")) && (
        <Comercial empresaId={empresa.empresaId} resto={enEmpresa.resto} />
      )}
      {seccion.clave === "espacios" && enEmpresa?.resto && (enEmpresa.resto === "finanzas" || enEmpresa.resto.startsWith("finanzas/")) && (
        <Finanzas empresaId={empresa.empresaId} resto={enEmpresa.resto} />
      )}
      {seccion.clave === "espacios" && enEmpresa?.resto && (enEmpresa.resto === "compras" || enEmpresa.resto.startsWith("compras/")) && (
        <Compras empresaId={empresa.empresaId} resto={enEmpresa.resto} />
      )}
      {seccion.clave === "espacios" && enEmpresa?.resto && !["nuevo", "comercial", "finanzas", "compras"].includes(enEmpresa.resto) && !enEmpresa.resto.includes("/") && (
        <Espacio key={enEmpresa.resto} empresaId={empresa.empresaId} clave={enEmpresa.resto} />
      )}
      {seccion.clave === "informacion" && <Informacion empresaId={empresa.empresaId} />}
      {seccion.clave === "bienvenida" && (
        <Asistente empresaId={empresa.empresaId} bienvenida alTerminar={() => navegar(`/e/${empresa.empresaId}/espacios`)} />
      )}
      {seccion.clave === "ia" && (
        <Asistente key={ruta} empresaId={empresa.empresaId} bienvenida={false} alTerminar={() => navegar(`/e/${empresa.empresaId}/espacios`)} />
      )}
      {seccion.clave === "configuracion" && <Configuracion empresa={empresa} />}
    </Marco>
    </PanelContexto.Provider>
  );
}
