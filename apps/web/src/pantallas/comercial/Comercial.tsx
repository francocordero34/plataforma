import { type FormEvent, useState } from "react";
import { api, mensajeDe, type Plan } from "../../api";
import { Campo, Cargando, Enlace, MensajeError, Vacio } from "../../componentes/basicos";
import type { Objeto } from "../../catalogo";
import { ESTADO_COTIZACION, ESTADO_PAGO, type FilaCotizacion, fecha, hoy, type Impuesto, monto, type Venta } from "../../comercial";
import { navegar } from "../../navegacion";
import { useCarga } from "../../useCarga";
import { DetalleCotizacion } from "./DetalleCotizacion";
import { DetalleVenta } from "./DetalleVenta";
import { dec, EditorCotizacion } from "./EditorCotizacion";

/** Puede editar si el plan está activo y lo permite (el servidor lo vuelve a verificar). */
export function usePuedeEditar(empresaId: string) {
  const plan = useCarga(() => api<{ plan: Plan }>("GET", `/empresas/${empresaId}/plan`), [empresaId]);
  return plan.datos?.plan.estado === "activo" && plan.datos.plan.entitlements.editar === true;
}

export function useObjetos(empresaId: string, tipo: string) {
  return useCarga(
    () => api<{ objetos: Objeto[] }>("GET", `/empresas/${empresaId}/tipos/${tipo}/objetos?limite=200`).then((r) => r.objetos).catch(() => [] as Objeto[]),
    [empresaId, tipo],
  );
}
export const nombreDe = (o: Objeto) => String(o.atributos.nombre ?? "Sin nombre");

/** Sección comercial: cotizaciones, ventas y ajustes. Vive dentro de «Espacios». */
export function Comercial({ empresaId, resto }: { empresaId: string; resto: string }) {
  const partes = resto.split("/");
  if (partes[1] === "cotizaciones" && partes[2] === "nueva") return <EditorCotizacion empresaId={empresaId} />;
  if (partes[1] === "cotizaciones" && partes[2] && partes[3] === "editar") return <EditorCotizacion key={partes[2]} empresaId={empresaId} cotizacionId={partes[2]} />;
  if (partes[1] === "cotizaciones" && partes[2]) return <DetalleCotizacion key={partes[2]} empresaId={empresaId} cotizacionId={partes[2]} />;
  if (partes[1] === "ventas" && partes[2]) return <DetalleVenta key={partes[2]} empresaId={empresaId} ventaId={partes[2]} />;
  const pestana = partes[1] === "ventas" ? "ventas" : partes[1] === "ajustes" ? "ajustes" : "cotizaciones";
  return <Resumen empresaId={empresaId} pestana={pestana} />;
}

