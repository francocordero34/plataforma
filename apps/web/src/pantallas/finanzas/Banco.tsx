import { type ChangeEvent, useState } from "react";
import { api, mensajeDe } from "../../api";
import { Cargando, Enlace, MensajeError, Vacio } from "../../componentes/basicos";
import type { Dinero } from "../../catalogo";
import { fecha } from "../../comercial";
import { TIPO_CUENTA, cifra, useDerechos, useMaestros } from "../../finanzas";
import { useCarga } from "../../useCarga";
import { dec } from "../comercial/EditorCotizacion";

interface Linea {
  id: string; fecha: string; monto: Dinero; sentido: "ingreso" | "egreso"; descripcion: string; referencia: string | null; contraparte: string | null;
  estado: "pendiente" | "parcial" | "conciliada" | "ignorada"; conciliado: Dinero; pendiente: Dinero;
  conciliaciones: { id: string; movimientoId: string; monto: Dinero; descripcion: string }[];
}
interface Sugerencia { movimiento: { id: string; fecha: string; monto: Dinero; pendiente: Dinero; descripcion: string; referencia: string | null }; puntaje: number; motivos: string[] }
type Mapeo = Partial<Record<"fecha" | "descripcion" | "monto" | "cargo" | "abono" | "referencia" | "contraparte", number>>;
interface Previa { encabezados: (string | null)[]; filas: (string | null)[][]; totalFilas: number; columnas: number; mapeoSugerido: Mapeo; lectura: { validas: number; errores: string[] } | null }

const ESTADO: Record<string, string> = { pendiente: "Pendiente", parcial: "Conciliada en parte", conciliada: "Conciliada", ignorada: "Ignorada" };
const CAMPOS: [keyof Mapeo, string][] = [["fecha", "Fecha"], ["descripcion", "Descripción"], ["monto", "Monto con signo"], ["cargo", "Cargos (salidas)"], ["abono", "Abonos (entradas)"], ["referencia", "Referencia"], ["contraparte", "Contraparte"]];

/** Extractos bancarios importados desde un archivo (sin conexión al banco) y conciliación (FIN.R06, FIN.R07). */
export function Banco({ empresaId, cuentaId }: { empresaId: string; cuentaId?: string | undefined }) {
  const { cuentas } = useMaestros(empresaId);
  if (!cuentaId) {
    return (
      <>
        <p className="ayuda">Elige una cuenta para importar su cartola (Excel o CSV descargado desde tu banco) y conciliarla con tus movimientos. Las líneas del banco no cuentan como caja: solo sirven para comprobar.</p>
        {cuentas.cargando && !cuentas.datos && <Cargando />}
        {cuentas.datos && !cuentas.datos.length && <Vacio titulo="Aún no hay cuentas"><p><Enlace href={`/e/${empresaId}/espacios/finanzas/ajustes`}>Crea una cuenta</Enlace> primero.</p></Vacio>}
        <ul className="lista-tarjetas">
          {cuentas.datos?.map((k) => (
            <li key={k.id} className="tarjeta"><h2><Enlace href={`/e/${empresaId}/espacios/finanzas/banco/${k.id}`}>{k.nombre}</Enlace></h2><p className="ayuda">{TIPO_CUENTA[k.tipo]} · {k.moneda}</p></li>
          ))}
        </ul>
      </>
    );
  }
  return <CuentaBanco key={cuentaId} empresaId={empresaId} cuentaId={cuentaId} />;
}

