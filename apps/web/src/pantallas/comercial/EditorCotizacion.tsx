import { type FormEvent, useEffect, useState } from "react";
import { api, mensajeDe } from "../../api";
import { Campo, Cargando, Enlace, MensajeError } from "../../componentes/basicos";
import { type Cotizacion, type Impuesto, monto } from "../../comercial";
import { navegar } from "../../navegacion";
import { useCarga } from "../../useCarga";
import { nombreDe, useObjetos } from "./Comercial";

interface LineaForm { productoId: string; descripcion: string; cantidad: string; precioManual: string; descuentoTipo: "" | "porcentaje" | "monto"; descuento: string; impuestoId: string }
const lineaVacia = (): LineaForm => ({ productoId: "", descripcion: "", cantidad: "1", precioManual: "", descuentoTipo: "", descuento: "", impuestoId: "" });
/**
 * Número escrito a la chilena → texto decimal para la API, sin pasar por float:
 * «1.234,5» → «1234.5», «1.500» → «1500» (punto de miles), «12,5» → «12.5», «1.5» → «1.5».
 */
export const dec = (s: string) => {
  const t = s.trim().replace(/\s/g, "");
  if (t.includes(",") || /^\d{1,3}(\.\d{3})+$/.test(t)) return t.replace(/\./g, "").replace(",", ".");
  return t;
};

/**
 * Crear o editar una cotización. Los precios se resuelven en el servidor (reglas, condiciones del
 * cliente, ficha del producto); aquí solo se elige qué cotizar. Al guardar se ven los totales calculados.
 */
