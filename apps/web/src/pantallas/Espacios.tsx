import { api } from "../api";
import { Cargando, MensajeError, Vacio } from "../componentes/basicos";
import { useCarga } from "../useCarga";

interface Tipo { clave: string; nombre: string; version: number }

/** Lista de espacios (tipos de objeto). Las vistas de cada espacio llegan en 3b. */
export function Espacios({ empresaId }: { empresaId: string }) {
  const tipos = useCarga(() => api<{ tipos: Tipo[] }>("GET", `/empresas/${empresaId}/tipos`), [empresaId]);
  return (
    <>
      <h1>Espacios</h1>
      {tipos.cargando && <Cargando />}
      {tipos.error && <MensajeError>{tipos.error}</MensajeError>}
      {tipos.datos && tipos.datos.tipos.length === 0 && (
        <Vacio titulo="Aún no tienes espacios">
          <p>Un espacio agrupa lo que gestionas: clientes, productos, ventas o tareas. Pronto podrás crearlos desde aquí o con ayuda de la IA.</p>
        </Vacio>
      )}
      {tipos.datos && tipos.datos.tipos.length > 0 && (
        <ul className="lista-tarjetas">
          {tipos.datos.tipos.map((t) => <li key={t.clave} className="tarjeta"><h2>{t.nombre}</h2></li>)}
        </ul>
      )}
    </>
  );
}
