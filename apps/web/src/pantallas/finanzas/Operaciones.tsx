import { type FormEvent, useState } from "react";
import { api, mensajeDe } from "../../api";
import { Campo, Cargando, Enlace, MensajeError, Vacio } from "../../componentes/basicos";
import { ESTADO_PAGO, fecha, hoy, monto } from "../../comercial";
import {
  type Categoria, type CuentaPorPagar, type Movimiento, ORIGEN_MOVIMIENTO, TIPO_CUENTA, cifra, descargar, nombreCategoria, useDerechos, useMaestros,
} from "../../finanzas";
import { useCarga } from "../../useCarga";
import { dec } from "../comercial/EditorCotizacion";

function SelectorCategoria({ id, etiqueta, categorias, tipo, valor, cambiar, opcional = true }: {
  id: string; etiqueta: string; categorias: Categoria[] | null; tipo: "ingreso" | "gasto"; valor: string; cambiar: (v: string) => void; opcional?: boolean;
}) {
  const activas = (categorias ?? []).filter((c) => c.tipo === tipo && c.activa);
  return (
    <div className="campo">
      <label htmlFor={id}>{etiqueta}</label>
      <select id={id} value={valor} onChange={(e) => cambiar(e.target.value)}>
        <option value="">{opcional ? "Sin categoría" : "Elige una categoría"}</option>
        {activas.filter((c) => !c.padreId).map((p) => [
          <option key={p.id} value={p.id}>{p.nombre}</option>,
          ...activas.filter((c) => c.padreId === p.id).map((c) => <option key={c.id} value={c.id}>{`${p.nombre} › ${c.nombre}`}</option>),
        ])}
      </select>
    </div>
  );
}

function SelectorCuenta({ id, cuentas, valor, cambiar, moneda }: { id: string; cuentas: { id: string; nombre: string; moneda: string; activa: boolean }[] | null; valor: string; cambiar: (v: string) => void; moneda?: string }) {
  return (
    <div className="campo">
      <label htmlFor={id}>Cuenta</label>
      <select id={id} value={valor} onChange={(e) => cambiar(e.target.value)}>
        <option value="">Sin cuenta asignada</option>
        {cuentas?.filter((k) => k.activa && (!moneda || k.moneda === moneda)).map((k) => <option key={k.id} value={k.id}>{k.nombre} ({k.moneda})</option>)}
      </select>
    </div>
  );
}

