import { type FormEvent, useState } from "react";
import { api, mensajeDe } from "../../api";
import { Campo, Cargando, Enlace, MensajeError, Vacio } from "../../componentes/basicos";
import { fecha, hoy } from "../../comercial";
import { cifra, useDerechos } from "../../finanzas";
import { navegar } from "../../navegacion";
import { useCarga } from "../../useCarga";
import { dec } from "../comercial/EditorCotizacion";

interface Variables { ingresosPct: string; gastosPct: string; retrasoCobrosDias: number; retrasoPagosDias: number; tasaCobroPct: string }
interface Proyeccion { meses: { clave: string; ingresos: string; egresos: string; neto: string; saldoFinal: string }[]; saldoFinal: string; minimo: { clave: string; saldo: string }; fueraDeHorizonte: string }
interface Escenario {
  id: string; nombre: string; tipo: string; fechaBase: string; meses: number; moneda: string; variables: Variables; version: number; saldoInicial: string;
  fuentes: { ventasPendientes: number; cuentasPorPagarPendientes: number; presupuesto: { id: string; nombre: string; version: number } | null };
  base: Proyeccion; proyeccion: Proyeccion; explicacion: string; aviso: string;
}
const TIPOS: Record<string, string> = { optimista: "Optimista", conservador: "Conservador", pesimista: "Pesimista", otro: "Otro" };
const NEUTRAS = { ingresosPct: "0", gastosPct: "0", retrasoCobrosDias: "0", retrasoPagosDias: "0", tasaCobroPct: "100" };
const aVariables = (v: typeof NEUTRAS): Variables => ({
  ingresosPct: dec(v.ingresosPct || "0"), gastosPct: dec(v.gastosPct || "0"), tasaCobroPct: dec(v.tasaCobroPct || "100"),
  retrasoCobrosDias: Number(v.retrasoCobrosDias || 0), retrasoPagosDias: Number(v.retrasoPagosDias || 0),
});

/** Simulador aislado (FIN.R05): copia los datos a una fecha base y nunca cambia los reales. */
export function Escenarios({ empresaId, escenarioId }: { empresaId: string; escenarioId?: string | undefined }) {
  if (escenarioId) return <DetalleEscenario key={escenarioId} empresaId={empresaId} id={escenarioId} />;
  return <ListaEscenarios empresaId={empresaId} />;
}

function CamposVariables({ v, cambiar }: { v: typeof NEUTRAS; cambiar: (v: typeof NEUTRAS) => void }) {
  return (
    <fieldset>
      <legend>Supuestos del escenario</legend>
      <Campo etiqueta="Ingresos presupuestados (% de cambio)" ayuda="Ej.: 10 sube un 10 %; −20 baja un 20 %." inputMode="decimal" value={v.ingresosPct} onChange={(e) => cambiar({ ...v, ingresosPct: e.target.value })} />
      <Campo etiqueta="Gastos presupuestados (% de cambio)" inputMode="decimal" value={v.gastosPct} onChange={(e) => cambiar({ ...v, gastosPct: e.target.value })} />
      <Campo etiqueta="Porcentaje de lo pendiente que se cobra" inputMode="decimal" value={v.tasaCobroPct} onChange={(e) => cambiar({ ...v, tasaCobroPct: e.target.value })} />
      <Campo etiqueta="Días de retraso en los cobros" inputMode="numeric" value={v.retrasoCobrosDias} onChange={(e) => cambiar({ ...v, retrasoCobrosDias: e.target.value })} />
      <Campo etiqueta="Días de retraso en los pagos" inputMode="numeric" value={v.retrasoPagosDias} onChange={(e) => cambiar({ ...v, retrasoPagosDias: e.target.value })} />
    </fieldset>
  );
}

