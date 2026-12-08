import { type FormEvent, useState } from "react";
import { api, mensajeDe } from "../../api";
import { Campo, Cargando, Enlace, MensajeError, Vacio } from "../../componentes/basicos";
import { fecha, hoy } from "../../comercial";
import { type Categoria, type Conversion, cifra, nombreCategoria, useDerechos, useMaestros } from "../../finanzas";
import { navegar } from "../../navegacion";
import { useCarga } from "../../useCarga";
import { dec } from "../comercial/EditorCotizacion";

interface Version { id: string; numero: number; estado: string; supuestos: string | null; responsable: string | null; origen: string | null; aprobadaEn: string | null }
interface Linea { categoriaId: string; centroCostoId: string | null; clienteId: string | null; proyectoId: string | null; periodo: string; monto: { monto: string; moneda: string } }
interface Detalle { presupuesto: { id: string; nombre: string; moneda: string; desde: string; hasta: string }; versiones: Version[]; version: Version & { lineas: Linea[] } }
interface Celda { presupuesto: string; real: string; proyeccion: string; desviacionReal: { monto: string; porcentaje: string | null }; desviacionProyeccion: { monto: string; porcentaje: string | null } }
interface Comparacion {
  monedaReporte: string; conversion: Conversion; explicacion: string; periodos: { clave: string }[];
  categorias: { sentido: string; categoriaId: string | null; nombre: string; padre: string | null; meses: Record<string, Celda>; total: Celda }[];
  totales: { ingresos: Celda; egresos: Celda };
}
const ESTADO_VERSION: Record<string, string> = { borrador: "Borrador", aprobada: "Aprobada", reemplazada: "Reemplazada" };

const meses = (desde: string, hasta: string) => {
  const r: string[] = [];
  for (let [a, m] = desde.split("-").map(Number) as [number, number]; `${a}-${String(m).padStart(2, "0")}-01` <= hasta; m === 12 ? (a++, m = 1) : m++) r.push(`${a}-${String(m).padStart(2, "0")}-01`);
  return r;
};
const pct = (p: string | null) => (p === null ? "sin base" : `${p.replace(".", ",")} %`);

/** Presupuestos con versiones (borrador → aprobada → reemplazada) y comparación contra lo real (FIN.R03, FIN.R04). */
export function Presupuestos({ empresaId, presupuestoId }: { empresaId: string; presupuestoId?: string | undefined }) {
  if (presupuestoId) return <DetallePresupuesto key={presupuestoId} empresaId={empresaId} id={presupuestoId} />;
  return <ListaPresupuestos empresaId={empresaId} />;
}

function ListaPresupuestos({ empresaId }: { empresaId: string }) {
  const derechos = useDerechos(empresaId);
  const lista = useCarga(() => api<{ presupuestos: { id: string; nombre: string; moneda: string; desde: string; hasta: string; aprobada: number | null; borrador: number | null }[] }>("GET", `/empresas/${empresaId}/finanzas/presupuestos`), [empresaId]);
  const anio = hoy().slice(0, 4);
  const [d, setD] = useState({ nombre: `Presupuesto ${anio}`, moneda: "CLP", desde: `${anio}-01`, hasta: `${anio}-12` });
  const [error, setError] = useState<string | null>(null);
  async function crear(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const r = await api<{ presupuesto: { id: string } }>("POST", `/empresas/${empresaId}/finanzas/presupuestos`, { nombre: d.nombre.trim(), moneda: d.moneda, desde: `${d.desde}-01`, hasta: `${d.hasta}-01` });
      navegar(`/e/${empresaId}/espacios/finanzas/presupuestos/${r.presupuesto.id}`);
    } catch (err) { setError(mensajeDe(err)); }
  }
  return (
    <>
      {lista.cargando && !lista.datos && <Cargando />}
      {lista.datos && !lista.datos.presupuestos.length && <Vacio titulo="Aún no hay presupuestos"><p>Crea uno por mes y categoría y compáralo con lo que realmente entra y sale.</p></Vacio>}
      {lista.datos && lista.datos.presupuestos.length > 0 && (
        <ul className="lista-tarjetas">
          {lista.datos.presupuestos.map((p) => (
            <li key={p.id} className="tarjeta">
              <h2><Enlace href={`/e/${empresaId}/espacios/finanzas/presupuestos/${p.id}`}>{p.nombre}</Enlace></h2>
              <p className="ayuda">{p.desde.slice(0, 7)} a {p.hasta.slice(0, 7)} · {p.moneda}</p>
              <p className="ayuda">{p.aprobada ? `Versión ${p.aprobada} aprobada` : "Sin versión aprobada"}{p.borrador ? ` · versión ${p.borrador} en borrador` : ""}</p>
            </li>
          ))}
        </ul>
      )}
      {derechos.editar && (
        <form className="tarjeta en-linea" onSubmit={crear} noValidate>
          <h2>Nuevo presupuesto</h2>
          {error && <MensajeError>{error}</MensajeError>}
          <Campo etiqueta="Nombre" value={d.nombre} onChange={(e) => setD({ ...d, nombre: e.target.value })} />
          <Campo etiqueta="Moneda" maxLength={3} value={d.moneda} onChange={(e) => setD({ ...d, moneda: e.target.value.toUpperCase() })} />
          <Campo etiqueta="Primer mes" type="month" value={d.desde} onChange={(e) => setD({ ...d, desde: e.target.value })} />
          <Campo etiqueta="Último mes" type="month" value={d.hasta} onChange={(e) => setD({ ...d, hasta: e.target.value })} />
          <button type="submit" className="primario">Crear presupuesto</button>
        </form>
      )}
    </>
  );
}

