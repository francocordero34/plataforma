import { type FormEvent, useId, useState } from "react";
import { api, mensajeDe } from "../api";
import { type DefinicionCampo, type Dinero, type Objeto, type TipoVigente } from "../catalogo";
import { useCarga } from "../useCarga";
import { MensajeError } from "./basicos";

type Valores = Record<string, unknown>;
const RE_DECIMAL = /^-?\d{1,18}(\.\d{1,6})?$/;

/** Convierte lo escrito en un número decimal en texto (acepta coma decimal). Nunca usa float. */
const aDecimal = (s: string) => s.trim().replace(",", ".");

function valorInicial(c: DefinicionCampo, v: unknown): unknown {
  if (v !== undefined && v !== null) return v;
  if (c.tipo === "booleano") return false;
  if (c.tipo === "dinero") return { monto: "", moneda: c.monedas?.[0] ?? "CLP" };
  return "";
}

/** Valida en el navegador lo mismo que valida la API, para avisar antes de enviar. */
function preparar(campos: DefinicionCampo[], valores: Valores): { atributos: Valores; errores: Record<string, string> } {
  const atributos: Valores = {};
  const errores: Record<string, string> = {};
  for (const c of campos) {
    const v = valores[c.clave];
    let final: unknown = v;
    if (c.tipo === "numero") {
      final = String(v ?? "").trim() === "" ? null : aDecimal(String(v));
      if (final !== null && !RE_DECIMAL.test(final as string)) errores[c.clave] = "Escribe un número, sin puntos de miles (por ejemplo 1500,50).";
    } else if (c.tipo === "dinero") {
      const d = v as Dinero;
      final = d.monto.trim() === "" ? null : { monto: aDecimal(d.monto), moneda: d.moneda };
      if (final && !RE_DECIMAL.test((final as Dinero).monto)) errores[c.clave] = "Escribe un monto, sin puntos de miles (por ejemplo 15990).";
    } else if (c.tipo !== "booleano") {
      final = typeof v === "string" && v.trim() === "" ? null : v;
    }
    if (c.obligatorio && (final === null || final === undefined)) errores[c.clave] = "Este campo es obligatorio.";
    atributos[c.clave] = final;
  }
  return { atributos, errores };
}

export function FormularioRegistro(props: {
  empresaId: string;
  tipo: TipoVigente;
  objeto: Objeto | null;
  secciones?: { titulo: string; campos: string[] }[] | undefined;
  soloLectura?: boolean;
  alGuardar: (o: Objeto) => void;
  alCancelar: () => void;
}) {
  const { empresaId, tipo, objeto, soloLectura, alGuardar, alCancelar } = props;
  const secciones = props.secciones ?? [{ titulo: "", campos: tipo.campos.map((c) => c.clave) }];
  const [valores, setValores] = useState<Valores>(() =>
    Object.fromEntries(tipo.campos.map((c) => [c.clave, valorInicial(c, objeto?.atributos[c.clave])])),
  );
  const [errores, setErrores] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  // Una clave por formulario abierto: si el envío se repite (doble clic, red lenta), no se duplica (CORE-06).
  const [claveIdempotencia] = useState(() => crypto.randomUUID());

  async function enviar(e: FormEvent) {
    e.preventDefault();
    const usados = tipo.campos.filter((c) => secciones.some((s) => s.campos.includes(c.clave)));
    const p = preparar(usados, valores);
    setErrores(p.errores);
    if (Object.keys(p.errores).length) { setError("Revisa los campos marcados."); return; }
    setError(null);
    setEnviando(true);
    try {
      const r = objeto
        ? await api<{ objeto: Objeto }>("PATCH", `/empresas/${empresaId}/objetos/${objeto.id}`, { atributos: p.atributos }, { "if-match": `"${objeto.version}"` })
        : await api<{ objeto: Objeto }>("POST", `/empresas/${empresaId}/tipos/${tipo.clave}/objetos`, { atributos: p.atributos }, { "idempotency-key": claveIdempotencia });
      alGuardar(r.objeto);
    } catch (err) {
      setError(mensajeDe(err));
    } finally {
      setEnviando(false);
    }
  }

  const def = (k: string) => tipo.campos.find((c) => c.clave === k);
  return (
    <form onSubmit={enviar} noValidate className="formulario-registro" aria-label={objeto ? `Editar ${tipo.nombre}` : `Nuevo registro de ${tipo.nombre}`}>
      <h2>{objeto ? "Editar registro" : `Nuevo: ${tipo.nombre}`}</h2>
      {error && <MensajeError>{error}</MensajeError>}
      {secciones.map((s, i) => (
        <fieldset key={i} disabled={soloLectura || enviando}>
          {s.titulo ? <legend>{s.titulo}</legend> : <legend className="visualmente-oculto">Datos</legend>}
          {s.campos.map((k) => {
            const c = def(k);
            return c ? (
              <Entrada key={k} empresaId={empresaId} campo={c} valor={valores[k]} error={errores[k]} cambiar={(v) => setValores((x) => ({ ...x, [k]: v }))} />
            ) : null;
          })}
        </fieldset>
      ))}
      <div className="acciones">
        {!soloLectura && <button type="submit" className="primario" disabled={enviando}>{enviando ? "Guardando…" : "Guardar"}</button>}
        <button type="button" className="secundario" onClick={alCancelar}>{soloLectura ? "Cerrar" : "Cancelar"}</button>
      </div>
    </form>
  );
}