function Resumen({ empresaId, pestana }: { empresaId: string; pestana: "cotizaciones" | "ventas" | "ajustes" }) {
  const base = `/e/${empresaId}/espacios/comercial`;
  const config = useCarga(() => api<{ config: { preparado: boolean } }>("GET", `/empresas/${empresaId}/comercial/config`), [empresaId]);
  const puedeEditar = usePuedeEditar(empresaId);
  const [preparando, setPreparando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function preparar() {
    setPreparando(true);
    setError(null);
    try {
      await api("POST", `/empresas/${empresaId}/comercial/preparar`);
      config.recargar();
    } catch (e) {
      setError(mensajeDe(e));
    } finally {
      setPreparando(false);
    }
  }

  return (
    <>
      <p className="migas"><Enlace href={`/e/${empresaId}/espacios`}>Espacios</Enlace> / Comercial</p>
      <div className="encabezado">
        <h1>Cotizaciones y ventas</h1>
        {config.datos?.config.preparado && puedeEditar && pestana === "cotizaciones" && (
          <Enlace className="boton primario" href={`${base}/cotizaciones/nueva`}>Nueva cotización</Enlace>
        )}
      </div>
      {config.cargando && !config.datos && <Cargando />}
      {config.error && <MensajeError>{config.error}</MensajeError>}
      {config.datos && !config.datos.config.preparado && (
        <Vacio titulo="Activa cotizaciones y ventas">
          <p>Crearemos los espacios Clientes, Productos y servicios y Oportunidades (o completaremos los que ya tienes, sin borrar nada).</p>
          {error && <MensajeError>{error}</MensajeError>}
          {puedeEditar && <button type="button" className="primario" onClick={preparar} disabled={preparando}>{preparando ? "Preparando…" : "Activar"}</button>}
        </Vacio>
      )}
      {config.datos?.config.preparado && (
        <>
          <nav className="pestanas" aria-label="Secciones comerciales">
            <ul>
              {(["cotizaciones", "ventas", "ajustes"] as const).map((p) => (
                <li key={p}>
                  <button type="button" aria-current={pestana === p ? "true" : undefined} onClick={() => navegar(p === "cotizaciones" ? base : `${base}/${p}`)}>
                    {{ cotizaciones: "Cotizaciones", ventas: "Ventas y cobros", ajustes: "Impuestos" }[p]}
                  </button>
                </li>
              ))}
            </ul>
          </nav>
          {pestana === "cotizaciones" && <ListaCotizaciones empresaId={empresaId} />}
          {pestana === "ventas" && <ListaVentas empresaId={empresaId} puedeEditar={puedeEditar} />}
          {pestana === "ajustes" && <Ajustes empresaId={empresaId} puedeEditar={puedeEditar} />}
        </>
      )}
    </>
  );
}

function ListaCotizaciones({ empresaId }: { empresaId: string }) {
  const lista = useCarga(() => api<{ cotizaciones: FilaCotizacion[] }>("GET", `/empresas/${empresaId}/cotizaciones`), [empresaId]);
  if (lista.cargando && !lista.datos) return <Cargando />;
  if (lista.error) return <MensajeError>{lista.error}</MensajeError>;
  if (!lista.datos?.cotizaciones.length) return <Vacio titulo="Aún no hay cotizaciones"><p>Crea una desde tu catálogo o con líneas escritas a mano.</p></Vacio>;
  return (
    <div className="tabla-desplazable">
      <table>
        <caption className="visualmente-oculto">Cotizaciones</caption>
        <thead><tr><th scope="col">N.º</th><th scope="col">Cliente</th><th scope="col">Estado</th><th scope="col">Válida hasta</th><th scope="col" className="numero">Total</th></tr></thead>
        <tbody>
          {lista.datos.cotizaciones.map((c) => (
            <tr key={c.id}>
              <td><Enlace href={`/e/${empresaId}/espacios/comercial/cotizaciones/${c.id}`}>N.º {c.numero}</Enlace></td>
              <td>{c.cliente.nombre}</td>
              <td>{ESTADO_COTIZACION[c.estado] ?? c.estado}{c.versionVigente > 1 ? ` · versión ${c.versionVigente}` : ""}</td>
              <td>{fecha(c.vigenciaHasta)}</td>
              <td className="numero">{monto(c.total)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ListaVentas({ empresaId, puedeEditar }: { empresaId: string; puedeEditar: boolean }) {
  const lista = useCarga(() => api<{ ventas: Venta[] }>("GET", `/empresas/${empresaId}/ventas`), [empresaId]);
  const [abierto, setAbierto] = useState(false);
  return (
    <>
      {puedeEditar && !abierto && <p><button type="button" className="secundario" onClick={() => setAbierto(true)}>Registrar venta sin cotización</button></p>}
      {abierto && <NuevaVenta empresaId={empresaId} alTerminar={() => { setAbierto(false); lista.recargar(); }} />}
      {lista.cargando && !lista.datos && <Cargando />}
      {lista.error && <MensajeError>{lista.error}</MensajeError>}
      {lista.datos && !lista.datos.ventas.length && (
        <Vacio titulo="Aún no hay ventas"><p>Se crean solas cuando un cliente acepta una cotización, o puedes registrarlas a mano.</p></Vacio>
      )}
      {lista.datos && lista.datos.ventas.length > 0 && (
        <div className="tabla-desplazable">
          <table>
            <caption className="visualmente-oculto">Ventas</caption>
            <thead><tr><th scope="col">N.º</th><th scope="col">Cliente</th><th scope="col">Fecha</th><th scope="col">Pago</th><th scope="col" className="numero">Total</th><th scope="col" className="numero">Saldo</th></tr></thead>
            <tbody>
              {lista.datos.ventas.map((v) => (
                <tr key={v.id}>
                  <td><Enlace href={`/e/${empresaId}/espacios/comercial/ventas/${v.id}`}>N.º {v.numero}</Enlace></td>
                  <td>{v.cliente.nombre}</td>
                  <td>{fecha(v.fecha)}</td>
                  <td>{ESTADO_PAGO[v.estadoPago]}{v.vencida ? " · vencida" : ""}</td>
                  <td className="numero">{monto(v.total)}</td>
                  <td className="numero">{monto(v.saldo)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

function NuevaVenta({ empresaId, alTerminar }: { empresaId: string; alTerminar: () => void }) {
  const clientes = useObjetos(empresaId, "clientes");
  const impuestos = useCarga(() => api<{ impuestos: Impuesto[] }>("GET", `/empresas/${empresaId}/impuestos`), [empresaId]);
  const [d, setD] = useState({ clienteId: "", descripcion: "", monto: "", moneda: "CLP", impuestoId: "", fecha: hoy(), vencimiento: "" });
  const [error, setError] = useState<string | null>(null);
  const [clave] = useState(() => crypto.randomUUID());

  async function guardar(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await api("POST", `/empresas/${empresaId}/ventas`, {
        clienteId: d.clienteId, descripcion: d.descripcion, neto: { monto: dec(d.monto), moneda: d.moneda }, fecha: d.fecha,
        ...(d.impuestoId ? { impuestoId: d.impuestoId } : {}), ...(d.vencimiento ? { vencimiento: d.vencimiento } : {}),
      }, { "idempotency-key": clave });
      alTerminar();
    } catch (err) {
      setError(mensajeDe(err));
    }
  }
  return (
    <form className="tarjeta formulario-registro" onSubmit={guardar} noValidate>
      <h2>Venta sin cotización</h2>
      {error && <MensajeError>{error}</MensajeError>}
      <div className="campo">
        <label htmlFor="venta-cliente">Cliente</label>
        <select id="venta-cliente" value={d.clienteId} onChange={(e) => setD({ ...d, clienteId: e.target.value })} required>
          <option value="">Elige un cliente</option>
          {clientes.datos?.map((c) => <option key={c.id} value={c.id}>{nombreDe(c)}</option>)}
        </select>
      </div>
      <Campo etiqueta="Descripción" value={d.descripcion} onChange={(e) => setD({ ...d, descripcion: e.target.value })} />
      <Campo etiqueta={`Monto neto (${d.moneda})`} inputMode="decimal" value={d.monto} onChange={(e) => setD({ ...d, monto: e.target.value })} />
      <div className="campo">
        <label htmlFor="venta-impuesto">Impuesto</label>
        <select id="venta-impuesto" value={d.impuestoId} onChange={(e) => setD({ ...d, impuestoId: e.target.value })}>
          <option value="">Sin impuesto</option>
          {impuestos.datos?.impuestos.filter((i) => i.activo).map((i) => <option key={i.id} value={i.id}>{i.nombre} ({i.tasa.replace(".", ",")} %)</option>)}
        </select>
      </div>
      <Campo etiqueta="Fecha" type="date" value={d.fecha} onChange={(e) => setD({ ...d, fecha: e.target.value })} />
      <Campo etiqueta="Vencimiento del pago (opcional)" type="date" value={d.vencimiento} onChange={(e) => setD({ ...d, vencimiento: e.target.value })} />
      <div className="acciones">
        <button type="submit" className="primario">Registrar venta</button>
        <button type="button" className="secundario" onClick={alTerminar}>Cancelar</button>
      </div>
    </form>
  );
}

function Ajustes({ empresaId, puedeEditar }: { empresaId: string; puedeEditar: boolean }) {
  const impuestos = useCarga(() => api<{ impuestos: Impuesto[] }>("GET", `/empresas/${empresaId}/impuestos`), [empresaId]);
  const [nombre, setNombre] = useState("");
  const [tasa, setTasa] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function agregar(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await api("POST", `/empresas/${empresaId}/impuestos`, { nombre: nombre.trim(), tasa: dec(tasa) });
      setNombre("");
      setTasa("");
      impuestos.recargar();
    } catch (err) {
      setError(mensajeDe(err));
    }
  }
  async function alternar(i: Impuesto) {
    try {
      await api("PATCH", `/empresas/${empresaId}/impuestos/${i.id}`, { activo: !i.activo }, { "if-match": `"${i.version}"` });
      impuestos.recargar();
    } catch (err) {
      setError(mensajeDe(err));
    }
  }
  return (
    <section className="tarjeta" aria-labelledby="titulo-impuestos">
      <h2 id="titulo-impuestos">Impuestos</h2>
      <p className="ayuda">Define los impuestos que usas y su tasa. La plataforma no trae impuestos predefinidos ni emite documentos tributarios.</p>
      {impuestos.error && <MensajeError>{impuestos.error}</MensajeError>}
      {impuestos.datos && impuestos.datos.impuestos.length > 0 && (
        <table>
          <caption className="visualmente-oculto">Impuestos definidos</caption>
          <thead><tr><th scope="col">Nombre</th><th scope="col" className="numero">Tasa</th><th scope="col">Estado</th>{puedeEditar && <th scope="col"><span className="visualmente-oculto">Acciones</span></th>}</tr></thead>
          <tbody>
            {impuestos.datos.impuestos.map((i) => (
              <tr key={i.id}>
                <td>{i.nombre}</td><td className="numero">{i.tasa.replace(".", ",")} %</td><td>{i.activo ? "Activo" : "Desactivado"}</td>
                {puedeEditar && <td><button type="button" className="enlace" onClick={() => alternar(i)}>{i.activo ? "Desactivar" : "Activar"}</button></td>}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {puedeEditar && (
        <form onSubmit={agregar} noValidate className="en-linea">
          {error && <MensajeError>{error}</MensajeError>}
          <Campo etiqueta="Nombre del impuesto" value={nombre} onChange={(e) => setNombre(e.target.value)} />
          <Campo etiqueta="Tasa (%)" inputMode="decimal" value={tasa} onChange={(e) => setTasa(e.target.value)} />
          <button type="submit" className="primario">Agregar impuesto</button>
        </form>
      )}
      <p className="ayuda">Las etapas de las oportunidades se editan en el espacio <Enlace href={`/e/${empresaId}/espacios/oportunidades`}>Oportunidades</Enlace>.</p>
    </section>
  );
}
