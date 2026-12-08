import { type FormEvent, useState } from "react";
import { api, mensajeDe } from "../api";
import { Campo, MensajeError } from "../componentes/basicos";
import { NOMBRE_PRODUCTO } from "../marca";

type Modo = "ingresar" | "registrar";

/** Inicio de sesión, registro (sin RUT ni medio de pago, CORE.R01) y segundo paso de MFA. */
export function Acceso({ alEntrar }: { alEntrar: () => void }) {
  const [modo, setModo] = useState<Modo>("ingresar");
  const [email, setEmail] = useState("");
  const [clave, setClave] = useState("");
  const [nombre, setNombre] = useState("");
  const [desafio, setDesafio] = useState<string | null>(null);
  const [codigo, setCodigo] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  async function enviar(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setEnviando(true);
    try {
      if (desafio) {
        await api("POST", "/sesion/mfa", { desafio, codigo: codigo.trim() });
      } else if (modo === "registrar") {
        await api("POST", "/registro", { email, clave, ...(nombre.trim() ? { nombre: nombre.trim() } : {}) });
      } else {
        const r = await api<{ mfaRequerido?: boolean; desafio?: string }>("POST", "/sesion", { email, clave });
        if (r.mfaRequerido && r.desafio) {
          setDesafio(r.desafio);
          return;
        }
      }
      alEntrar();
    } catch (err) {
      setError(mensajeDe(err));
    } finally {
      setEnviando(false);
    }
  }

  return (
    <main id="contenido" className="acceso">
      <h1>{NOMBRE_PRODUCTO}</h1>
      {!desafio && (
        <div className="selector" role="group" aria-label="¿Qué quieres hacer?">
          <button type="button" aria-pressed={modo === "ingresar"} onClick={() => { setModo("ingresar"); setError(null); }}>Iniciar sesión</button>
          <button type="button" aria-pressed={modo === "registrar"} onClick={() => { setModo("registrar"); setError(null); }}>Crear cuenta</button>
        </div>
      )}
      <form onSubmit={enviar} noValidate>
        <h2>{desafio ? "Verificación en dos pasos" : modo === "ingresar" ? "Inicia sesión" : "Crea tu cuenta"}</h2>
        {error && <MensajeError>{error}</MensajeError>}
        {desafio ? (
          <Campo
            etiqueta="Código de verificación"
            ayuda="El código de 6 dígitos de tu aplicación, o uno de tus códigos de recuperación."
            autoComplete="one-time-code"
            inputMode="text"
            value={codigo}
            onChange={(e) => setCodigo(e.target.value)}
            required
            autoFocus
          />
        ) : (
          <>
            {modo === "registrar" && (
              <Campo etiqueta="Tu nombre (opcional)" autoComplete="name" value={nombre} onChange={(e) => setNombre(e.target.value)} />
            )}
            <Campo etiqueta="Correo" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
            <Campo
              etiqueta="Clave"
              type="password"
              autoComplete={modo === "registrar" ? "new-password" : "current-password"}
              {...(modo === "registrar" ? { ayuda: "Al menos 12 caracteres." } : {})}
              value={clave}
              onChange={(e) => setClave(e.target.value)}
              required
            />
            {modo === "registrar" && <p className="ayuda">No pedimos RUT ni medio de pago para empezar.</p>}
          </>
        )}
        <button type="submit" className="primario" disabled={enviando}>
          {enviando ? "Un momento…" : desafio ? "Verificar" : modo === "ingresar" ? "Entrar" : "Crear cuenta"}
        </button>
        {desafio && (
          <button type="button" className="secundario" onClick={() => { setDesafio(null); setCodigo(""); setError(null); }}>
            Volver
          </button>
        )}
      </form>
    </main>
  );
}
