import { type FormEvent, useState } from "react";
import { api, mensajeDe } from "../api";
import { claveDesde, type TipoCampo } from "../catalogo";
import { Campo, Enlace, MensajeError } from "../componentes/basicos";
import { navegar } from "../navegacion";
import { useCarga } from "../useCarga";

interface Fila { nombre: string; tipo: TipoCampo; obligatorio: boolean; opciones: string; destino: string }
const TIPOS: { valor: TipoCampo; nombre: string }[] = [
  { valor: "texto", nombre: "Texto" },
  { valor: "numero", nombre: "Número" },
  { valor: "dinero", nombre: "Monto en dinero" },
  { valor: "fecha", nombre: "Fecha" },
  { valor: "booleano", nombre: "Sí / No" },
  { valor: "opcion", nombre: "Lista de opciones" },
  { valor: "referencia", nombre: "Vínculo a otro espacio" },
];
const filaVacia = (): Fila => ({ nombre: "", tipo: "texto", obligatorio: false, opciones: "", destino: "" });

/** Editor sin código de un espacio: nombre y campos (CORE.R04). Crea además una tabla con todos los campos. */
export function NuevoEspacio({ empresaId }: { empresaId: string }) {
  const tipos = useCarga(() => api<{ tipos: { clave: string; nombre: string }[] }>("GET", `/empresas/${empresaId}/tipos`), [empresaId]);
  const [nombre, setNombre] = useState("");
  const [filas, setFilas] = useState<Fila[]>([{ ...filaVacia(), nombre: "Nombre", obligatorio: true }]);
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const cambiar = (i: number, f: Partial<Fila>) => setFilas((x) => x.map((y, j) => (j === i ? { ...y, ...f } : y)));

  async function enviar(e: FormEvent) {
    e.preventDefault();
    const problemas: string[] = [];
    if (!nombre.trim()) problemas.push("Ponle un nombre al espacio.");
    const usadas = new Set<string>();
    const campos = filas.filter((f) => f.nombre.trim()).map((f) => {
      let clave = claveDesde(f.nombre);
      for (let n = 2; usadas.has(clave); n++) clave = `${claveDesde(f.nombre).slice(0, 36)}_${n}`;
      usadas.add(clave);
      const opciones = f.opciones.split(",").map((o) => o.trim()).filter(Boolean);
      if (f.tipo === "opcion" && !opciones.length) problemas.push(`Escribe las opciones de «${f.nombre}», separadas por comas.`);
      if (f.tipo === "referencia" && !f.destino) problemas.push(`Elige a qué espacio se vincula «${f.nombre}».`);
      return {
        clave, nombre: f.nombre.trim(), tipo: f.tipo, obligatorio: f.obligatorio,
        ...(f.tipo === "opcion" ? { opciones } : {}),
        ...(f.tipo === "referencia" ? { destino: f.destino } : {}),
      };
    });
    if (!campos.length) problemas.push("Agrega al menos un campo.");
    if (problemas.length) { setError(problemas.join(" ")); return; }
    setError(null);
    setEnviando(true);
    try {
      const existentes = new Set([...(tipos.datos?.tipos.map((t) => t.clave) ?? []), "nuevo"]);
      let clave = claveDesde(nombre);
      for (let n = 2; existentes.has(clave); n++) clave = `${claveDesde(nombre).slice(0, 36)}_${n}`;
      await api("POST", `/empresas/${empresaId}/tipos`, { clave, nombre: nombre.trim(), campos });
      await api("POST", `/empresas/${empresaId}/tipos/${clave}/vistas`, {
        nombre: "Todos", config: { tipo: "tabla", columnas: campos.slice(0, 50).map((c) => c.clave) },
      });
      const opcion = campos.find((c) => c.tipo === "opcion");
      if (opcion) {
        await api("POST", `/empresas/${empresaId}/tipos/${clave}/vistas`, {
          nombre: `Por ${opcion.nombre.toLowerCase()}`, config: { tipo: "kanban", agruparPor: opcion.clave, titulo: campos[0]!.clave },
        });
      }
      navegar(`/e/${empresaId}/espacios/${clave}`);
    } catch (err) {
      setError(mensajeDe(err));
    } finally {
      setEnviando(false);
    }
  }

  return (
    <>
      <p className="migas"><Enlace href={`/e/${empresaId}/espacios`}>Espacios</Enlace> / Nuevo</p>
      <h1>Nuevo espacio</h1>
      <form onSubmit={enviar} noValidate className="editor-espacio">
        {error && <MensajeError>{error}</MensajeError>}
        <Campo etiqueta="Nombre del espacio" ayuda="Por ejemplo: Clientes, Productos, Tareas." value={nombre} onChange={(e) => setNombre(e.target.value)} />
        <fieldset>
          <legend>Campos</legend>
          {filas.map((f, i) => (
            <div key={i} className="fila-campo" role="group" aria-label={`Campo ${i + 1}`}>
              <Campo etiqueta="Nombre del campo" value={f.nombre} onChange={(e) => cambiar(i, { nombre: e.target.value })} />
              <div className="campo">
                <label htmlFor={`tipo-${i}`}>Tipo</label>
                <select id={`tipo-${i}`} value={f.tipo} onChange={(e) => cambiar(i, { tipo: e.target.value as TipoCampo })}>
                  {TIPOS.map((t) => <option key={t.valor} value={t.valor}>{t.nombre}</option>)}
                </select>
              </div>
              {f.tipo === "opcion" && (
                <Campo etiqueta="Opciones" ayuda="Separadas por comas." value={f.opciones} onChange={(e) => cambiar(i, { opciones: e.target.value })} />
              )}
              {f.tipo === "referencia" && (
                <div className="campo">
                  <label htmlFor={`destino-${i}`}>Se vincula con</label>
                  <select id={`destino-${i}`} value={f.destino} onChange={(e) => cambiar(i, { destino: e.target.value })}>
                    <option value="">—</option>
                    {tipos.datos?.tipos.map((t) => <option key={t.clave} value={t.clave}>{t.nombre}</option>)}
                  </select>
                </div>
              )}
              <label className="casilla">
                <input type="checkbox" checked={f.obligatorio} onChange={(e) => cambiar(i, { obligatorio: e.target.checked })} /> Obligatorio
              </label>
              {filas.length > 1 && (
                <button type="button" className="enlace" onClick={() => setFilas((x) => x.filter((_, j) => j !== i))}>
                  Quitar<span className="visualmente-oculto"> el campo {f.nombre || i + 1}</span>
                </button>
              )}
            </div>
          ))}
          <button type="button" className="secundario" onClick={() => setFilas((x) => [...x, filaVacia()])}>Agregar campo</button>
        </fieldset>
        <div className="acciones">
          <button type="submit" className="primario" disabled={enviando}>{enviando ? "Creando…" : "Crear espacio"}</button>
        </div>
      </form>
    </>
  );
}
