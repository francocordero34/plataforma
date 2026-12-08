import { createContext, type ReactNode, useContext } from "react";

/** Permite a una pantalla poner contenido en el panel contextual derecho del marco. */
export const PanelContexto = createContext<(contenido: ReactNode) => void>(() => undefined);
export const usePanel = () => useContext(PanelContexto);
