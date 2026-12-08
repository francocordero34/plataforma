import { useCallback, useEffect, useState } from "react";
import { mensajeDe } from "./api";

/** Carga datos con estados explícitos de carga, error y vacío (CORE.R23). */
export function useCarga<T>(cargar: () => Promise<T>, deps: unknown[]) {
  const [estado, setEstado] = useState<{ datos: T | null; error: string | null; cargando: boolean }>({ datos: null, error: null, cargando: true });
  const [vuelta, setVuelta] = useState(0);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const fn = useCallback(cargar, deps);
  useEffect(() => {
    let vigente = true;
    setEstado((e) => ({ ...e, cargando: true, error: null }));
    fn().then(
      (datos) => vigente && setEstado({ datos, error: null, cargando: false }),
      (err) => vigente && setEstado({ datos: null, error: mensajeDe(err), cargando: false }),
    );
    return () => { vigente = false; };
  }, [fn, vuelta]);
  // Marca la carga en el mismo render que la pide, para que nadie actúe con los datos anteriores.
  const recargar = () => { setEstado((e) => ({ ...e, cargando: true })); setVuelta((v) => v + 1); };
  return { ...estado, recargar };
}
