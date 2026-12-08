import { type ReactNode, useEffect, useState } from "react";
import { api, ErrorApi, type Yo } from "./api";
import { Cargando, MensajeError } from "./componentes/basicos";
import { Marco, SECCIONES } from "./componentes/Marco";
import { navegar, rutaDeEmpresa, useRuta } from "./navegacion";
import { Acceso } from "./pantallas/Acceso";
import { Asistente } from "./pantallas/Asistente";
import { Configuracion } from "./pantallas/Configuracion";
import { Espacio } from "./pantallas/Espacio";
import { Espacios } from "./pantallas/Espacios";
import { NuevoEspacio } from "./pantallas/NuevoEspacio";
import { PanelContexto } from "./panel";
import { Inicio } from "./pantallas/Inicio";
import { NuevaEmpresa } from "./pantallas/NuevaEmpresa";
import { Proximamente } from "./pantallas/Proximamente";
import { useCarga } from "./useCarga";

export function App() {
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
      {seccion.clave === "espacios" && enEmpresa?.resto && enEmpresa.resto !== "nuevo" && (
        <Espacio key={enEmpresa.resto} empresaId={empresa.empresaId} clave={enEmpresa.resto} />
      )}
      {seccion.clave === "informacion" && (
        <Proximamente titulo="Información" descripcion="Aquí verás indicadores y reportes de tu negocio, con acceso al origen de cada valor." />
      )}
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
