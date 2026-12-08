import { type FormEvent, useEffect, useState } from "react";
import { api, mensajeDe, type Plan } from "../api";
import { type Objeto, type TipoVigente } from "../catalogo";
import { Campo, Cargando, Enlace, MensajeError } from "../componentes/basicos";
import { FormularioRegistro } from "../componentes/FormularioRegistro";
import { type DatosKanban, type DatosTabla, VistaKanban, VistaTabla } from "../componentes/Vistas";
import { usePanel } from "../panel";
import { useCarga } from "../useCarga";

interface VistaResumen { id: string; nombre: string; tipoVista: string; version: number }
type ConfigVista =
  | { tipo: "tabla"; columnas: string[] }
  | { tipo: "kanban"; agruparPor: string; titulo: string }
  | { tipo: "formulario"; secciones: { titulo: string; campos: string[] }[] }
  | { tipo: string };

const NOMBRES_VISTA: Record<string, string> = {
  tabla: "Tabla", kanban: "Kanban", calendario: "Calendario", gantt: "Gantt", diagrama: "Diagrama", formulario: "Formulario", documento: "Documento",
};

/** Un espacio (tipo de objeto) con sus vistas. Todas las vistas muestran los mismos registros (CORE.R06). */
export function Espacio({ empresaId, clave }: { empresaId: string; clave: string }) {
  const setPanel = usePanel();
  const base = `/empresas/${empresaId}`;
  const tipo = useCarga(() => api<{ tipo: TipoVigente }>("GET", `${base}/tipos/${clave}`), [empresaId, clave]);
  const vistas = useCarga(() => api<{ vistas: VistaResumen[] }>("GET", `${base}/tipos/${clave}/vistas`), [empresaId, clave]);
  const plan = useCarga(() => api<{ plan: Plan }>("GET", `${base}/plan`), [empresaId]);
  const [vistaId, setVistaId] = useState<string | null>(null);
  const [vuelta, setVuelta] = useState(0);

  const visibles = (vistas.datos?.vistas ?? []).filter((v) => v.tipoVista !== "formulario" && v.tipoVista !== "documento");
  const actual = visibles.find((v) => v.id === vistaId) ?? visibles[0] ?? null;
  const formulario = (vistas.datos?.vistas ?? []).find((v) => v.tipoVista === "formulario");
  const soloLectura = plan.datos ? plan.datos.plan.estado === "consulta" || !plan.datos.plan.entitlements.editar : true;

  const datos = useCarga(async () => {
    if (!actual) {
      // Sin vistas guardadas: tabla automática con todos los campos, leída de la lista de registros.
      const [t, l] = await Promise.all([
        api<{ tipo: TipoVigente }>("GET", `${base}/tipos/${clave}`),
        api<{ objetos: Objeto[]; siguiente?: string }>("GET", `${base}/tipos/${clave}/objetos?limite=200`),
      ]);
      const tabla: DatosTabla = {
        columnas: t.tipo.campos.map((c) => ({ clave: c.clave, nombre: c.nombre, tipo: c.tipo })),
        filas: l.objetos.map((o) => ({ id: o.id, version: o.version, valores: o.atributos })),
        truncado: Boolean(l.siguiente),
      };
      return { tipoVista: "tabla", config: null as ConfigVista | null, datos: tabla as unknown };
    }
    const [d, v] = await Promise.all([
      api<{ datos: unknown }>("GET", `${base}/vistas/${actual.id}/datos`),
      api<{ vista: { config: ConfigVista } }>("GET", `${base}/vistas/${actual.id}`),
    ]);
    return { tipoVista: actual.tipoVista, config: v.vista.config, datos: d.datos };
  }, [empresaId, clave, actual?.id, vuelta]);

  const secciones = useCarga(async () => {
    if (!formulario) return undefined;
    const v = await api<{ vista: { config: ConfigVista } }>("GET", `${base}/vistas/${formulario.id}`);
    return "secciones" in v.vista.config ? v.vista.config.secciones : undefined;
  }, [empresaId, formulario?.id]);

  useEffect(() => () => setPanel(null), [setPanel]);

  const refrescar = () => { setPanel(null); setVuelta((n) => n + 1); };

  async function abrir(id: string | null) {
    if (!tipo.datos) return;
    let objeto: Objeto | null = null;
    if (id) {
      try { objeto = (await api<{ objeto: Objeto }>("GET", `${base}/objetos/${id}`)).objeto; }
      catch (err) { setPanel(<MensajeError>{mensajeDe(err)}</MensajeError>); return; }
    }
    setPanel(
      <FormularioRegistro
        key={objeto ? `${objeto.id}-${objeto.version}` : `nuevo-${Date.now()}`}
        empresaId={empresaId}
        tipo={tipo.datos.tipo}
        objeto={objeto}
        secciones={secciones.datos ?? undefined}
        soloLectura={soloLectura}
        alGuardar={refrescar}
        alCancelar={() => setPanel(null)}
      />,
    );
  }

  if (tipo.cargando || vistas.cargando) return <Cargando />;
  if (tipo.error) return <MensajeError>{tipo.error}</MensajeError>;
  if (!tipo.datos) return null;
  const t = tipo.datos.tipo;

  return (
    <>
      <p className="migas"><Enlace href={`/e/${empresaId}/espacios`}>Espacios</Enlace> / {t.nombre}</p>
      <div className="encabezado">
        <h1>{t.nombre}</h1>
        <div className="acciones">
          {!soloLectura && <button type="button" className="primario" onClick={() => abrir(null)}>Nuevo registro</button>}
          {!soloLectura && (
            <button type="button" className="secundario" onClick={() => setPanel(<NuevaVista empresaId={empresaId} tipo={t} alCrear={(id) => { setVistaId(id); setPanel(null); vistas.recargar(); }} alCancelar={() => setPanel(null)} />)}>
              Agregar vista
            </button>
          )}
        </div>
      </div>
      {soloLectura && plan.datos && <p className="aviso">Puedes ver los registros, pero tu plan no permite editarlos ahora.</p>}

      {visibles.length > 0 && (
        <nav aria-label="Vistas" className="pestanas">
          <ul>
            {visibles.map((v) => (
              <li key={v.id}>
                <button type="button" aria-current={actual?.id === v.id ? "true" : undefined} onClick={() => setVistaId(v.id)}>
                  {v.nombre} <span className="visualmente-oculto">({NOMBRES_VISTA[v.tipoVista] ?? v.tipoVista})</span>
                </button>
              </li>
            ))}
          </ul>
        </nav>
      )}

      {datos.cargando && <Cargando texto="Cargando registros…" />}
      {datos.error && <MensajeError>{datos.error}</MensajeError>}
      {datos.datos && !datos.cargando && (() => {
        const d = datos.datos;
        if (d.tipoVista === "tabla") return <VistaTabla datos={d.datos as DatosTabla} nombre={actual?.nombre ?? t.nombre} alAbrir={abrir} />;
        if (d.tipoVista === "kanban" && d.config && "agruparPor" in d.config) {
          return <VistaKanban datos={d.datos as DatosKanban} empresaId={empresaId} agruparPor={d.config.agruparPor} soloLectura={soloLectura} alAbrir={abrir} alCambiar={refrescar} />;
        }
        return (
          <p className="estado-vacio">
            La vista {NOMBRES_VISTA[d.tipoVista]?.toLowerCase() ?? d.tipoVista} ya guarda su configuración, pero su pantalla llega en una próxima entrega.
            Mientras tanto, usa una tabla o un Kanban.
          </p>
        );
      })()}
    </>
  );
}

