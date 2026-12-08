import { type FormEvent, useEffect, useState } from "react";
import { api, mensajeDe } from "../../api";
import { Campo, Cargando, Enlace, MensajeError } from "../../componentes/basicos";
import type { OrdenCompra } from "../../compras";
import { type Impuesto, monto } from "../../comercial";
import { navegar } from "../../navegacion";
import { useCarga } from "../../useCarga";
import { nombreDe, useObjetos } from "../comercial/Comercial";
import { dec } from "../comercial/EditorCotizacion";

interface LineaForm { productoId: string; descripcion: string; cantidad: string; precio: string; descuentoTipo: "" | "porcentaje" | "monto"; descuento: string; impuestoId: string }
const lineaVacia = (): LineaForm => ({ productoId: "", descripcion: "", cantidad: "1", precio: "", descuentoTipo: "", descuento: "", impuestoId: "" });

/**
 * Crear o editar una orden de compra (solo mientras es borrador). El precio de una línea de producto
 * parte del costo de su ficha; se puede escribir otro. Los totales se calculan en el servidor al guardar.
 */
export function EditorOrdenCompra({ empresaId, ordenId }: { empresaId: string; ordenId?: string }) {
  const base = `/e/${empresaId}/espacios/compras`;
  const proveedores = useObjetos(empresaId, "proveedores");
  const productos = useObjetos(empresaId, "productos");
  const impuestos = useCarga(() => api<{ impuestos: Impuesto[] }>("GET", `/empresas/${empresaId}/impuestos`).catch(() => ({ impuestos: [] as Impuesto[] })), [empresaId]);
  const existente = useCarga(
    () => (ordenId ? api<{ ordenCompra: OrdenCompra }>("GET", `/empresas/${empresaId}/ordenes-compra/${ordenId}`).then((r) => r.ordenCompra) : Promise.resolve(null)),
    [empresaId, ordenId],
  );
  const [proveedorId, setProveedorId] = useState("");
  const [lineas, setLineas] = useState<LineaForm[]>([lineaVacia()]);
  const [fechaEntrega, setFechaEntrega] = useState("");
  const [lugarEntrega, setLugarEntrega] = useState("");
  const [condiciones, setCondiciones] = useState("");
  const [referencia, setReferencia] = useState("");
  const [notas, setNotas] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    const o = existente.datos;
    if (!o) return;
    setProveedorId(o.proveedorId);
    const c = o.contenido;
    setFechaEntrega(c.entrega.fecha ?? "");
    setLugarEntrega(c.entrega.lugar ?? "");
    setCondiciones(c.condicionesPago ?? "");
    setReferencia(c.referencia ?? "");
    setNotas(c.notas ?? "");
    setLineas(c.lineas.map((l) => ({
      productoId: l.productoId ?? "", descripcion: l.productoId ? "" : l.descripcion, cantidad: l.cantidad.replace(".", ","),
      precio: l.origenPrecio === "manual" ? l.precioUnitario.monto.replace(".", ",") : "",
      descuentoTipo: l.descuento?.tipo ?? "", descuento: l.descuento?.valor.replace(".", ",") ?? "", impuestoId: l.impuesto?.id ?? "",
    })));
  }, [existente.datos]);

  // Al elegir un proveedor en una orden nueva, sus condiciones de pago se proponen como punto de partida.
  const elegirProveedor = (id: string) => {
    setProveedorId(id);
    const p = proveedores.datos?.find((x) => x.id === id);
    const cond = p?.atributos.condicion_pago;
    if (!existente.datos && typeof cond === "string" && !condiciones) setCondiciones(cond);
  };
  const cambiar = (i: number, cambio: Partial<LineaForm>) => setLineas((ls) => ls.map((l, j) => (j === i ? { ...l, ...cambio } : l)));

  async function guardar(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setGuardando(true);
    const moneda = existente.datos?.moneda ?? "CLP";
    const cuerpo = {
      lineas: lineas.map((l) => ({
        ...(l.productoId ? { productoId: l.productoId } : { descripcion: l.descripcion.trim() }),
        cantidad: dec(l.cantidad),
        ...(l.precio.trim() ? { precio: { monto: dec(l.precio), moneda } } : {}),
        ...(l.descuentoTipo && l.descuento.trim() ? { descuento: { tipo: l.descuentoTipo, valor: dec(l.descuento) } } : {}),
        ...(l.impuestoId ? { impuestoId: l.impuestoId } : {}),
      })),
      fechaEntrega: fechaEntrega || null,
      lugarEntrega: lugarEntrega.trim() || null,
      condicionesPago: condiciones.trim() || null,
      referencia: referencia.trim() || null,
      notas: notas.trim() || null,
    };
    try {
      const r = existente.datos
        ? await api<{ ordenCompra: OrdenCompra }>("PUT", `/empresas/${empresaId}/ordenes-compra/${existente.datos.id}`, cuerpo, { "if-match": `"${existente.datos.version}"` })
        : await api<{ ordenCompra: OrdenCompra }>("POST", `/empresas/${empresaId}/ordenes-compra`, { proveedorId, ...cuerpo });
      navegar(`${base}/ordenes/${r.ordenCompra.id}`);
    } catch (err) {
      setError(mensajeDe(err));
      setGuardando(false);
    }
  }

  if (existente.cargando && ordenId && !existente.datos) return <Cargando />;
  if (existente.error) return <MensajeError>{existente.error}</MensajeError>;
  if (existente.datos && existente.datos.estado !== "borrador") {
    return <MensajeError>Esta orden ya se emitió y no cambia. Desde su detalle puedes anularla y duplicarla para corregirla.</MensajeError>;
  }

  return (
    <>
      <p className="migas"><Enlace href={base}>Órdenes de compra</Enlace> / {existente.datos ? `N.º ${existente.datos.numero}` : "Nueva"}</p>
      <h1>{existente.datos ? `Editar orden de compra N.º ${existente.datos.numero}` : "Nueva orden de compra"}</h1>
      <form className="formulario-registro editor-cotizacion" onSubmit={guardar} noValidate>
        {error && <MensajeError>{error}</MensajeError>}
        <div className="campo">
          <label htmlFor="oc-proveedor">Proveedor</label>
          <select id="oc-proveedor" value={proveedorId} onChange={(e) => elegirProveedor(e.target.value)} disabled={Boolean(existente.datos)} required>
            <option value="">Elige un proveedor</option>
            {proveedores.datos?.map((p) => <option key={p.id} value={p.id}>{nombreDe(p)}</option>)}
          </select>
          {proveedores.datos?.length === 0 && <p className="ayuda">Aún no tienes proveedores. <Enlace href={`/e/${empresaId}/espacios/proveedores`}>Agrega uno</Enlace> con sus datos (RUT, dirección, contacto).</p>}
          {!existente.datos && <p className="ayuda">La orden guarda los datos del proveedor tal como están hoy en su ficha.</p>}
        </div>
        <fieldset>
          <legend>Qué compras</legend>
          {lineas.map((l, i) => (
            <div key={i} className="linea-cotizacion" role="group" aria-label={`Línea ${i + 1}`}>
              <div className="campo">
                <label htmlFor={`oc${i}-producto`}>Producto o servicio</label>
                <select id={`oc${i}-producto`} value={l.productoId} onChange={(e) => cambiar(i, { productoId: e.target.value })}>
                  <option value="">Línea escrita a mano</option>
                  {productos.datos?.map((p) => <option key={p.id} value={p.id}>{nombreDe(p)}</option>)}
                </select>
              </div>
              {!l.productoId && <Campo etiqueta="Descripción" value={l.descripcion} onChange={(e) => cambiar(i, { descripcion: e.target.value })} />}
              <Campo etiqueta="Cantidad" inputMode="decimal" value={l.cantidad} onChange={(e) => cambiar(i, { cantidad: e.target.value })} />
              <Campo
                etiqueta="Precio unitario de compra"
                inputMode="decimal"
                placeholder={l.productoId ? "Costo de la ficha" : ""}
                {...(l.productoId ? { ayuda: "Déjalo vacío para usar el costo de la ficha del producto." } : {})}
                value={l.precio}
                onChange={(e) => cambiar(i, { precio: e.target.value })}
              />
              <div className="campo">
                <label htmlFor={`oc${i}-desc`}>Descuento</label>
                <div className="dinero">
                  <select aria-label="Tipo de descuento" value={l.descuentoTipo} onChange={(e) => cambiar(i, { descuentoTipo: e.target.value as LineaForm["descuentoTipo"] })}>
                    <option value="">Sin descuento</option><option value="porcentaje">%</option><option value="monto">Monto</option>
                  </select>
                  {l.descuentoTipo && <input id={`oc${i}-desc`} inputMode="decimal" value={l.descuento} onChange={(e) => cambiar(i, { descuento: e.target.value })} />}
                </div>
              </div>
              <div className="campo">
                <label htmlFor={`oc${i}-imp`}>Impuesto</label>
                <select id={`oc${i}-imp`} value={l.impuestoId} onChange={(e) => cambiar(i, { impuestoId: e.target.value })}>
                  <option value="">Sin impuesto</option>
                  {impuestos.datos?.impuestos.filter((x) => x.activo).map((x) => <option key={x.id} value={x.id}>{x.nombre}</option>)}
                </select>
              </div>
              {lineas.length > 1 && <button type="button" className="enlace" onClick={() => setLineas(lineas.filter((_, j) => j !== i))}>Quitar línea {i + 1}</button>}
            </div>
          ))}
          <p><button type="button" className="secundario" onClick={() => setLineas([...lineas, lineaVacia()])}>Agregar línea</button></p>
        </fieldset>
        <Campo etiqueta="Fecha de entrega (opcional)" type="date" value={fechaEntrega} onChange={(e) => setFechaEntrega(e.target.value)} />
        <Campo etiqueta="Lugar de entrega (opcional)" placeholder="Dirección de despacho o bodega" value={lugarEntrega} onChange={(e) => setLugarEntrega(e.target.value)} />
        <Campo etiqueta="Condiciones de pago (opcional)" value={condiciones} onChange={(e) => setCondiciones(e.target.value)} />
        <Campo etiqueta="Referencia (opcional)" placeholder="Por ejemplo, la cotización del proveedor" value={referencia} onChange={(e) => setReferencia(e.target.value)} />
        <div className="campo">
          <label htmlFor="oc-notas">Observaciones para el proveedor (opcional)</label>
          <textarea id="oc-notas" rows={4} value={notas} onChange={(e) => setNotas(e.target.value)} />
        </div>
        {existente.datos && <p className="ayuda">Total actual: {monto({ monto: existente.datos.totales.total, moneda: existente.datos.moneda })}. Se recalcula al guardar.</p>}
        <div className="acciones">
          <button type="submit" className="primario" disabled={guardando}>{guardando ? "Guardando…" : "Guardar borrador"}</button>
          <Enlace className="boton secundario" href={existente.datos ? `${base}/ordenes/${existente.datos.id}` : base}>Cancelar</Enlace>
        </div>
      </form>
    </>
  );
}
