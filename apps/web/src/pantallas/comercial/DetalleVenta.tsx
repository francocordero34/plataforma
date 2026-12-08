import { type FormEvent, useState } from "react";
import { api, mensajeDe } from "../../api";
import { Campo, Cargando, Enlace, MensajeError } from "../../componentes/basicos";
import { ESTADO_PAGO, fecha, hoy, monto, type Venta } from "../../comercial";
import type { Cuenta } from "../../finanzas";
import { useCarga } from "../../useCarga";
import { usePuedeEditar } from "./Comercial";
import { dec } from "./EditorCotizacion";

/** Venta ≠ pago: la venta muestra su total, lo cobrado y el saldo, y cada cobro por separado. */
export function DetalleVenta({ empresaId, ventaId }: { empresaId: string; ventaId: string }) {
  const base = `/e/${empresaId}/espacios/comercial`;
  const datos = useCarga(() => api<{ venta: Venta }>("GET", `/empresas/${empresaId}/ventas/${ventaId}`).then((r) => r.venta), [empresaId, ventaId]);
  const puedeEditar = usePuedeEditar(empresaId);
  const [cobro, setCobro] = useState({ monto: "", fecha: hoy(), medio: "Transferencia", referencia: "", cuentaId: "" });
  const cuentas = useCarga(() => api<{ cuentas: Cuenta[] }>("GET", `/empresas/${empresaId}/finanzas/cuentas`).then((r) => r.cuentas).catch(() => [] as Cuenta[]), [empresaId]);
  const [clave, setClave] = useState(() => crypto.randomUUID());
  const [anulando, setAnulando] = useState<string | null>(null);
  const [motivo, setMotivo] = useState("");
  const [error, setError] = useState<string | null>(null);

  if (datos.cargando && !datos.datos) return <Cargando />;
  if (datos.error || !datos.datos) return <MensajeError>{datos.error ?? "No encontramos la venta."}</MensajeError>;
  const v = datos.datos;
  const ruta = `/empresas/${empresaId}/ventas/${v.id}`;

  async function cobrar(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      // La clave evita cobrar dos veces si se repite el envío (doble clic o reintento).
      await api("POST", `${ruta}/cobros`, {
        monto: { monto: dec(cobro.monto), moneda: v.total.moneda }, fecha: cobro.fecha, medio: cobro.medio.trim(),
        ...(cobro.referencia.trim() ? { referencia: cobro.referencia.trim() } : {}), ...(cobro.cuentaId ? { cuentaId: cobro.cuentaId } : {}),
      }, { "idempotency-key": clave });
      setCobro({ ...cobro, monto: "", referencia: "" });
      setClave(crypto.randomUUID());
      datos.recargar();
    } catch (err) {
      setError(mensajeDe(err));
    }
  }
  async function anularCobro(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await api("POST", `${ruta}/cobros/${anulando}/anular`, { motivo: motivo.trim() });
      setAnulando(null);
      setMotivo("");
      datos.recargar();
    } catch (err) {
      setError(mensajeDe(err));
    }
  }

  return (
    <>
      <p className="migas"><Enlace href={`${base}/ventas`}>Ventas</Enlace> / N.º {v.numero}</p>
      <h1>Venta N.º {v.numero}</h1>
      {error && <MensajeError>{error}</MensajeError>}
      <p>
        {v.cliente.nombre} · {fecha(v.fecha)} · {v.descripcion}
        {v.cotizacionId && <> · <Enlace href={`${base}/cotizaciones/${v.cotizacionId}`}>ver cotización</Enlace></>}
        {v.proyectoId && <> · <Enlace href={`/e/${empresaId}/espacios/proyectos`}>proyecto asociado</Enlace></>}
      </p>
      <dl className="cifras">
        <div><dt>Total</dt><dd>{monto(v.total)}</dd></div>
        <div><dt>Cobrado</dt><dd>{monto(v.cobrado)}</dd></div>
        <div><dt>Saldo</dt><dd>{monto(v.saldo)}</dd></div>
        <div><dt>Estado de pago</dt><dd>{ESTADO_PAGO[v.estadoPago]}{v.vencida ? ` · venció el ${fecha(v.vencimiento)}` : ""}</dd></div>
      </dl>
      {v.facturaSolicitadaEn && <p className="ayuda">Factura pendiente de emitir (solo un aviso interno: la plataforma no emite documentos tributarios).</p>}

      {v.margen && (
        <section className="tarjeta interno" aria-labelledby="titulo-margen-venta">
          <h2 id="titulo-margen-venta">Margen</h2>
          <p>Estimado: {v.margen.estimado ? monto(v.margen.estimado) : "sin costo estimado"}</p>
          <p>Real: {v.margen.real ? `${monto(v.margen.real)} (costos reales ${monto(v.margen.costoReal)})` : v.margen.motivoReal}</p>
        </section>
      )}

      <section className="tarjeta" aria-labelledby="titulo-cobros">
        <h2 id="titulo-cobros">Cobros</h2>
        {v.cobros && v.cobros.length > 0 ? (
          <table>
            <caption className="visualmente-oculto">Cobros de la venta</caption>
            <thead><tr><th scope="col">Fecha</th><th scope="col">Medio</th><th scope="col">Referencia</th><th scope="col" className="numero">Monto</th><th scope="col">Estado</th></tr></thead>
            <tbody>
              {v.cobros.map((c) => (
                <tr key={c.id}>
                  <td>{fecha(c.fecha)}</td><td>{c.medio}</td><td>{c.referencia ?? "—"}</td><td className="numero">{monto(c.monto)}</td>
                  <td>
                    {c.anuladoEn ? `Anulado: ${c.motivoAnulacion}` : "Vigente"}
                    {!c.anuladoEn && puedeEditar && <> · <button type="button" className="enlace" onClick={() => setAnulando(c.id)}>Anular</button></>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <p>Aún no hay cobros. Registrar la venta no registra un pago.</p>}
        {anulando && (
          <form onSubmit={anularCobro} className="en-linea" noValidate>
            <Campo etiqueta="Motivo de la anulación" value={motivo} onChange={(e) => setMotivo(e.target.value)} />
            <div className="acciones">
              <button type="submit" className="primario">Anular cobro</button>
              <button type="button" className="secundario" onClick={() => setAnulando(null)}>Cancelar</button>
            </div>
          </form>
        )}
        {puedeEditar && v.estado === "vigente" && v.estadoPago !== "pagada" && !anulando && (
          <form onSubmit={cobrar} className="en-linea" noValidate>
            <h3>Registrar un cobro</h3>
            <Campo etiqueta={`Monto (${v.total.moneda})`} ayuda={`Saldo pendiente: ${monto(v.saldo)}`} inputMode="decimal" value={cobro.monto} onChange={(e) => setCobro({ ...cobro, monto: e.target.value })} />
            <Campo etiqueta="Fecha" type="date" value={cobro.fecha} onChange={(e) => setCobro({ ...cobro, fecha: e.target.value })} />
            <div className="campo">
              <label htmlFor="cobro-cuenta">Cuenta donde entró el dinero</label>
              <select id="cobro-cuenta" value={cobro.cuentaId} onChange={(e) => setCobro({ ...cobro, cuentaId: e.target.value })}>
                <option value="">Sin cuenta asignada</option>
                {cuentas.datos?.filter((k) => k.activa && k.moneda === v.total.moneda).map((k) => <option key={k.id} value={k.id}>{k.nombre}</option>)}
              </select>
            </div>
            <Campo etiqueta="Medio de pago" value={cobro.medio} onChange={(e) => setCobro({ ...cobro, medio: e.target.value })} />
            <Campo etiqueta="Referencia (opcional)" value={cobro.referencia} onChange={(e) => setCobro({ ...cobro, referencia: e.target.value })} />
            <button type="submit" className="primario">Registrar cobro</button>
          </form>
        )}
      </section>
    </>
  );
}