/** Crear una vista de tabla o Kanban sobre el mismo tipo, sin copiar registros. */
function NuevaVista({ empresaId, tipo, alCrear, alCancelar }: { empresaId: string; tipo: TipoVigente; alCrear: (id: string) => void; alCancelar: () => void }) {
  const opciones = tipo.campos.filter((c) => c.tipo === "opcion");
  const [clase, setClase] = useState<"tabla" | "kanban">("tabla");
  const [nombre, setNombre] = useState("");
  const [columnas, setColumnas] = useState<string[]>(tipo.campos.slice(0, 8).map((c) => c.clave));
  const [agruparPor, setAgruparPor] = useState(opciones[0]?.clave ?? "");
  const [titulo, setTitulo] = useState(tipo.campos.find((c) => c.tipo === "texto")?.clave ?? tipo.campos[0]?.clave ?? "");
  const [error, setError] = useState<string | null>(null);

  async function enviar(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const config = clase === "tabla" ? { tipo: "tabla", columnas } : { tipo: "kanban", agruparPor, titulo };
    try {
      const r = await api<{ vista: { id: string } }>("POST", `/empresas/${empresaId}/tipos/${tipo.clave}/vistas`, {
        nombre: nombre.trim() || (clase === "tabla" ? "Tabla" : "Kanban"),
        config,
      });
      alCrear(r.vista.id);
    } catch (err) {
      setError(mensajeDe(err));
    }
  }

  return (
    <form onSubmit={enviar} noValidate className="formulario-registro">
      <h2>Nueva vista</h2>
      {error && <MensajeError>{error}</MensajeError>}
      <fieldset>
        <legend>Tipo de vista</legend>
        <label className="casilla"><input type="radio" name="clase" checked={clase === "tabla"} onChange={() => setClase("tabla")} /> Tabla</label>
        <label className="casilla">
          <input type="radio" name="clase" checked={clase === "kanban"} disabled={!opciones.length} onChange={() => setClase("kanban")} /> Kanban
        </label>
        {!opciones.length && <p className="ayuda">Para un Kanban, el espacio necesita un campo de opciones (por ejemplo, Estado).</p>}
      </fieldset>
      <Campo etiqueta="Nombre de la vista" value={nombre} onChange={(e) => setNombre(e.target.value)} placeholder={clase === "tabla" ? "Tabla" : "Kanban"} />
      {clase === "tabla" ? (
        <fieldset>
          <legend>Columnas</legend>
          {tipo.campos.map((c) => (
            <label key={c.clave} className="casilla">
              <input
                type="checkbox"
                checked={columnas.includes(c.clave)}
                onChange={(e) => setColumnas((x) => (e.target.checked ? [...x, c.clave] : x.filter((k) => k !== c.clave)))}
              />
              {c.nombre}
            </label>
          ))}
        </fieldset>
      ) : (
        <>
          <div className="campo">
            <label htmlFor="agrupar">Columnas según</label>
            <select id="agrupar" value={agruparPor} onChange={(e) => setAgruparPor(e.target.value)}>
              {opciones.map((c) => <option key={c.clave} value={c.clave}>{c.nombre}</option>)}
            </select>
          </div>
          <div className="campo">
            <label htmlFor="titulo">Título de cada tarjeta</label>
            <select id="titulo" value={titulo} onChange={(e) => setTitulo(e.target.value)}>
              {tipo.campos.map((c) => <option key={c.clave} value={c.clave}>{c.nombre}</option>)}
            </select>
          </div>
        </>
      )}
      <div className="acciones">
        <button type="submit" className="primario">Crear vista</button>
        <button type="button" className="secundario" onClick={alCancelar}>Cancelar</button>
      </div>
    </form>
  );
}
