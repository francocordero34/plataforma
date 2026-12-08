import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Persona, URL_BASE, crearEmpresa, hayBase, nuevaApp, registrar } from "../apoyo/entorno.js";

const clp = (monto: string) => ({ monto, moneda: "CLP" });

/**
 * COM-02 · orden de compra a proveedor, con datos sintéticos: proveedor del catálogo → orden con líneas
 * y totales → emitir (contenido fijo) → PDF → enlace para el proveedor sin cuenta → confirmación →
 * recepción que crea una sola cuenta por pagar → pago parcial en finanzas.
 */
describe.skipIf(!hayBase)("COM-02 · orden de compra a cuenta por pagar", () => {
  let ctx: Awaited<ReturnType<typeof nuevaApp>>;
  let su: pg.Pool;
  let p: Persona;
  let empresa: string, proveedor: string, producto: string, impuesto: string, categoria: string, cliente: string;
  const pedir = (method: string, ruta: string, payload?: object, headers: Record<string, string> = {}) =>
    ctx.app.inject({ method: method as "GET", url: `/api/v1/empresas/${empresa}${ruta}`, headers: { cookie: p.cookie, ...headers }, ...(payload ? { payload } : {}) });
  const publico = (method: string, token: string, sufijo = "", payload?: object) =>
    ctx.app.inject({ method: method as "GET", url: `/api/v1/publico/ordenes-compra/${token}${sufijo}`, ...(payload ? { payload } : {}) });
  const crearObj = async (tipo: string, atributos: object) => {
    const r = await pedir("POST", `/tipos/${tipo}/objetos`, { atributos });
    expect(r.statusCode, r.body).toBe(201);
    return r.json().objeto.id as string;
  };
  const etag = async (id: string) => (await pedir("GET", `/ordenes-compra/${id}`)).headers.etag as string;
  const nuevaOrden = async (cuerpo: object = {}) => {
    const r = await pedir("POST", "/ordenes-compra", { proveedorId: proveedor, lineas: [{ productoId: producto, cantidad: "3" }], ...cuerpo });
    expect(r.statusCode, r.body).toBe(201);
    return r.json().ordenCompra;
  };
  const emitir = async (id: string) => {
    const r = await pedir("POST", `/ordenes-compra/${id}/emitir`, undefined, { "if-match": await etag(id) });
    expect(r.statusCode, r.body).toBe(200);
    return r.json().ordenCompra;
  };
  const enlace = async (id: string) => {
    const r = await pedir("POST", `/ordenes-compra/${id}/enlaces`);
    expect(r.statusCode, r.body).toBe(201);
    return r.json().enlace as { id: string; token: string; ruta: string };
  };

  beforeAll(async () => {
    ctx = await nuevaApp();
    su = new pg.Pool({ connectionString: URL_BASE, max: 1 });
    p = await registrar(ctx.app);
    empresa = await crearEmpresa(ctx.app, p, "Compradora Sintética SpA");
    await pedir("POST", "/comercial/preparar");
    producto = await crearObj("productos", { nombre: "Insumo sintético", precio: clp("9000"), costo: clp("5000"), unidad: "caja" });
    cliente = await crearObj("clientes", { nombre: "Cliente sintético" });
    impuesto = (await pedir("POST", "/impuestos", { nombre: "Impuesto sintético", tasa: "19" })).json().impuesto.id;
    categoria = (await pedir("POST", "/finanzas/categorias", { tipo: "gasto", nombre: "Compras sintéticas" })).json().categoria.id;
  });
  afterAll(async () => { await su.end(); await ctx.cerrar(); });

  it("COM.R11 › preparar crea el espacio Proveedores con sus datos, sin borrar nada, y es repetible", async () => {
    expect((await pedir("GET", "/compras/config")).json().config.preparado).toBe(false);
    // Un tipo «proveedores» previo se completa sin perder sus campos propios.
    await pedir("POST", "/tipos", { clave: "proveedores", nombre: "Mis proveedores", campos: [{ clave: "nombre", nombre: "Nombre", tipo: "texto", obligatorio: true }, { clave: "rubro", nombre: "Rubro", tipo: "texto" }] });
    const r = await pedir("POST", "/compras/preparar");
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json().tipos[0]).toMatchObject({ tipo: "proveedores", accion: "ampliado" });
    expect(r.json().tipos[0].camposAgregados).toEqual(expect.arrayContaining(["identificacion", "giro", "direccion", "correo", "condicion_pago"]));
    expect((await pedir("POST", "/compras/preparar")).json().tipos[0].accion).toBe("sin_cambios");
    expect((await pedir("GET", "/compras/config")).json().config.preparado).toBe(true);
    const campos = (await pedir("GET", "/tipos/proveedores")).json().tipo.campos.map((x: { clave: string }) => x.clave);
    expect(campos).toContain("rubro");
    proveedor = await crearObj("proveedores", {
      nombre: "Proveedor Sintético Ltda.", identificacion: "76.000.000-0", giro: "Venta de insumos", direccion: "Calle Ficticia 123",
      contacto: "Persona Ficticia", correo: "ventas@ejemplo.test", condicion_pago: "30 días", rubro: "Insumos",
    });
    // La clave «compras» queda reservada para la pantalla.
    expect((await pedir("POST", "/tipos", { clave: "compras", nombre: "x", campos: [{ clave: "nombre", nombre: "N", tipo: "texto" }] })).statusCode).toBe(400);
  });

  it("COM.R11 › la orden toma los datos del proveedor y calcula totales deterministas (costo de la ficha o precio escrito)", async () => {
    const o = await nuevaOrden({
      fechaEntrega: "2099-01-15", lugarEntrega: "Bodega sintética", referencia: "Cotización del proveedor N.º 55", notas: "Datos sintéticos.",
      lineas: [
        { productoId: producto, cantidad: "3", impuestoId: impuesto },
        { productoId: producto, cantidad: "2", precio: clp("4500"), descuento: { tipo: "porcentaje", valor: "10" }, impuestoId: impuesto },
        { descripcion: "Flete (línea manual)", cantidad: "1", precio: clp("7000") },
      ],
    });
    expect(o).toMatchObject({ estado: "borrador", moneda: "CLP", huella: null });
    expect(o.contenido.proveedor).toMatchObject({ id: proveedor, nombre: "Proveedor Sintético Ltda.", identificacion: "76.000.000-0", giro: "Venta de insumos", direccion: "Calle Ficticia 123", correo: "ventas@ejemplo.test" });
    // Las condiciones de pago parten de la ficha del proveedor.
    expect(o.contenido.condicionesPago).toBe("30 días");
    const [l1, l2, l3] = o.contenido.lineas;
    expect(l1).toMatchObject({ precioUnitario: clp("5000"), origenPrecio: "costo_producto", neto: "15000", unidad: "caja", descripcion: "Insumo sintético" });
    expect(l2).toMatchObject({ precioUnitario: clp("4500"), origenPrecio: "manual", neto: "8100" });
    expect(l3).toMatchObject({ neto: "7000", impuesto: null });
    // Impuesto sobre 15000 + 8100 = 23100 → 4389.
    expect(o.totales).toMatchObject({ neto: "30100", total: "34489", impuestos: [{ base: "23100", monto: "4389" }] });
    expect(o.contenido.entrega).toEqual({ fecha: "2099-01-15", lugar: "Bodega sintética" });

    // Editar un borrador recalcula; la ficha del producto no cambia.
    const e = await pedir("PUT", `/ordenes-compra/${o.id}`, { lineas: [{ productoId: producto, cantidad: "4" }] }, { "if-match": `"${o.version}"` });
    expect(e.statusCode, e.body).toBe(200);
    expect(e.json().ordenCompra.totales).toMatchObject({ neto: "20000", total: "20000" });
    expect(e.json().ordenCompra.contenido.condicionesPago).toBe("30 días");
    expect((await pedir("PUT", `/ordenes-compra/${o.id}`, { lineas: [{ productoId: producto, cantidad: "1" }] }, { "if-match": `"${o.version}"` })).statusCode).toBe(409);
    expect((await pedir("GET", `/objetos/${producto}`)).json().objeto.atributos.costo).toEqual(clp("5000"));
  });

  it("COM.R11 › validaciones: proveedor que no es proveedor, producto sin costo, moneda distinta, entrega pasada", async () => {
    const sinCosto = await crearObj("productos", { nombre: "Sin costo" });
    const casos: [object, number][] = [
      [{ proveedorId: cliente, lineas: [{ descripcion: "x", cantidad: "1", precio: clp("1") }] }, 422],
      [{ proveedorId: proveedor, lineas: [{ productoId: sinCosto, cantidad: "1" }] }, 422],
      [{ proveedorId: proveedor, lineas: [{ descripcion: "x", cantidad: "1", precio: { monto: "1", moneda: "USD" } }] }, 422],
      [{ proveedorId: proveedor, lineas: [{ descripcion: "x", cantidad: "1" }] }, 422],
      [{ proveedorId: proveedor, fechaEntrega: "2000-01-01", lineas: [{ descripcion: "x", cantidad: "1", precio: clp("1") }] }, 422],
      [{ proveedorId: proveedor, lineas: [] }, 400],
    ];
    for (const [cuerpo, estado] of casos) expect((await pedir("POST", "/ordenes-compra", cuerpo)).statusCode).toBe(estado);
  });

  it("COM.R11 › emitida no cambia (ni por la API ni en la base), tiene huella y su PDF sale sin datos internos", async () => {
    const o = await nuevaOrden();
    const em = await emitir(o.id);
    expect(em.estado).toBe("emitida");
    expect(em.huella).toMatch(/^[0-9a-f]{64}$/);
    const put = await pedir("PUT", `/ordenes-compra/${o.id}`, { lineas: [{ productoId: producto, cantidad: "9" }] }, { "if-match": await etag(o.id) });
    expect(put.statusCode).toBe(409);
    expect(put.json().error.codigo).toBe("orden_emitida");
    await expect(su.query("UPDATE app.orden_compra SET totales = '{}'::jsonb WHERE id = $1", [o.id])).rejects.toThrow(/no se puede modificar/);
    await expect(su.query("UPDATE app.orden_compra SET estado = 'borrador' WHERE id = $1", [o.id])).rejects.toThrow(/Transición/);
    expect((await pedir("POST", `/ordenes-compra/${o.id}/emitir`, undefined, { "if-match": await etag(o.id) })).statusCode).toBe(409);

    const pdf = await pedir("GET", `/ordenes-compra/${o.id}/pdf`);
    expect(pdf.statusCode, pdf.body.slice(0, 300)).toBe(200);
    expect(pdf.headers["content-type"]).toBe("application/pdf");
    expect(pdf.rawPayload.subarray(0, 5).toString()).toBe("%PDF-");
  });

  it("COM.R11 / SEC.R13 › el proveedor confirma sin cuenta por un enlace exclusivo, una sola vez", async () => {
    const borrador = await nuevaOrden();
    expect((await pedir("POST", `/ordenes-compra/${borrador.id}/enlaces`)).statusCode).toBe(409);
    const o = await emitir((await nuevaOrden({ lineas: [{ productoId: producto, cantidad: "2", impuestoId: impuesto }] })).id);
    const e = await enlace(o.id);
    expect(e.ruta).toBe(`/oc/${e.token}`);
    // En la base solo queda el hash del token.
    const guardado = await su.query("SELECT token_hash FROM app.enlace_orden_compra WHERE id = $1", [e.id]);
    expect(Buffer.from(guardado.rows[0].token_hash).toString("utf8")).not.toContain(e.token);

    const ver = await publico("GET", e.token);
    expect(ver.statusCode).toBe(200);
    expect(ver.headers["cache-control"]).toContain("no-store");
    const doc = ver.json().ordenCompra;
    expect(doc).toMatchObject({ empresa: "Compradora Sintética SpA", numero: o.numero, puedeResponder: true, proveedor: { nombre: "Proveedor Sintético Ltda." } });
    // Sin identificadores internos.
    expect(ver.body).not.toContain(proveedor);
    expect(ver.body).not.toContain(producto);
    expect(ver.body).not.toContain(o.id);
    expect((await publico("GET", e.token, "/pdf")).statusCode).toBe(200);

    // Una huella distinta (el proveedor vio otra cosa) no se registra.
    expect((await publico("POST", e.token, "/respuesta", { decision: "confirmada", nombre: "Ventas Proveedor", huella: "0".repeat(64) })).statusCode).toBe(409);
    const ok = await publico("POST", e.token, "/respuesta", { decision: "confirmada", nombre: "Ventas Proveedor", comentario: "Despachamos el lunes.", huella: doc.huella });
    expect(ok.statusCode, ok.body).toBe(201);
    expect((await publico("POST", e.token, "/respuesta", { decision: "rechazada", nombre: "Otra persona", huella: doc.huella })).statusCode).toBe(409);
    expect((await pedir("POST", `/ordenes-compra/${o.id}/respuesta`, { decision: "rechazada", nombre: "x" })).statusCode).toBe(409);

    const det = (await pedir("GET", `/ordenes-compra/${o.id}`)).json().ordenCompra;
    expect(det.estado).toBe("confirmada");
    expect(det.respuesta).toMatchObject({ decision: "confirmada", canal: "enlace", nombre: "Ventas Proveedor", comentario: "Despachamos el lunes." });
    const ev = await su.query("SELECT ip, huella FROM app.respuesta_orden_compra WHERE orden_compra_id = $1", [o.id]);
    expect(ev.rows[0]).toMatchObject({ huella: o.huella });
    expect(ev.rows[0].ip).toBeTruthy();
    expect((await publico("GET", e.token)).json().ordenCompra).toMatchObject({ puedeResponder: false, respuesta: { decision: "confirmada" } });

    // Revocado, inválido o inexistente responden igual.
    const otra = await emitir((await nuevaOrden()).id);
    const e2 = await enlace(otra.id);
    expect((await pedir("POST", `/ordenes-compra/${otra.id}/enlaces/${e2.id}/revocar`)).statusCode).toBe(200);
    const revocado = await publico("GET", e2.token);
    const inventado = await publico("GET", "A".repeat(43));
    const malformado = await publico("GET", "corto");
    expect([revocado.statusCode, inventado.statusCode, malformado.statusCode]).toEqual([404, 404, 404]);
    expect(revocado.json()).toEqual(inventado.json());
    // Anular revoca los enlaces vigentes.
    const tercera = await emitir((await nuevaOrden()).id);
    const e3 = await enlace(tercera.id);
    expect((await pedir("POST", `/ordenes-compra/${tercera.id}/anular`, { motivo: "Prueba" }, { "if-match": await etag(tercera.id) })).statusCode).toBe(200);
    expect((await publico("GET", e3.token)).statusCode).toBe(404);
  });

  it("COM.R11 / FIN.R01 › recibir crea una sola cuenta por pagar con los montos de la orden; se paga en finanzas", async () => {
    const borrador = await nuevaOrden();
    expect((await pedir("POST", `/ordenes-compra/${borrador.id}/recibir`, { fecha: "2026-12-08", categoriaId: categoria }, { "if-match": await etag(borrador.id) })).statusCode).toBe(409);

    const o = await emitir((await nuevaOrden({ lineas: [{ productoId: producto, cantidad: "2", impuestoId: impuesto }, { descripcion: "Flete", cantidad: "1", precio: clp("3000") }] })).id);
    // Neto 10000 + 3000; impuesto 19 % de 10000 = 1900; total 14900.
    expect(o.totales).toMatchObject({ neto: "13000", total: "14900" });
    // La categoría debe ser de gasto.
    const ingreso = (await pedir("POST", "/finanzas/categorias", { tipo: "ingreso", nombre: "Ingreso sintético" })).json().categoria.id;
    expect((await pedir("POST", `/ordenes-compra/${o.id}/recibir`, { fecha: "2026-12-08", categoriaId: ingreso }, { "if-match": await etag(o.id) })).statusCode).toBe(422);

    const v = await etag(o.id);
    const r = await pedir("POST", `/ordenes-compra/${o.id}/recibir`, { fecha: "2026-12-08", vencimiento: "2027-01-07", categoriaId: categoria, referencia: "Factura proveedor 991" }, { "if-match": v });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json().ordenCompra).toMatchObject({ estado: "recibida", recibidaEn: "2026-12-08" });
    const cxp = r.json().cuentaPorPagar;
    expect(cxp).toMatchObject({
      proveedor: "Proveedor Sintético Ltda.", proveedorId: proveedor, neto: clp("13000"), impuestos: clp("1900"), total: clp("14900"),
      saldo: clp("14900"), estadoPago: "pendiente", fecha: "2026-12-08", vencimiento: "2027-01-07", referencia: "Factura proveedor 991",
      ordenCompra: { id: o.id, numero: o.numero }, categoria: { id: categoria },
    });
    expect(cxp.descripcion).toContain(`Orden de compra N.º ${o.numero}`);

    // Repetir (doble clic o reintento) no crea otra cuenta por pagar.
    expect((await pedir("POST", `/ordenes-compra/${o.id}/recibir`, { fecha: "2026-12-08", categoriaId: categoria }, { "if-match": v })).statusCode).toBe(409);
    expect((await pedir("POST", `/ordenes-compra/${o.id}/recibir`, { fecha: "2026-12-08", categoriaId: categoria }, { "if-match": await etag(o.id) })).statusCode).toBe(409);
    const n = await su.query("SELECT count(*)::int AS n FROM app.cuenta_por_pagar WHERE orden_compra_id = $1", [o.id]);
    expect(n.rows[0].n).toBe(1);
    // Una orden recibida no se anula.
    expect((await pedir("POST", `/ordenes-compra/${o.id}/anular`, undefined, { "if-match": await etag(o.id) })).statusCode).toBe(409);

    // La cuenta por pagar se paga como cualquier otra: gasto ≠ pago.
    const pago = await pedir("POST", `/finanzas/cuentas-por-pagar/${cxp.id}/pagos`, { monto: clp("4900"), fecha: "2026-12-09", medio: "Transferencia" });
    expect(pago.statusCode, pago.body).toBe(201);
    expect(pago.json().cuentaPorPagar).toMatchObject({ estadoPago: "parcial", saldo: clp("10000") });
    const det = (await pedir("GET", `/ordenes-compra/${o.id}`)).json().ordenCompra;
    expect(det.cuentaPorPagar).toMatchObject({ id: cxp.id });
    const lista = (await pedir("GET", "/ordenes-compra?estado=recibida")).json().ordenes;
    expect(lista.find((x: { id: string }) => x.id === o.id)).toMatchObject({ cuentaPorPagarId: cxp.id, total: clp("14900") });
    // El registro manual de cuentas por pagar sigue igual y sin orden asociada.
    const manual = await pedir("POST", "/finanzas/cuentas-por-pagar", { proveedor: "Arriendo sintético", descripcion: "Mes", categoriaId: categoria, neto: clp("1000"), fecha: "2026-12-01" });
    expect(manual.statusCode, manual.body).toBe(201);
    expect(manual.json().cuentaPorPagar.ordenCompra).toBeNull();
  });

  it("COM.R11 › se puede recibir sin confirmación del proveedor, registrar su respuesta a mano y duplicar para corregir", async () => {
    const o = await emitir((await nuevaOrden()).id);
    const rech = await pedir("POST", `/ordenes-compra/${o.id}/respuesta`, { decision: "rechazada", nombre: "Proveedor por teléfono", comentario: "Sin stock" });
    expect(rech.statusCode, rech.body).toBe(201);
    expect((await pedir("POST", `/ordenes-compra/${o.id}/recibir`, { fecha: "2026-12-08", categoriaId: categoria }, { "if-match": await etag(o.id) })).statusCode).toBe(409);
    const copia = await pedir("POST", `/ordenes-compra/${o.id}/duplicar`);
    expect(copia.statusCode, copia.body).toBe(201);
    const c = copia.json().ordenCompra;
    expect(c).toMatchObject({ estado: "borrador", origenId: o.id, totales: o.totales });
    expect(c.numero).toBeGreaterThan(o.numero);
    expect((await pedir("GET", `/ordenes-compra/${o.id}`)).json().ordenCompra.copias).toEqual([{ id: c.id, numero: c.numero }]);

    const directa = await emitir((await nuevaOrden()).id);
    const r = await pedir("POST", `/ordenes-compra/${directa.id}/recibir`, { fecha: "2026-12-08", categoriaId: categoria }, { "if-match": await etag(directa.id) });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json().cuentaPorPagar.referencia).toBe(`OC N.º ${directa.numero}`);
  });

  it("COM.R11 › modo consulta: sin plan activo no se crean ni reciben órdenes, pero se pueden ver", async () => {
    const o = await emitir((await nuevaOrden()).id);
    const antes = (await su.query("SELECT fecha_fin FROM app.suscripcion WHERE tenant_id = $1 AND estado = 'vigente'", [empresa])).rows[0].fecha_fin;
    await su.query("UPDATE app.suscripcion SET fecha_fin = current_date - 1 WHERE tenant_id = $1 AND estado = 'vigente'", [empresa]);
    try {
      expect((await pedir("POST", "/ordenes-compra", { proveedorId: proveedor, lineas: [{ productoId: producto, cantidad: "1" }] })).statusCode).toBe(403);
      expect((await pedir("POST", `/ordenes-compra/${o.id}/recibir`, { fecha: "2026-12-08", categoriaId: categoria }, { "if-match": await etag(o.id) })).statusCode).toBe(403);
      expect((await pedir("GET", `/ordenes-compra/${o.id}`)).statusCode).toBe(200);
      expect((await pedir("GET", `/ordenes-compra/${o.id}/pdf`)).statusCode).toBe(200);
    } finally {
      await su.query("UPDATE app.suscripcion SET fecha_fin = $2 WHERE tenant_id = $1 AND estado = 'vigente'", [empresa, antes]);
    }
  });
});
