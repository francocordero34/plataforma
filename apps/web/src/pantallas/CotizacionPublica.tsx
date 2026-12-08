import { type FormEvent, useState } from "react";
import { api, mensajeDe } from "../api";
import { Campo, Cargando, MensajeError } from "../componentes/basicos";
import { separarMiles } from "../catalogo";
import { fecha, type Totales, monto } from "../comercial";
import { useCarga } from "../useCarga";

interface Publica {
  cotizacion: {
    empresa: string; numero: number; version: number; estado: string; emitidaEn: string | null; vigenciaHasta: string | null;
    cliente: { nombre: string }; titulo: string | null; terminos: string | null; huella: string; puedeResponder: boolean;
    lineas: { descripcion: string; cantidad: string; unidad?: string | null; precioUnitario: { monto: string; moneda: string }; descuento?: { tipo: "porcentaje" | "monto"; valor: string } | null; neto: string; impuesto?: { nombre: string } | null }[];
    totales: Totales;
    respuesta: { decision: string; registradaEn: string; nombre: string } | null;
  };
  aviso: string;
}

/**
 * Página pública de una cotización (COM.R06): el cliente la ve y responde sin crear una cuenta.
 * Solo muestra esta versión; la respuesta se liga a la huella de lo que se está viendo.
 */
export function CotizacionPublica({ token }: { token: string }) {
  const datos = useCarga(() => api<Publica>("GET", `/publico/cotizaciones/${encodeURIComponent(token)}`), [token]);
  const [decision, setDecision] = useState<"aceptada" | "rechazada" | null>(null);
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
      await api("POST", `/publico/cotizaciones/${encodeURIComponent(token)}/respuesta`, {
        decision, nombre: nombre.trim(), ...(comentario.trim() ? { comentario: comentario.trim() } : {}), huella: datos.datos.cotizacion.huella,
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
        <MensajeError>Este enlace no está disponible. Puede que haya vencido, que se haya reemplazado por una versión nueva o que la empresa lo haya revocado. Pide un enlace nuevo a quien te lo envió.</MensajeError>
      )}
      {datos.datos && (() => {
        const c = datos.datos.cotizacion;
        const m = (x: string) => monto({ monto: x, moneda: c.totales.moneda });
        return (
          <>
            <p className="migas">{c.empresa}</p>
            <h1>{c.titulo || "Cotización"} N.º {c.numero}</h1>
            <p>Para {c.cliente.nombre} · versión {c.version} · emitida el {fecha(c.emitidaEn)} · válida hasta {fecha(c.vigenciaHasta)}</p>
            <div className="tabla-desplazable">
              <table>
                <caption className="visualmente-oculto">Detalle de la cotización</caption>
                <thead><tr><th scope="col">Descripción</th><th scope="col" className="numero">Cantidad</th><th scope="col" className="numero">Precio unitario</th><th scope="col" className="numero">Descuento</th><th scope="col" className="numero">Neto</th></tr></thead>
                <tbody>
                  {c.lineas.map((l, i) => (
                    <tr key={i}><td>{l.descripcion}</td><td className="numero">{separarMiles(l.cantidad)}{l.unidad ? ` ${l.unidad}` : ""}</td><td className="numero">{monto(l.precioUnitario)}</td><td className="numero">{l.descuento ? (l.descuento.tipo === "porcentaje" ? `${l.descuento.valor.replace(".", ",")} %` : m(l.descuento.valor)) : "—"}</td><td className="numero">{m(l.neto)}</td></tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr><th scope="row" colSpan={4}>Neto</th><td className="numero">{m(c.totales.neto)}</td></tr>
                  {c.totales.impuestos.map((t) => <tr key={t.id}><th scope="row" colSpan={4}>{t.nombre} ({t.tasa.replace(".", ",")} %)</th><td className="numero">{m(t.monto)}</td></tr>)}
                  <tr className="total"><th scope="row" colSpan={4}>Total</th><td className="numero">{m(c.totales.total)}</td></tr>
                </tfoot>
              </table>
            </div>
            {c.terminos && <section className="tarjeta"><h2>Términos y condiciones</h2><p className="texto-largo">{c.terminos}</p></section>}
            <p><a href={`/api/v1/publico/cotizaciones/${encodeURIComponent(token)}/pdf`} target="_blank" rel="noopener">Descargar PDF</a></p>

            {c.respuesta && (
              <p role="status" className="tarjeta">
                {c.respuesta.decision === "aceptada" ? "Cotización aceptada" : "Cotización rechazada"} por {c.respuesta.nombre} el {fecha(c.respuesta.registradaEn)}. Gracias.
              </p>
            )}
            {c.puedeResponder && (
              <section className="tarjeta" aria-labelledby="titulo-responder">
                <h2 id="titulo-responder">¿Qué te parece?</h2>
                {error && <MensajeError>{error}</MensajeError>}
                {!decision ? (
                  <div className="acciones">
                    <button type="button" className="primario" onClick={() => setDecision("aceptada")}>Aceptar cotización</button>
                    <button type="button" className="secundario" onClick={() => setDecision("rechazada")}>Rechazar</button>
                  </div>
                ) : (
                  <form onSubmit={responder} className="en-linea" noValidate>
                    <Campo etiqueta="Tu nombre" autoComplete="name" value={nombre} onChange={(e) => setNombre(e.target.value)} />
                    <div className="campo">
                      <label htmlFor="pub-comentario">Comentario (opcional)</label>
                      <textarea id="pub-comentario" rows={3} value={comentario} onChange={(e) => setComentario(e.target.value)} />
                    </div>
                    <p className="ayuda">{datos.datos.aviso}</p>
                    <div className="acciones">
                      <button type="submit" className="primario" disabled={enviando}>{decision === "aceptada" ? "Confirmar aceptación" : "Confirmar rechazo"}</button>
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