function DetallePresupuesto({ empresaId, id }: { empresaId: string; id: string }) {
  const B = `/empresas/${empresaId}/finanzas/presupuestos/${id}`;
  const [versionId, setVersionId] = useState<string | null>(null);
  const datos = useCarga(() => api<Detalle>("GET", `${B}${versionId ? `?versionId=${versionId}` : ""}`), [B, versionId]);
  const { categorias, centros } = useMaestros(empresaId);
  const derechos = useDerechos(empresaId);
  const [error, setError] = useState<string | null>(null);
  if (datos.cargando && !datos.datos) return <Cargando />;
  if (!datos.datos) return <MensajeError>{datos.error ?? "No encontramos el presupuesto."}</MensajeError>;
  const { presupuesto: p, versiones, version: v } = datos.datos;
  const intentar = async (fn: () => Promise<unknown>) => { setError(null); try { await fn(); datos.recargar(); } catch (e) { setError(mensajeDe(e)); } };
  return (
    <>
      <p className="migas"><Enlace href={`/e/${empresaId}/espacios/finanzas/presupuestos`}>Presupuestos</Enlace> / {p.nombre}</p>
      <h2>{p.nombre} · {p.desde.slice(0, 7)} a {p.hasta.slice(0, 7)} · {p.moneda}</h2>
      {error && <MensajeError>{error}</MensajeError>}
      <div className="filtros">
        <div className="campo"><label htmlFor="pv">Versión</label>
          <select id="pv" value={v.id} onChange={(e) => setVersionId(e.target.value)}>
            {versiones.map((x) => <option key={x.id} value={x.id}>Versión {x.numero} · {ESTADO_VERSION[x.estado]}</option>)}
          </select></div>
        {derechos.editar && !versiones.some((x) => x.estado === "borrador") && (
          <button type="button" className="secundario" onClick={() => intentar(async () => { const r = await api<{ version: { id: string } }>("POST", `${B}/versiones`, { desdeVersionId: v.id }); setVersionId(r.version.id); })}>Nueva versión a partir de esta</button>
        )}
      </div>
      <p className="ayuda">{v.origen ? `${v.origen}. ` : ""}{v.aprobadaEn ? `Aprobada el ${fecha(v.aprobadaEn)}. ` : ""}Responsable: {v.responsable ?? "sin indicar"}.</p>
      {v.estado === "borrador" && derechos.editar
        ? <EditorVersion key={v.id} ruta={`${B}/versiones/${v.id}`} p={p} v={v} categorias={categorias.datos} centros={centros.datos} alGuardar={datos.recargar} alAprobar={() => intentar(() => api("POST", `${B}/versiones/${v.id}/aprobar`, {}))} />
        : v.supuestos && <p className="texto-largo"><strong>Supuestos:</strong> {v.supuestos}</p>}
      <ComparacionPresupuesto ruta={`${B}/comparacion?versionId=${v.id}`} />
    </>
  );
}