function CuentaBanco({ empresaId, cuentaId }: { empresaId: string; cuentaId: string }) {
  const B = `/empresas/${empresaId}/finanzas`;
  const derechos = useDerechos(empresaId);
  const { categorias } = useMaestros(empresaId);
  const [filtro, setFiltro] = useState("");
  const datos = useCarga(() => api<{ cuenta: { nombre: string; moneda: string }; lineas: Linea[]; importaciones: { id: string; archivo: string; nuevas: number; duplicadas: number; creadoEn: string }[] }>(
    "GET", `${B}/cuentas/${cuentaId}/extractos${filtro ? `?estado=${filtro}` : ""}`), [B, cuentaId, filtro]);
  const [abierta, setAbierta] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const intentar = async (fn: () => Promise<unknown>) => { setError(null); setAviso(null); try { await fn(); datos.recargar(); } catch (e) { setError(mensajeDe(e)); } };

  return (
    <>
      <p className="migas"><Enlace href={`/e/${empresaId}/espacios/finanzas/banco`}>Banco</Enlace> / {datos.datos?.cuenta.nombre ?? "Cuenta"}</p>
      {error && <MensajeError>{error}</MensajeError>}
      {aviso && <p className="estado-ok" role="status">{aviso}</p>}
      {derechos.importar
        ? derechos.editar && <Importar ruta={`${B}/cuentas/${cuentaId}/extractos`} alImportar={(r) => { setAviso(`Importadas ${r.nuevas} líneas nuevas; ${r.duplicadas} ya estaban y no se duplicaron.`); datos.recargar(); }} />
        : <p className="aviso">Tu plan no incluye importación masiva de cartolas. Puedes seguir registrando tus movimientos a mano en «Movimientos».</p>}
      <div className="filtros">
        <div className="campo"><label htmlFor="b-estado">Mostrar</label>
          <select id="b-estado" value={filtro} onChange={(e) => setFiltro(e.target.value)}>
            <option value="">Todas las líneas</option>{Object.entries(ESTADO).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select></div>
        {derechos.editar && datos.datos && datos.datos.lineas.length > 0 && (
          <button type="button" className="secundario" onClick={() => intentar(async () => {
            const r = await api<{ conciliadas: unknown[]; ambiguas: unknown[] }>("POST", `${B}/cuentas/${cuentaId}/conciliar-sugeridas`);
            setAviso(`Conciliadas ${r.conciliadas.length} coincidencias claras.${r.ambiguas.length ? ` ${r.ambiguas.length} tienen más de una opción igual de buena: revísalas tú.` : ""}`);
          })}>Conciliar coincidencias claras</button>
        )}
      </div>
      {datos.cargando && !datos.datos && <Cargando />}
      {datos.datos && !datos.datos.lineas.length && <Vacio titulo="Sin líneas del banco"><p>Importa una cartola para empezar a conciliar.</p></Vacio>}
      {datos.datos && datos.datos.lineas.length > 0 && (
        <div className="tabla-desplazable">
          <table>
            <caption className="visualmente-oculto">Líneas del extracto</caption>
            <thead><tr><th scope="col">Fecha</th><th scope="col">Descripción</th><th scope="col" className="numero">Monto</th><th scope="col">Estado</th><th scope="col"><span className="visualmente-oculto">Acciones</span></th></tr></thead>
            <tbody>
              {datos.datos.lineas.map((l) => (
                <FilaLinea key={l.id} l={l} abierta={abierta === l.id} alternar={() => setAbierta(abierta === l.id ? null : l.id)} puedeEditar={derechos.editar}
                  B={B} intentar={intentar} categorias={categorias.datos ?? []} />
              ))}
            </tbody>
          </table>
        </div>
      )}
      {datos.datos && datos.datos.importaciones.length > 0 && (
        <p className="ayuda">Últimas importaciones: {datos.datos.importaciones.slice(0, 3).map((i) => `${i.archivo} (${i.nuevas} nuevas, ${i.duplicadas} repetidas)`).join("; ")}.</p>
      )}
    </>
  );
}

function FilaLinea({ l, abierta, alternar, puedeEditar, B, intentar, categorias }: {
  l: Linea; abierta: boolean; alternar: () => void; puedeEditar: boolean; B: string; intentar: (fn: () => Promise<unknown>) => Promise<void>;
  categorias: { id: string; nombre: string; tipo: string; activa: boolean }[];
}) {
  const sug = useCarga(() => (abierta ? api<{ sugerencias: Sugerencia[]; ambigua: boolean }>("GET", `${B}/lineas-extracto/${l.id}/sugerencias`) : Promise.resolve(null)), [abierta, l.id, l.pendiente.monto]);
  const [parcial, setParcial] = useState("");
  const [categoriaId, setCategoriaId] = useState("");
  const abiertaEditable = puedeEditar && (l.estado === "pendiente" || l.estado === "parcial");
  return (
    <>
      <tr>
        <td>{fecha(l.fecha)}</td>
        <td>{l.descripcion}{l.referencia ? <span className="ayuda"> · {l.referencia}</span> : null}{l.contraparte ? <span className="ayuda"> · {l.contraparte}</span> : null}</td>
        <td className="numero">{cifra(l.monto.monto, l.monto.moneda)}</td>
        <td>{ESTADO[l.estado]}{l.estado === "parcial" ? ` (falta ${cifra(l.pendiente.monto)})` : ""}</td>
        <td><button type="button" className="enlace" aria-expanded={abierta} onClick={alternar}>{abierta ? "Cerrar" : "Revisar"}</button></td>
      </tr>
      {abierta && (
        <tr className="detalle-linea">
          <td colSpan={5}>
            {l.conciliaciones.length > 0 && (
              <ul>{l.conciliaciones.map((z) => (
                <li key={z.id}>Conciliada con «{z.descripcion}» por {cifra(z.monto.monto, z.monto.moneda)}
                  {puedeEditar && <> · <button type="button" className="enlace" onClick={() => intentar(() => api("POST", `${B}/conciliaciones/${z.id}/revertir`))}>Revertir</button></>}</li>
              ))}</ul>
            )}
            {abiertaEditable && sug.cargando && <Cargando texto="Buscando coincidencias…" />}
            {abiertaEditable && sug.datos && (
              <>
                {sug.datos.ambigua && <p className="aviso">Hay más de un movimiento igual de probable. Elige el correcto.</p>}
                {sug.datos.sugerencias.length === 0 && <p>No encontramos movimientos parecidos registrados.</p>}
                {sug.datos.sugerencias.length > 0 && (
                  <table>
                    <caption>Movimientos que podrían corresponder</caption>
                    <thead><tr><th scope="col">Fecha</th><th scope="col">Descripción</th><th scope="col" className="numero">Por conciliar</th><th scope="col">Coincide en</th><th scope="col"><span className="visualmente-oculto">Acción</span></th></tr></thead>
                    <tbody>{sug.datos.sugerencias.map((s) => (
                      <tr key={s.movimiento.id}>
                        <td>{fecha(s.movimiento.fecha)}</td><td>{s.movimiento.descripcion}</td><td className="numero">{cifra(s.movimiento.pendiente.monto)}</td>
                        <td>{s.motivos.join(", ")} ({s.puntaje} pts.)</td>
                        <td><button type="button" className="secundario" onClick={() => intentar(() => api("POST", `${B}/lineas-extracto/${l.id}/conciliar`, { movimientoId: s.movimiento.id, ...(parcial.trim() ? { monto: dec(parcial) } : {}) }))}>Conciliar</button></td>
                      </tr>
                    ))}</tbody>
                  </table>
                )}
                <div className="filtros">
                  <div className="campo"><label htmlFor={`parcial-${l.id}`}>Monto a conciliar (opcional, para conciliar en parte)</label>
                    <input id={`parcial-${l.id}`} inputMode="decimal" value={parcial} onChange={(e) => setParcial(e.target.value)} placeholder={l.pendiente.monto} /></div>
                </div>
                <div className="filtros">
                  <div className="campo"><label htmlFor={`cat-${l.id}`}>Categoría para registrarla como movimiento</label>
                    <select id={`cat-${l.id}`} value={categoriaId} onChange={(e) => setCategoriaId(e.target.value)}>
                      <option value="">Sin categoría</option>
                      {categorias.filter((c) => c.activa && c.tipo === (l.sentido === "ingreso" ? "ingreso" : "gasto")).map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
                    </select></div>
                  <button type="button" className="secundario" onClick={() => intentar(() => api("POST", `${B}/lineas-extracto/${l.id}/registrar`, categoriaId ? { categoriaId } : {}))}>Registrar como movimiento</button>
                  {l.estado === "pendiente" && <button type="button" className="secundario" onClick={() => intentar(() => api("POST", `${B}/lineas-extracto/${l.id}/ignorar`, { ignorada: true }))}>Ignorar</button>}
                </div>
              </>
            )}
            {puedeEditar && l.estado === "ignorada" && (
              <button type="button" className="secundario" onClick={() => intentar(() => api("POST", `${B}/lineas-extracto/${l.id}/ignorar`, { ignorada: false }))}>Volver a considerar</button>
            )}
          </td>
        </tr>
      )}
    </>
  );
}

const aBase64 = (f: File) => new Promise<string>((ok, mal) => {
  const r = new FileReader();
  r.onload = () => ok(String(r.result).split(",")[1] ?? "");
  r.onerror = () => mal(new Error("No pudimos leer el archivo."));
  r.readAsDataURL(f);
});

function Importar({ ruta, alImportar }: { ruta: string; alImportar: (r: { nuevas: number; duplicadas: number }) => void }) {
  const [archivo, setArchivo] = useState<{ nombre: string; contenido: string } | null>(null);
  const [opciones, setOpciones] = useState({ formatoFecha: "dd-mm-aaaa", separadorDecimal: ",", filaEncabezado: true });
  const [previa, setPrevia] = useState<Previa | null>(null);
  const [mapeo, setMapeo] = useState<Mapeo>({});
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  async function previsualizar(a = archivo, o = opciones) {
    if (!a) return;
    setError(null);
    setOcupado(true);
    try {
      const p = await api<Previa>("POST", `${ruta}/previsualizar`, { archivo: a.nombre, contenido: a.contenido, ...o });
      setPrevia(p);
      setMapeo(p.mapeoSugerido);
    } catch (e) { setError(mensajeDe(e)); } finally { setOcupado(false); }
  }
  async function elegir(e: ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (!f) return;
    const a = { nombre: f.name, contenido: await aBase64(f) };
    setArchivo(a);
    await previsualizar(a);
  }
  async function importar() {
    if (!archivo) return;
    setError(null);
    setOcupado(true);
    try {
      const r = await api<{ importacion: { nuevas: number; duplicadas: number } }>("POST", ruta, { archivo: archivo.nombre, contenido: archivo.contenido, ...opciones, mapeo });
      setArchivo(null); setPrevia(null);
      alImportar(r.importacion);
    } catch (e) { setError(mensajeDe(e)); } finally { setOcupado(false); }
  }
  const columnas = previa ? Array.from({ length: previa.columnas }, (_, i) => i) : [];
  return (
    <section className="tarjeta" aria-labelledby="t-imp">
      <h2 id="t-imp">Importar cartola</h2>
      <p className="ayuda">Sube el Excel (.xlsx) o CSV que descargas desde tu banco. Revisa cómo se lee antes de importar; si vuelves a subir el mismo archivo, no se duplica nada.</p>
      {error && <MensajeError>{error}</MensajeError>}
      <div className="campo"><label htmlFor="archivo-banco">Archivo</label><input id="archivo-banco" type="file" accept=".xlsx,.csv,.txt" onChange={elegir} /></div>
      {previa && (
        <>
          <div className="filtros">
            <div className="campo"><label htmlFor="imp-fecha">Formato de fecha</label>
              <select id="imp-fecha" value={opciones.formatoFecha} onChange={(e) => { const o = { ...opciones, formatoFecha: e.target.value }; setOpciones(o); void previsualizar(archivo, o); }}>
                <option value="dd-mm-aaaa">día-mes-año</option><option value="aaaa-mm-dd">año-mes-día</option><option value="mm-dd-aaaa">mes-día-año</option>
              </select></div>
            <div className="campo"><label htmlFor="imp-dec">Separador decimal</label>
              <select id="imp-dec" value={opciones.separadorDecimal} onChange={(e) => { const o = { ...opciones, separadorDecimal: e.target.value }; setOpciones(o); void previsualizar(archivo, o); }}>
                <option value=",">Coma (1.234,5)</option><option value=".">Punto (1,234.5)</option>
              </select></div>
          </div>
          <fieldset>
            <legend>¿Qué columna es cada dato?</legend>
            <div className="filtros">
              {CAMPOS.map(([k, nombre]) => (
                <div className="campo" key={k}><label htmlFor={`map-${k}`}>{nombre}</label>
                  <select id={`map-${k}`} value={mapeo[k] ?? ""} onChange={(e) => setMapeo({ ...mapeo, [k]: e.target.value === "" ? undefined : Number(e.target.value) })}>
                    <option value="">—</option>{columnas.map((i) => <option key={i} value={i}>{previa.encabezados[i] ?? `Columna ${i + 1}`}</option>)}
                  </select></div>
              ))}
            </div>
          </fieldset>
          <div className="tabla-desplazable">
            <table>
              <caption>Primeras filas del archivo ({previa.totalFilas} en total)</caption>
              <tbody>{previa.filas.slice(0, 8).map((f, i) => <tr key={i}>{columnas.map((c) => <td key={c}>{f[c] ?? ""}</td>)}</tr>)}</tbody>
            </table>
          </div>
          {previa.lectura && <p className="ayuda">Con el mapeo sugerido se leen {previa.lectura.validas} movimientos.{previa.lectura.errores.length ? ` Problemas: ${previa.lectura.errores.join(" ")}` : ""}</p>}
          <div className="acciones">
            <button type="button" className="primario" disabled={ocupado || mapeo.fecha === undefined || mapeo.descripcion === undefined} onClick={importar}>Importar</button>
            <button type="button" className="secundario" onClick={() => { setArchivo(null); setPrevia(null); }}>Cancelar</button>
          </div>
        </>
      )}
    </section>
  );
}
