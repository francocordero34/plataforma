import { api, type Plan } from "../api";
import { Cargando, Enlace, MensajeError, Vacio } from "../componentes/basicos";
import { useCarga } from "../useCarga";

interface Tipo { clave: string; nombre: string; version: number }

export function Espacios({ empresaId }: { empresaId: string }) {
  const tipos = useCarga(() => api<{ tipos: Tipo[] }>("GET", `/empresas/${empresaId}/tipos`), [empresaId]);
  const plan = useCarga(() => api<{ plan: Plan }>("GET", `/empresas/${empresaId}/plan`), [empresaId]);
  const puedeCrear = plan.datos?.plan.estado === "activo" && plan.datos.plan.entitlements.editar === true;
  return (
    <>
      <div className="encabezado">
        <h1>Espacios</h1>
        {puedeCrear && <Enlace className="boton primario" href={`/e/${empresaId}/espacios/nuevo`}>Crear espacio</Enlace>}
      </div>
      {tipos.cargando && <Cargando />}
      {tipos.error && <MensajeError>{tipos.error}</MensajeError>}
      {tipos.datos && tipos.datos.tipos.length === 0 && (
        <Vacio titulo="Aún no tienes espacios">
          <p>Un espacio agrupa lo que gestionas: clientes, productos, ventas o tareas.</p>
        </Vacio>
      )}
      <ul className="lista-tarjetas">
        <li className="tarjeta destacada">
          <h2><Enlace href={`/e/${empresaId}/espacios/comercial`}>Cotizaciones y ventas</Enlace></h2>
          <p className="ayuda">Cotiza desde tu catálogo, comparte un enlace para que el cliente acepte y lleva ventas y cobros.</p>
        </li>
        <li className="tarjeta destacada">
          <h2><Enlace href={`/e/${empresaId}/espacios/compras`}>Órdenes de compra</Enlace></h2>
          <p className="ayuda">Pide a tus proveedores con sus datos, comparte un PDF o un enlace para que confirmen y, al recibir, pasa a cuentas por pagar.</p>
        </li>
        <li className="tarjeta destacada">
          <h2><Enlace href={`/e/${empresaId}/espacios/finanzas`}>Finanzas</Enlace></h2>
          <p className="ayuda">Caja, cuentas por pagar, flujo de caja, presupuestos, escenarios y conciliación bancaria.</p>
        </li>
      </ul>
      {tipos.datos && tipos.datos.tipos.length > 0 && (
        <ul className="lista-tarjetas">
          {tipos.datos.tipos.map((t) => (
            <li key={t.clave} className="tarjeta"><h2><Enlace href={`/e/${empresaId}/espacios/${t.clave}`}>{t.nombre}</Enlace></h2></li>
          ))}
        </ul>
      )}
    </>
  );
}
