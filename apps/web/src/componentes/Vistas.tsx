import { useState } from "react";
import { api, mensajeDe } from "../api";
import { type DefinicionCampo, formatear, type Objeto } from "../catalogo";
import { MensajeError } from "./basicos";

export interface DatosTabla {
  columnas: { clave: string; nombre: string; tipo: DefinicionCampo["tipo"] }[];
  filas: { id: string; version: number; valores: Record<string, unknown> }[];
  truncado: boolean;
}
export interface DatosKanban {
  columnas: { valor: string | null; nombre: string; tarjetas: { id: string; version: number; titulo: unknown }[] }[];
  truncado: boolean;
}

/** Tabla accesible: encabezados con scope y una acción por fila para abrir el registro. */
export function VistaTabla({ datos, nombre, alAbrir }: { datos: DatosTabla; nombre: string; alAbrir: (id: string) => void }) {
  if (!datos.filas.length) return <p className="estado-vacio">Todavía no hay registros. Usa «Nuevo registro» para crear el primero.</p>;
  return (
    <div className="tabla-desplazable">
      <table>
        <caption className="visualmente-oculto">{nombre}</caption>
        <thead>
          <tr>
            {datos.columnas.map((c) => <th key={c.clave} scope="col">{c.nombre}</th>)}
            <th scope="col"><span className="visualmente-oculto">Acciones</span></th>
          </tr>
        </thead>
        <tbody>
          {datos.filas.map((f) => (
            <tr key={f.id}>
              {datos.columnas.map((c) => <td key={c.clave} className={c.tipo === "dinero" || c.tipo === "numero" ? "numero" : undefined}>{formatear(f.valores[c.clave], c)}</td>)}
              <td><button type="button" className="enlace" aria-label="Abrir registro" onClick={() => alAbrir(f.id)}>Abrir</button></td>
            </tr>
          ))}
        </tbody>
      </table>
      {datos.truncado && <p className="ayuda">Se muestran los primeros 1.000 registros. Usa filtros para acotar.</p>}
    </div>
  );
}

/**
 * Kanban: mover una tarjeta cambia el campo de agrupación del mismo registro (sin duplicarlo).
 * El cambio se hace con un selector, que funciona con teclado y lector de pantalla; las reglas de
 * proceso de la API (transiciones permitidas) siguen aplicando y su mensaje se muestra tal cual.
 */
export function VistaKanban({ datos, empresaId, agruparPor, soloLectura, alAbrir, alCambiar }: {
  datos: DatosKanban; empresaId: string; agruparPor: string; soloLectura: boolean; alAbrir: (id: string) => void; alCambiar: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [moviendo, setMoviendo] = useState<string | null>(null);

  async function mover(t: { id: string; version: number }, hacia: string) {
    setError(null);
    setMoviendo(t.id);
    try {
      await api<{ objeto: Objeto }>("PATCH", `/empresas/${empresaId}/objetos/${t.id}`, { atributos: { [agruparPor]: hacia === "" ? null : hacia } }, { "if-match": `"${t.version}"` });
      alCambiar();
    } catch (err) {
      setError(mensajeDe(err));
    } finally {
      setMoviendo(null);
    }
  }

  return (
    <>
      {error && <MensajeError>{error}</MensajeError>}
      <div className="kanban">
        {datos.columnas.map((col) => (
          <section key={col.valor ?? "__sin"} className="kanban-columna" aria-label={`${col.nombre}, ${col.tarjetas.length} registros`}>
            <h3>{col.nombre} <span className="contador">{col.tarjetas.length}</span></h3>
            <ul>
              {col.tarjetas.map((t) => {
                const titulo = t.titulo ? String(t.titulo) : "Sin título";
                return (
                  <li key={t.id} className="kanban-tarjeta">
                    <button type="button" className="enlace" onClick={() => alAbrir(t.id)}>{titulo}</button>
                    {!soloLectura && (
                      <label>
                        <span className="visualmente-oculto">Mover «{titulo}» a</span>
                        <select
                          value={col.valor ?? ""}
                          disabled={moviendo === t.id}
                          onChange={(e) => mover(t, e.target.value)}
                        >
                          {datos.columnas.map((c) => <option key={c.valor ?? "__sin"} value={c.valor ?? ""}>{c.nombre}</option>)}
                        </select>
                      </label>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
    </>
  );
}
