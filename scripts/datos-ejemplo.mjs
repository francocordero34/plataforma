#!/usr/bin/env node
/**
 * Carga una empresa de ejemplo con datos 100 % inventados en una instalación local (beta privada).
 * Solo para desarrollo y demostración: nunca la uses contra un entorno con datos reales.
 *
 * Uso:
 *   node scripts/datos-ejemplo.mjs                      → crea un usuario de demostración nuevo
 *   DEMO_EMAIL=... DEMO_CLAVE=... node scripts/datos-ejemplo.mjs   → usa una cuenta ya creada
 *
 * Variables opcionales:
 *   BETA_URL            dirección de la web local (por defecto http://localhost:5173)
 *   DEMO_EMPRESA        nombre de la empresa (por defecto «Ferretería Los Aromos (ejemplo)»)
 *   ADMIN_DATABASE_URL  si se indica, crea además una segunda empresa igual con todas las funciones
 *                       de pago activadas por un ajuste de plan rotulado «Demostración», para
 *                       compararla con la de FREE. Sin ella, solo se crea la empresa en FREE.
 */
import { createRequire } from "node:module";

const BASE = (process.env.BETA_URL ?? "http://localhost:5173").replace(/\/$/, "");
const NOMBRE = process.env.DEMO_EMPRESA ?? "Ferretería Los Aromos (ejemplo)";
if (!/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(BASE)) {
  console.error("Por seguridad, este script solo funciona contra una instalación local (localhost).");
  process.exit(1);
}

// ---------- Cliente HTTP mínimo con cookie de sesión ----------
let cookie = "";
async function llamar(metodo, ruta, cuerpo) {
  const r = await fetch(`${BASE}${ruta}`, {
    method: metodo,
    headers: { ...(cuerpo !== undefined ? { "content-type": "application/json" } : {}), ...(cookie ? { cookie } : {}) },
    body: cuerpo !== undefined ? JSON.stringify(cuerpo) : undefined,
  });
  const sc = r.headers.getSetCookie?.() ?? [];
  for (const c of sc) if (c.startsWith("sesion=")) cookie = c.split(";")[0];
  const texto = await r.text();
  if (!r.ok) throw new Error(`${metodo} ${ruta} → ${r.status}: ${texto}`);
  return texto ? JSON.parse(texto) : {};
}

// ---------- Generador determinista (mismos datos en cada instalación) ----------
let semilla = 20261208;
const azar = () => ((semilla = (semilla * 1103515245 + 12345) % 2147483648) / 2147483648);
const entre = (a, b) => Math.round(a + azar() * (b - a));
const redondear = (n, a = 1000) => String(Math.round(n / a) * a);

// ---------- Fechas: los últimos seis meses hasta hoy ----------
const hoy = new Date();
const iso = (d) => d.toISOString().slice(0, 10);
const dia = (anio, mes, d) => iso(new Date(Date.UTC(anio, mes, Math.min(d, 28))));
const sumarDias = (f, n) => iso(new Date(Date.parse(f) + n * 86400000));
const meses = [];
for (let i = 5; i >= 0; i--) {
  const d = new Date(Date.UTC(hoy.getUTCFullYear(), hoy.getUTCMonth() - i, 1));
  meses.push({ anio: d.getUTCFullYear(), mes: d.getUTCMonth() });
}
const hoyIso = iso(hoy);
const yaPaso = (f) => f <= hoyIso;

