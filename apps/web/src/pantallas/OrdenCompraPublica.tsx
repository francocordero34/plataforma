import { type FormEvent, useState } from "react";
import { api, mensajeDe } from "../api";
import { Campo, Cargando, MensajeError } from "../componentes/basicos";
import { separarMiles } from "../catalogo";
import type { DatosProveedor } from "../compras";
import { fecha, type Totales, monto } from "../comercial";
import { useCarga } from "../useCarga";

interface Publica {
  ordenCompra: {
    empresa: string; numero: number; estado: string; emitidaEn: string | null; proveedor: DatosProveedor; titulo: string | null;
    entrega: { fecha: string | null; lugar: string | null }; condicionesPago: string | null; referencia: string | null; notas: string | null;
    huella: string; puedeResponder: boolean; totales: Totales;
    lineas: { descripcion: string; cantidad: string; unidad?: string | null; precioUnitario: { monto: string; moneda: string }; descuento?: { tipo: "porcentaje" | "monto"; valor: string } | null; neto: string }[];
    respuesta: { decision: string; registradaEn: string; nombre: string } | null;
  };
  aviso: string;
}

/**
 * Página para el proveedor (COM.R11): ve una sola orden de compra y la confirma o rechaza sin cuenta.
 * La respuesta se liga a la huella de lo que se está viendo.
 */
export function OrdenCompraPublica({ token }: { token: string }) {
  const datos = useCarga(() => api<Publica>("GET", `/publico/ordenes-compra/${encodeURIComponent(token)}`), [token]);
  const [decision, setDecision] = useState<"confirmada" | "rechazada" | null>(null);
  const [nombre, setNombre] = useState("");
  const [comentario, setComentario] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  async function responder(e: FormEvent) {
    e.preventDefault();
    if (!datos.datos || !decision) return;
    setError(null);
    setEnviando(true);
    try {
      await api("POST", `/publico/ordenes-compra/${encodeURIComponent(token)}/respuesta`, {
        decision, nombre: nombre.trim(), ...(comentario.trim() ? { comentario: comentario.trim() } : {}), huella: datos.datos.ordenCompra.huella,
      });
      datos.recargar();
    } catch (err) {
      setError(mensajeDe(err));
    } finally {
      setEnviando(false);
    }
  }

  return (
    <main id="contenido" className="publica">
      {datos.cargando && !datos.datos && <Cargando />}
      {datos.error && (
        <MensajeError>Este enlace no está disponible. Puede que haya vencido, que la orden se haya anulado o que la empresa lo haya revocado. Pide un enlace nuevo a quien te lo envió.</MensajeError>
      )}
      {datos.datos && (() => {
        const o = datos.datos.ordenCompra;
        const m = (x: string) => monto({ monto: x, moneda: o.totales.moneda });
        return (
          <>
            <p className="migas">{o.empresa}</p>
            <h1>{o.titulo || "Orden de compra"} N.º {o.numero}</h1>
            <p>Para {o.proveedor.nombre}{o.proveedor.identificacion ? ` (${o.proveedor.identificacion})` : ""} · emitida el {fecha(o.emitidaEn)} · entrega {fecha(o.entrega.fecha)}</p>
            {o.estado === "anulada" && <p className="aviso">Esta orden fue anulada por {o.empresa}.</p>}
            <div className="tabla-desplazable">
              <table>
                <caption className="visualmente-oculto">Detalle de la orden de compra</caption>
                <thead><tr><th scope="col">Descripción</th><th scope="col" className="numero">Cantidad</th><th scope="col" className="numero">Precio unitario</th><th scope="col" className="numero">Descuento</th><th scope="col" className="numero">Neto</th></tr></thead>
                <tbody>
                  {o.lineas.map((l, i) => (
                    <tr key={i}><td>{l.descripcion}</td><td className="numero">{separarMiles(l.cantidad)}{l.unidad ? ` ${l.unidad}` : ""}</td><td className="numero">{monto(l.precioUnitario)}</td><td className="numero">{l.descuento ? (l.descuento.tipo === "porcentaje" ? `${l.descuento.valor.replace(".", ",")} %` : m(l.descuento.valor)) : "—"}</td><td className="numero">{m(l.neto)}</td></tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr><th scope="row" colSpan={4}>Neto</th><td className="numero">{m(o.totales.neto)}</td></tr>
                  {o.totales.impuestos.map((t) => <tr key={t.id}><th scope="row" colSpan={4}>{t.nombre} ({t.tasa.replace(".", ",")} %)</th><td className="numero">{m(t.monto)}</td></tr>)}
                  <tr className="total"><th scope="row" colSpan={4}>Total</th><td className="numero">{m(o.totales.total)}</td></tr>
                </tfoot>
              </table>
            </div>
            {(o.entrega.lugar || o.condicionesPago || o.referencia || o.notas) && (
              <section className="tarjeta">
                {o.entrega.lugar && <p><strong>Lugar de entrega:</strong> {o.entrega.lugar}</p>}
                {o.condicionesPago && <p><strong>Condiciones de pago:</strong> {o.condicionesPago}</p>}
                {o.referencia && <p><strong>Referencia:</strong> {o.referencia}</p>}
                {o.notas && <p className="texto-largo"><strong>Observaciones:</strong> {o.notas}</p>}
              </section>
            )}
            <p><a href={`/api/v1/publico/ordenes-compra/${encodeURIComponent(token)}/pdf`} target="_blank" rel="noopener">Descargar PDF</a></p>

            {o.respuesta && (
              <p role="status" className="tarjeta">
                {o.respuesta.decision === "confirmada" ? "Orden confirmada" : "Orden rechazada"} por {o.respuesta.nombre} el {fecha(o.respuesta.registradaEn)}. Gracias.
              </p>
            )}
            {o.puedeResponder && (
              <section className="tarjeta" aria-labelledby="titulo-responder">
                <h2 id="titulo-responder">¿Puedes cumplir esta orden?</h2>
                {error && <MensajeError>{error}</MensajeError>}
                {!decision ? (
                  <div className="acciones">
                    <button type="button" className="primario" onClick={() => setDecision("confirmada")}>Confirmar orden</button>
                    <button type="button" className="secundario" onClick={() => setDecision("rechazada")}>Rechazar</button>
                  </div>
                ) : (
                  <form onSubmit={responder} className="en-linea" noValidate>
                    <Campo etiqueta="Tu nombre" autoComplete="name" value={nombre} onChange={(e) => setNombre(e.target.value)} />
                    <div className="campo">
                      <label htmlFor="pub-comentario">Comentario (opcional)</label>
                      <textarea id="pub-comentario" rows={3} placeholder={decision === "confirmada" ? "Por ejemplo, la fecha de despacho" : "Por ejemplo, el motivo"} value={comentario} onChange={(e) => setComentario(e.target.value)} />
                    </div>
                    <p className="ayuda">{datos.datos.aviso}</p>
                    <div className="acciones">
                      <button type="submit" className="primario" disabled={enviando}>{decision === "confirmada" ? "Enviar confirmación" : "Enviar rechazo"}</button>
                      <button type="button" className="secundario" onClick={() => setDecision(null)}>Volver</button>
                    </div>
                  </form>
                )}
              </section>
            )}
          </>
        );
      })()}
    </main>
  );
}
