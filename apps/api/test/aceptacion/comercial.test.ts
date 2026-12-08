import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { procesarOutbox } from "../../src/plataforma/eventos.js";
import { type Persona, URL_BASE, crearEmpresa, hayBase, nuevaApp, registrar } from "../apoyo/entorno.js";

const clp = (monto: string) => ({ monto, moneda: "CLP" });

/**
 * COM-01 · flujo comercial completo con datos sintéticos: catálogo → cotización con precios resueltos →
 * PDF → enlace público → aceptación sin cuenta → venta y proyecto idempotentes → cobros parciales → margen.
 */
describe.skipIf(!hayBase)("COM-01 · cotización a venta y cobro", () => {
  let ctx: Awaited<ReturnType<typeof nuevaApp>>;
  let su: pg.Pool;
  let p: Persona;
  let empresa: string, cliente: string, otroCliente: string, producto: string, servicio: string, impuesto: string, oportunidad: string, proyectoTipo: boolean;
  const pedir = (method: string, ruta: string, payload?: object, headers: Record<string, string> = {}) =>
    ctx.app.inject({ method: method as "GET", url: `/api/v1/empresas/${empresa}${ruta}`, headers: { cookie: p.cookie, ...headers }, ...(payload ? { payload } : {}) });
  const publico = (method: string, token: string, sufijo = "", payload?: object) =>
    ctx.app.inject({ method: method as "GET", url: `/api/v1/publico/cotizaciones/${token}${sufijo}`, ...(payload ? { payload } : {}) });
  const drenar = async () => { for (let i = 0; i < 20; i++) if ((await procesarOutbox(ctx.pool, 500, empresa)).procesados === 0) return; };
  const crearObj = async (tipo: string, atributos: object) => {
    const r = await pedir("POST", `/tipos/${tipo}/objetos`, { atributos });
    expect(r.statusCode, r.body).toBe(201);
    return r.json().objeto.id as string;
  };
  const nuevaCotizacion = async (cuerpo: object = {}) => {
    const r = await pedir("POST", "/cotizaciones", { clienteId: cliente, lineas: [{ productoId: producto, cantidad: "2" }], ...cuerpo });
    expect(r.statusCode, r.body).toBe(201);
    return r.json().cotizacion;
  };
  const emitir = async (id: string) => {
    const g = await pedir("GET", `/cotizaciones/${id}`);
    const r = await pedir("POST", `/cotizaciones/${id}/emitir`, undefined, { "if-match": g.headers.etag as string });
    expect(r.statusCode, r.body).toBe(200);
    return r.json().cotizacion;
  };
  const enlace = async (id: string) => {
    const r = await pedir("POST", `/cotizaciones/${id}/enlaces`);
    expect(r.statusCode, r.body).toBe(201);
    return r.json().enlace as { id: string; token: string; expiraEn: string };
  };

  beforeAll(async () => {
    ctx = await nuevaApp();
    su = new pg.Pool({ connectionString: URL_BASE, max: 1 });
    p = await registrar(ctx.app);
    empresa = await crearEmpresa(ctx.app, p);
    // Un tipo «productos» previo (como el del asistente) se completa sin perder lo que tenía.
    await pedir("POST", "/tipos", { clave: "productos", nombre: "Productos", campos: [{ clave: "nombre", nombre: "Nombre", tipo: "texto", obligatorio: true }, { clave: "precio", nombre: "Precio", tipo: "dinero" }] });
    await pedir("POST", "/tipos", {
      clave: "proyectos", nombre: "Proyectos",
      campos: [{ clave: "nombre", nombre: "Nombre", tipo: "texto", obligatorio: true }, { clave: "cliente", nombre: "Cliente", tipo: "referencia", destino: "productos" }],
    });
    proyectoTipo = true;
  });
  afterAll(async () => { await su.end(); await ctx.cerrar(); });

  it("COM.R01 / COM.R02 › preparar crea clientes y oportunidades y completa productos sin borrar nada", async () => {
    const r = await pedir("POST", "/comercial/preparar");
    expect(r.statusCode, r.body).toBe(200);
    const tipos = Object.fromEntries(r.json().tipos.map((t: { tipo: string }) => [t.tipo, t]));
    expect(tipos.clientes.accion).toBe("creado");
    expect(tipos.oportunidades.accion).toBe("creado");
    expect(tipos.productos).toMatchObject({ accion: "ampliado" });
    expect(tipos.productos.camposAgregados).toEqual(expect.arrayContaining(["costo", "unidad"]));
    // Repetirlo no cambia nada.
    const otra = (await pedir("POST", "/comercial/preparar")).json().tipos;
    expect(otra.every((t: { accion: string }) => t.accion === "sin_cambios")).toBe(true);
    // El pipeline parte con etapas editables; ganada/perdida configuradas como punto de partida.
    expect((await pedir("GET", "/comercial/config")).json().config).toMatchObject({ preparado: true, etapaGanada: "Ganada", etapaPerdida: "Perdida" });

    cliente = await crearObj("clientes", { nombre: "Cliente Sintético SpA", identificacion: "11.111.111-1", correo: "compras@ejemplo.test" });
    otroCliente = await crearObj("clientes", { nombre: "Otro Cliente Sintético" });
    producto = await crearObj("productos", { nombre: "Producto sintético", precio: clp("10000"), costo: clp("6000"), unidad: "unidad" });
    servicio = await crearObj("productos", { nombre: "Servicio sintético", precio: clp("25000") });
    oportunidad = await crearObj("oportunidades", { nombre: "Oportunidad sintética", cliente, etapa: "Cotizada", valor_esperado: clp("100000") });
    // Los clientes admiten campos libres: la empresa agrega uno sin código.
    const t = (await pedir("GET", "/tipos/clientes")).json().tipo;
    const v = await pedir("PUT", "/tipos/clientes", { campos: [...t.campos, { clave: "rubro", nombre: "Rubro", tipo: "texto" }] });
    expect(v.statusCode, v.body).toBe(200);
  });

  it("COM.R04 › no hay impuestos por omisión: los define la empresa (decisión pendiente)", async () => {
    expect((await pedir("GET", "/impuestos")).json().impuestos).toEqual([]);
    const r = await pedir("POST", "/impuestos", { nombre: "Impuesto sintético", tasa: "19" });
    expect(r.statusCode).toBe(201);
    impuesto = r.json().impuesto.id;
    expect((await pedir("POST", "/impuestos", { nombre: "Fuera de rango", tasa: "101" })).statusCode).toBe(400);
  });

  it("COM.R04 / CORE.R17 › precios resueltos por el motor (cliente > producto), líneas manuales, descuentos e impuestos", async () => {
    // Condición del cliente: el producto le sale a 9000.
    const regla = await pedir("POST", "/reglas-valor", { campo: "precio", nivel: "cliente", clienteId: cliente, productoId: producto, nombre: "Precio convenido", valor: clp("9000") });
    expect(regla.statusCode, regla.body).toBe(201);
    const cot = await nuevaCotizacion({
      oportunidadId: oportunidad,
      vigenciaHasta: "2099-12-31",
      terminos: "Pago a 30 días. Datos sintéticos.",
      plantilla: { titulo: "Propuesta comercial", colorAcento: "#225588" },
      lineas: [
        { productoId: producto, cantidad: "2", impuestoId: impuesto },
        { productoId: servicio, cantidad: "1", descuento: { tipo: "porcentaje", valor: "10" }, impuestoId: impuesto },
        { descripcion: "Traslado (línea manual)", cantidad: "1", precioManual: clp("5000") },
      ],
    });
    const [l1, l2, l3] = cot.vigente.contenido.lineas;
    expect(l1).toMatchObject({ precioUnitario: clp("9000"), origenPrecio: { nivel: "cliente" }, neto: "18000", descripcion: "Producto sintético", unidad: "unidad" });
    expect(l2).toMatchObject({ precioUnitario: clp("25000"), origenPrecio: { nivel: "producto" }, neto: "22500" });
    expect(l3).toMatchObject({ precioUnitario: clp("5000"), origenPrecio: { nivel: "manual" }, neto: "5000" });
    // Impuesto sobre 18000 + 22500 = 40500 → 7695.
    expect(cot.vigente.totales).toMatchObject({ moneda: "CLP", neto: "45500", total: "53195", impuestos: [{ base: "40500", monto: "7695", tasa: "19" }] });
    // Costo interno: solo el producto tiene costo, así que el margen no se estima completo.
    expect(cot.vigente.costos).toMatchObject({ costoEstimado: null, lineasSinCosto: 2 });
    expect(cot.numero).toBeGreaterThan(0);
    // La ficha maestra no cambia por cotizar con otro precio.
    expect((await pedir("GET", `/objetos/${producto}`)).json().objeto.atributos.precio).toEqual(clp("10000"));
  });

  it("COM.R04 › validaciones: precio en otra moneda, descuento mayor que la línea, producto sin precio, cliente que no es cliente", async () => {
    const base = { clienteId: cliente };
    expect((await pedir("POST", "/cotizaciones", { ...base, lineas: [{ descripcion: "x", cantidad: "1", precioManual: { monto: "1", moneda: "USD" } }] })).statusCode).toBe(422);
    expect((await pedir("POST", "/cotizaciones", { ...base, lineas: [{ descripcion: "x", cantidad: "1", precioManual: clp("10"), descuento: { tipo: "monto", valor: "11" } }] })).statusCode).toBe(422);
    const sinPrecio = await crearObj("productos", { nombre: "Sin precio" });
    const r = await pedir("POST", "/cotizaciones", { ...base, lineas: [{ productoId: sinPrecio, cantidad: "1" }] });
    expect(r.statusCode).toBe(422);
    expect(r.json().error.mensaje).toContain("precio manual");
    expect((await pedir("POST", "/cotizaciones", { clienteId: producto, lineas: [{ productoId: producto, cantidad: "1" }] })).statusCode).toBe(422);
  });

  it("COM.R06 / CORE.R19 › una versión emitida no cambia: ni al cambiar fichas, ni por la base, ni al editar (nace otra versión)", async () => {
    const cot = await nuevaCotizacion();
    const em = await emitir(cot.id);
    expect(em.vigente).toMatchObject({ numero: 1, estado: "emitida", huella: expect.stringMatching(/^[0-9a-f]{64}$/) });
    // Cambiar el precio del producto no reescribe la versión emitida.
    const prod = (await pedir("GET", `/objetos/${producto}`)).json().objeto;
    await pedir("PATCH", `/objetos/${producto}`, { atributos: { precio: clp("12000") } }, { "if-match": `"${prod.version}"` });
    const leida = (await pedir("GET", `/cotizaciones/${cot.id}`)).json().cotizacion;
    expect(leida.vigente.contenido.lineas[0].precioUnitario).toEqual(clp("9000"));
    expect(leida.vigente.huella).toBe(em.vigente.huella);
    // Ni siquiera una escritura directa en la base puede alterarla.
    await expect(su.query("UPDATE app.cotizacion_version SET totales = '{}'::jsonb WHERE cotizacion_id = $1 AND numero_version = 1", [cot.id])).rejects.toThrow(/no se puede modificar/);
    // Editar crea la versión 2 como borrador; la 1 sigue emitida hasta que se emita la 2.
    const g = await pedir("GET", `/cotizaciones/${cot.id}`);
    const e = await pedir("PUT", `/cotizaciones/${cot.id}`, { lineas: [{ productoId: producto, cantidad: "3" }] }, { "if-match": g.headers.etag as string });
    expect(e.statusCode, e.body).toBe(200);
    expect(e.json().cotizacion).toMatchObject({ estado: "emitida", versionVigente: 2, vigente: { estado: "borrador" } });
    const l = await enlace(cot.id);
    await emitir(cot.id);
    const fin = (await pedir("GET", `/cotizaciones/${cot.id}`)).json().cotizacion;
    expect(fin.versiones.map((v: { estado: string }) => v.estado)).toEqual(["reemplazada", "emitida"]);
    // El enlace de la versión 1 dejó de servir al emitirse la 2.
    expect((await publico("GET", l.token)).statusCode).toBe(404);
    // Una edición concurrente con versión vieja se rechaza.
    expect((await pedir("PUT", `/cotizaciones/${cot.id}`, { lineas: [{ productoId: producto, cantidad: "1" }] }, { "if-match": g.headers.etag as string })).statusCode).toBe(409);
  });

  it("PLAN-01 / PLAN.R05 / COM.R05 › FREE genera el PDF individual de una cotización", async () => {
    const cot = await nuevaCotizacion();
    const plan = await su.query("SELECT tipo FROM app.suscripcion WHERE tenant_id = $1 AND estado = 'vigente'", [empresa]);
    expect(plan.rows[0].tipo).toBe("free");
    const r = await pedir("GET", `/cotizaciones/${cot.id}/pdf`);
    expect(r.statusCode, r.body.slice(0, 200)).toBe(200);
    expect(r.headers["content-type"]).toBe("application/pdf");
    expect(r.rawPayload.subarray(0, 5).toString()).toBe("%PDF-");
    expect(r.rawPayload.length).toBeGreaterThan(5000);
  }, 60_000);

  it("SEC-04 / COM.R06 › el enlace público muestra solo esa versión, sin costos ni datos internos", async () => {
    const cot = await nuevaCotizacion({ lineas: [{ productoId: producto, cantidad: "2", impuestoId: impuesto }] });
    // Sin emitir no se puede compartir.
    expect((await pedir("POST", `/cotizaciones/${cot.id}/enlaces`)).statusCode).toBe(409);
    await emitir(cot.id);
    const l = await enlace(cot.id);
    expect(l.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const r = await publico("GET", l.token);
    expect(r.statusCode).toBe(200);
    expect(r.headers["cache-control"]).toContain("no-store");
    const c = r.json().cotizacion;
    expect(c).toMatchObject({ numero: cot.numero, version: 1, estado: "emitida", puedeResponder: true, cliente: { nombre: "Cliente Sintético SpA" } });
    const texto = r.body;
    for (const prohibido of ["costo", "6000", producto, cliente, empresa, "origenPrecio", "reglasAplicadas", "productoId", "compras@ejemplo.test", "11.111.111-1"]) {
      expect(texto).not.toContain(prohibido);
    }
    expect(r.json().aviso).toContain("no equivale a una firma electrónica certificada");
    // El PDF público también funciona.
    const pdf = await publico("GET", l.token, "/pdf");
    expect(pdf.statusCode).toBe(200);
    expect(pdf.rawPayload.subarray(0, 5).toString()).toBe("%PDF-");
    // El token no se guarda: solo su hash.
    const guardado = await su.query("SELECT token_hash FROM app.enlace_cotizacion WHERE id = $1", [l.id]);
    expect(guardado.rows[0].token_hash.toString("base64url")).not.toBe(l.token);
  }, 60_000);

  it("SEC-04 › enlaces inválidos, revocados o vencidos responden igual que uno inexistente", async () => {
    const cot = await nuevaCotizacion();
    await emitir(cot.id);
    const a = await enlace(cot.id);
    const b = await enlace(cot.id);
    const inexistente = await publico("GET", "A".repeat(43));
    expect(inexistente.statusCode).toBe(404);
    expect((await publico("GET", "corto")).statusCode).toBe(404);
    expect((await publico("GET", `${a.token.slice(0, 42)}x`)).json()).toEqual(inexistente.json());
    const rev = await pedir("POST", `/cotizaciones/${cot.id}/enlaces/${a.id}/revocar`);
    expect(rev.statusCode).toBe(200);
    expect((await publico("GET", a.token)).json()).toEqual(inexistente.json());
    expect((await publico("GET", b.token)).statusCode).toBe(200);
    await su.query("UPDATE app.enlace_cotizacion SET expira_en = now() - interval '1 second' WHERE id = $1", [b.id]);
    expect((await publico("GET", b.token)).json()).toEqual(inexistente.json());
    expect((await publico("POST", b.token, "/respuesta", { decision: "aceptada", nombre: "x", huella: "a".repeat(64) })).statusCode).toBe(404);
  });

  it("SEC-04 › el enlace vence con la vigencia de la cotización o al plazo máximo, lo que ocurra antes", async () => {
    const corta = await nuevaCotizacion({ vigenciaHasta: new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10) });
    await emitir(corta.id);
    const l1 = await enlace(corta.id);
    expect(new Date(l1.expiraEn).getTime() - Date.now()).toBeLessThan(5 * 86_400_000);
    const larga = await nuevaCotizacion({ vigenciaHasta: "2099-12-31" });
    await emitir(larga.id);
    const l2 = await enlace(larga.id);
    expect(new Date(l2.expiraEn).getTime() - Date.now()).toBeLessThanOrEqual(30 * 86_400_000 + 60_000);
  });

  it("COM.R06 / COM.R07 / CORE-06 › aceptación sin cuenta, una sola vez, y venta + proyecto idempotentes", async () => {
    const cot = await nuevaCotizacion({
      oportunidadId: oportunidad, crearProyecto: proyectoTipo,
      lineas: [{ productoId: producto, cantidad: "2", impuestoId: impuesto }],
    });
    await emitir(cot.id);
    const l = await enlace(cot.id);
    const vista = (await publico("GET", l.token)).json().cotizacion;
    // Si la persona responde a una versión que ya no es la que se ve, no cuenta.
    expect((await publico("POST", l.token, "/respuesta", { decision: "aceptada", nombre: "Comprador Sintético", huella: "b".repeat(64) })).statusCode).toBe(409);
    const ok = await ctx.app.inject({
      method: "POST", url: `/api/v1/publico/cotizaciones/${l.token}/respuesta`, headers: { "user-agent": "navegador-sintetico" },
      payload: { decision: "aceptada", nombre: "Comprador Sintético", comentario: "Conforme", huella: vista.huella },
    });
    expect(ok.statusCode, ok.body).toBe(201);
    // No hay doble aprobación ni rechazo posterior.
    expect((await publico("POST", l.token, "/respuesta", { decision: "aceptada", nombre: "Otra vez", huella: vista.huella })).json().error.codigo).toBe("ya_respondida");
    expect((await publico("POST", l.token, "/respuesta", { decision: "rechazada", nombre: "Arrepentido", huella: vista.huella })).statusCode).toBe(409);
    expect((await pedir("POST", `/cotizaciones/${cot.id}/respuesta`, { decision: "aceptada", nombre: "Interno" })).statusCode).toBe(409);
    // Evidencias mínimas: versión, huella, fecha, canal, nombre declarado, IP y navegador.
    const ev = (await su.query("SELECT * FROM app.respuesta_cotizacion WHERE cotizacion_id = $1", [cot.id])).rows;
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ decision: "aceptada", canal: "enlace", nombre_declarado: "Comprador Sintético", huella_version: vista.huella, agente: "navegador-sintetico" });
    expect(ev[0].ip).toBeTruthy();
    // La vista pública ahora muestra la respuesta y ya no ofrece responder.
    expect((await publico("GET", l.token)).json().cotizacion).toMatchObject({ estado: "aceptada", puedeResponder: false, respuesta: { decision: "aceptada" } });
    // Una versión aceptada tampoco se puede editar.
    const g = await pedir("GET", `/cotizaciones/${cot.id}`);
    expect((await pedir("PUT", `/cotizaciones/${cot.id}`, { lineas: [{ productoId: producto, cantidad: "1" }] }, { "if-match": g.headers.etag as string })).statusCode).toBe(409);

    await drenar();
    // Reentregar el mismo evento (reintento) no crea una segunda venta.
    await su.query("UPDATE app.outbox SET publicado_en = NULL, intentos = 0 WHERE tenant_id = $1 AND tipo = 'cotizacion.aceptada' AND agregado_id = $2", [empresa, cot.id]);
    await su.query("DELETE FROM app.consumo_evento WHERE consumidor = 'comercial.venta_desde_cotizacion' AND tenant_id = $1", [empresa]);
    await drenar();
    const ventas = (await pedir("GET", `/ventas?clienteId=${cliente}`)).json().ventas.filter((v: { cotizacionId: string }) => v.cotizacionId === cot.id);
    expect(ventas).toHaveLength(1);
    const venta = ventas[0];
    expect(venta).toMatchObject({ origen: "cotizacion", estadoPago: "pendiente", total: clp("21420"), neto: clp("18000"), impuestos: clp("3420"), costoEstimado: clp("12000") });
    expect(venta.facturaSolicitadaEn).toBeTruthy();
    expect(venta.proyectoId).toBeTruthy();
    // La solicitud de factura es un evento interno sin efecto tributario (no hay DTE).
    const f = await su.query("SELECT payload FROM app.outbox WHERE tenant_id = $1 AND tipo = 'factura.solicitada' AND agregado_id = $2", [empresa, venta.id]);
    expect(f.rows).toHaveLength(1);
    expect(f.rows[0].payload.efectoTributario).toBe(false);
    // La oportunidad pasó a «Ganada».
    expect((await pedir("GET", `/objetos/${oportunidad}`)).json().objeto.atributos.etapa).toBe("Ganada");
    expect((await pedir("GET", `/cotizaciones/${cot.id}`)).json().cotizacion.venta.id).toBe(venta.id);
  });

  it("COM.R08 › cobros parciales, saldo, nunca más que el total, idempotentes y anulables", async () => {
    const v = await pedir("POST", "/ventas", { clienteId: otroCliente, descripcion: "Venta manual sintética", neto: clp("1000"), impuestoId: impuesto, fecha: "2026-12-01", vencimiento: "2026-12-02", costoEstimado: clp("400") });
    expect(v.statusCode, v.body).toBe(201);
    const venta = v.json().venta;
    expect(venta).toMatchObject({ total: clp("1190"), saldo: clp("1190"), estadoPago: "pendiente", vencida: true });
    const cobrar = (monto: string, clave?: string) =>
      pedir("POST", `/ventas/${venta.id}/cobros`, { monto: clp(monto), fecha: "2026-12-03", medio: "Transferencia" }, clave ? { "idempotency-key": clave } : {});
    // Venta ≠ pago: registrar la venta no registra ningún cobro.
    expect((await pedir("GET", `/ventas/${venta.id}`)).json().venta.cobros).toEqual([]);
    const c1 = await cobrar("500", "cobro-sintetico-0001");
    expect(c1.statusCode).toBe(201);
    expect(c1.json().venta).toMatchObject({ cobrado: clp("500"), saldo: clp("690"), estadoPago: "parcial" });
    // El reintento con la misma clave no cobra dos veces.
    const rep = await cobrar("500", "cobro-sintetico-0001");
    expect(rep.json()).toEqual(c1.json());
    expect((await pedir("GET", `/ventas/${venta.id}`)).json().venta.cobros).toHaveLength(1);
    const exceso = await cobrar("691");
    expect(exceso.statusCode).toBe(422);
    expect(exceso.json().error.codigo).toBe("excede_saldo");
    expect((await pedir("POST", `/ventas/${venta.id}/cobros`, { monto: { monto: "1", moneda: "USD" }, fecha: "2026-12-03", medio: "x" })).statusCode).toBe(422);
    const c2 = await cobrar("690");
    expect(c2.json().venta).toMatchObject({ saldo: clp("0"), estadoPago: "pagada", vencida: false });
    // Anular un cobro deja rastro y devuelve el saldo.
    const an = await pedir("POST", `/ventas/${venta.id}/cobros/${c2.json().cobro.id}/anular`, { motivo: "Transferencia rechazada (sintético)" });
    expect(an.json().venta).toMatchObject({ saldo: clp("690"), estadoPago: "parcial" });
    const det = (await pedir("GET", `/ventas/${venta.id}`)).json().venta;
    expect(det.cobros).toHaveLength(2);
    expect(det.cobros[1].motivoAnulacion).toContain("rechazada");
    expect(det.margen.estimado).toEqual(clp("600"));
    // Con cobros vigentes la venta no se anula.
    const g = await pedir("GET", `/ventas/${venta.id}`);
    expect((await pedir("POST", `/ventas/${venta.id}/anular`, { motivo: "x" }, { "if-match": g.headers.etag as string })).json().error.codigo).toBe("venta_con_cobros");
  });

  it("COM.R09 › margen real con costos reales del proyecto e indicadores por cliente, producto, período y estado", async () => {
    const venta = (await pedir("GET", `/ventas?clienteId=${cliente}`)).json().ventas.find((v: { proyectoId: string | null }) => v.proyectoId);
    const rec = await pedir("POST", "/recursos", { nombre: "Técnico sintético", clase: "persona", unidad: "hora", costoUnitario: clp("10000") });
    await pedir("POST", `/recursos/${rec.json().recurso.id}/usos`, { objetoId: venta.proyectoId, tipo: "real", cantidad: "1.5", fechaNegocio: "2026-12-05" });
    const det = (await pedir("GET", `/ventas/${venta.id}`)).json().venta;
    expect(det.margen).toMatchObject({ estimado: clp("6000"), real: clp("3000"), costoReal: clp("15000") });

    const ind = await pedir("GET", "/comercial/indicadores");
    expect(ind.statusCode, ind.body).toBe(200);
    const i = ind.json();
    expect(i.monedaReporte).toBe("CLP");
    expect(i.totales.ventas).toBe(2);
    expect(i.totales.neto).toBe("19000");
    expect(i.porCliente.map((x: { nombre: string }) => x.nombre)).toEqual(["Cliente Sintético SpA", "Otro Cliente Sintético"]);
    expect(i.porProducto.find((x: { nombre: string }) => x.nombre === "Producto sintético")).toMatchObject({ neto: "18000", costoEstimado: "12000", margenEstimado: "6000" });
    expect(i.porEstadoPago.map((x: { clave: string }) => x.clave).sort()).toEqual(["parcial", "pendiente"]);
    expect(i.porPeriodo.length).toBeGreaterThanOrEqual(1);
    expect(i.cotizaciones.aceptadas).toBe(1);
    // Sin tipo de cambio registrado, no se inventa una conversión.
    expect((await pedir("GET", "/comercial/indicadores?monedaReporte=USD")).json().error.codigo).toBe("sin_tipo_cambio");
  });

  it("COM.R03 › pipeline configurable con métricas de conversión", async () => {
    await crearObj("oportunidades", { nombre: "Perdida sintética", etapa: "Perdida", valor_esperado: clp("50000") });
    await crearObj("oportunidades", { nombre: "Abierta sintética", etapa: "Prospecto" });
    const i = (await pedir("GET", "/comercial/indicadores")).json();
    expect(i.pipeline.etapas.map((e: { etapa: string }) => e.etapa)).toEqual(["Prospecto", "Calificada", "Cotizada", "Ganada", "Perdida"]);
    expect(i.pipeline.etapas.find((e: { etapa: string }) => e.etapa === "Ganada")).toMatchObject({ oportunidades: 1, valorEsperado: [clp("100000")] });
    expect(i.pipeline.tasaConversion).toBe("50");
    // La etapa ganada se configura, y solo con etapas que existen.
    const g = await pedir("GET", "/comercial/config");
    expect((await pedir("PUT", "/comercial/config", { etapaGanada: "No existe", etapaPerdida: null }, { "if-match": g.headers.etag as string })).statusCode).toBe(422);
    const ok = await pedir("PUT", "/comercial/config", { etapaGanada: "Ganada", etapaPerdida: null }, { "if-match": g.headers.etag as string });
    expect(ok.statusCode).toBe(200);
    expect((await pedir("GET", "/comercial/indicadores")).json().pipeline.tasaConversion).toBeNull();
  });

  it("COM.R01 › el cliente muestra su relación comercial: cotizaciones, ventas, cobrado y saldo", async () => {
    const r = (await pedir("GET", `/clientes/${otroCliente}/comercial`)).json();
    expect(r.ventas).toHaveLength(1);
    expect(r.resumen).toMatchObject({ vendido: [clp("1190")], cobrado: [clp("500")], saldo: [clp("690")] });
    const c = (await pedir("GET", `/clientes/${cliente}/comercial`)).json();
    expect(c.cotizaciones.length).toBeGreaterThan(3);
    expect(c.resumen.cambiosEnFicha).toBeGreaterThanOrEqual(1);
    expect((await pedir("GET", `/clientes/${producto}/comercial`)).statusCode).toBe(404);
  });

  it("COM.R06 › rechazo por enlace y anulación: no se generan ventas", async () => {
    const cot = await nuevaCotizacion();
    await emitir(cot.id);
    const l = await enlace(cot.id);
    const h = (await publico("GET", l.token)).json().cotizacion.huella;
    expect((await publico("POST", l.token, "/respuesta", { decision: "rechazada", nombre: "Comprador", comentario: "Muy caro", huella: h })).statusCode).toBe(201);
    await drenar();
    expect((await pedir("GET", `/cotizaciones/${cot.id}`)).json().cotizacion).toMatchObject({ estado: "rechazada", venta: null });
    // Tras un rechazo se puede preparar una versión nueva.
    const g = await pedir("GET", `/cotizaciones/${cot.id}`);
    const n = await pedir("PUT", `/cotizaciones/${cot.id}`, { lineas: [{ productoId: producto, cantidad: "1" }] }, { "if-match": g.headers.etag as string });
    expect(n.json().cotizacion).toMatchObject({ estado: "borrador", versionVigente: 2 });
    const g2 = await pedir("GET", `/cotizaciones/${cot.id}`);
    expect((await pedir("POST", `/cotizaciones/${cot.id}/anular`, undefined, { "if-match": g2.headers.etag as string })).json().cotizacion.estado).toBe("anulada");
  });
});

