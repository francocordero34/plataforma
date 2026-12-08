import { type FormEvent, useRef, useState } from "react";
import { api, mensajeDe } from "../api";
import type { DefinicionCampo } from "../catalogo";
import { MensajeError } from "../componentes/basicos";

interface EspacioPropuesto { clave: string; nombre: string; descripcion: string; campos: DefinicionCampo[]; vistas: { nombre: string }[] }
interface Propuesta { espacios: EspacioPropuesto[] }
interface RespuestaPropuesta { propuesta: Propuesta; origen: string; aviso: string | null }
interface RespuestaAplicar { creados: { clave: string; nombre: string }[]; omitidos: string[]; ajustes: string[] }

type Paso = "contar" | "proponiendo" | "revisar" | "creando" | "listo";
const SUGERENCIAS = ["Clientes", "Ventas", "Productos", "Proyectos", "Tareas", "Encargos contables"];

/**
 * Asistente para armar los espacios de la empresa (AI.R01, CORE.R24–R25). Lo usan el onboarding y la
 * sección IA. El progreso refleja pasos reales (nada de esperas artificiales) y un reintento no duplica.
 */
export function Asistente({ empresaId, bienvenida, alTerminar }: { empresaId: string; bienvenida: boolean; alTerminar: () => void }) {
  const [paso, setPaso] = useState<Paso>("contar");
  const [descripcion, setDescripcion] = useState("");
  const [marcadas, setMarcadas] = useState<string[]>([]);
  const [r, setR] = useState<RespuestaPropuesta | null>(null);
  const [incluir, setIncluir] = useState<string[]>([]);
  const [resultado, setResultado] = useState<RespuestaAplicar | null>(null);
  const [error, setError] = useState<string | null>(null);
  // La misma clave en todos los reintentos de «Crear»: si el primer intento llegó, el segundo no duplica.
  const clave = useRef(crypto.randomUUID());
  const inicio = useRef(performance.now());

  async function proponer(e?: FormEvent) {
    e?.preventDefault();
    setError(null);
    setPaso("proponiendo");
    try {
      const texto = [descripcion.trim(), marcadas.length ? `Quiero gestionar: ${marcadas.join(", ")}.` : ""].filter(Boolean).join(" ");
      const res = await api<RespuestaPropuesta>("POST", `/empresas/${empresaId}/ia/propuesta-espacios`, { descripcion: texto });
      setR(res);
      setIncluir(res.propuesta.espacios.map((x) => x.clave));
      setPaso("revisar");
    } catch (err) {
      setError(mensajeDe(err));
      setPaso("contar");
    }
  }

  async function crear() {
    if (!r) return;
    setError(null);
    setPaso("creando");
    try {
      const res = await api<RespuestaAplicar>("POST", `/empresas/${empresaId}/ia/propuesta-espacios/aplicar`, { propuesta: r.propuesta, incluir }, { "idempotency-key": clave.current });
      setResultado(res);
      setPaso("listo");
    } catch (err) {
      setError(mensajeDe(err));
      setPaso("revisar");
    }
  }

  const pasos: { clave: Paso[]; texto: string }[] = [
    { clave: ["contar"], texto: "Cuéntanos de tu negocio" },
    { clave: ["proponiendo", "revisar"], texto: "Revisa la propuesta" },
    { clave: ["creando", "listo"], texto: "Preparamos tus espacios" },
  ];
  const indice = pasos.findIndex((p) => p.clave.includes(paso));

  return (
    <div className="asistente">
      <h1>{bienvenida ? "Preparemos tu espacio de trabajo" : "Asistente de espacios"}</h1>
      <ol className="progreso" aria-label="Avance">
        {pasos.map((p, i) => (
          <li key={p.texto} className={i < indice || paso === "listo" ? "hecho" : i === indice ? "actual" : undefined} aria-current={i === indice ? "step" : undefined}>
            {p.texto}{i < indice || paso === "listo" ? <span className="visualmente-oculto"> (listo)</span> : null}
          </li>
        ))}
      </ol>
      <p role="status" className="visualmente-oculto">
        {paso === "proponiendo" ? "Preparando la propuesta…" : paso === "creando" ? "Creando tus espacios…" : paso === "listo" ? "Tus espacios están listos." : ""}
      </p>
      {error && <MensajeError>{error}</MensajeError>}

      {(paso === "contar" || paso === "proponiendo") && (
        <form onSubmit={proponer} className="tarjeta formulario-registro">
          <div className="campo">
            <label htmlFor="descripcion">¿Qué hace tu negocio y qué quieres ordenar?</label>
            <textarea id="descripcion" rows={3} maxLength={400} value={descripcion} onChange={(e) => setDescripcion(e.target.value)}
              placeholder="Por ejemplo: tenemos una ferretería y queremos llevar clientes, ventas y tareas del equipo." />
            <p className="ayuda">Solo usamos este texto para proponerte espacios. No se guarda.</p>
          </div>
          <fieldset>
            <legend>O elige lo que quieres gestionar</legend>
            <div className="chips">
              {SUGERENCIAS.map((s) => (
                <label key={s} className="casilla chip">
                  <input type="checkbox" checked={marcadas.includes(s)} onChange={(e) => setMarcadas((x) => (e.target.checked ? [...x, s] : x.filter((y) => y !== s)))} />
                  {s}
                </label>
              ))}
            </div>
          </fieldset>
          <div className="acciones">
            <button type="submit" className="primario" disabled={paso === "proponiendo"}>{paso === "proponiendo" ? "Preparando la propuesta…" : "Ver propuesta"}</button>
            {bienvenida && <button type="button" className="secundario" onClick={alTerminar}>Prefiero empezar desde cero</button>}
          </div>
        </form>
      )}

      {paso === "revisar" && r && (
        <section className="tarjeta" aria-labelledby="titulo-propuesta">
          <h2 id="titulo-propuesta">Te proponemos estos espacios</h2>
          {r.aviso && <p className="aviso">{r.aviso}</p>}
          <ul className="propuesta">
            {r.propuesta.espacios.map((x) => (
              <li key={x.clave}>
                <label className="casilla">
                  <input type="checkbox" checked={incluir.includes(x.clave)} onChange={(e) => setIncluir((v) => (e.target.checked ? [...v, x.clave] : v.filter((k) => k !== x.clave)))} />
                  <strong>{x.nombre}</strong>
                </label>
                <p className="ayuda">{x.descripcion} Campos: {x.campos.map((c) => c.nombre).join(", ")}.</p>
              </li>
            ))}
          </ul>
          <p className="ayuda">Después podrás cambiar todo: nombres, campos y vistas.</p>
          <div className="acciones">
            <button type="button" className="primario" onClick={crear} disabled={!incluir.length}>Crear {incluir.length} espacios</button>
            <button type="button" className="secundario" onClick={() => setPaso("contar")}>Volver</button>
          </div>
        </section>
      )}

      {paso === "creando" && (
        <section className="tarjeta" aria-busy="true">
          <p className="destacado">¡Ve por un café o al baño, estamos preparando la casa!</p>
          <p className="ayuda">Creando tus espacios y sus vistas…</p>
        </section>
      )}

      {paso === "listo" && resultado && (
        <section className="tarjeta" aria-labelledby="titulo-listo">
          <h2 id="titulo-listo">Listo</h2>
          {resultado.creados.length > 0 && <p>Creamos: {resultado.creados.map((x) => x.nombre).join(", ")}.</p>}
          {resultado.omitidos.length > 0 && <p>Ya tenías: {resultado.omitidos.join(", ")}.</p>}
          {resultado.ajustes.map((a) => <p key={a} className="ayuda">{a}</p>)}
          <p className="ayuda">Tiempo total: {Math.max(1, Math.round((performance.now() - inicio.current) / 1000))} segundos.</p>
          <button type="button" className="primario" onClick={alTerminar}>Ir a mis espacios</button>
        </section>
      )}
    </div>
  );
}
