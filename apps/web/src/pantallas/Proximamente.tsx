import { Vacio } from "../componentes/basicos";

/** Secciones que llegan en fases posteriores: se dice claramente, sin simular que funcionan. */
export function Proximamente({ titulo, descripcion }: { titulo: string; descripcion: string }) {
  return (
    <>
      <h1>{titulo}</h1>
      <Vacio titulo="Esta sección todavía no está disponible">
        <p>{descripcion}</p>
      </Vacio>
    </>
  );
}