function ListaEscenarios({ empresaId }: { empresaId: string }) {
  const derechos = useDerechos(empresaId);
  const lista = useCarga(() => api<{ escenarios: { id: string; nombre: string; tipo: string; fechaBase: string; meses: number; moneda: string }[] }>("GET", `/empresas/${empresaId}/finanzas/escenarios`), [empresaId]);
  const presupuestos = useCarga(() => api<{ presupuestos: { id: string; nombre: string; aprobada: number | null }[] }>("GET", `/empresas/${empresaId}/finanzas/presupuestos`), [empresaId]);
  const [d, setD] = useState({ nombre: "", tipo: "conservador", fechaBase: hoy(), meses: "6", presupuestoId: "" });
  const [v, setV] = useState(NEUTRAS);
  const [marcados, setMarcados] = useState<string[]>([]);
  const [comparacion, setComparacion] = useState<{ escenarios: Escenario[]; explicacion: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function crear(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const r = await api<{ escenario: { id: string } }>("POST", `/empresas/${empresaId}/finanzas/escenarios`, {
        nombre: d.nombre.trim(), tipo: d.tipo, fechaBase: d.fechaBase, meses: Number(d.meses), variables: aVariables(v), ...(d.presupuestoId ? { presupuestoId: d.presupuestoId } : {}),
      });
      navegar(`/e/${empresaId}/espacios/finanzas/escenarios/${r.escenario.id}`);
    } catch (err) { setError(mensajeDe(err)); }
  }
  async function comparar() {
    setError(null);
    try { setComparacion(await api("GET", `/empresas/${empresaId}/finanzas/escenarios/comparar?ids=${marcados.join(",")}`)); } catch (err) { setError(mensajeDe(err)); }
  }
  return (
    <>
      <p className="ayuda">Un escenario copia tu caja, lo pendiente por cobrar y pagar y, si eliges, un presupuesto aprobado, a una fecha. Cambiar sus supuestos no toca tus datos reales.</p>
      {error && <MensajeError>{error}</MensajeError>}
      {lista.cargando && !lista.datos && <Cargando />}
      {lista.datos && !lista.datos.escenarios.length && <Vacio titulo="Aún no hay escenarios"><p>Prueba un escenario optimista, uno conservador y uno pesimista para ver tu caja de los próximos meses.</p></Vacio>}
      {lista.datos && lista.datos.escenarios.length > 0 && (
        <>
          <table>
            <thead><tr><th scope="col"><span className="visualmente-oculto">Comparar</span></th><th scope="col">Escenario</th><th scope="col">Tipo</th><th scope="col">Fecha base</th><th scope="col">Horizonte</th></tr></thead>
            <tbody>{lista.datos.escenarios.map((x) => (
              <tr key={x.id}>
                <td><input type="checkbox" aria-label={`Comparar ${x.nombre}`} checked={marcados.includes(x.id)} onChange={(e) => setMarcados(e.target.checked ? [...marcados, x.id].slice(-5) : marcados.filter((m) => m !== x.id))} /></td>
                <td><Enlace href={`/e/${empresaId}/espacios/finanzas/escenarios/${x.id}`}>{x.nombre}</Enlace></td><td>{TIPOS[x.tipo]}</td><td>{fecha(x.fechaBase)}</td><td>{x.meses} meses</td>
              </tr>
            ))}</tbody>
          </table>
          <p><button type="button" className="secundario" disabled={marcados.length < 2} onClick={comparar}>Comparar seleccionados</button></p>
        </>
      )}
      {comparacion && (
        <section className="tarjeta" aria-labelledby="t-comp">
          <h2 id="t-comp">Comparación</h2>
          <p>{comparacion.explicacion}</p>
          <table>
            <thead><tr><th scope="col">Mes</th>{comparacion.escenarios.map((e) => <th key={e.id} scope="col" className="numero">{e.nombre}</th>)}</tr></thead>
            <tbody>{comparacion.escenarios[0]!.proyeccion.meses.map((m, i) => (
              <tr key={m.clave}><th scope="row">{m.clave}</th>{comparacion.escenarios.map((e) => <td key={e.id} className="numero">{cifra(e.proyeccion.meses[i]?.saldoFinal)}</td>)}</tr>
            ))}</tbody>
          </table>
        </section>
      )}
      {derechos.editar && (
        <form className="tarjeta formulario-registro" onSubmit={crear} noValidate>
          <h2>Nuevo escenario</h2>
          <Campo etiqueta="Nombre" value={d.nombre} onChange={(e) => setD({ ...d, nombre: e.target.value })} />
          <div className="campo"><label htmlFor="esc-tipo">Tipo</label>
            <select id="esc-tipo" value={d.tipo} onChange={(e) => setD({ ...d, tipo: e.target.value })}>{Object.entries(TIPOS).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></div>
          <Campo etiqueta="Fecha base" type="date" value={d.fechaBase} onChange={(e) => setD({ ...d, fechaBase: e.target.value })} />
          <Campo etiqueta="Meses a proyectar" inputMode="numeric" value={d.meses} onChange={(e) => setD({ ...d, meses: e.target.value })} />
          <div className="campo"><label htmlFor="esc-pres">Presupuesto aprobado (opcional)</label>
            <select id="esc-pres" value={d.presupuestoId} onChange={(e) => setD({ ...d, presupuestoId: e.target.value })}>
              <option value="">Sin presupuesto</option>{presupuestos.datos?.presupuestos.filter((p) => p.aprobada).map((p) => <option key={p.id} value={p.id}>{p.nombre}</option>)}
            </select></div>
          <CamposVariables v={v} cambiar={setV} />
          <button type="submit" className="primario">Crear escenario</button>
        </form>
      )}
    </>
  );
}

function DetalleEscenario({ empresaId, id }: { empresaId: string; id: string }) {
  const B = `/empresas/${empresaId}/finanzas/escenarios/${id}`;
  const datos = useCarga(() => api<{ escenario: Escenario }>("GET", B).then((r) => r.escenario), [B]);
  const derechos = useDerechos(empresaId);
  const [v, setV] = useState<typeof NEUTRAS | null>(null);
  const [crear, setCrear] = useState({ abierto: false, nombre: "", confirmar: false });
  const [error, setError] = useState<string | null>(null);
  const [creado, setCreado] = useState<string | null>(null);
  if (datos.cargando && !datos.datos) return <Cargando />;
  if (!datos.datos) return <MensajeError>{datos.error ?? "No encontramos el escenario."}</MensajeError>;
  const e = datos.datos;
  const vars = v ?? { ingresosPct: e.variables.ingresosPct, gastosPct: e.variables.gastosPct, tasaCobroPct: e.variables.tasaCobroPct, retrasoCobrosDias: String(e.variables.retrasoCobrosDias), retrasoPagosDias: String(e.variables.retrasoPagosDias) };
  async function recalcular(ev: FormEvent) {
    ev.preventDefault();
    setError(null);
    try { await api("PATCH", B, { variables: aVariables(vars) }, { "if-match": `"${e.version}"` }); setV(null); datos.recargar(); } catch (err) { setError(mensajeDe(err)); }
  }
  async function crearPresupuesto(ev: FormEvent) {
    ev.preventDefault();
    setError(null);
    try {
      const r = await api<{ presupuestoId: string }>("POST", `${B}/crear-presupuesto`, { nombre: crear.nombre.trim(), confirmar: crear.confirmar || undefined });
      setCreado(r.presupuestoId);
      setCrear({ abierto: false, nombre: "", confirmar: false });
    } catch (err) { setError(mensajeDe(err)); }
  }
  return (
    <>
      <p className="migas"><Enlace href={`/e/${empresaId}/espacios/finanzas/escenarios`}>Escenarios</Enlace> / {e.nombre}</p>
      <h2>{e.nombre} · {TIPOS[e.tipo]}</h2>
      <p className="aviso">{e.aviso}</p>
      {error && <MensajeError>{error}</MensajeError>}
      <p>{e.explicacion}</p>
      <p className="ayuda">
        Copia al {fecha(e.fechaBase)}: caja {cifra(e.saldoInicial, e.moneda)}, {e.fuentes.ventasPendientes} ventas por cobrar, {e.fuentes.cuentasPorPagarPendientes} cuentas por pagar
        {e.fuentes.presupuesto ? ` y el presupuesto «${e.fuentes.presupuesto.nombre}» (versión ${e.fuentes.presupuesto.version})` : ""}.
      </p>
      <div className="tabla-desplazable">
        <table>
          <caption className="visualmente-oculto">Proyección mensual</caption>
          <thead><tr><th scope="col">Mes</th><th scope="col" className="numero">Entradas</th><th scope="col" className="numero">Salidas</th><th scope="col" className="numero">Saldo final</th><th scope="col" className="numero">Saldo sin ajustes</th></tr></thead>
          <tbody>{e.proyeccion.meses.map((m, i) => (
            <tr key={m.clave} className={m.saldoFinal.startsWith("-") ? "negativo" : undefined}>
              <th scope="row">{m.clave}</th><td className="numero">{cifra(m.ingresos)}</td><td className="numero">{cifra(m.egresos)}</td>
              <td className="numero">{cifra(m.saldoFinal)}</td><td className="numero">{cifra(e.base.meses[i]?.saldoFinal)}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      {derechos.editar && (
        <form className="tarjeta formulario-registro" onSubmit={recalcular} noValidate>
          <CamposVariables v={vars} cambiar={setV} />
          <button type="submit" className="primario">Recalcular</button>
        </form>
      )}
      {derechos.editar && e.fuentes.presupuesto && (
        <section className="tarjeta" aria-labelledby="t-crear">
          <h3 id="t-crear">Usar este escenario como presupuesto</h3>
          {creado && <p className="estado-ok" role="status">Presupuesto creado en borrador. <Enlace href={`/e/${empresaId}/espacios/finanzas/presupuestos/${creado}`}>Revisarlo</Enlace></p>}
          {!crear.abierto ? (
            <button type="button" className="secundario" onClick={() => setCrear({ ...crear, abierto: true, nombre: `Presupuesto según «${e.nombre}»` })}>Crear presupuesto desde el escenario</button>
          ) : (
            <form className="en-linea" onSubmit={crearPresupuesto} noValidate>
              <p className="ayuda">Se creará un presupuesto nuevo en borrador con los montos ajustados. No se aprueba ni cambia nada más.</p>
              <Campo etiqueta="Nombre del presupuesto" value={crear.nombre} onChange={(ev) => setCrear({ ...crear, nombre: ev.target.value })} />
              <p className="casilla"><input id="conf" type="checkbox" checked={crear.confirmar} onChange={(ev) => setCrear({ ...crear, confirmar: ev.target.checked })} /><label htmlFor="conf">Confirmo que quiero crear este presupuesto</label></p>
              <div className="acciones"><button type="submit" className="primario" disabled={!crear.confirmar}>Crear presupuesto</button><button type="button" className="secundario" onClick={() => setCrear({ ...crear, abierto: false })}>Cancelar</button></div>
            </form>
          )}
        </section>
      )}
    </>
  );
}