async function main() {
  // Cuenta
  let email = process.env.DEMO_EMAIL, clave = process.env.DEMO_CLAVE, nueva = false;
  if (email && clave) await llamar("POST", "/api/v1/sesion", { email, clave });
  else {
    email = `demo-${Date.now().toString(36)}@ejemplo.test`;
    clave = "demo-beta-" + Math.random().toString(36).slice(2, 10);
    await llamar("POST", "/api/v1/registro", { email, clave });
    nueva = true;
  }

  const empresas = [[NOMBRE, false]];
  if (process.env.ADMIN_DATABASE_URL) empresas.push([NOMBRE.replace(/\s*\(ejemplo\)$/, "") + " · todo incluido (ejemplo)", true]);
  for (const [nombre, todo] of empresas) {
    semilla = 20261208;
    const r = await cargarEmpresa(nombre, todo);
    console.log(`\nListo: «${nombre}» con ${r.nVentas} ventas y ${r.nGastos} gastos ficticios.`);
    console.log(`  Plan: ${todo ? "FREE con todas las funciones de pago activadas (demostración)" : "FREE"}`);
    console.log(`  Abre: ${BASE}/e/${r.emp}/inicio`);
  }
  if (nueva) console.log(`\nCuenta de demostración → correo: ${email}  clave: ${clave}`);
}

