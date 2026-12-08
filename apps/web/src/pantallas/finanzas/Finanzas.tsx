import { useState } from "react";
import { api, mensajeDe } from "../../api";
import { Campo, Cargando, Enlace, MensajeError, Vacio } from "../../componentes/basicos";
import type { Dinero } from "../../catalogo";
import { fecha, hoy } from "../../comercial";
import { type Conversion, cifra, descargar, mesDe, useDerechos, useMaestros } from "../../finanzas";
import { navegar } from "../../navegacion";
import { useCarga } from "../../useCarga";
import { useObjetos, nombreDe } from "../comercial/Comercial";
import { Banco } from "./Banco";
import { Escenarios } from "./Escenarios";
import { Ajustes, Movimientos, PorPagar } from "./Operaciones";
import { Presupuestos } from "./Presupuestos";

const PESTANAS = {
  resumen: "Resumen", flujo: "Flujo de caja", movimientos: "Movimientos", "por-pagar": "Por pagar", presupuestos: "Presupuestos",
  escenarios: "Escenarios", banco: "Banco", ajustes: "Ajustes",
} as const;
type Pestana = keyof typeof PESTANAS;

/** Finanzas operativas (fase 5). Vive dentro de «Espacios». No es contabilidad formal. */
export function Finanzas({ empresaId, resto }: { empresaId: string; resto: string }) {
  const partes = resto.split("/");
  const pestana: Pestana = (partes[1] && partes[1] in PESTANAS ? partes[1] : "resumen") as Pestana;
  const base = `/e/${empresaId}/espacios/finanzas`;
  return (
    <>
      <p className="migas"><Enlace href={`/e/${empresaId}/espacios`}>Espacios</Enlace> / Finanzas</p>
      <h1>Finanzas</h1>
      <p className="aviso">Información de gestión: no reemplaza la contabilidad formal ni las declaraciones tributarias. No se conecta a bancos.</p>
      <nav className="pestanas" aria-label="Secciones de finanzas">
        <ul>
          {(Object.keys(PESTANAS) as Pestana[]).map((p) => (
            <li key={p}>
              <button type="button" aria-current={pestana === p ? "true" : undefined} onClick={() => navegar(p === "resumen" ? base : `${base}/${p}`)}>{PESTANAS[p]}</button>
            </li>
          ))}
        </ul>
      </nav>
      {pestana === "resumen" && <Resumen empresaId={empresaId} />}
      {pestana === "flujo" && <Flujo empresaId={empresaId} />}
      {pestana === "movimientos" && <Movimientos empresaId={empresaId} />}
      {pestana === "por-pagar" && <PorPagar empresaId={empresaId} />}
      {pestana === "presupuestos" && <Presupuestos empresaId={empresaId} presupuestoId={partes[2]} />}
      {pestana === "escenarios" && <Escenarios empresaId={empresaId} escenarioId={partes[2]} />}
      {pestana === "banco" && <Banco empresaId={empresaId} cuentaId={partes[2]} />}
      {pestana === "ajustes" && <Ajustes empresaId={empresaId} />}
    </>
  );
}

interface Resumen {
  desde: string; hasta: string; alDia: string; monedaReporte: string; conversion: Conversion; aviso: string;
  devengado: { ventas: Dinero; gastos: Dinero; otrosIngresos: Dinero; otrosEgresos: Dinero; explicacion: string };
  caja: { ingresos: Dinero; egresos: Dinero; neto: Dinero; explicacion: string };
  saldos: { porCobrar: Dinero; porCobrarVencido: Dinero; porPagar: Dinero; porPagarVencido: Dinero; disponible: Dinero; cuentas: { id: string | null; nombre: string; saldo: Dinero }[] };
  rentabilidad: { ingresosNetos: Dinero; gastosNetos: Dinero; resultado: Dinero; margenPorcentaje: string | null; explicacion: string };
}
const din = (d: Dinero | null | undefined) => (d ? cifra(d.monto, d.moneda) : "—");

export function NotaConversion({ c }: { c: Conversion }) {
  return (
    <p className="ayuda">
      Montos en {c.monedaReporte}.{" "}
      {c.tiposCambio.length
        ? `Otras monedas se convierten al ${fecha(c.fecha)}: ${c.tiposCambio.map((t) => `${t.moneda} a ${t.tasa.replace(".", ",")} (${t.fuente}, ${fecha(t.fecha)})`).join("; ")}.`
        : "No hubo que convertir monedas."}
    </p>
  );
}

