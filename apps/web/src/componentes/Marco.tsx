import type { ReactNode } from "react";
import type { EmpresaResumen } from "../api";
import { NOMBRE_PRODUCTO } from "../marca";
import { Enlace } from "./basicos";

export const SECCIONES = [
  { clave: "inicio", nombre: "Inicio" },
  { clave: "espacios", nombre: "Espacios" },
  { clave: "informacion", nombre: "Información" },
  { clave: "ia", nombre: "IA" },
  { clave: "configuracion", nombre: "Configuración" },
] as const;

/**
 * Estructura de la web de escritorio (CORE.R22): navegación izquierda, área central y panel
 * contextual derecho opcional. Incluye un enlace para saltar al contenido (CORE.R23).
 */
export function Marco(props: {
  empresa: EmpresaResumen;
  empresas: EmpresaResumen[];
  seccion: string;
  panel?: ReactNode;
  alSalir: () => void;
  children: ReactNode;
}) {
  const { empresa, empresas, seccion, panel, alSalir, children } = props;
  return (
    <div className={panel ? "marco con-panel" : "marco"}>
      <a className="saltar" href="#contenido">Saltar al contenido</a>
      <nav className="navegacion" aria-label="Principal">
        <p className="producto">{NOMBRE_PRODUCTO}</p>
        <p className="empresa-actual">
          <span className="visualmente-oculto">Empresa: </span>{empresa.nombre}
        </p>
        <ul>
          {SECCIONES.map((s) => (
            <li key={s.clave}>
              <Enlace href={`/e/${empresa.empresaId}/${s.clave}`} aria-current={seccion === s.clave ? "page" : undefined}>
                {s.nombre}
              </Enlace>
            </li>
          ))}
        </ul>
        {empresas.length > 1 && (
          <details className="otras-empresas">
            <summary>Cambiar de empresa</summary>
            <ul>
              {empresas.filter((e) => e.empresaId !== empresa.empresaId).map((e) => (
                <li key={e.empresaId}><Enlace href={`/e/${e.empresaId}/inicio`}>{e.nombre}</Enlace></li>
              ))}
            </ul>
          </details>
        )}
        <button type="button" className="secundario salir" onClick={alSalir}>Cerrar sesión</button>
      </nav>
      <main id="contenido" tabIndex={-1} className="central">{children}</main>
      {panel && <aside className="panel" aria-label="Panel contextual">{panel}</aside>}
    </div>
  );
}