describe.skipIf(!hayBase)("SEC-04 · límite de peticiones del enlace público", () => {
  it("SEC.R08 › los endpoints públicos tienen límite por IP", async () => {
    const ctx = await nuevaApp({ LIMITE_PUBLICO_POR_MINUTO: "3" });
    try {
      const codigos = [];
      for (let i = 0; i < 4; i++) codigos.push((await ctx.app.inject({ method: "GET", url: `/api/v1/publico/cotizaciones/${"B".repeat(43)}` })).statusCode);
      expect(codigos).toEqual([404, 404, 404, 429]);
    } finally {
      await ctx.cerrar();
    }
  });
});

describe.skipIf(!hayBase)("SEC-01 · cotizaciones entre empresas", () => {
  it("SEC-01 › una empresa no cotiza con clientes o productos de otra", async () => {
    const ctx = await nuevaApp();
    try {
      const a = await registrar(ctx.app, "a");
      const b = await registrar(ctx.app, "b");
      const ea = await crearEmpresa(ctx.app, a);
      const eb = await crearEmpresa(ctx.app, b);
      const req = (p: Persona, e: string, method: string, ruta: string, payload?: object) =>
        ctx.app.inject({ method: method as "GET", url: `/api/v1/empresas/${e}${ruta}`, headers: { cookie: p.cookie }, ...(payload ? { payload } : {}) });
      await req(a, ea, "POST", "/comercial/preparar");
      await req(b, eb, "POST", "/comercial/preparar");
      const cliB = (await req(b, eb, "POST", "/tipos/clientes/objetos", { atributos: { nombre: "Cliente de B" } })).json().objeto.id;
      const r = await req(a, ea, "POST", "/cotizaciones", { clienteId: cliB, lineas: [{ descripcion: "x", cantidad: "1", precioManual: clp("1") }] });
      expect(r.statusCode).toBe(422);
      expect((await req(a, ea, "GET", `/clientes/${cliB}/comercial`)).statusCode).toBe(404);
    } finally {
      await ctx.cerrar();
    }
  });
});
