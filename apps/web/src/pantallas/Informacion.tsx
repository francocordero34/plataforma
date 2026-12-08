import { useState } from "react";
import { api } from "../api";
import { Campo, Cargando, Enlace, MensajeError, Vacio } from "../componentes/basicos";
import { separarMiles } from "../catalogo";
import { ESTADO_PAGO } from "../comercial";
import { useCarga } from "../useCarga";

interface Grupo { clave: string; nombre: string; ventas: number; neto: string; cobrado?: string; costoEstimado: string | null; margenEstimado: string | null; lineasSinCosto: number }
interface Indicadores {
  periodo: { desde: string | null; hasta: string }; monedaReporte: string; fechaConversion: string;
  totales: { ventas: number; neto: string; cobrado: string; saldo: string };
  porCliente: Grupo[]; porProducto: Grupo[]; porProyecto: Grupo[]; porPeriodo: Grupo[]; porEstadoPago: Grupo[];
  cotizaciones: { emitidas: number; aceptadas: number; rechazadas: number; pendientes: number; tasaAceptacion: string | null };
  pipeline: { etapas: { etapa: string; oportunidades: number; valorEsperado: { monto: string; moneda: string }[] }[]; tasaConversion: string | null } | null;
}

/** Indicadores comerciales (COM.R09): cada cifra se calcula en el servidor con montos exactos. */
export function Informacion({ empresaId }: { empresaId: string }) {
  const [desde, setDesde] = useState("");
  const [hasta, setHasta] = useState("");
  const consulta = new URLSearchParams({ ...(desde ? { desde } : {}), ...(hasta ? { hasta } : {}) }).toString();
  const datos = useCarga(() => api<Indicadores>("GET", `/empresas/${empresaId}/comercial/indicadores${consulta ? `?${consulta}` : ""}`), [empresaId, consulta]);
  const m = (x: string | null | undefined) => (x === null || x === undefined ? "—" : `${datos.datos?.monedaReporte} ${separarMiles(x)}`);

  const tabla = (titulo: string, filas: Grupo[], nombre: (g: Grupo) => string = (g) => g.nombre, cobro = true) => (
    <section className="tarjeta" aria-label={titulo}>
      <h2>{titulo}</h2>
      <div className="tabla-desplazable">
        <table>
          <thead>
            <tr><th scope="col">{titulo.replace("Por ", "").replace(/^./, (x) => x.toUpperCase())}</th><th scope="col" className="numero">Ventas</th><th scope="col" className="numero">Neto</th>{cobro && <th scope="col" className="numero">Cobrado</th>}<th scope="col" className="numero">Margen estimado</th></tr>
          </thead>
          <tbody>
            {filas.map((g) => (
              <tr key={g.clave}>
                <td>{nombre(g)}</td><td className="numero">{g.ventas}</td><td className="numero">{m(g.neto)}</td>{cobro && <td className="numero">{m(g.cobrado)}</td>}
                <td className="numero">{g.margenEstimado === null ? <span title="Faltan costos en algunas líneas">sin costo completo</span> : m(g.margenEstimado)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );

  return (
    <>
      <h1>Información</h1>
      <form className="filtros" onSubmit={(e) => e.preventDefault()} aria-label="Período">
        <Campo etiqueta="Desde" type="date" value={desde} onChange={(e) => setDesde(e.target.value)} />
        <Campo etiqueta="Hasta" type="date" value={hasta} onChange={(e) => setHasta(e.target.value)} />
      </form>
      {datos.cargando && !datos.datos && <Cargando />}
      {datos.error && <MensajeError>{datos.error}</MensajeError>}
      {datos.datos && datos.datos.totales.ventas === 0 && !datos.datos.pipeline && (
        <Vacio titulo="Aún no hay datos comerciales">
          <p>Cuando registres ventas verás aquí ventas, cobros y márgenes. <Enlace href={`/e/${empresaId}/espacios/comercial`}>Ir a cotizaciones y ventas</Enlace></p>
        </Vacio>
      )}
      {datos.datos && (
        <>
          <dl className="cifras">
            <div><dt>Ventas</dt><dd>{datos.datos.totales.ventas}</dd></div>
            <div><dt>Vendido (neto)</dt><dd>{m(datos.datos.totales.neto)}</dd></div>
            <div><dt>Cobrado</dt><dd>{m(datos.datos.totales.cobrado)}</dd></div>
            <div><dt>Por cobrar</dt><dd>{m(datos.datos.totales.saldo)}</dd></div>
            <div><dt>Cotizaciones aceptadas</dt><dd>{datos.datos.cotizaciones.tasaAceptacion === null ? "—" : `${datos.datos.cotizaciones.tasaAceptacion.replace(".", ",")} %`}</dd></div>
          </dl>
          <p className="ayuda">Montos en {datos.datos.monedaReporte}; otras monedas se convierten con el tipo de cambio registrado al {datos.datos.fechaConversion.split("-").reverse().join("-")}.</p>
          {datos.datos.totales.ventas > 0 && (
            <>
              {tabla("Por cliente", datos.datos.porCliente)}
              {tabla("Por producto", datos.datos.porProducto, undefined, false)}
              {tabla("Por mes", datos.datos.porPeriodo)}
              {tabla("Por estado de pago", datos.datos.porEstadoPago, (g) => ESTADO_PAGO[g.clave] ?? g.clave)}
              {tabla("Por proyecto", datos.datos.porProyecto)}
            </>
          )}
          {datos.datos.pipeline && (
            <section className="tarjeta" aria-labelledby="titulo-pipeline">
              <h2 id="titulo-pipeline">Oportunidades</h2>
              <table>
                <caption className="visualmente-oculto">Oportunidades por etapa</caption>
                <thead><tr><th scope="col">Etapa</th><th scope="col" className="numero">Oportunidades</th><th scope="col" className="numero">Valor esperado</th></tr></thead>
                <tbody>
                  {datos.datos.pipeline.etapas.map((e) => (
                    <tr key={e.etapa}><td>{e.etapa}</td><td className="numero">{e.oportunidades}</td><td className="numero">{e.valorEsperado.map((v) => `${v.moneda} ${separarMiles(v.monto)}`).join(" · ") || "—"}</td></tr>
                  ))}
                </tbody>
              </table>
              <p>Conversión (ganadas sobre cerradas): {datos.datos.pipeline.tasaConversion === null ? "—" : `${datos.datos.pipeline.tasaConversion.replace(".", ",")} %`}</p>
            </section>
          )}
        </>
      )}
    </>
  );
}