/** Devengo, caja, saldos y rentabilidad, separados y explicados (FIN.R01). */
function Resumen({ empresaId }: { empresaId: string }) {
  const [rango, setRango] = useState(() => mesDe(hoy()));
  const datos = useCarga(() => api<Resumen>("GET", `/empresas/${empresaId}/finanzas/resumen?desde=${rango.desde}&hasta=${rango.hasta}`), [empresaId, rango.desde, rango.hasta]);
  const base = `/e/${empresaId}/espacios`;
  return (
    <>
      <form className="filtros" onSubmit={(e) => e.preventDefault()} aria-label="Período">
        <Campo etiqueta="Desde" type="date" value={rango.desde} onChange={(e) => setRango({ ...rango, desde: e.target.value })} />
        <Campo etiqueta="Hasta" type="date" value={rango.hasta} onChange={(e) => setRango({ ...rango, hasta: e.target.value })} />
      </form>
      {datos.cargando && !datos.datos && <Cargando />}
      {datos.error && <MensajeError>{datos.error}</MensajeError>}
      {datos.datos && (() => {
        const r = datos.datos;
        return (
          <>
            <section className="tarjeta" aria-labelledby="t-caja">
              <h2 id="t-caja">Caja: lo que entró y salió</h2>
              <p className="ayuda">{r.caja.explicacion}</p>
              <dl className="cifras">
                <div><dt>Entradas</dt><dd>{din(r.caja.ingresos)}</dd></div>
                <div><dt>Salidas</dt><dd>{din(r.caja.egresos)}</dd></div>
                <div><dt>Flujo neto</dt><dd>{din(r.caja.neto)}</dd></div>
                <div><dt>Disponible al {fecha(r.alDia)}</dt><dd>{din(r.saldos.disponible)}</dd></div>
              </dl>
              <p><Enlace href={`${base}/finanzas/flujo`}>Ver el flujo de caja por categoría</Enlace></p>
            </section>
            <section className="tarjeta" aria-labelledby="t-devengo">
              <h2 id="t-devengo">Lo vendido y lo comprometido</h2>
              <p className="ayuda">{r.devengado.explicacion}</p>
              <dl className="cifras">
                <div><dt>Ventas</dt><dd>{din(r.devengado.ventas)}</dd></div>
                <div><dt>Gastos por pagar registrados</dt><dd>{din(r.devengado.gastos)}</dd></div>
                <div><dt>Otros ingresos</dt><dd>{din(r.devengado.otrosIngresos)}</dd></div>
                <div><dt>Otros egresos</dt><dd>{din(r.devengado.otrosEgresos)}</dd></div>
              </dl>
            </section>
            <section className="tarjeta" aria-labelledby="t-saldos">
              <h2 id="t-saldos">Saldos al {fecha(r.alDia)}</h2>
              <dl className="cifras">
                <div><dt>Por cobrar</dt><dd><Enlace href={`${base}/comercial/ventas`}>{din(r.saldos.porCobrar)}</Enlace></dd></div>
                <div><dt>Por cobrar vencido</dt><dd>{din(r.saldos.porCobrarVencido)}</dd></div>
                <div><dt>Por pagar</dt><dd><Enlace href={`${base}/finanzas/por-pagar`}>{din(r.saldos.porPagar)}</Enlace></dd></div>
                <div><dt>Por pagar vencido</dt><dd>{din(r.saldos.porPagarVencido)}</dd></div>
              </dl>
              {r.saldos.cuentas.length > 0 ? (
                <table>
                  <caption className="visualmente-oculto">Saldo por cuenta</caption>
                  <thead><tr><th scope="col">Cuenta</th><th scope="col" className="numero">Saldo</th></tr></thead>
                  <tbody>{r.saldos.cuentas.map((k) => <tr key={k.id ?? k.saldo.moneda}><td>{k.nombre}</td><td className="numero">{din(k.saldo)}</td></tr>)}</tbody>
                </table>
              ) : <p>Aún no hay cuentas. <Enlace href={`${base}/finanzas/ajustes`}>Crea tu caja o cuenta bancaria</Enlace>.</p>}
            </section>
            <section className="tarjeta" aria-labelledby="t-rent">
              <h2 id="t-rent">Rentabilidad estimada</h2>
              <p className="ayuda">{r.rentabilidad.explicacion}</p>
              <dl className="cifras">
                <div><dt>Ingresos netos</dt><dd>{din(r.rentabilidad.ingresosNetos)}</dd></div>
                <div><dt>Gastos netos</dt><dd>{din(r.rentabilidad.gastosNetos)}</dd></div>
                <div><dt>Resultado</dt><dd>{din(r.rentabilidad.resultado)}</dd></div>
                <div><dt>Margen</dt><dd>{r.rentabilidad.margenPorcentaje === null ? "—" : `${r.rentabilidad.margenPorcentaje.replace(".", ",").replace("-", "−")} %`}</dd></div>
              </dl>
              <p><Enlace href={`/e/${empresaId}/informacion`}>Rentabilidad por cliente, proyecto, centro de costo y producto</Enlace></p>
            </section>
            <NotaConversion c={r.conversion} />
          </>
        );
      })()}
    </>
  );
}

