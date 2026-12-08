import { type AnchorHTMLAttributes, type InputHTMLAttributes, type ReactNode, useId } from "react";
import { navegar } from "../navegacion";

/** Enlace interno: navega sin recargar, pero sigue siendo un <a> real (teclado, abrir en otra pestaña). */
export function Enlace({ href, children, ...resto }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
  return (
    <a
      href={href}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
        e.preventDefault();
        navegar(href);
      }}
      {...resto}
    >
      {children}
    </a>
  );
}

export function Cargando({ texto = "Cargando…" }: { texto?: string }) {
  return <p role="status" className="estado-cargando">{texto}</p>;
}

export function MensajeError({ children }: { children: ReactNode }) {
  return <div role="alert" className="estado-error">{children}</div>;
}

export function Vacio({ titulo, children }: { titulo: string; children?: ReactNode }) {
  return (
    <div className="estado-vacio">
      <h2>{titulo}</h2>
      {children}
    </div>
  );
}

/** Campo con etiqueta visible, ayuda y error asociados para lectores de pantalla (CORE.R23). */
export function Campo({ etiqueta, ayuda, error, ...input }: InputHTMLAttributes<HTMLInputElement> & { etiqueta: string; ayuda?: string; error?: string | undefined }) {
  const id = useId();
  const describe = [ayuda && `${id}-ayuda`, error && `${id}-error`].filter(Boolean).join(" ") || undefined;
  return (
    <div className="campo">
      <label htmlFor={id}>{etiqueta}</label>
      <input id={id} aria-invalid={error ? true : undefined} aria-describedby={describe} {...input} />
      {ayuda && <p id={`${id}-ayuda`} className="ayuda">{ayuda}</p>}
      {error && <p id={`${id}-error`} className="error-campo">{error}</p>}
    </div>
  );
}
