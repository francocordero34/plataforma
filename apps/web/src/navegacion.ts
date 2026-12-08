import { useEffect, useState } from "react";

/** Enrutador mínimo sobre la History API: evita una dependencia mientras las rutas sean pocas. */
export function navegar(ruta: string, reemplazar = false) {
  if (reemplazar) history.replaceState(null, "", ruta);
  else history.pushState(null, "", ruta);
  window.dispatchEvent(new PopStateEvent("popstate"));
}

export function useRuta(): string {
  const [ruta, setRuta] = useState(location.pathname);
  useEffect(() => {
    const cambio = () => setRuta(location.pathname);
    window.addEventListener("popstate", cambio);
    return () => window.removeEventListener("popstate", cambio);
  }, []);
  return ruta;
}

/** "/e/:empresaId/seccion/resto" → { empresaId, seccion, resto }. El resto puede tener varios tramos. */
export function rutaDeEmpresa(ruta: string): { empresaId: string; seccion: string; resto: string | null } | null {
  const m = /^\/e\/([0-9a-f-]{36})(?:\/([a-z]+)(?:\/([a-z0-9_-]+(?:\/[a-z0-9_-]+)*))?)?\/?$/.exec(ruta);
  return m ? { empresaId: m[1]!, seccion: m[2] ?? "inicio", resto: m[3] ?? null } : null;
}