interface FilaFlujo { clave: string; sentido: "ingreso" | "egreso"; categoriaId: string | null; nombre: string; padre: string | null; montos: Record<string, { real: string; previsto: string }>; total: { real: string; previsto: string } }
interface Flujo {
  monedaReporte: string; conversion: Conversion; periodos: { clave: string; desde: string; hasta: string }[]; categorias: FilaFlujo[];
  totales: { clave: string; ingresos: { real: string; previsto: string }; egresos: { real: string; previsto: string }; neto: { real: string; previsto: string } }[];
  total: { ingresos: { real: string; previsto: string }; egresos: { real: string; previsto: string }; neto: { real: string; previsto: string } };
  saldos: { clave: string; inicial: string; final: string; aperturas: string; finalProyectado: string }[] | null; motivoSinSaldos: string | null;
}
interface Entrada { tipo: string; fecha: string; sentido: string; original: Dinero; convertido: Dinero; descripcion: string; fuente: { tipo: string; id: string } }

/** Flujo de caja por categoría y período con filtros y drill-down a cada movimiento (FIN.R02, FIN.R03). */
function Flujo({ empresaId }: { empresaId: string }) {
  const { cuentas, centros } = useMaestros(empresaId);
  const clientes = useObjetos(empresaId, "clientes");
  const derechos = useDerechos(empresaId);
  const inicio = mesDe(hoy()).desde;
  const [f, setF] = useState({ desde: `${inicio.slice(0, 4)}-01-01`, hasta: `${inicio.slice(0, 4)}-12-31`, periodo: "mes", vista: "resumen", cuentaId: "", clienteId: "", centroCostoId: "", moneda: "" });
  const consulta = new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString();
  const datos = useCarga(() => api<Flujo>("GET", `/empresas/${empresaId}/finanzas/flujo?${consulta}`), [empresaId, consulta]);
  const [detalle, setDetalle] = useState<{ titulo: string; entradas: Entrada[]; total: Dinero } | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function abrir(fila: FilaFlujo | null, clave: string | null, tipo: "real" | "previsto") {
    setError(null);
    const q = new URLSearchParams(consulta);
    if (fila) { q.set("categoriaId", fila.categoriaId ?? "sin_categoria"); q.set("sentido", fila.sentido); }
    if (clave) q.set("clave", clave);
    q.set("tipo", tipo);
    try {
      const r = await api<{ entradas: Entrada[]; total: Dinero }>("GET", `/empresas/${empresaId}/finanzas/flujo/entradas?${q}`);
      setDetalle({ titulo: `${fila ? fila.nombre : "Todo"}${clave ? ` · ${clave}` : ""} · ${tipo === "real" ? "real" : "previsto"}`, ...r });
    } catch (e) { setError(mensajeDe(e)); }
  }
  const celda = (fila: FilaFlujo | null, clave: string | null, v: { real: string; previsto: string }) => (
    <>
      {v.real !== "0" ? <button type="button" className="enlace" onClick={() => abrir(fila, clave, "real")}>{cifra(v.real)}</button> : "—"}
      {v.previsto !== "0" && <><br /><button type="button" className="enlace previsto" title="Previsto" onClick={() => abrir(fila, clave, "previsto")}>{cifra(v.previsto)} prev.</button></>}
    </>
  );
  const href = (fuente: { tipo: string; id: string }) => fuente.tipo === "venta" ? `/e/${empresaId}/espacios/comercial/ventas/${fuente.id}`
    : fuente.tipo === "cuenta_por_pagar" ? `/e/${empresaId}/espacios/finanzas/por-pagar` : `/e/${empresaId}/espacios/finanzas/movimientos`;

  return (
    <>
      <form className="filtros" onSubmit={(e) => e.preventDefault()} aria-label="Filtros del flujo">
        <Campo etiqueta="Desde" type="date" value={f.desde} onChange={(e) => setF({ ...f, desde: e.target.value })} />
        <Campo etiqueta="Hasta" type="date" value={f.hasta} onChange={(e) => setF({ ...f, hasta: e.target.value })} />
        <div className="campo"><label htmlFor="fl-periodo">Período</label>
          <select id="fl-periodo" value={f.periodo} onChange={(e) => setF({ ...f, periodo: e.target.value })}>
            <option value="dia">Día</option><option value="semana">Semana</option><option value="mes">Mes</option><option value="trimestre">Trimestre</option><option value="anio">Año</option>
          </select></div>
        <div className="campo"><label htmlFor="fl-vista">Vista</label>
          <select id="fl-vista" value={f.vista} onChange={(e) => setF({ ...f, vista: e.target.value })}>
            <option value="resumen">Resumida (categorías)</option><option value="detalle">Detallada (subcategorías)</option>
          </select></div>
        <div className="campo"><label htmlFor="fl-cuenta">Cuenta</label>
          <select id="fl-cuenta" value={f.cuentaId} onChange={(e) => setF({ ...f, cuentaId: e.target.value })}>
            <option value="">Todas</option>{cuentas.datos?.map((k) => <option key={k.id} value={k.id}>{k.nombre}</option>)}
          </select></div>
        <div className="campo"><label htmlFor="fl-cliente">Cliente</label>
          <select id="fl-cliente" value={f.clienteId} onChange={(e) => setF({ ...f, clienteId: e.target.value })}>
            <option value="">Todos</option>{clientes.datos?.map((c) => <option key={c.id} value={c.id}>{nombreDe(c)}</option>)}
          </select></div>
        <div className="campo"><label htmlFor="fl-centro">Centro de costo</label>
          <select id="fl-centro" value={f.centroCostoId} onChange={(e) => setF({ ...f, centroCostoId: e.target.value })}>
            <option value="">Todos</option>{centros.datos?.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
          </select></div>
        <Campo etiqueta="Moneda original" placeholder="Todas" maxLength={3} value={f.moneda} onChange={(e) => setF({ ...f, moneda: e.target.value.toUpperCase() })} />
      </form>
      {derechos.exportar && (
        <p><button type="button" className="secundario" onClick={() => descargar(`/empresas/${empresaId}/finanzas/exportar?tipo=flujo&${consulta}`).catch((e) => setError(mensajeDe(e)))}>Exportar a Excel</button></p>
      )}
      {(error || datos.error) && <MensajeError>{error ?? datos.error}</MensajeError>}
      {datos.cargando && !datos.datos && <Cargando />}
      {datos.datos && !datos.datos.categorias.length && !datos.datos.saldos?.some((s) => s.final !== "0") && (
        <Vacio titulo="Sin movimientos en este período"><p>Registra cobros, pagos o movimientos para ver el flujo.</p></Vacio>
      )}
      {datos.datos && (datos.datos.categorias.length > 0 || datos.datos.saldos) && (
        <>
          <div className="tabla-desplazable">
            <table className="flujo">
              <caption className="visualmente-oculto">Flujo de caja en {datos.datos.monedaReporte}</caption>
              <thead>
                <tr><th scope="col">Categoría</th>{datos.datos.periodos.map((p) => <th key={p.clave} scope="col" className="numero">{p.clave}</th>)}<th scope="col" className="numero">Total</th></tr>
              </thead>
              <tbody>
                {datos.datos.saldos && (
                  <tr className="saldo"><th scope="row">Saldo inicial</th>{datos.datos.saldos.map((s) => <td key={s.clave} className="numero">{cifra(s.inicial)}</td>)}<td /></tr>
                )}
                {datos.datos.saldos?.some((s) => Number(s.aperturas) !== 0) && (
                  <tr className="saldo"><th scope="row">Saldo de apertura de cuentas</th>{datos.datos.saldos.map((s) => <td key={s.clave} className="numero">{Number(s.aperturas) !== 0 ? cifra(s.aperturas) : "—"}</td>)}<td /></tr>
                )}
                {(["ingreso", "egreso"] as const).map((s) => (
                  <FilasSentido key={s} titulo={s === "ingreso" ? "Entradas" : "Salidas"} filas={datos.datos!.categorias.filter((c) => c.sentido === s)}
                    periodos={datos.datos!.periodos} celda={celda} total={datos.datos!.total[s === "ingreso" ? "ingresos" : "egresos"]}
                    totales={datos.datos!.totales.map((t) => t[s === "ingreso" ? "ingresos" : "egresos"])} />
                ))}
                <tr className="total"><th scope="row">Flujo neto</th>{datos.datos.totales.map((t) => <td key={t.clave} className="numero">{celda(null, t.clave, t.neto)}</td>)}<td className="numero">{celda(null, null, datos.datos.total.neto)}</td></tr>
                {datos.datos.saldos && (
                  <>
                    <tr className="saldo"><th scope="row">Saldo final</th>{datos.datos.saldos.map((s) => <td key={s.clave} className="numero">{cifra(s.final)}</td>)}<td /></tr>
                    <tr className="saldo"><th scope="row">Saldo final proyectado</th>{datos.datos.saldos.map((s) => <td key={s.clave} className="numero">{cifra(s.finalProyectado)}</td>)}<td /></tr>
                  </>
                )}
              </tbody>
            </table>
          </div>
          <p className="ayuda">«prev.» = previsto: cobros y pagos pendientes en su fecha de vencimiento (o hoy, si ya vencieron). Toca una cifra para ver de dónde sale.{datos.datos.motivoSinSaldos ? ` ${datos.datos.motivoSinSaldos}` : ""}</p>
          <NotaConversion c={datos.datos.conversion} />
        </>
      )}
      {detalle && (
        <section className="tarjeta" aria-labelledby="t-drill">
          <div className="encabezado"><h2 id="t-drill">{detalle.titulo}</h2><button type="button" className="secundario" onClick={() => setDetalle(null)}>Cerrar</button></div>
          <table>
            <thead><tr><th scope="col">Fecha</th><th scope="col">Descripción</th><th scope="col">Origen</th><th scope="col" className="numero">Monto</th></tr></thead>
            <tbody>
              {detalle.entradas.map((e, i) => (
                <tr key={`${e.fuente.id}-${i}`}>
                  <td>{fecha(e.fecha)}</td><td>{e.descripcion}</td>
                  <td><Enlace href={href(e.fuente)}>{{ movimiento: "Movimiento", venta: "Venta", cuenta_por_pagar: "Cuenta por pagar" }[e.fuente.tipo] ?? e.fuente.tipo}</Enlace></td>
                  <td className="numero">{cifra(e.sentido === "egreso" ? `-${e.convertido.monto}` : e.convertido.monto)}{e.original.moneda !== e.convertido.moneda ? ` (${din(e.original)})` : ""}</td>
                </tr>
              ))}
            </tbody>
            <tfoot><tr className="total"><th scope="row" colSpan={3}>Total</th><td className="numero">{din(detalle.total)}</td></tr></tfoot>
          </table>
        </section>
      )}
    </>
  );
}

function FilasSentido({ titulo, filas, periodos, celda, total, totales }: {
  titulo: string; filas: FilaFlujo[]; periodos: { clave: string }[]; total: { real: string; previsto: string }; totales: { real: string; previsto: string }[];
  celda: (f: FilaFlujo | null, clave: string | null, v: { real: string; previsto: string }) => React.ReactNode;
}) {
  return (
    <>
      <tr className="grupo"><th scope="rowgroup" colSpan={periodos.length + 2}>{titulo}</th></tr>
      {filas.map((f) => (
        <tr key={f.clave}>
          <th scope="row">{f.padre ? <span className="sangria">{f.padre} › {f.nombre}</span> : f.nombre}</th>
          {periodos.map((p) => <td key={p.clave} className="numero">{celda(f, p.clave, f.montos[p.clave] ?? { real: "0", previsto: "0" })}</td>)}
          <td className="numero">{celda(f, null, f.total)}</td>
        </tr>
      ))}
      <tr className="subtotal"><th scope="row">Total {titulo.toLowerCase()}</th>{totales.map((t, i) => <td key={periodos[i]!.clave} className="numero">{cifra(t.real)}{t.previsto !== "0" ? ` + ${cifra(t.previsto)} prev.` : ""}</td>)}<td className="numero">{cifra(total.real)}{total.previsto !== "0" ? ` + ${cifra(total.previsto)} prev.` : ""}</td></tr>
    </>
  );
}
