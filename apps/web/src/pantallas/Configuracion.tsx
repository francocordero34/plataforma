import { type FormEvent, useState } from "react";
import { api, type EmpresaResumen, mensajeDe } from "../api";
import { Campo, Cargando, MensajeError } from "../componentes/basicos";
import { useCarga } from "../useCarga";

interface Miembro { id: string; rol: "admin" | "operativo" | "consultor"; email: string; nombre: string | null }
const ROLES = { admin: "Administrador", operativo: "Usuario", consultor: "Consultor" } as const;

export function Configuracion({ empresa }: { empresa: EmpresaResumen }) {
  const miembros = useCarga(() => api<{ miembros: Miembro[] }>("GET", `/empresas/${empresa.empresaId}/miembros`), [empresa.empresaId]);
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);

  async function invitar(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setAviso(null);
    try {
      await api("POST", `/empresas/${empresa.empresaId}/miembros`, { email: email.trim() });
      setAviso(`Listo: ${email.trim()} ya puede entrar a ${empresa.nombre}.`);
      setEmail("");
      miembros.recargar();
    } catch (err) {
      setError(mensajeDe(err));
    }
  }

  return (
    <>
      <h1>Configuración</h1>
      <section aria-labelledby="titulo-equipo" className="tarjeta">
        <h2 id="titulo-equipo">Equipo</h2>
        {miembros.cargando && <Cargando />}
        {miembros.error && <MensajeError>{miembros.error}</MensajeError>}
        {miembros.datos && (
          <table>
            <caption className="visualmente-oculto">Personas con acceso a la empresa</caption>
            <thead><tr><th scope="col">Persona</th><th scope="col">Correo</th><th scope="col">Rol</th></tr></thead>
            <tbody>
              {miembros.datos.miembros.map((m) => (
                <tr key={m.id}><td>{m.nombre ?? "—"}</td><td>{m.email}</td><td>{ROLES[m.rol]}</td></tr>
              ))}
            </tbody>
          </table>
        )}
        {empresa.rol === "admin" && (
          <form onSubmit={invitar} noValidate className="en-linea">
            {error && <MensajeError>{error}</MensajeError>}
            {aviso && <p role="status" className="estado-ok">{aviso}</p>}
            <Campo
              etiqueta="Agregar a una persona por su correo"
              ayuda="La persona debe haber creado su cuenta. No enviamos correos todavía."
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
            <button type="submit" className="primario">Agregar</button>
          </form>
        )}
      </section>
    </>
  );
}
