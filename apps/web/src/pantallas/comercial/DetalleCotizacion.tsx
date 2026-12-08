import { type FormEvent, useState } from "react";
import { api, mensajeDe } from "../../api";
import { Campo, Cargando, Enlace, MensajeError } from "../../componentes/basicos";
import { type Cotizacion, ESTADO_COTIZACION, fecha, monto, ORIGEN_PRECIO } from "../../comercial";
import { separarMiles } from "../../catalogo";
import { useCarga } from "../../useCarga";
import { usePuedeEditar } from "./Comercial";

export function DetalleCotizacion({ empresaId, cotizacionId }: { empresaId: string; cotizacionId: string }) {
  const base = `/e/${empresaId}/espacios/comercial`;
  const [version, setVersion] = useState<number | null>(null);
  const datos = useCarga(
    () => api<{ cotizacion: Cotizacion }>("GET", `/empresas/${empresaId}/cotizaciones/${cotizacionId}${version ? `?version=${version}` : ""}`).then((r) => r.cotizacion),
    [empresaId, cotizacionId, version],
  );
  const puedeEditar = usePuedeEditar(empresaId);
  const [error, setError] = useState<string | null>(null);
  const [enlaceNuevo, setEnlaceNuevo] = useState<string | null>(null);
  const [copiado, setCopiado] = useState(false);
  const [respuesta, setRespuesta] = useState<"aceptada" | "rechazada" | null>(null);
  const [nombre, setNombre] = useState("");

  if (datos.cargando && !datos.datos) return <Cargando />;
  if (datos.error || !datos.datos) return <MensajeError>{datos.error ?? "No encontramos la cotización."}</MensajeError>;
  const c = datos.datos;
  const v = c.vigente;
  const moneda = c.moneda;
  const ruta = `/empresas/${empresaId}/cotizaciones/${c.id}`;
  const viendoVigente = version === null || version === c.versionVigente;

  const accion = async (fn: () => Promise<unknown>) => {
    setError(null);
    try { await fn(); datos.recargar(); } catch (e) { setError(mensajeDe(e)); }
  };
  const emitir = () => accion(() => api("POST", `${ruta}/emitir`, undefined, { "if-match": `"${c.version}"` }));
  const anular = () => accion(() => api("POST", `${ruta}/anular`, undefined, { "if-match": `"${c.version}"` }));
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

  return (
    <>
      <p className="migas"><Enlace href={base}>Cotizaciones</Enlace> / N.º {c.numero}</p>
      <div className="encabezado">
        <h1>Cotización N.º {c.numero}</h1>
        <div className="acciones">
          <a className="boton secundario" href={`/api/v1${ruta}/pdf${version ? `?version=${version}` : ""}`} target="_blank" rel="noopener">Ver PDF</a>
          {puedeEditar && viendoVigente && (c.estado === "borrador" || c.estado === "emitida" || c.estado === "rechazada") && (
            <Enlace className="boton secundario" href={`${base}/cotizaciones/${c.id}/editar`}>Editar</Enlace>
          )}
          {puedeEditar && viendoVigente && v.estado === "borrador" && <button type="button" className="primario" onClick={emitir}>Emitir</button>}
        </div>
      </div>
      {error && <MensajeError>{error}</MensajeError>}
      <p>
        <strong>{ESTADO_COTIZACION[c.estado]}</strong>
        {" · "}Cliente: {v.contenido.cliente.nombre}
        {" · "}Válida hasta {fecha(v.contenido.vigenciaHasta)}
        {c.venta && <> · <Enlace href={`${base}/ventas/${c.venta.id}`}>Venta N.º {c.venta.numero}</Enlace></>}
      </p>
      {c.versiones && c.versiones.length > 1 && (
        <div className="campo selector-version">
          <label htmlFor="ver-version">Versión</label>
          <select id="ver-version" value={version ?? c.versionVigente} onChange={(e) => setVersion(Number(e.target.value))}>
            {c.versiones.map((x) => <option key={x.numero} value={x.numero}>Versión {x.numero} · {ESTADO_COTIZACION[x.estado]}</option>)}
          </select>
        </div>
      )}
      {v.estado === "borrador" && <p className="aviso">Borrador: el cliente aún no lo ve. Al emitirlo, esta versión queda fija y ya no cambia.</p>}

      <div className="tabla-desplazable">
        <table>
          <caption className="visualmente-oculto">Líneas de la cotización, versión {v.numero}</caption>
          <thead>
            <tr><th scope="col">Descripción</th><th scope="col" className="numero">Cantidad</th><th scope="col" className="numero">Precio unitario</th><th scope="col">Origen del precio</th><th scope="col" className="numero">Descuento</th><th scope="col">Impuesto</th><th scope="col" className="numero">Neto</th></tr>
          </thead>
          <tbody>
            {v.contenido.lineas.map((l, i) => (
              <tr key={i}>
                <td>{l.descripcion}</td>
                <td className="numero">{separarMiles(l.cantidad)}{l.unidad ? ` ${l.unidad}` : ""}</td>
                <td className="numero">{monto(l.precioUnitario)}</td>
                <td>{ORIGEN_PRECIO[l.origenPrecio.nivel ?? ""] ?? "—"}{l.origenPrecio.nombre ? ` («${l.origenPrecio.nombre}»)` : ""}</td>
                <td className="numero">{Number(l.descuentoMonto) ? monto({ monto: l.descuentoMonto, moneda }) : "—"}</td>
                <td>{l.impuesto?.nombre ?? "—"}</td>
                <td className="numero">{monto({ monto: l.neto, moneda })}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr><th scope="row" colSpan={6}>Neto</th><td className="numero">{monto({ monto: v.totales.neto, moneda })}</td></tr>
            {v.totales.impuestos.map((t) => (
              <tr key={t.id}><th scope="row" colSpan={6}>{t.nombre} ({t.tasa.replace(".", ",")} % sobre {monto({ monto: t.base, moneda })})</th><td className="numero">{monto({ monto: t.monto, moneda })}</td></tr>
            ))}
            <tr className="total"><th scope="row" colSpan={6}>Total</th><td className="numero">{monto({ monto: v.totales.total, moneda })}</td></tr>
          </tfoot>
        </table>
      </div>

      {v.costos && (
        <section className="tarjeta interno" aria-labelledby="titulo-margen">
          <h2 id="titulo-margen">Margen estimado <span className="contador">(solo lo ve tu equipo)</span></h2>
          {v.costos.costoEstimado === null
            ? <p>No se puede estimar: {v.costos.lineasSinCosto === 1 ? "una línea no tiene" : `${v.costos.lineasSinCosto} líneas no tienen`} costo en la ficha del producto.</p>
            : <p>Costo estimado {monto({ monto: v.costos.costoEstimado, moneda })} · Margen {monto({ monto: v.costos.margenEstimado!, moneda })}</p>}
        </section>
      )}
      {v.contenido.terminos && <section className="tarjeta"><h2>Términos y condiciones</h2><p className="texto-largo">{v.contenido.terminos}</p></section>}

      {viendoVigente && c.estado === "emitida" && puedeEditar && (
        <section className="tarjeta" aria-labelledby="titulo-enviar">
          <h2 id="titulo-enviar">Enviar al cliente</h2>
          <p className="ayuda">Crea un enlace privado para que el cliente vea esta versión y la acepte o rechace sin crear una cuenta. Solo muestra esta cotización, nunca tus costos. No enviamos correos: copia el enlace y compártelo tú.</p>
          {enlaceNuevo ? (
            <div className="enlace-nuevo">
              <Campo etiqueta="Enlace para el cliente (cópialo ahora: no se vuelve a mostrar)" readOnly value={enlaceNuevo} onFocus={(e) => e.currentTarget.select()} />
              <button type="button" className="secundario" onClick={() => navigator.clipboard?.writeText(enlaceNuevo).then(() => setCopiado(true), () => undefined)}>
                {copiado ? "Copiado" : "Copiar enlace"}
              </button>
            </div>
          ) : <button type="button" className="primario" onClick={crearEnlace}>Crear enlace</button>}
          <h3>Registrar la respuesta tú mismo</h3>
          <p className="ayuda">Por ejemplo, si el cliente te respondió por teléfono.</p>
          {respuesta ? (
            <form onSubmit={responder} className="en-linea" noValidate>
              <Campo etiqueta={`Quién ${respuesta === "aceptada" ? "aceptó" : "rechazó"}`} value={nombre} onChange={(e) => setNombre(e.target.value)} />
              <div className="acciones">
                <button type="submit" className="primario">Registrar {respuesta === "aceptada" ? "aceptación" : "rechazo"}</button>
                <button type="button" className="secundario" onClick={() => setRespuesta(null)}>Cancelar</button>
              </div>
            </form>
          ) : (
            <div className="acciones">
              <button type="button" className="secundario" onClick={() => setRespuesta("aceptada")}>El cliente aceptó</button>
              <button type="button" className="secundario" onClick={() => setRespuesta("rechazada")}>El cliente rechazó</button>
            </div>
          )}
        </section>
      )}

      {c.enlaces && c.enlaces.length > 0 && (
        <section className="tarjeta" aria-labelledby="titulo-enlaces">
          <h2 id="titulo-enlaces">Enlaces compartidos</h2>
          <table>
            <caption className="visualmente-oculto">Enlaces públicos de esta cotización</caption>
            <thead><tr><th scope="col">Versión</th><th scope="col">Estado</th><th scope="col">Vence</th><th scope="col" className="numero">Visitas</th>{puedeEditar && <th scope="col"><span className="visualmente-oculto">Acciones</span></th>}</tr></thead>
            <tbody>
              {c.enlaces.map((e) => (
                <tr key={e.id}>
                  <td>{e.version}</td><td>{e.activo ? "Activo" : e.revocadoEn ? "Revocado" : "Vencido"}</td><td>{fecha(e.expiraEn)}</td><td className="numero">{e.usos}</td>
                  {puedeEditar && <td>{e.activo && <button type="button" className="enlace" onClick={() => revocar(e.id)}>Revocar</button>}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {c.respuestas && c.respuestas.length > 0 && (
        <section className="tarjeta" aria-labelledby="titulo-respuestas">
          <h2 id="titulo-respuestas">Respuesta del cliente</h2>
          {c.respuestas.map((r) => (
            <p key={r.id}>
              {r.decision === "aceptada" ? "Aceptada" : "Rechazada"} por {r.nombre} el {fecha(r.registradaEn)} (versión {r.version}, {r.canal === "enlace" ? "desde el enlace" : "registrada por tu equipo"})
              {r.comentario ? `: «${r.comentario}»` : "."}
            </p>
          ))}
          <p className="ayuda">Esta aceptación no equivale a una firma electrónica certificada.</p>
        </section>
      )}

      {puedeEditar && viendoVigente && (c.estado === "borrador" || c.estado === "emitida" || c.estado === "rechazada") && (
        <p><button type="button" className="enlace" onClick={anular}>Anular cotización</button></p>
      )}
    </>
  );
}