function EditorVersion({ ruta, p, v, categorias, centros, alGuardar, alAprobar }: {
  ruta: string; p: Detalle["presupuesto"]; v: Detalle["version"]; categorias: Categoria[] | null; centros: { id: string; nombre: string }[] | null; alGuardar: () => void; alAprobar: () => void;
}) {
  const ms = meses(p.desde, p.hasta);
  const claveFila = (l: { categoriaId: string; centroCostoId: string | null }) => `${l.categoriaId}|${l.centroCostoId ?? ""}`;
  const inicial = new Map<string, Record<string, string>>();
  for (const l of v.lineas) {
    const k = claveFila(l);
    inicial.set(k, { ...(inicial.get(k) ?? {}), [l.periodo]: l.monto.monto.replace(".", ",") });
  }
  const [filas, setFilas] = useState(() => [...inicial.entries()].map(([k, montos]) => ({ categoriaId: k.split("|")[0]!, centroCostoId: k.split("|")[1] ?? "", montos })));
  const [meta, setMeta] = useState({ supuestos: v.supuestos ?? "", responsable: v.responsable ?? "" });
  const [error, setError] = useState<string | null>(null);
  const [guardado, setGuardado] = useState(false);
  async function guardar(e?: FormEvent) {
    e?.preventDefault();
    setError(null);
    setGuardado(false);
    try {
      const lineas = filas.filter((f) => f.categoriaId).flatMap((f) => Object.entries(f.montos).filter(([, m]) => m.trim()).map(([periodo, m]) => ({
        categoriaId: f.categoriaId, periodo, monto: dec(m), ...(f.centroCostoId ? { centroCostoId: f.centroCostoId } : {}),
      })));
      await api("PUT", ruta, { supuestos: meta.supuestos.trim() || undefined, responsable: meta.responsable.trim() || undefined, lineas });
      setGuardado(true);
      alGuardar();
      return true;
    } catch (err) { setError(mensajeDe(err)); return false; }
  }
  return (
    <form className="tarjeta formulario-registro" onSubmit={guardar} noValidate>
      <h3>Editar borrador (versión {v.numero})</h3>
      {error && <MensajeError>{error}</MensajeError>}
      <div className="campo"><label htmlFor="sup">Supuestos</label><textarea id="sup" rows={2} value={meta.supuestos} onChange={(e) => setMeta({ ...meta, supuestos: e.target.value })} /></div>
      <Campo etiqueta="Responsable" value={meta.responsable} onChange={(e) => setMeta({ ...meta, responsable: e.target.value })} />
      <div className="tabla-desplazable">
        <table className="grilla-presupuesto">
          <caption className="visualmente-oculto">Montos por categoría y mes</caption>
          <thead><tr><th scope="col">Categoría</th><th scope="col">Centro de costo</th>{ms.map((m) => <th key={m} scope="col" className="numero">{m.slice(0, 7)}</th>)}</tr></thead>
          <tbody>
            {filas.map((f, i) => (
              <tr key={i}>
                <td>
                  <select aria-label={`Categoría fila ${i + 1}`} value={f.categoriaId} onChange={(e) => setFilas(filas.map((x, j) => (j === i ? { ...x, categoriaId: e.target.value } : x)))}>
                    <option value="">Elige</option>
                    {(categorias ?? []).filter((c) => c.activa).map((c) => <option key={c.id} value={c.id}>{c.tipo === "ingreso" ? "Ingreso" : "Gasto"}: {nombreCategoria(categorias, c.id)}</option>)}
                  </select>
                </td>
                <td>
                  <select aria-label={`Centro de costo fila ${i + 1}`} value={f.centroCostoId} onChange={(e) => setFilas(filas.map((x, j) => (j === i ? { ...x, centroCostoId: e.target.value } : x)))}>
                    <option value="">Todos</option>{centros?.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
                  </select>
                </td>
                {ms.map((m) => (
                  <td key={m}><input aria-label={`Monto ${m.slice(0, 7)} fila ${i + 1}`} inputMode="decimal" size={8} value={f.montos[m] ?? ""} onChange={(e) => setFilas(filas.map((x, j) => (j === i ? { ...x, montos: { ...x.montos, [m]: e.target.value } } : x)))} /></td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="ayuda">Cada combinación de categoría, centro y mes va una sola vez, así nada se cuenta dos veces.</p>
      <div className="acciones">
        <button type="button" className="secundario" onClick={() => setFilas([...filas, { categoriaId: "", centroCostoId: "", montos: {} }])}>Agregar fila</button>
        <button type="submit" className="primario">Guardar borrador</button>
        <button type="button" className="secundario" onClick={async () => { if (await guardar()) alAprobar(); }}>Guardar y aprobar</button>
      </div>
      {guardado && <p className="estado-ok" role="status">Borrador guardado.</p>}
    </form>
  );
}

function ComparacionPresupuesto({ ruta }: { ruta: string }) {
  const [mes, setMes] = useState("");
  const [vista, setVista] = useState("resumen");
  const datos = useCarga(() => api<Comparacion>("GET", `${ruta}&vista=${vista}`), [ruta, vista]);
  if (datos.cargando && !datos.datos) return <Cargando />;
  if (!datos.datos) return <MensajeError>{datos.error ?? "No pudimos comparar."}</MensajeError>;
  const c = datos.datos;
  const celda = (x: Celda | undefined) => x ?? { presupuesto: "0", real: "0", proyeccion: "0", desviacionReal: { monto: "0", porcentaje: null }, desviacionProyeccion: { monto: "0", porcentaje: null } };
  const fila = (nombre: string, x: Celda, clase?: string) => (
    <tr className={clase}>
      <th scope="row">{nombre}</th><td className="numero">{cifra(x.presupuesto)}</td><td className="numero">{cifra(x.real)}</td>
      <td className="numero">{cifra(x.desviacionReal.monto)} ({pct(x.desviacionReal.porcentaje)})</td>
      <td className="numero">{cifra(x.proyeccion)}</td><td className="numero">{cifra(x.desviacionProyeccion.monto)} ({pct(x.desviacionProyeccion.porcentaje)})</td>
    </tr>
  );
  return (
    <section className="tarjeta" aria-labelledby="t-cmp">
      <h3 id="t-cmp">Presupuesto vs real vs proyección ({c.monedaReporte})</h3>
      <p className="ayuda">{c.explicacion}</p>
      <div className="filtros">
        <div className="campo"><label htmlFor="cmp-mes">Mes</label>
          <select id="cmp-mes" value={mes} onChange={(e) => setMes(e.target.value)}><option value="">Todo el período</option>{c.periodos.map((p) => <option key={p.clave} value={p.clave}>{p.clave}</option>)}</select></div>
        <div className="campo"><label htmlFor="cmp-vista">Vista</label>
          <select id="cmp-vista" value={vista} onChange={(e) => setVista(e.target.value)}><option value="resumen">Categorías</option><option value="detalle">Subcategorías</option></select></div>
      </div>
      <div className="tabla-desplazable">
        <table>
          <thead><tr><th scope="col">Categoría</th><th scope="col" className="numero">Presupuesto</th><th scope="col" className="numero">Real</th><th scope="col" className="numero">Desviación</th><th scope="col" className="numero">Proyección</th><th scope="col" className="numero">Desv. proyección</th></tr></thead>
          <tbody>
            {(["ingreso", "egreso"] as const).map((s) => [
              <tr key={`g-${s}`} className="grupo"><th scope="rowgroup" colSpan={6}>{s === "ingreso" ? "Ingresos" : "Gastos"}</th></tr>,
              ...c.categorias.filter((x) => x.sentido === s).map((x) => <FilaKey key={`${s}-${x.categoriaId}`}>{fila(x.padre ? `${x.padre} › ${x.nombre}` : x.nombre, mes ? celda(x.meses[mes]) : x.total)}</FilaKey>),
              mes ? null : <FilaKey key={`t-${s}`}>{fila(`Total ${s === "ingreso" ? "ingresos" : "gastos"}`, c.totales[s === "ingreso" ? "ingresos" : "egresos"], "subtotal")}</FilaKey>,
            ])}
          </tbody>
        </table>
      </div>
    </section>
  );
}
const FilaKey = ({ children }: { children: React.ReactNode }) => <>{children}</>;
