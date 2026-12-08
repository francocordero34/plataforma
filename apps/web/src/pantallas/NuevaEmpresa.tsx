import { type FormEvent, useState } from "react";
import { api, mensajeDe } from "../api";
import { Campo, MensajeError } from "../componentes/basicos";

/** Alta de la empresa: nombre y actividad. El plan FREE empieza al crearla (C-06). */
export function NuevaEmpresa({ alCrear, alCancelar }: { alCrear: (id: string) => void; alCancelar?: () => void }) {
  const [nombre, setNombre] = useState("");
  const [actividad, setActividad] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  async function enviar(e: FormEvent) {
    e.preventDefault();
    if (!nombre.trim()) { setError("Escribe el nombre de tu negocio."); return; }
    setError(null);
    setEnviando(true);
    try {
      const r = await api<{ empresa: { id: string } }>("POST", "/empresas", {
        nombre: nombre.trim(),
        ...(actividad.trim() ? { actividad: actividad.trim() } : {}),
      });
      alCrear(r.empresa.id);
    } catch (err) {
      setError(mensajeDe(err));
    } finally {
      setEnviando(false);
    }
  }

  return (
    <main id="contenido" className="acceso">
      <form onSubmit={enviar} noValidate>
        <h1>Tu negocio</h1>
        <p>Empiezas con el plan FREE: seis meses, hasta dos usuarios y sin medio de pago.</p>
        {error && <MensajeError>{error}</MensajeError>}
        <Campo etiqueta="Nombre del negocio" value={nombre} onChange={(e) => setNombre(e.target.value)} required autoFocus />
        <Campo
          etiqueta="¿A qué se dedica? (opcional)"
          ayuda="Por ejemplo: venta de repuestos, asesoría contable, construcción."
          value={actividad}
          onChange={(e) => setActividad(e.target.value)}
        />
        <button type="submit" className="primario" disabled={enviando}>{enviando ? "Creando…" : "Crear empresa"}</button>
        {alCancelar && <button type="button" className="secundario" onClick={alCancelar}>Cancelar</button>}
      </form>
    </main>
  );
}
