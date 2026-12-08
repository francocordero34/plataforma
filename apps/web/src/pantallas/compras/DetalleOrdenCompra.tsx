import { type FormEvent, useState } from "react";
import { api, mensajeDe } from "../../api";
import { Campo, Cargando, Enlace, MensajeError } from "../../componentes/basicos";
import { separarMiles } from "../../catalogo";
import { ESTADO_ORDEN, type OrdenCompra } from "../../compras";
import { fecha, hoy, monto } from "../../comercial";
import { nombreCategoria, useMaestros } from "../../finanzas";
import { navegar } from "../../navegacion";
import { useCarga } from "../../useCarga";
import { usePuedeEditar } from "../comercial/Comercial";

export function DetalleOrdenCompra({ empresaId, ordenId }: { empresaId: string; ordenId: string }) {
  const base = `/e/${empresaId}/espacios/compras`;
  const datos = useCarga(
    () => api<{ ordenCompra: OrdenCompra }>("GET", `/empresas/${empresaId}/ordenes-compra/${ordenId}`).then((r) => r.ordenCompra),
    [empresaId, ordenId],
  );
  const puedeEditar = usePuedeEditar(empresaId);
  const [error, setError] = useState<string | null>(null);
  const [enlaceNuevo, setEnlaceNuevo] = useState<string | null>(null);
  const [copiado, setCopiado] = useState(false);
  const [respuesta, setRespuesta] = useState<"confirmada" | "rechazada" | null>(null);
  const [nombre, setNombre] = useState("");
  const [recibiendo, setRecibiendo] = useState(false);

  if (datos.cargando && !datos.datos) return <Cargando />;
  if (datos.error || !datos.datos) return <MensajeError>{datos.error ?? "No encontramos la orden de compra."}</MensajeError>;
  const o = datos.datos;
  const c = o.contenido;
  const moneda = o.moneda;
  const ruta = `/empresas/${empresaId}/ordenes-compra/${o.id}`;
  const p = c.proveedor;

  const accion = async (fn: () => Promise<unknown>) => {
    setError(null);
    try { await fn(); datos.recargar(); } catch (e) { setError(mensajeDe(e)); }
  };
  const emitir = () => accion(() => api("POST", `${ruta}/emitir`, undefined, { "if-match": `"${o.version}"` }));
  const anular = () => accion(() => api("POST", `${ruta}/anular`, undefined, { "if-match": `"${o.version}"` }));
  const duplicar = async () => {
    setError(null);
    try {
      const r = await api<{ ordenCompra: OrdenCompra }>("POST", `${ruta}/duplicar`);
      navegar(`${base}/ordenes/${r.ordenCompra.id}/editar`);
    } catch (e) { setError(mensajeDe(e)); }
  };
  const crearEnlace = () => accion(async () => {
    const r = await api<{ enlace: { ruta: string } }>("POST", `${ruta}/enlaces`);
    setEnlaceNuevo(`${location.origin}${r.enlace.ruta}`);
    setCopiado(false);
  });
  const revocar = (id: string) => accion(() => api("POST", `${ruta}/enlaces/${id}/revocar`));
  const responder = (e: FormEvent) => {
    e.preventDefault();
    void accion(async () => {
      await api("POST", `${ruta}/respuesta`, { decision: respuesta, nombre: nombre.trim() });
      setRespuesta(null);
    });
  };
  const esperando = o.estado === "emitida";
  const recibible = o.estado === "emitida" || o.estado === "confirmada";

  return (
    <>
      <p className="migas"><Enlace href={base}>Órdenes de compra</Enlace> / N.º {o.numero}</p>
      <div className="encabezado">
        <h1>Orden de compra N.º {o.numero}</h1>
        <div className="acciones">
          <a className="boton secundario" href={`/api/v1${ruta}/pdf`} target="_blank" rel="noopener">Ver PDF</a>
          {puedeEditar && o.estado === "borrador" && <Enlace className="boton secundario" href={`${base}/ordenes/${o.id}/editar`}>Editar</Enlace>}
          {puedeEditar && o.estado !== "borrador" && <button type="button" className="secundario" onClick={duplicar}>Duplicar</button>}
          {puedeEditar && o.estado === "borrador" && <button type="button" className="primario" onClick={emitir}>Emitir</button>}
        </div>
      </div>
      {error && <MensajeError>{error}</MensajeError>}
      <p>
        <strong>{ESTADO_ORDEN[o.estado]}</strong>
        {" · "}Entrega {fecha(c.entrega.fecha)}
        {o.emitidaEn && <> · Emitida el {fecha(o.emitidaEn)}</>}
        {o.recibidaEn && <> · Recibida el {fecha(o.recibidaEn)}</>}
        {o.cuentaPorPagar && <> · <Enlace href={`/e/${empresaId}/espacios/finanzas/por-pagar`}>Cuenta por pagar N.º {o.cuentaPorPagar.numero}</Enlace></>}
        {o.origen && <> · Copia de la <Enlace href={`${base}/ordenes/${o.origen.id}`}>N.º {o.origen.numero}</Enlace></>}
        {o.copias?.map((x) => <span key={x.id}> · Corregida en la <Enlace href={`${base}/ordenes/${x.id}`}>N.º {x.numero}</Enlace></span>)}
      </p>
      {o.estado === "borrador" && <p className="aviso">Borrador: el proveedor aún no la ve. Al emitirla queda fija; para corregirla después tendrás que anularla y duplicarla.</p>}

      <section className="tarjeta" aria-labelledby="titulo-proveedor">
        <h2 id="titulo-proveedor">Proveedor</h2>
        <p>
          <strong>{p.nombre}</strong>{p.identificacion ? ` · ${p.identificacion}` : ""}{p.giro ? ` · ${p.giro}` : ""}
          {p.direccion && <><br />{p.direccion}</>}
          {(p.contacto || p.correo || p.telefono) && <><br />{[p.contacto, p.correo, p.telefono].filter(Boolean).join(" · ")}</>}
        </p>
        {o.estado === "borrador" && <p className="ayuda">Datos tomados de la <Enlace href={`/e/${empresaId}/espacios/proveedores`}>ficha del proveedor</Enlace>; se actualizan al guardar el borrador.</p>}
      </section>

      <div className="tabla-desplazable">
        <table>
          <caption className="visualmente-oculto">Líneas de la orden de compra</caption>
          <thead>
            <tr><th scope="col">Descripción</th><th scope="col" className="numero">Cantidad</th><th scope="col" className="numero">Precio unitario</th><th scope="col">Origen del precio</th><th scope="col" className="numero">Descuento</th><th scope="col">Impuesto</th><th scope="col" className="numero">Neto</th></tr>
          </thead>
          <tbody>
            {c.lineas.map((l, i) => (
              <tr key={i}>
                <td>{l.descripcion}</td>
                <td className="numero">{separarMiles(l.cantidad)}{l.unidad ? ` ${l.unidad}` : ""}</td>
                <td className="numero">{monto(l.precioUnitario)}</td>
                <td>{l.origenPrecio === "costo_producto" ? "Costo de la ficha" : "Escrito a mano"}</td>
                <td className="numero">{Number(l.descuentoMonto) ? monto({ monto: l.descuentoMonto, moneda }) : "—"}</td>
                <td>{l.impuesto?.nombre ?? "—"}</td>
                <td className="numero">{monto({ monto: l.neto, moneda })}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr><th scope="row" colSpan={6}>Neto</th><td className="numero">{monto({ monto: o.totales.neto, moneda })}</td></tr>
            {o.totales.impuestos.map((t) => (
              <tr key={t.id}><th scope="row" colSpan={6}>{t.nombre} ({t.tasa.replace(".", ",")} % sobre {monto({ monto: t.base, moneda })})</th><td className="numero">{monto({ monto: t.monto, moneda })}</td></tr>
            ))}
            <tr className="total"><th scope="row" colSpan={6}>Total</th><td className="numero">{monto({ monto: o.totales.total, moneda })}</td></tr>
          </tfoot>
        </table>
      </div>

      {(c.entrega.lugar || c.condicionesPago || c.referencia || c.notas) && (
        <section className="tarjeta">
          <dl className="datos">
            {c.entrega.lugar && <div><dt>Lugar de entrega</dt><dd>{c.entrega.lugar}</dd></div>}
            {c.condicionesPago && <div><dt>Condiciones de pago</dt><dd>{c.condicionesPago}</dd></div>}
            {c.referencia && <div><dt>Referencia</dt><dd>{c.referencia}</dd></div>}
            {c.notas && <div><dt>Observaciones</dt><dd className="texto-largo">{c.notas}</dd></div>}
          </dl>
        </section>
      )}

      {esperando && puedeEditar && (
        <section className="tarjeta" aria-labelledby="titulo-enviar">
          <h2 id="titulo-enviar">Enviar al proveedor</h2>
          <p className="ayuda">Descarga el PDF o crea un enlace privado para que el proveedor vea solo esta orden y la confirme sin crear una cuenta. No enviamos correos: compártelo tú.</p>
          {enlaceNuevo ? (
            <div className="enlace-nuevo">
              <Campo etiqueta="Enlace para el proveedor (cópialo ahora: no se vuelve a mostrar)" readOnly value={enlaceNuevo} onFocus={(e) => e.currentTarget.select()} />
              <button type="button" className="secundario" onClick={() => navigator.clipboard?.writeText(enlaceNuevo).then(() => setCopiado(true), () => undefined)}>
                {copiado ? "Copiado" : "Copiar enlace"}
              </button>
            </div>
          ) : <button type="button" className="primario" onClick={crearEnlace}>Crear enlace</button>}
          <h3>Registrar la respuesta tú mismo</h3>
          <p className="ayuda">Por ejemplo, si el proveedor confirmó por teléfono o correo.</p>
          {respuesta ? (
            <form onSubmit={responder} className="en-linea" noValidate>
              <Campo etiqueta={`Quién ${respuesta === "confirmada" ? "confirmó" : "rechazó"}`} value={nombre} onChange={(e) => setNombre(e.target.value)} />
              <div className="acciones">
                <button type="submit" className="primario">Registrar {respuesta === "confirmada" ? "confirmación" : "rechazo"}</button>
                <button type="button" className="secundario" onClick={() => setRespuesta(null)}>Cancelar</button>
              </div>
            </form>
          ) : (
            <div className="acciones">
              <button type="button" className="secundario" onClick={() => setRespuesta("confirmada")}>El proveedor confirmó</button>
              <button type="button" className="secundario" onClick={() => setRespuesta("rechazada")}>El proveedor rechazó</button>
            </div>
          )}
        </section>
      )}

      {recibible && puedeEditar && (
        <section className="tarjeta" aria-labelledby="titulo-recibir">
          <h2 id="titulo-recibir">Recibir lo comprado</h2>
          <p className="ayuda">Cuando llegue el pedido, márcalo como recibido: se crea la cuenta por pagar en Finanzas por {monto({ monto: o.totales.total, moneda })}. Recibir no registra un pago.</p>
          {recibiendo
            ? <Recibir empresaId={empresaId} orden={o} alCancelar={() => setRecibiendo(false)} alTerminar={() => { setRecibiendo(false); datos.recargar(); }} />
            : <button type="button" className="primario" onClick={() => setRecibiendo(true)}>Marcar como recibida</button>}
        </section>
      )}

      {o.respuesta && (
        <section className="tarjeta" aria-labelledby="titulo-respuesta">
          <h2 id="titulo-respuesta">Respuesta del proveedor</h2>
          <p>
            {o.respuesta.decision === "confirmada" ? "Confirmada" : "Rechazada"} por {o.respuesta.nombre} el {fecha(o.respuesta.registradaEn)} ({o.respuesta.canal === "enlace" ? "desde el enlace" : "registrada por tu equipo"})
            {o.respuesta.comentario ? `: «${o.respuesta.comentario}»` : "."}
          </p>
          {o.estado === "rechazada" && puedeEditar && <p className="ayuda">Puedes duplicarla para enviar una orden corregida y anular esta.</p>}
        </section>
      )}

      {o.enlaces && o.enlaces.length > 0 && (
        <section className="tarjeta" aria-labelledby="titulo-enlaces">
          <h2 id="titulo-enlaces">Enlaces compartidos</h2>
          <table>
            <caption className="visualmente-oculto">Enlaces de esta orden</caption>
            <thead><tr><th scope="col">Estado</th><th scope="col">Vence</th><th scope="col" className="numero">Visitas</th>{puedeEditar && <th scope="col"><span className="visualmente-oculto">Acciones</span></th>}</tr></thead>
            <tbody>
              {o.enlaces.map((e) => (
                <tr key={e.id}>
                  <td>{e.activo ? "Activo" : e.revocadoEn ? "Revocado" : "Vencido"}</td><td>{fecha(e.expiraEn)}</td><td className="numero">{e.usos}</td>
                  {puedeEditar && <td>{e.activo && <button type="button" className="enlace" onClick={() => revocar(e.id)}>Revocar</button>}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {puedeEditar && o.estado !== "recibida" && o.estado !== "anulada" && (
        <p><button type="button" className="enlace" onClick={anular}>Anular orden de compra</button></p>
      )}
    </>
  );
}

function Recibir({ empresaId, orden, alCancelar, alTerminar }: { empresaId: string; orden: OrdenCompra; alCancelar: () => void; alTerminar: () => void }) {
  const { categorias, centros } = useMaestros(empresaId);
  const [d, setD] = useState({ fecha: hoy(), categoriaId: "", centroCostoId: "", vencimiento: "", referencia: "" });
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const gastos = categorias.datos?.filter((x) => x.tipo === "gasto" && x.activa) ?? [];

  async function recibir(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setEnviando(true);
    try {
      await api("POST", `/empresas/${empresaId}/ordenes-compra/${orden.id}/recibir`, {
        fecha: d.fecha, categoriaId: d.categoriaId, ...(d.centroCostoId ? { centroCostoId: d.centroCostoId } : {}),
        ...(d.vencimiento ? { vencimiento: d.vencimiento } : {}), ...(d.referencia.trim() ? { referencia: d.referencia.trim() } : {}),
      }, { "if-match": `"${orden.version}"` });
      alTerminar();
    } catch (err) {
      setError(mensajeDe(err));
      setEnviando(false);
    }
  }
  return (
    <form onSubmit={recibir} className="formulario-registro" noValidate>
      {error && <MensajeError>{error}</MensajeError>}
      <Campo etiqueta="Fecha de recepción" type="date" value={d.fecha} onChange={(e) => setD({ ...d, fecha: e.target.value })} />
      <div className="campo">
        <label htmlFor="rec-categoria">Categoría del gasto</label>
        <select id="rec-categoria" value={d.categoriaId} onChange={(e) => setD({ ...d, categoriaId: e.target.value })} required>
          <option value="">Elige una categoría</option>
          {gastos.map((x) => <option key={x.id} value={x.id}>{nombreCategoria(categorias.datos, x.id)}</option>)}
        </select>
        {categorias.datos && gastos.length === 0 && <p className="ayuda">No tienes categorías de gasto. Créalas en <Enlace href={`/e/${empresaId}/espacios/finanzas/ajustes`}>Finanzas › Ajustes</Enlace>.</p>}
      </div>
      <div className="campo">
        <label htmlFor="rec-centro">Centro de costo (opcional)</label>
        <select id="rec-centro" value={d.centroCostoId} onChange={(e) => setD({ ...d, centroCostoId: e.target.value })}>
          <option value="">Ninguno</option>
          {centros.datos?.filter((x) => x.activo).map((x) => <option key={x.id} value={x.id}>{x.nombre}</option>)}
        </select>
      </div>
      <Campo etiqueta="Vencimiento del pago (opcional)" type="date" {...(orden.contenido.condicionesPago ? { ayuda: `Condiciones acordadas: ${orden.contenido.condicionesPago}` } : {})} value={d.vencimiento} onChange={(e) => setD({ ...d, vencimiento: e.target.value })} />
      <Campo etiqueta="N.º de factura o guía del proveedor (opcional)" value={d.referencia} onChange={(e) => setD({ ...d, referencia: e.target.value })} />
      <div className="acciones">
        <button type="submit" className="primario" disabled={enviando}>{enviando ? "Guardando…" : "Confirmar recepción"}</button>
        <button type="button" className="secundario" onClick={alCancelar}>Cancelar</button>
      </div>
    </form>
  );
}
