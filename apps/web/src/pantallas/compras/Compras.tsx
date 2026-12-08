import { useState } from "react";
import { api, mensajeDe } from "../../api";
import { Cargando, Enlace, MensajeError, Vacio } from "../../componentes/basicos";
import { ESTADO_ORDEN, type FilaOrden } from "../../compras";
import { fecha, monto } from "../../comercial";
import { useCarga } from "../../useCarga";
import { usePuedeEditar } from "../comercial/Comercial";
import { DetalleOrdenCompra } from "./DetalleOrdenCompra";
import { EditorOrdenCompra } from "./EditorOrdenCompra";

/** Órdenes de compra a proveedores. Vive dentro de «Espacios», como Comercial y Finanzas. */
export function Compras({ empresaId, resto }: { empresaId: string; resto: string }) {
  const partes = resto.split("/");
  if (partes[1] === "ordenes" && partes[2] === "nueva") return <EditorOrdenCompra empresaId={empresaId} />;
  if (partes[1] === "ordenes" && partes[2] && partes[3] === "editar") return <EditorOrdenCompra key={partes[2]} empresaId={empresaId} ordenId={partes[2]} />;
  if (partes[1] === "ordenes" && partes[2]) return <DetalleOrdenCompra key={partes[2]} empresaId={empresaId} ordenId={partes[2]} />;
  return <Resumen empresaId={empresaId} />;
}

function Resumen({ empresaId }: { empresaId: string }) {
  const base = `/e/${empresaId}/espacios/compras`;
  const config = useCarga(() => api<{ config: { preparado: boolean } }>("GET", `/empresas/${empresaId}/compras/config`), [empresaId]);
  const puedeEditar = usePuedeEditar(empresaId);
  const [preparando, setPreparando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function preparar() {
    setPreparando(true);
    setError(null);
    try {
      await api("POST", `/empresas/${empresaId}/compras/preparar`);
      config.recargar();
    } catch (e) {
      setError(mensajeDe(e));
    } finally {
      setPreparando(false);
    }
  }

  return (
    <>
      <p className="migas"><Enlace href={`/e/${empresaId}/espacios`}>Espacios</Enlace> / Compras</p>
      <div className="encabezado">
        <h1>Órdenes de compra</h1>
        {config.datos?.config.preparado && puedeEditar && <Enlace className="boton primario" href={`${base}/ordenes/nueva`}>Nueva orden de compra</Enlace>}
      </div>
      {config.cargando && !config.datos && <Cargando />}
      {config.error && <MensajeError>{config.error}</MensajeError>}
      {config.datos && !config.datos.config.preparado && (
        <Vacio titulo="Activa las órdenes de compra">
          <p>Crearemos el espacio Proveedores, con nombre, RUT, giro, dirección, contacto y condiciones de pago (o completaremos el que ya tienes, sin borrar nada).</p>
          {error && <MensajeError>{error}</MensajeError>}
          {puedeEditar && <button type="button" className="primario" onClick={preparar} disabled={preparando}>{preparando ? "Preparando…" : "Activar"}</button>}
        </Vacio>
      )}
      {config.datos?.config.preparado && (
        <>
          <p className="ayuda">
            Pide a tus proveedores con un PDF o un enlace para que confirmen. Al recibir lo comprado, la orden pasa sola a <Enlace href={`/e/${empresaId}/espacios/finanzas/por-pagar`}>Finanzas › Por pagar</Enlace>.
            Tus proveedores están en el espacio <Enlace href={`/e/${empresaId}/espacios/proveedores`}>Proveedores</Enlace>.
          </p>
          <ListaOrdenes empresaId={empresaId} />
        </>
      )}
    </>
  );
}

function ListaOrdenes({ empresaId }: { empresaId: string }) {
  const lista = useCarga(() => api<{ ordenes: FilaOrden[] }>("GET", `/empresas/${empresaId}/ordenes-compra`), [empresaId]);
  if (lista.cargando && !lista.datos) return <Cargando />;
  if (lista.error) return <MensajeError>{lista.error}</MensajeError>;
  if (!lista.datos?.ordenes.length) return <Vacio titulo="Aún no hay órdenes de compra"><p>Crea una desde tu catálogo de productos o con líneas escritas a mano.</p></Vacio>;
  return (
    <div className="tabla-desplazable">
      <table>
        <caption className="visualmente-oculto">Órdenes de compra</caption>
        <thead><tr><th scope="col">N.º</th><th scope="col">Proveedor</th><th scope="col">Estado</th><th scope="col">Entrega</th><th scope="col" className="numero">Total</th></tr></thead>
        <tbody>
          {lista.datos.ordenes.map((o) => (
            <tr key={o.id}>
              <td><Enlace href={`/e/${empresaId}/espacios/compras/ordenes/${o.id}`}>N.º {o.numero}</Enlace></td>
              <td>{o.proveedor.nombre}</td>
              <td>{ESTADO_ORDEN[o.estado] ?? o.estado}{o.cuentaPorPagarId ? " · en cuentas por pagar" : ""}</td>
              <td>{fecha(o.fechaEntrega)}</td>
              <td className="numero">{monto(o.total)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