export function EditorCotizacion({ empresaId, cotizacionId }: { empresaId: string; cotizacionId?: string }) {
  const base = `/e/${empresaId}/espacios/comercial`;
  const clientes = useObjetos(empresaId, "clientes");
  const productos = useObjetos(empresaId, "productos");
  const oportunidades = useObjetos(empresaId, "oportunidades");
  const impuestos = useCarga(() => api<{ impuestos: Impuesto[] }>("GET", `/empresas/${empresaId}/impuestos`), [empresaId]);
  const existente = useCarga(
    () => (cotizacionId ? api<{ cotizacion: Cotizacion }>("GET", `/empresas/${empresaId}/cotizaciones/${cotizacionId}`).then((r) => r.cotizacion) : Promise.resolve(null)),
    [empresaId, cotizacionId],
  );
  const [clienteId, setClienteId] = useState("");
  const [oportunidadId, setOportunidadId] = useState("");
  const [lineas, setLineas] = useState<LineaForm[]>([lineaVacia()]);
  const [vigencia, setVigencia] = useState("");
  const [terminos, setTerminos] = useState("");
  const [titulo, setTitulo] = useState("");
  const [crearProyecto, setCrearProyecto] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  // Al editar, el formulario parte de la versión vigente (precios escritos a mano incluidos).
  useEffect(() => {
    const c = existente.datos;
    if (!c) return;
    setClienteId(c.clienteId);
    setOportunidadId(c.oportunidadId ?? "");
    setCrearProyecto(c.crearProyecto);
    const v = c.vigente.contenido;
    setVigencia(v.vigenciaHasta ?? "");
    setTerminos(v.terminos ?? "");
    setTitulo(v.plantilla.titulo ?? "");
    setLineas(v.lineas.map((l) => ({
      productoId: l.productoId ?? "", descripcion: l.productoId ? "" : l.descripcion, cantidad: l.cantidad.replace(".", ","),
      precioManual: l.origenPrecio.nivel === "manual" ? l.precioUnitario.monto.replace(".", ",") : "",
      descuentoTipo: l.descuento?.tipo ?? "", descuento: l.descuento?.valor.replace(".", ",") ?? "", impuestoId: l.impuesto?.id ?? "",
    })));
  }, [existente.datos]);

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
        ...(l.precioManual.trim() ? { precioManual: { monto: dec(l.precioManual), moneda } } : {}),
        ...(l.descuentoTipo && l.descuento.trim() ? { descuento: { tipo: l.descuentoTipo, valor: dec(l.descuento) } } : {}),
        ...(l.impuestoId ? { impuestoId: l.impuestoId } : {}),
      })),
      vigenciaHasta: vigencia || null,
      terminos: terminos.trim() || null,
      plantilla: titulo.trim() ? { titulo: titulo.trim() } : {},
      oportunidadId: oportunidadId || null,
      crearProyecto,
    };
    try {
      const r = existente.datos
        ? await api<{ cotizacion: Cotizacion }>("PUT", `/empresas/${empresaId}/cotizaciones/${existente.datos.id}`, cuerpo, { "if-match": `"${existente.datos.version}"` })
        : await api<{ cotizacion: Cotizacion }>("POST", `/empresas/${empresaId}/cotizaciones`, { clienteId, ...cuerpo });
      navegar(`${base}/cotizaciones/${r.cotizacion.id}`);
    } catch (err) {
      setError(mensajeDe(err));
      setGuardando(false);
    }
  }

  if (existente.cargando && cotizacionId && !existente.datos) return <Cargando />;
  if (existente.error) return <MensajeError>{existente.error}</MensajeError>;
  const emitida = existente.datos && existente.datos.vigente.estado !== "borrador";

  return (
    <>
      <p className="migas"><Enlace href={base}>Cotizaciones</Enlace> / {existente.datos ? `N.º ${existente.datos.numero}` : "Nueva"}</p>
      <h1>{existente.datos ? `Editar cotización N.º ${existente.datos.numero}` : "Nueva cotización"}</h1>
      {emitida && <p className="aviso">Esta cotización ya se envió. Al guardar se crea la versión {existente.datos!.versionVigente + 1}; la enviada no cambia.</p>}
      <form className="formulario-registro editor-cotizacion" onSubmit={guardar} noValidate>
        {error && <MensajeError>{error}</MensajeError>}
        <div className="campo">
          <label htmlFor="cot-cliente">Cliente</label>
          <select id="cot-cliente" value={clienteId} onChange={(e) => setClienteId(e.target.value)} disabled={Boolean(existente.datos)} required>
            <option value="">Elige un cliente</option>
            {clientes.datos?.map((c) => <option key={c.id} value={c.id}>{nombreDe(c)}</option>)}
          </select>
          {clientes.datos?.length === 0 && <p className="ayuda">Aún no tienes clientes. <Enlace href={`/e/${empresaId}/espacios/clientes`}>Agrega uno</Enlace>.</p>}
        </div>
        <fieldset>
          <legend>Líneas</legend>
          {lineas.map((l, i) => (
            <div key={i} className="linea-cotizacion" role="group" aria-label={`Línea ${i + 1}`}>
              <div className="campo">
                <label htmlFor={`l${i}-producto`}>Producto o servicio</label>
                <select id={`l${i}-producto`} value={l.productoId} onChange={(e) => cambiar(i, { productoId: e.target.value })}>
                  <option value="">Línea escrita a mano</option>
                  {productos.datos?.map((p) => <option key={p.id} value={p.id}>{nombreDe(p)}</option>)}
                </select>
              </div>
              {!l.productoId && <Campo etiqueta="Descripción" value={l.descripcion} onChange={(e) => cambiar(i, { descripcion: e.target.value })} />}
              <Campo etiqueta="Cantidad" inputMode="decimal" value={l.cantidad} onChange={(e) => cambiar(i, { cantidad: e.target.value })} />
              <Campo
                etiqueta="Precio unitario"
                inputMode="decimal"
                placeholder={l.productoId ? "Automático" : ""}
                {...(l.productoId ? { ayuda: "Déjalo vacío para usar el precio que corresponde al cliente." } : {})}
                value={l.precioManual}
                onChange={(e) => cambiar(i, { precioManual: e.target.value })}
              />
              <div className="campo">
                <label htmlFor={`l${i}-desc`}>Descuento</label>
                <div className="dinero">
                  <select aria-label="Tipo de descuento" value={l.descuentoTipo} onChange={(e) => cambiar(i, { descuentoTipo: e.target.value as LineaForm["descuentoTipo"] })}>
                    <option value="">Sin descuento</option><option value="porcentaje">%</option><option value="monto">Monto</option>
                  </select>
                  {l.descuentoTipo && <input id={`l${i}-desc`} inputMode="decimal" value={l.descuento} onChange={(e) => cambiar(i, { descuento: e.target.value })} />}
                </div>
              </div>
              <div className="campo">
                <label htmlFor={`l${i}-imp`}>Impuesto</label>
                <select id={`l${i}-imp`} value={l.impuestoId} onChange={(e) => cambiar(i, { impuestoId: e.target.value })}>
                  <option value="">Sin impuesto</option>
                  {impuestos.datos?.impuestos.filter((x) => x.activo).map((x) => <option key={x.id} value={x.id}>{x.nombre}</option>)}
                </select>
              </div>
              {lineas.length > 1 && <button type="button" className="enlace" onClick={() => setLineas(lineas.filter((_, j) => j !== i))}>Quitar línea {i + 1}</button>}
            </div>
          ))}
          <p><button type="button" className="secundario" onClick={() => setLineas([...lineas, lineaVacia()])}>Agregar línea</button></p>
        </fieldset>
        <Campo etiqueta="Válida hasta (opcional)" type="date" value={vigencia} onChange={(e) => setVigencia(e.target.value)} />
        <div className="campo">
          <label htmlFor="cot-terminos">Términos y condiciones (opcional)</label>
          <textarea id="cot-terminos" rows={4} value={terminos} onChange={(e) => setTerminos(e.target.value)} />
        </div>
        <Campo etiqueta="Título del documento (opcional)" placeholder="Cotización" value={titulo} onChange={(e) => setTitulo(e.target.value)} />
        <div className="campo">
          <label htmlFor="cot-oportunidad">Oportunidad (opcional)</label>
          <select id="cot-oportunidad" value={oportunidadId} onChange={(e) => setOportunidadId(e.target.value)}>
            <option value="">Ninguna</option>
            {oportunidades.datos?.map((o) => <option key={o.id} value={o.id}>{nombreDe(o)}</option>)}
          </select>
        </div>
        <div className="casilla">
          <input id="cot-proyecto" type="checkbox" checked={crearProyecto} onChange={(e) => setCrearProyecto(e.target.checked)} />
          <label htmlFor="cot-proyecto">Al aceptarse, crear también un proyecto</label>
        </div>
        {existente.datos && <p className="ayuda">Total actual: {monto({ monto: existente.datos.vigente.totales.total, moneda: existente.datos.moneda })}. Se recalcula al guardar.</p>}
        <div className="acciones">
          <button type="submit" className="primario" disabled={guardando}>{guardando ? "Guardando…" : "Guardar borrador"}</button>
          <Enlace className="boton secundario" href={existente.datos ? `${base}/cotizaciones/${existente.datos.id}` : base}>Cancelar</Enlace>
        </div>
      </form>
    </>
  );
}