/** Movimientos de caja: los de cobros y pagos se generan solos; aquí se registran los demás y las transferencias. */
export function Movimientos({ empresaId }: { empresaId: string }) {
  const { categorias, cuentas, centros } = useMaestros(empresaId);
  const derechos = useDerechos(empresaId);
  const [verAnulados, setVerAnulados] = useState(false);
  const lista = useCarga(() => api<{ movimientos: Movimiento[] }>("GET", `/empresas/${empresaId}/finanzas/movimientos${verAnulados ? "?incluirAnulados=true" : ""}`), [empresaId, verAnulados]);
  const [form, setForm] = useState<"movimiento" | "transferencia" | null>(null);
  const [anulando, setAnulando] = useState<Movimiento | null>(null);
  const [motivo, setMotivo] = useState("");
  const [error, setError] = useState<string | null>(null);
  const recargar = () => { lista.recargar(); cuentas.recargar(); };

  async function anular(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await api("POST", `/empresas/${empresaId}/finanzas/movimientos/${anulando!.id}/anular`, { motivo: motivo.trim() });
      setAnulando(null); setMotivo(""); recargar();
    } catch (err) { setError(mensajeDe(err)); }
  }

  return (
    <>
      <div className="acciones">
        {derechos.editar && <button type="button" className="primario" onClick={() => setForm("movimiento")}>Registrar movimiento</button>}
        {derechos.editar && <button type="button" className="secundario" onClick={() => setForm("transferencia")}>Transferir entre cuentas</button>}
        {derechos.exportar && <button type="button" className="secundario" onClick={() => descargar(`/empresas/${empresaId}/finanzas/exportar?tipo=movimientos`).catch((e) => setError(mensajeDe(e)))}>Exportar a Excel</button>}
      </div>
      {form === "movimiento" && <NuevoMovimiento empresaId={empresaId} categorias={categorias.datos} cuentas={cuentas.datos} centros={centros.datos} alTerminar={() => { setForm(null); recargar(); }} />}
      {form === "transferencia" && <NuevaTransferencia empresaId={empresaId} cuentas={cuentas.datos} alTerminar={() => { setForm(null); recargar(); }} />}
      {error && <MensajeError>{error}</MensajeError>}
      {anulando && (
        <form onSubmit={anular} className="tarjeta en-linea" noValidate>
          <h2>Anular «{anulando.descripcion}»</h2>
          {anulando.transferenciaId && <p className="ayuda">Se anulan las dos partes de la transferencia.</p>}
          <Campo etiqueta="Motivo" value={motivo} onChange={(e) => setMotivo(e.target.value)} />
          <div className="acciones"><button type="submit" className="primario">Anular</button><button type="button" className="secundario" onClick={() => setAnulando(null)}>Cancelar</button></div>
        </form>
      )}
      <p className="casilla"><input id="ver-anulados" type="checkbox" checked={verAnulados} onChange={(e) => setVerAnulados(e.target.checked)} /><label htmlFor="ver-anulados">Mostrar anulados</label></p>
      {lista.cargando && !lista.datos && <Cargando />}
      {lista.datos && !lista.datos.movimientos.length && <Vacio titulo="Aún no hay movimientos"><p>Los cobros de ventas y los pagos a proveedores aparecen aquí solos.</p></Vacio>}
      {lista.datos && lista.datos.movimientos.length > 0 && (
        <div className="tabla-desplazable">
          <table>
            <caption className="visualmente-oculto">Movimientos de caja</caption>
            <thead><tr><th scope="col">Fecha</th><th scope="col">Descripción</th><th scope="col">Categoría</th><th scope="col">Cuenta</th><th scope="col">Origen</th><th scope="col" className="numero">Monto</th><th scope="col">Estado</th></tr></thead>
            <tbody>
              {lista.datos.movimientos.map((m) => (
                <tr key={m.id} className={m.anuladoEn ? "anulado" : undefined}>
                  <td>{fecha(m.fecha)}</td>
                  <td>{m.descripcion}{m.referencia ? <span className="ayuda"> · {m.referencia}</span> : null}</td>
                  <td>{m.origen === "transferencia" ? "—" : nombreCategoria(categorias.datos, m.categoriaId)}</td>
                  <td>{m.cuenta ?? "Sin cuenta"}</td>
                  <td>
                    {m.ventaId ? <Enlace href={`/e/${empresaId}/espacios/comercial/ventas/${m.ventaId}`}>{ORIGEN_MOVIMIENTO[m.origen]}</Enlace> : ORIGEN_MOVIMIENTO[m.origen] ?? m.origen}
                  </td>
                  <td className="numero">{cifra(m.sentido === "egreso" ? `-${m.monto.monto}` : m.monto.monto, m.monto.moneda)}</td>
                  <td>
                    {m.anuladoEn ? `Anulado: ${m.motivoAnulacion}` : m.conciliado.monto !== "0" ? "Conciliado" : "Vigente"}
                    {!m.anuladoEn && derechos.editar && (m.origen === "manual" || m.origen === "transferencia" || m.origen === "extracto") && (
                      <> · <button type="button" className="enlace" onClick={() => setAnulando(m)}>Anular</button></>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

function NuevoMovimiento({ empresaId, categorias, cuentas, centros, alTerminar }: {
  empresaId: string; categorias: Categoria[] | null; cuentas: { id: string; nombre: string; moneda: string; activa: boolean }[] | null;
  centros: { id: string; nombre: string; activo: boolean }[] | null; alTerminar: () => void;
}) {
  const [d, setD] = useState({ sentido: "egreso" as "ingreso" | "egreso", monto: "", moneda: "CLP", fecha: hoy(), descripcion: "", referencia: "", cuentaId: "", categoriaId: "", centroCostoId: "" });
  const [error, setError] = useState<string | null>(null);
  const [clave] = useState(() => crypto.randomUUID());
  const moneda = cuentas?.find((k) => k.id === d.cuentaId)?.moneda ?? d.moneda;
  async function guardar(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await api("POST", `/empresas/${empresaId}/finanzas/movimientos`, {
        sentido: d.sentido, monto: { monto: dec(d.monto), moneda }, fecha: d.fecha, descripcion: d.descripcion.trim(),
        ...(d.referencia.trim() ? { referencia: d.referencia.trim() } : {}), ...(d.cuentaId ? { cuentaId: d.cuentaId } : {}),
        ...(d.categoriaId ? { categoriaId: d.categoriaId } : {}), ...(d.centroCostoId ? { centroCostoId: d.centroCostoId } : {}),
      }, { "idempotency-key": clave });
      alTerminar();
    } catch (err) { setError(mensajeDe(err)); }
  }
  return (
    <form className="tarjeta formulario-registro" onSubmit={guardar} noValidate>
      <h2>Registrar movimiento</h2>
      {error && <MensajeError>{error}</MensajeError>}
      <div className="selector" role="group" aria-label="Tipo de movimiento">
        <button type="button" aria-pressed={d.sentido === "ingreso"} onClick={() => setD({ ...d, sentido: "ingreso", categoriaId: "" })}>Entrada de dinero</button>
        <button type="button" aria-pressed={d.sentido === "egreso"} onClick={() => setD({ ...d, sentido: "egreso", categoriaId: "" })}>Salida de dinero</button>
      </div>
      <SelectorCuenta id="mov-cuenta" cuentas={cuentas} valor={d.cuentaId} cambiar={(v) => setD({ ...d, cuentaId: v })} />
      <Campo etiqueta={`Monto (${moneda})`} inputMode="decimal" value={d.monto} onChange={(e) => setD({ ...d, monto: e.target.value })} />
      {!d.cuentaId && <Campo etiqueta="Moneda" maxLength={3} value={d.moneda} onChange={(e) => setD({ ...d, moneda: e.target.value.toUpperCase() })} />}
      <Campo etiqueta="Fecha" type="date" value={d.fecha} onChange={(e) => setD({ ...d, fecha: e.target.value })} />
      <Campo etiqueta="Descripción" value={d.descripcion} onChange={(e) => setD({ ...d, descripcion: e.target.value })} />
      <SelectorCategoria id="mov-cat" etiqueta="Categoría" categorias={categorias} tipo={d.sentido === "ingreso" ? "ingreso" : "gasto"} valor={d.categoriaId} cambiar={(v) => setD({ ...d, categoriaId: v })} />
      <div className="campo">
        <label htmlFor="mov-centro">Centro de costo (opcional)</label>
        <select id="mov-centro" value={d.centroCostoId} onChange={(e) => setD({ ...d, centroCostoId: e.target.value })}>
          <option value="">Ninguno</option>{centros?.filter((c) => c.activo).map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
        </select>
      </div>
      <Campo etiqueta="Referencia (opcional)" value={d.referencia} onChange={(e) => setD({ ...d, referencia: e.target.value })} />
      <div className="acciones"><button type="submit" className="primario">Registrar</button><button type="button" className="secundario" onClick={alTerminar}>Cancelar</button></div>
    </form>
  );
}

function NuevaTransferencia({ empresaId, cuentas, alTerminar }: { empresaId: string; cuentas: { id: string; nombre: string; moneda: string; activa: boolean }[] | null; alTerminar: () => void }) {
  const [d, setD] = useState({ desdeCuentaId: "", haciaCuentaId: "", monto: "", fecha: hoy() });
  const [error, setError] = useState<string | null>(null);
  const [clave] = useState(() => crypto.randomUUID());
  const moneda = cuentas?.find((k) => k.id === d.desdeCuentaId)?.moneda;
  async function guardar(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await api("POST", `/empresas/${empresaId}/finanzas/transferencias`, { ...d, monto: dec(d.monto) }, { "idempotency-key": clave });
      alTerminar();
    } catch (err) { setError(mensajeDe(err)); }
  }
  return (
    <form className="tarjeta formulario-registro" onSubmit={guardar} noValidate>
      <h2>Transferir entre cuentas propias</h2>
      <p className="ayuda">Una transferencia no es ingreso ni gasto: solo mueve dinero entre tus cuentas.</p>
      {error && <MensajeError>{error}</MensajeError>}
      <div className="campo"><label htmlFor="tr-desde">Desde</label>
        <select id="tr-desde" value={d.desdeCuentaId} onChange={(e) => setD({ ...d, desdeCuentaId: e.target.value })}>
          <option value="">Elige una cuenta</option>{cuentas?.filter((k) => k.activa).map((k) => <option key={k.id} value={k.id}>{k.nombre} ({k.moneda})</option>)}
        </select></div>
      <div className="campo"><label htmlFor="tr-hacia">Hacia</label>
        <select id="tr-hacia" value={d.haciaCuentaId} onChange={(e) => setD({ ...d, haciaCuentaId: e.target.value })}>
          <option value="">Elige una cuenta</option>{cuentas?.filter((k) => k.activa && k.id !== d.desdeCuentaId && (!moneda || k.moneda === moneda)).map((k) => <option key={k.id} value={k.id}>{k.nombre} ({k.moneda})</option>)}
        </select></div>
      <Campo etiqueta={`Monto${moneda ? ` (${moneda})` : ""}`} inputMode="decimal" value={d.monto} onChange={(e) => setD({ ...d, monto: e.target.value })} />
      <Campo etiqueta="Fecha" type="date" value={d.fecha} onChange={(e) => setD({ ...d, fecha: e.target.value })} />
      <div className="acciones"><button type="submit" className="primario">Transferir</button><button type="button" className="secundario" onClick={alTerminar}>Cancelar</button></div>
    </form>
  );
}

/** Cuentas por pagar: gasto ≠ pago. Cada pago genera su salida de caja. */
export function PorPagar({ empresaId }: { empresaId: string }) {
  const { categorias, cuentas, centros } = useMaestros(empresaId);
  const derechos = useDerechos(empresaId);
  const lista = useCarga(() => api<{ cuentasPorPagar: CuentaPorPagar[] }>("GET", `/empresas/${empresaId}/finanzas/cuentas-por-pagar`), [empresaId]);
  const [nueva, setNueva] = useState(false);
  const [abierta, setAbierta] = useState<string | null>(null);
  return (
    <>
      <div className="acciones">
        {derechos.editar && !nueva && <button type="button" className="primario" onClick={() => setNueva(true)}>Registrar cuenta por pagar</button>}
        {derechos.exportar && <button type="button" className="secundario" onClick={() => descargar(`/empresas/${empresaId}/finanzas/exportar?tipo=cuentas-por-pagar`)}>Exportar a Excel</button>}
      </div>
      {nueva && <NuevaCxp empresaId={empresaId} categorias={categorias.datos} centros={centros.datos} alTerminar={() => { setNueva(false); lista.recargar(); }} />}
      {lista.cargando && !lista.datos && <Cargando />}
      {lista.error && <MensajeError>{lista.error}</MensajeError>}
      {lista.datos && !lista.datos.cuentasPorPagar.length && <Vacio titulo="No hay cuentas por pagar"><p>Registra facturas de proveedores, arriendos u otros gastos que pagarás más adelante.</p></Vacio>}
      {lista.datos && lista.datos.cuentasPorPagar.length > 0 && (
        <div className="tabla-desplazable">
          <table>
            <caption className="visualmente-oculto">Cuentas por pagar</caption>
            <thead><tr><th scope="col">N.º</th><th scope="col">Proveedor</th><th scope="col">Categoría</th><th scope="col">Vence</th><th scope="col">Pago</th><th scope="col" className="numero">Total</th><th scope="col" className="numero">Saldo</th></tr></thead>
            <tbody>
              {lista.datos.cuentasPorPagar.map((x) => (
                <tr key={x.id}>
                  <td><button type="button" className="enlace" aria-expanded={abierta === x.id} onClick={() => setAbierta(abierta === x.id ? null : x.id)}>N.º {x.numero}</button></td>
                  <td>{x.proveedor}<span className="ayuda"> · {x.descripcion}</span></td>
                  <td>{x.categoria.nombre}</td><td>{fecha(x.vencimiento)}</td>
                  <td>{ESTADO_PAGO[x.estadoPago]}{x.vencida ? " · vencida" : ""}</td>
                  <td className="numero">{monto(x.total)}</td><td className="numero">{monto(x.saldo)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {abierta && <DetalleCxp key={abierta} empresaId={empresaId} id={abierta} cuentas={cuentas.datos} puedeEditar={derechos.editar} alCambiar={() => lista.recargar()} />}
    </>
  );
}

function NuevaCxp({ empresaId, categorias, centros, alTerminar }: { empresaId: string; categorias: Categoria[] | null; centros: { id: string; nombre: string; activo: boolean }[] | null; alTerminar: () => void }) {
  const impuestos = useCarga(() => api<{ impuestos: { id: string; nombre: string; tasa: string; activo: boolean }[] }>("GET", `/empresas/${empresaId}/impuestos`).catch(() => ({ impuestos: [] })), [empresaId]);
  const [d, setD] = useState({ proveedor: "", descripcion: "", categoriaId: "", centroCostoId: "", monto: "", moneda: "CLP", impuestoId: "", fecha: hoy(), vencimiento: "", referencia: "" });
  const [error, setError] = useState<string | null>(null);
  const [clave] = useState(() => crypto.randomUUID());
  async function guardar(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await api("POST", `/empresas/${empresaId}/finanzas/cuentas-por-pagar`, {
        proveedor: d.proveedor.trim(), descripcion: d.descripcion.trim(), categoriaId: d.categoriaId, neto: { monto: dec(d.monto), moneda: d.moneda }, fecha: d.fecha,
        ...(d.centroCostoId ? { centroCostoId: d.centroCostoId } : {}), ...(d.impuestoId ? { impuestoId: d.impuestoId } : {}),
        ...(d.vencimiento ? { vencimiento: d.vencimiento } : {}), ...(d.referencia.trim() ? { referencia: d.referencia.trim() } : {}),
      }, { "idempotency-key": clave });
      alTerminar();
    } catch (err) { setError(mensajeDe(err)); }
  }
  return (
    <form className="tarjeta formulario-registro" onSubmit={guardar} noValidate>
      <h2>Nueva cuenta por pagar</h2>
      {error && <MensajeError>{error}</MensajeError>}
      <Campo etiqueta="Proveedor" value={d.proveedor} onChange={(e) => setD({ ...d, proveedor: e.target.value })} />
      <Campo etiqueta="Descripción" value={d.descripcion} onChange={(e) => setD({ ...d, descripcion: e.target.value })} />
      <SelectorCategoria id="cxp-cat" etiqueta="Categoría de gasto" categorias={categorias} tipo="gasto" valor={d.categoriaId} cambiar={(v) => setD({ ...d, categoriaId: v })} opcional={false} />
      <div className="campo"><label htmlFor="cxp-centro">Centro de costo (opcional)</label>
        <select id="cxp-centro" value={d.centroCostoId} onChange={(e) => setD({ ...d, centroCostoId: e.target.value })}>
          <option value="">Ninguno</option>{centros?.filter((c) => c.activo).map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
        </select></div>
      <div className="dinero">
        <Campo etiqueta="Monto neto" inputMode="decimal" value={d.monto} onChange={(e) => setD({ ...d, monto: e.target.value })} />
        <Campo etiqueta="Moneda" maxLength={3} value={d.moneda} onChange={(e) => setD({ ...d, moneda: e.target.value.toUpperCase() })} />
      </div>
      <div className="campo"><label htmlFor="cxp-imp">Impuesto</label>
        <select id="cxp-imp" value={d.impuestoId} onChange={(e) => setD({ ...d, impuestoId: e.target.value })}>
          <option value="">Sin impuesto</option>{impuestos.datos?.impuestos.filter((i) => i.activo).map((i) => <option key={i.id} value={i.id}>{i.nombre} ({i.tasa.replace(".", ",")} %)</option>)}
        </select></div>
      <Campo etiqueta="Fecha" type="date" value={d.fecha} onChange={(e) => setD({ ...d, fecha: e.target.value })} />
      <Campo etiqueta="Vencimiento (opcional)" type="date" value={d.vencimiento} onChange={(e) => setD({ ...d, vencimiento: e.target.value })} />
      <Campo etiqueta="N.º de documento o referencia (opcional)" value={d.referencia} onChange={(e) => setD({ ...d, referencia: e.target.value })} />
      <div className="acciones"><button type="submit" className="primario">Guardar</button><button type="button" className="secundario" onClick={alTerminar}>Cancelar</button></div>
    </form>
  );
}

function DetalleCxp({ empresaId, id, cuentas, puedeEditar, alCambiar }: { empresaId: string; id: string; cuentas: { id: string; nombre: string; moneda: string; activa: boolean }[] | null; puedeEditar: boolean; alCambiar: () => void }) {
  const ruta = `/empresas/${empresaId}/finanzas/cuentas-por-pagar/${id}`;
  const datos = useCarga(() => api<{ cuentaPorPagar: CuentaPorPagar }>("GET", ruta).then((r) => r.cuentaPorPagar), [ruta]);
  const [pago, setPago] = useState({ monto: "", fecha: hoy(), medio: "Transferencia", referencia: "", cuentaId: "" });
  const [clave, setClave] = useState(() => crypto.randomUUID());
  const [anulando, setAnulando] = useState<string | null>(null);
  const [motivo, setMotivo] = useState("");
  const [error, setError] = useState<string | null>(null);
  if (datos.cargando && !datos.datos) return <Cargando />;
  if (!datos.datos) return <MensajeError>{datos.error ?? "No encontramos la cuenta por pagar."}</MensajeError>;
  const x = datos.datos;
  const listo = () => { datos.recargar(); alCambiar(); };
  async function pagar(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await api("POST", `${ruta}/pagos`, {
        monto: { monto: dec(pago.monto), moneda: x.total.moneda }, fecha: pago.fecha, medio: pago.medio.trim(),
        ...(pago.referencia.trim() ? { referencia: pago.referencia.trim() } : {}), ...(pago.cuentaId ? { cuentaId: pago.cuentaId } : {}),
      }, { "idempotency-key": clave });
      setPago({ ...pago, monto: "", referencia: "" }); setClave(crypto.randomUUID()); listo();
    } catch (err) { setError(mensajeDe(err)); }
  }
  async function anularPago(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await api("POST", `${ruta}/pagos/${anulando}/anular`, { motivo: motivo.trim() });
      setAnulando(null); setMotivo(""); listo();
    } catch (err) { setError(mensajeDe(err)); }
  }
  return (
    <section className="tarjeta" aria-labelledby="t-cxp">
      <h2 id="t-cxp">N.º {x.numero} · {x.proveedor}</h2>
      {x.ordenCompra && (
        <p>Viene de la <Enlace href={`/e/${empresaId}/espacios/compras/ordenes/${x.ordenCompra.id}`}>orden de compra N.º {x.ordenCompra.numero}</Enlace>.</p>
      )}
      {error && <MensajeError>{error}</MensajeError>}
      <dl className="cifras">
        <div><dt>Total</dt><dd>{monto(x.total)}</dd></div><div><dt>Pagado</dt><dd>{monto(x.pagado)}</dd></div>
        <div><dt>Saldo</dt><dd>{monto(x.saldo)}</dd></div><div><dt>Estado</dt><dd>{ESTADO_PAGO[x.estadoPago]}</dd></div>
      </dl>
      {x.pagos && x.pagos.length > 0 ? (
        <table>
          <caption className="visualmente-oculto">Pagos</caption>
          <thead><tr><th scope="col">Fecha</th><th scope="col">Medio</th><th scope="col">Cuenta</th><th scope="col" className="numero">Monto</th><th scope="col">Estado</th></tr></thead>
          <tbody>{x.pagos.map((p) => (
            <tr key={p.id}>
              <td>{fecha(p.fecha)}</td><td>{p.medio}</td><td>{cuentas?.find((k) => k.id === p.cuentaId)?.nombre ?? "Sin cuenta"}</td><td className="numero">{monto(p.monto)}</td>
              <td>{p.anuladoEn ? `Anulado: ${p.motivoAnulacion}` : "Vigente"}{!p.anuladoEn && puedeEditar && <> · <button type="button" className="enlace" onClick={() => setAnulando(p.id)}>Anular</button></>}</td>
            </tr>
          ))}</tbody>
        </table>
      ) : <p>Aún no hay pagos. Registrar el gasto no registra un pago.</p>}
      {anulando && (
        <form onSubmit={anularPago} className="en-linea" noValidate>
          <Campo etiqueta="Motivo de la anulación" value={motivo} onChange={(e) => setMotivo(e.target.value)} />
          <div className="acciones"><button type="submit" className="primario">Anular pago</button><button type="button" className="secundario" onClick={() => setAnulando(null)}>Cancelar</button></div>
        </form>
      )}
      {puedeEditar && x.estado === "vigente" && x.estadoPago !== "pagada" && !anulando && (
        <form onSubmit={pagar} className="en-linea" noValidate>
          <h3>Registrar un pago</h3>
          <Campo etiqueta={`Monto (${x.total.moneda})`} ayuda={`Saldo pendiente: ${monto(x.saldo)}`} inputMode="decimal" value={pago.monto} onChange={(e) => setPago({ ...pago, monto: e.target.value })} />
          <Campo etiqueta="Fecha" type="date" value={pago.fecha} onChange={(e) => setPago({ ...pago, fecha: e.target.value })} />
          <SelectorCuenta id="pago-cuenta" cuentas={cuentas} valor={pago.cuentaId} cambiar={(v) => setPago({ ...pago, cuentaId: v })} moneda={x.total.moneda} />
          <Campo etiqueta="Medio de pago" value={pago.medio} onChange={(e) => setPago({ ...pago, medio: e.target.value })} />
          <Campo etiqueta="Referencia (opcional)" value={pago.referencia} onChange={(e) => setPago({ ...pago, referencia: e.target.value })} />
          <button type="submit" className="primario">Registrar pago</button>
        </form>
      )}
    </section>
  );
}

/** Categorías, centros de costo, cuentas y la categoría de las ventas. */
export function Ajustes({ empresaId }: { empresaId: string }) {
  const { categorias, centros, cuentas } = useMaestros(empresaId);
  const derechos = useDerechos(empresaId);
  const config = useCarga(() => api<{ config: { categoriaVentasId: string | null } }>("GET", `/empresas/${empresaId}/finanzas/config`), [empresaId]);
  const [error, setError] = useState<string | null>(null);
  const [cat, setCat] = useState({ tipo: "gasto" as "ingreso" | "gasto", nombre: "", padreId: "" });
  const [centro, setCentro] = useState("");
  const [cuenta, setCuenta] = useState({ nombre: "", tipo: "banco", moneda: "CLP", saldoInicial: "0", fechaSaldoInicial: hoy() });
  const intentar = async (fn: () => Promise<unknown>, despues: () => void) => {
    setError(null);
    try { await fn(); despues(); } catch (e) { setError(mensajeDe(e)); }
  };
  const B = `/empresas/${empresaId}/finanzas`;
  const padres = (categorias.datos ?? []).filter((c) => !c.padreId && c.tipo === cat.tipo && c.activa);
  return (
    <>
      {error && <MensajeError>{error}</MensajeError>}
      <section className="tarjeta" aria-labelledby="t-cuentas">
        <h2 id="t-cuentas">Cuentas</h2>
        <p className="ayuda">Dónde está tu dinero: caja, banco o tarjeta. El saldo inicial vale desde su fecha.</p>
        {cuentas.datos && cuentas.datos.length > 0 && (
          <table>
            <thead><tr><th scope="col">Nombre</th><th scope="col">Tipo</th><th scope="col">Saldo inicial</th><th scope="col" className="numero">Saldo actual</th><th scope="col">Estado</th></tr></thead>
            <tbody>{cuentas.datos.map((k) => (
              <tr key={k.id}>
                <td>{k.nombre}</td><td>{TIPO_CUENTA[k.tipo]}</td><td>{monto(k.saldoInicial)} al {fecha(k.fechaSaldoInicial)}</td><td className="numero">{monto(k.saldo)}</td>
                <td>{k.activa ? "Activa" : "Desactivada"}{derechos.editar && <> · <button type="button" className="enlace" onClick={() => intentar(() => api("PATCH", `${B}/cuentas/${k.id}`, { activa: !k.activa }, { "if-match": `"${k.version}"` }), cuentas.recargar)}>{k.activa ? "Desactivar" : "Activar"}</button></>}</td>
              </tr>
            ))}</tbody>
          </table>
        )}
        {derechos.editar && (
          <form className="en-linea" noValidate onSubmit={(e) => { e.preventDefault(); void intentar(() => api("POST", `${B}/cuentas`, { ...cuenta, nombre: cuenta.nombre.trim(), saldoInicial: dec(cuenta.saldoInicial || "0") }), () => { setCuenta({ ...cuenta, nombre: "", saldoInicial: "0" }); cuentas.recargar(); }); }}>
            <h3>Nueva cuenta</h3>
            <Campo etiqueta="Nombre de la cuenta" value={cuenta.nombre} onChange={(e) => setCuenta({ ...cuenta, nombre: e.target.value })} />
            <div className="campo"><label htmlFor="cta-tipo">Tipo</label>
              <select id="cta-tipo" value={cuenta.tipo} onChange={(e) => setCuenta({ ...cuenta, tipo: e.target.value })}>{Object.entries(TIPO_CUENTA).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
            <Campo etiqueta="Moneda" maxLength={3} value={cuenta.moneda} onChange={(e) => setCuenta({ ...cuenta, moneda: e.target.value.toUpperCase() })} />
            <Campo etiqueta="Saldo inicial" inputMode="decimal" value={cuenta.saldoInicial} onChange={(e) => setCuenta({ ...cuenta, saldoInicial: e.target.value })} />
            <Campo etiqueta="Fecha del saldo inicial" type="date" value={cuenta.fechaSaldoInicial} onChange={(e) => setCuenta({ ...cuenta, fechaSaldoInicial: e.target.value })} />
            <button type="submit" className="primario">Crear cuenta</button>
          </form>
        )}
      </section>

      <section className="tarjeta" aria-labelledby="t-cats">
        <h2 id="t-cats">Categorías de ingreso y gasto</h2>
        <p className="ayuda">Tú defines tus categorías; se admite un nivel de subcategorías.</p>
        {(["ingreso", "gasto"] as const).map((t) => (
          <div key={t}>
            <h3>{t === "ingreso" ? "Ingresos" : "Gastos"}</h3>
            <ul>
              {(categorias.datos ?? []).filter((c) => c.tipo === t && !c.padreId).map((p) => (
                <li key={p.id}>
                  {p.nombre}{!p.activa && " (desactivada)"}
                  <ul>{(categorias.datos ?? []).filter((c) => c.padreId === p.id).map((c) => <li key={c.id}>{c.nombre}{!c.activa && " (desactivada)"}</li>)}</ul>
                </li>
              ))}
            </ul>
          </div>
        ))}
        {derechos.editar && (
          <form className="en-linea" noValidate onSubmit={(e) => { e.preventDefault(); void intentar(() => api("POST", `${B}/categorias`, { tipo: cat.tipo, nombre: cat.nombre.trim(), ...(cat.padreId ? { padreId: cat.padreId } : {}) }), () => { setCat({ ...cat, nombre: "" }); categorias.recargar(); }); }}>
            <h3>Nueva categoría</h3>
            <div className="campo"><label htmlFor="cat-tipo">Tipo</label>
              <select id="cat-tipo" value={cat.tipo} onChange={(e) => setCat({ ...cat, tipo: e.target.value as "ingreso" | "gasto", padreId: "" })}><option value="ingreso">Ingreso</option><option value="gasto">Gasto</option></select></div>
            <Campo etiqueta="Nombre de la categoría" value={cat.nombre} onChange={(e) => setCat({ ...cat, nombre: e.target.value })} />
            <div className="campo"><label htmlFor="cat-padre">Dentro de (opcional)</label>
              <select id="cat-padre" value={cat.padreId} onChange={(e) => setCat({ ...cat, padreId: e.target.value })}><option value="">Ninguna (categoría principal)</option>{padres.map((p) => <option key={p.id} value={p.id}>{p.nombre}</option>)}</select></div>
            <button type="submit" className="primario">Agregar categoría</button>
          </form>
        )}
        <div className="campo">
          <label htmlFor="cat-ventas">Categoría de las ventas y sus cobros</label>
          <select id="cat-ventas" disabled={!derechos.editar} value={config.datos?.config.categoriaVentasId ?? ""} onChange={(e) => void intentar(() => api("PUT", `${B}/config`, { categoriaVentasId: e.target.value || null }), config.recargar)}>
            <option value="">Sin categoría</option>
            {(categorias.datos ?? []).filter((c) => c.tipo === "ingreso" && c.activa).map((c) => <option key={c.id} value={c.id}>{nombreCategoria(categorias.datos, c.id)}</option>)}
          </select>
        </div>
      </section>

      <section className="tarjeta" aria-labelledby="t-centros">
        <h2 id="t-centros">Centros de costo</h2>
        <ul>{(centros.datos ?? []).map((c) => <li key={c.id}>{c.nombre}{!c.activo && " (desactivado)"}</li>)}</ul>
        {derechos.editar && (
          <form className="en-linea" noValidate onSubmit={(e) => { e.preventDefault(); void intentar(() => api("POST", `${B}/centros-costo`, { nombre: centro.trim() }), () => { setCentro(""); centros.recargar(); }); }}>
            <Campo etiqueta="Nuevo centro de costo" value={centro} onChange={(e) => setCentro(e.target.value)} />
            <button type="submit" className="primario">Agregar centro</button>
          </form>
        )}
      </section>
    </>
  );
}
