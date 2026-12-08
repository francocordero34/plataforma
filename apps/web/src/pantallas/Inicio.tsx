import { api, type Plan } from "../api";
import { Cargando, Enlace, MensajeError } from "../componentes/basicos";
import { useCarga } from "../useCarga";

const fecha = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString("es-CL", { day: "numeric", month: "long", year: "numeric" });

export function Inicio({ empresaId, nombre }: { empresaId: string; nombre: string }) {
  const plan = useCarga(() => api<{ plan: Plan }>("GET", `/empresas/${empresaId}/plan`), [empresaId]);
  return (
    <>
      <h1>Hola, {nombre}</h1>
      {plan.cargando && <Cargando texto="Cargando tu plan…" />}
      {plan.error && <MensajeError>{plan.error} <button type="button" className="enlace" onClick={plan.recargar}>Reintentar</button></MensajeError>}
      {plan.datos && (
        <section aria-labelledby="titulo-plan" className="tarjeta">
          <h2 id="titulo-plan">Tu plan</h2>
          {plan.datos.plan.estado === "consulta" ? (
            <p className="aviso">Tu plan {plan.datos.plan.plan.etiqueta} terminó. Puedes ver tu información, pero no editarla.</p>
          ) : (
            <p>
              Plan <strong>{plan.datos.plan.plan.etiqueta}</strong>
              {plan.datos.plan.fechaFin && <> · vigente hasta el {fecha(plan.datos.plan.fechaFin)}</>}
            </p>
          )}
        </section>
      )}
      <section aria-labelledby="titulo-pasos" className="tarjeta">
        <h2 id="titulo-pasos">Próximos pasos</h2>
        <ul>
          <li><Enlace href={`/e/${empresaId}/espacios`}>Revisa tus espacios</Enlace> y crea lo que quieras gestionar: clientes, ventas, tareas.</li>
          <li><Enlace href={`/e/${empresaId}/configuracion`}>Invita a otra persona</Enlace> de tu equipo o a tu contador.</li>
        </ul>
      </section>
    </>
  );
}