async function cargarEmpresa(NOMBRE, activarPago) {
  const emp = (await llamar("POST", "/api/v1/empresas", { nombre: NOMBRE })).empresa.id;
  const A = `/api/v1/empresas/${emp}`;
  const post = (r, d) => llamar("POST", `${A}${r}`, d);
  const clp = (monto) => ({ monto: String(monto), moneda: "CLP" });

  // Comercial: clientes y productos
  await post("/comercial/preparar", {});
  const nombresClientes = [
    "Constructora Cordillera SpA (ficticia)", "Taller Mecánico El Roble (ficticio)", "Condominio Las Palmas (ficticio)",
    "Mueblería Austral Ltda. (ficticia)", "Colegio Bosque Nativo (ficticio)", "Juan Pérez (cliente ficticio)",
  ];
  const clientes = [];
  for (const nombre of nombresClientes) clientes.push((await post("/tipos/clientes/objetos", { atributos: { nombre, condicion_pago: "30 días" } })).objeto.id);
  const catalogo = [
    ["Cemento 25 kg", "Producto", "saco", 5900, 4300], ["Pintura látex 1 gl", "Producto", "galón", 18990, 12500],
    ["Taladro percutor", "Producto", "unidad", 64990, 41000], ["Kit de gasfitería", "Producto", "kit", 22990, 14200],
    ["Instalación eléctrica (hora)", "Servicio", "hora", 25000, 12000], ["Despacho a obra", "Servicio", "viaje", 15000, 7000],
  ];
  const productos = [];
  for (const [nombre, clase, unidad, precio, costo] of catalogo) {
    productos.push((await post("/tipos/productos/objetos", { atributos: { nombre, clase, unidad, precio: clp(precio), costo: clp(costo) } })).objeto.id);
  }

  // Finanzas: categorías, centros, cuentas
  const cat = async (tipo, nombre, padreId) => (await post("/finanzas/categorias", { tipo, nombre, ...(padreId ? { padreId } : {}) })).categoria.id;
  const ventas = await cat("ingreso", "Ventas");
  const servicios = await cat("ingreso", "Servicios");
  const gop = await cat("gasto", "Gastos operativos");
  const arriendo = await cat("gasto", "Arriendo", gop);
  const insumos = await cat("gasto", "Mercadería", gop);
  const basicos = await cat("gasto", "Servicios básicos", gop);
  const rem = await cat("gasto", "Remuneraciones");
  const marketing = await cat("gasto", "Publicidad");
  const tienda = (await post("/finanzas/centros-costo", { nombre: "Tienda" })).centro.id;
  const taller = (await post("/finanzas/centros-costo", { nombre: "Servicios en terreno" })).centro.id;
  await llamar("PUT", `${A}/finanzas/config`, { categoriaVentasId: ventas });
  const inicio = dia(meses[0].anio, meses[0].mes, 1);
  const banco = (await post("/finanzas/cuentas", { nombre: "Cuenta corriente (ficticia)", tipo: "banco", moneda: "CLP", saldoInicial: "4500000", fechaSaldoInicial: inicio })).cuenta.id;
  const caja = (await post("/finanzas/cuentas", { nombre: "Caja tienda", tipo: "caja", moneda: "CLP", saldoInicial: "200000", fechaSaldoInicial: inicio })).cuenta.id;

  // Seis meses de operación
  let nVentas = 0, nGastos = 0;
  for (const [i, { anio, mes }] of meses.entries()) {
    const crecimiento = 1 + i * 0.04;
    for (let k = 0; k < 5; k++) {
      const f = dia(anio, mes, entre(2, 26));
      if (!yaPaso(f)) continue;
      const cliente = clientes[entre(0, clientes.length - 1)];
      const neto = redondear(entre(350000, 1400000) * crecimiento);
      const venc = sumarDias(f, 30);
      const v = (await post("/ventas", { clienteId: cliente, descripcion: "Venta de materiales y servicios", neto: clp(neto), fecha: f, vencimiento: venc })).venta.id;
      nVentas++;
      // La mayoría se cobra; algunas quedan pendientes o parciales (para ver cuentas por cobrar)
      const fCobro = sumarDias(f, entre(10, 45));
      if (!yaPaso(fCobro)) continue;
      const r = azar();
      if (r < 0.75) await post(`/ventas/${v}/cobros`, { monto: clp(neto), fecha: fCobro, medio: "Transferencia", cuentaId: banco });
      else if (r < 0.9) await post(`/ventas/${v}/cobros`, { monto: clp(redondear(Number(neto) / 2)), fecha: fCobro, medio: "Transferencia", cuentaId: banco });
    }
    // Ventas de mesón en caja
    const fCaja = dia(anio, mes, 15);
    if (yaPaso(fCaja)) {
      await post("/finanzas/movimientos", { cuentaId: caja, fecha: fCaja, sentido: "ingreso", monto: clp(redondear(entre(250000, 480000))), descripcion: "Ventas de mesón (quincena)", categoriaId: servicios, centroCostoId: tienda });
      nGastos++;
    }
    // Gastos fijos y variables
    const gasto = async (prov, desc, categoriaId, neto, d, pagar, cc) => {
      const f = dia(anio, mes, d);
      if (!yaPaso(f)) return;
      const x = (await post("/finanzas/cuentas-por-pagar", { proveedor: prov, descripcion: desc, categoriaId, neto: clp(neto), fecha: f, vencimiento: sumarDias(f, 10), ...(cc ? { centroCostoId: cc } : {}) })).cuentaPorPagar.id;
      nGastos++;
      const fp = sumarDias(f, entre(3, 12));
      if (pagar && yaPaso(fp)) await post(`/finanzas/cuentas-por-pagar/${x}/pagos`, { monto: clp(neto), fecha: fp, medio: "Transferencia", cuentaId: banco });
    };
    await gasto("Inmobiliaria Ficticia S.A.", "Arriendo local", arriendo, 850000, 1, true, tienda);
    await gasto("Distribuidora Ejemplo Ltda.", "Compra de mercadería", insumos, redondear(entre(900000, 1600000) * crecimiento), 8, azar() < 0.85, tienda);
    await gasto("Compañía de servicios (ficticia)", "Luz, agua e internet", basicos, redondear(entre(120000, 190000)), 18, true, tienda);
    if (i % 2 === 1) await gasto("Agencia Ficticia", "Avisos en redes sociales", marketing, 180000, 20, true);
    const fSueldos = dia(anio, mes, 28);
    if (yaPaso(fSueldos)) {
      await post("/finanzas/movimientos", { cuentaId: banco, fecha: fSueldos, sentido: "egreso", monto: clp(2100000), descripcion: "Sueldos del mes (3 personas ficticias)", categoriaId: rem });
      nGastos++;
    }
    const fTraspaso = dia(anio, mes, 25);
    if (yaPaso(fTraspaso)) await post("/finanzas/transferencias", { desdeCuentaId: caja, haciaCuentaId: banco, fecha: fTraspaso, monto: "200000" });
  }

  // Cotizaciones: una aceptada, una emitida y un borrador
  const lineas = (a, b) => [{ productoId: productos[a], cantidad: String(entre(2, 20)) }, { productoId: productos[b], cantidad: String(entre(1, 6)) }];
  const vig = sumarDias(hoyIso, 20);
  await post("/cotizaciones", { clienteId: clientes[0], lineas: lineas(0, 5), vigenciaHasta: vig, terminos: "Precios ficticios de demostración." });
  const c2 = (await post("/cotizaciones", { clienteId: clientes[2], lineas: lineas(1, 4), vigenciaHasta: vig })).cotizacion;
  const c3 = (await post("/cotizaciones", { clienteId: clientes[3], lineas: lineas(2, 3), vigenciaHasta: vig })).cotizacion;
  const emitir = async (c) => {
    const r = await fetch(`${BASE}${A}/cotizaciones/${c.id}/emitir`, { method: "POST", headers: { cookie, "if-match": `"${c.version}"` } });
    if (!r.ok) throw new Error(`emitir → ${r.status}: ${await r.text()}`);
  };
  await emitir(c2);
  await emitir(c3);
  await post(`/cotizaciones/${c3.id}/respuesta`, { decision: "aceptada", nombre: "Encargado de compras (ficticio)" });

  // Presupuesto aprobado y escenarios
  const desde = dia(meses[0].anio, meses[0].mes, 1);
  const finD = new Date(Date.UTC(meses[5].anio, meses[5].mes + 3, 1));
  const hasta = iso(finD);
  const p = await post("/finanzas/presupuestos", { nombre: "Presupuesto semestral (ejemplo)", moneda: "CLP", desde, hasta });
  const pid = p.presupuesto.id, vid = p.versiones[0].id;
  const periodos = [];
  for (let d = new Date(Date.parse(desde)); d < finD; d = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1))) periodos.push(iso(d));
  const lineasP = periodos.flatMap((m) => [
    { categoriaId: ventas, periodo: m, monto: "3600000" }, { categoriaId: servicios, periodo: m, monto: "350000" },
    { categoriaId: arriendo, periodo: m, monto: "850000", centroCostoId: tienda }, { categoriaId: insumos, periodo: m, monto: "1300000" },
    { categoriaId: basicos, periodo: m, monto: "150000" }, { categoriaId: rem, periodo: m, monto: "2100000" },
  ]);
  await llamar("PUT", `${A}/finanzas/presupuestos/${pid}/versiones/${vid}`, { supuestos: "Ventas estables, arriendo fijo y dotación de 3 personas (todo ficticio).", responsable: "Gerencia (ficticia)", lineas: lineasP });
  await post(`/finanzas/presupuestos/${pid}/versiones/${vid}/aprobar`, {});
  for (const [nombre, tipo, variables] of [
    ["Optimista", "optimista", { ingresosPct: "15" }],
    ["Conservador", "conservador", { tasaCobroPct: "90", retrasoCobrosDias: 15 }],
    ["Pesimista", "pesimista", { ingresosPct: "-25", gastosPct: "5", tasaCobroPct: "75", retrasoCobrosDias: 30 }],
  ]) await post("/finanzas/escenarios", { nombre, tipo, meses: 3, presupuestoId: pid, variables });

  // Compras: proveedores y órdenes de compra (una recibida, que ya está en cuentas por pagar; una
  // confirmada por el proveedor; una enviada y un borrador). Montos fijos, sin usar el generador.
  await post("/compras/preparar", {});
  const datosProveedores = [
    { nombre: "Distribuidora Andes Ltda. (ficticia)", identificacion: "76.000.001-0", giro: "Venta de materiales de construcción", direccion: "Av. Inventada 1234, Santiago", contacto: "Ventas (ficticio)", correo: "ventas@andes.ejemplo.test", condicion_pago: "30 días" },
    { nombre: "Pinturas del Sur SpA (ficticia)", identificacion: "76.000.002-9", giro: "Fabricación de pinturas", direccion: "Calle Imaginaria 55, Concepción", contacto: "Encargada comercial (ficticia)", correo: "pedidos@pinturassur.ejemplo.test", condicion_pago: "Contado" },
    { nombre: "Herramientas Pacífico (ficticia)", identificacion: "76.000.003-7", giro: "Importación de herramientas", direccion: "Pasaje Supuesto 9, Valparaíso", condicion_pago: "45 días" },
  ];
  const proveedores = [];
  for (const atributos of datosProveedores) proveedores.push((await post("/tipos/proveedores/objetos", { atributos })).objeto.id);
  const lugar = "Bodega Ferretería Los Aromos, Calle Ficticia 100";
  const oc = async (proveedorId, lineasOc, extra = {}) =>
    (await post("/ordenes-compra", { proveedorId, lineas: lineasOc, lugarEntrega: lugar, fechaEntrega: sumarDias(hoyIso, 7), ...extra })).ordenCompra;
  const emitirOc = async (o) => {
    const r = await fetch(`${BASE}${A}/ordenes-compra/${o.id}/emitir`, { method: "POST", headers: { cookie, "if-match": `"${o.version}"` } });
    if (!r.ok) throw new Error(`emitir orden → ${r.status}: ${await r.text()}`);
    return (await r.json()).ordenCompra;
  };
  const o1 = await emitirOc(await oc(proveedores[0], [{ productoId: productos[0], cantidad: "80" }, { productoId: productos[3], cantidad: "10" }], { referencia: "Cotización del proveedor N.º 1201 (ficticia)" }));
  await post(`/ordenes-compra/${o1.id}/respuesta`, { decision: "confirmada", nombre: "Ventas Distribuidora Andes (ficticio)" });
  const o1v = (await llamar("GET", `${A}/ordenes-compra/${o1.id}`)).ordenCompra.version;
  const rec = await fetch(`${BASE}${A}/ordenes-compra/${o1.id}/recibir`, {
    method: "POST", headers: { cookie, "content-type": "application/json", "if-match": `"${o1v}"` },
    body: JSON.stringify({ fecha: hoyIso, categoriaId: insumos, centroCostoId: tienda, vencimiento: sumarDias(hoyIso, 30), referencia: "Factura 55012 (ficticia)" }),
  });
  if (!rec.ok) throw new Error(`recibir orden → ${rec.status}: ${await rec.text()}`);
  const o2 = await emitirOc(await oc(proveedores[1], [{ productoId: productos[1], cantidad: "24" }]));
  await post(`/ordenes-compra/${o2.id}/respuesta`, { decision: "confirmada", nombre: "Encargada comercial (ficticia)", comentario: "Despachamos el jueves." });
  await emitirOc(await oc(proveedores[2], [{ productoId: productos[2], cantidad: "4" }, { descripcion: "Brocas surtidas (caja)", cantidad: "6", precio: clp(8900) }]));
  await oc(proveedores[0], [{ productoId: productos[0], cantidad: "120" }], { notas: "Borrador de ejemplo: aún no se envía." });

  // Opcional: funciones de pago activadas para comparar con FREE
  if (activarPago) {
    const require = createRequire(import.meta.url);
    const pg = require("pg");
    const su = new pg.Pool({ connectionString: process.env.ADMIN_DATABASE_URL });
    const claves = ["eliminar", "importar.masivo", "exportar.general", "descargar.completa", "permisos.granulares", "reglas.avanzadas"];
    for (const k of claves) {
      await su.query(
        "INSERT INTO app.ajuste_plan (tenant_id, tipo, clave, valor, motivo, aprobado_por) VALUES ($1, 'entitlement', $2, 'true', 'Demostración local: comparar con FREE', 'script-datos-ejemplo')",
        [emp, k],
      );
    }
    await su.end();
  }
  return { emp, nVentas, nGastos };
}

main().catch((e) => {
  console.error("No se pudo cargar la empresa de ejemplo:", e.message);
  process.exit(1);
});