function Entrada({ empresaId, campo: c, valor, error, cambiar }: {
  empresaId: string; campo: DefinicionCampo; valor: unknown; error: string | undefined; cambiar: (v: unknown) => void;
}) {
  const id = useId();
  const describe = error ? `${id}-error` : undefined;
  const comunes = { id, "aria-invalid": error ? true : undefined, "aria-describedby": describe, "aria-required": c.obligatorio || undefined };
  const etiqueta = `${c.nombre}${c.obligatorio ? " *" : ""}`;
  let control;
  switch (c.tipo) {
    case "booleano":
      return (
        <div className="campo casilla">
          <input type="checkbox" {...comunes} checked={valor === true} onChange={(e) => cambiar(e.target.checked)} />
          <label htmlFor={id}>{c.nombre}</label>
        </div>
      );
    case "opcion":
      control = (
        <select {...comunes} value={String(valor ?? "")} onChange={(e) => cambiar(e.target.value)}>
          <option value="">—</option>
          {c.opciones?.map((o) => <option key={o} value={o}>{o}</option>)}
        </select>
      );
      break;
    case "fecha":
      control = <input type="date" {...comunes} value={String(valor ?? "")} onChange={(e) => cambiar(e.target.value)} />;
      break;
    case "numero":
      control = <input inputMode="decimal" {...comunes} value={String(valor ?? "")} onChange={(e) => cambiar(e.target.value)} />;
      break;
    case "dinero": {
      const d = valor as Dinero;
      control = (
        <div className="dinero">
          <input inputMode="decimal" {...comunes} value={d.monto} onChange={(e) => cambiar({ ...d, monto: e.target.value })} />
          <select aria-label={`Moneda de ${c.nombre}`} value={d.moneda} onChange={(e) => cambiar({ ...d, moneda: e.target.value })}>
            {(c.monedas ?? ["CLP", "USD", "EUR", "CLF"]).map((m) => <option key={m} value={m}>{m}</option>)}
          </select>
        </div>
      );
      break;
    }
    case "referencia":
      control = <SelectorReferencia empresaId={empresaId} destino={c.destino ?? ""} comunes={comunes} valor={String(valor ?? "")} cambiar={cambiar} />;
      break;
    default:
      control = <input type="text" maxLength={c.maxLongitud} {...comunes} value={String(valor ?? "")} onChange={(e) => cambiar(e.target.value)} />;
  }
  return (
    <div className="campo">
      <label htmlFor={id}>{etiqueta}</label>
      {control}
      {error && <p id={`${id}-error`} className="error-campo">{error}</p>}
    </div>
  );
}

/** Lista los registros del tipo de destino y muestra su primer texto como nombre. */
function SelectorReferencia({ empresaId, destino, comunes, valor, cambiar }: {
  empresaId: string; destino: string; comunes: Record<string, unknown>; valor: string; cambiar: (v: unknown) => void;
}) {
  const lista = useCarga(() => api<{ objetos: Objeto[] }>("GET", `/empresas/${empresaId}/tipos/${destino}/objetos?limite=200`), [empresaId, destino]);
  const nombre = (o: Objeto) => Object.values(o.atributos).find((v) => typeof v === "string" && v.trim() && !/^[0-9a-f-]{36}$/.test(v)) as string | undefined;
  return (
    <select {...comunes} value={valor} onChange={(e) => cambiar(e.target.value)} disabled={lista.cargando}>
      <option value="">{lista.cargando ? "Cargando…" : "—"}</option>
      {lista.datos?.objetos.map((o) => <option key={o.id} value={o.id}>{nombre(o) ?? "Sin nombre"}</option>)}
    </select>
  );
}
