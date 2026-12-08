import type { Membresia } from "../empresas/contexto.js";
import type { Cliente } from "../plataforma/db.js";
import { ErrorApp, prohibido } from "../plataforma/errores.js";

/**
 * Servicio único de políticas (ADR-010). Toda la API, y más adelante la IA, las reglas, las
 * importaciones y los trabajos, pregunta aquí antes de actuar. Nada se decide en el cliente.
 */

export type Accion =
  | "ver"
  | "editar"
  | "eliminar"
  | "miembros.gestionar"
  | "importar.masivo"
  | "exportar.general"
  | "descargar.completa"
  | "permisos.granulares"
  | "reglas.avanzadas"
  | "cotizacion.pdf"
  | "f29.presentacion";

export type EstadoPlan = "activo" | "consulta";

export interface Capacidades {
  plan: { clave: string; etiqueta: string; version: number };
  tipo: "free" | "pagado";
  estado: EstadoPlan;
  fechaInicio: string;
  fechaFin: string | null;
  entitlements: Record<string, boolean>;
  /** null = parámetro sin definir: se mide, pero no se impone un límite comercial inventado. */
  parametros: Record<string, number | boolean | null>;
}

/** Lee el plan vigente de la empresa del contexto, con los ajustes vigentes aplicados. */
export async function capacidades(c: Cliente): Promise<Capacidades> {
  const r = await c.query<{
    clave: string; etiqueta: string; version: number; tipo: "free" | "pagado";
    fecha_inicio: string; fecha_fin: string | null; vencida: boolean;
    entitlements: Record<string, boolean>; parametros: Record<string, number | boolean | null>;
  }>(
    `SELECT p.clave, p.etiqueta, pv.version, s.tipo,
            to_char(s.fecha_inicio, 'YYYY-MM-DD') AS fecha_inicio,
            to_char(s.fecha_fin, 'YYYY-MM-DD') AS fecha_fin,
            (s.fecha_fin IS NOT NULL AND (now() AT TIME ZONE t.zona_horaria)::date >= s.fecha_fin) AS vencida,
            pv.entitlements, pv.parametros
       FROM app.suscripcion s
       JOIN app.plan_version pv ON pv.id = s.plan_version_id
       JOIN app.plan p ON p.id = pv.plan_id
       JOIN app.tenant t ON t.id = s.tenant_id
      WHERE s.tenant_id = app.tenant_actual() AND s.estado = 'vigente'`,
  );
  const s = r.rows[0];
  if (!s) throw new ErrorApp(409, "sin_plan", "La empresa no tiene un plan vigente.");

  const entitlements = { ...s.entitlements };
  const parametros = { ...s.parametros };
  const ajustes = await c.query<{ tipo: string; clave: string; valor: unknown }>(
    `SELECT tipo, clave, valor FROM app.ajuste_plan
      WHERE tenant_id = app.tenant_actual() AND vigente_desde <= now()
        AND (vigente_hasta IS NULL OR vigente_hasta > now())
      ORDER BY vigente_desde, creado_en`,
  );
  for (const a of ajustes.rows) {
    if (a.tipo === "entitlement") entitlements[a.clave] = a.valor === true;
    else parametros[a.clave] = a.valor as number | boolean | null;
  }
  // La presentación de F29 nunca se habilita en FREE, ni por ajuste (05§1, SII.R16).
  if (s.tipo === "free") entitlements["f29.presentacion"] = false;

  return {
    plan: { clave: s.clave, etiqueta: s.etiqueta, version: s.version },
    tipo: s.tipo,
    // FREE vencido sin contratación pasa a consulta: sin edición ni eliminación (PLAN.R08).
    estado: s.vencida && s.tipo === "free" ? "consulta" : "activo",
    fechaInicio: s.fecha_inicio,
    fechaFin: s.fecha_fin,
    entitlements,
    parametros,
  };
}

const MENSAJES: Partial<Record<Accion, string>> = {
  eliminar: "Tu plan no permite eliminar registros.",
  "importar.masivo": "Tu plan no incluye importación masiva.",
  "exportar.general": "Tu plan no incluye exportación general.",
  "descargar.completa": "Tu plan no incluye descarga completa de datos.",
  "permisos.granulares": "Tu plan no incluye permisos avanzados.",
  "reglas.avanzadas": "Tu plan no incluye el panel de reglas avanzadas.",
  "f29.presentacion": "La presentación automática del F29 no está disponible.",
};

/** Decide si la membresía puede ejecutar la acción con las capacidades dadas. Deniega por defecto. */
export function decidir(m: Membresia, cap: Capacidades, accion: Accion): { permitido: true } | { permitido: false; mensaje: string } {
  const no = (mensaje: string) => ({ permitido: false as const, mensaje });
  const enConsulta = cap.estado === "consulta";
  switch (accion) {
    case "ver":
      return { permitido: true };
    case "miembros.gestionar":
      // La administración de identidad sigue en el administrador aun en modo consulta (01§4).
      return m.rol === "admin" ? { permitido: true } : no("Solo el administrador puede gestionar usuarios.");
    case "editar":
      if (enConsulta) return no("Tu plan FREE terminó: la empresa está en modo consulta.");
      return cap.entitlements.editar ? { permitido: true } : no("Tu plan no permite editar.");
    default: {
      if (enConsulta) return no("Tu plan FREE terminó: la empresa está en modo consulta.");
      if (!cap.entitlements[accion]) return no(MENSAJES[accion] ?? "Tu plan no incluye esta función.");
      // Con permisos granulares aún sin construir (fase 10), eliminar queda solo para el administrador.
      if (accion === "eliminar" && m.rol !== "admin") return no("No tienes permiso para eliminar.");
      return { permitido: true };
    }
  }
}

/** Igual que `decidir`, pero lanza 403 si no está permitido. */
export async function autorizar(c: Cliente, m: Membresia, accion: Accion): Promise<Capacidades> {
  const cap = await capacidades(c);
  const d = decidir(m, cap, accion);
  if (!d.permitido) throw prohibido(d.mensaje);
  return cap;
}

/** Cuántas membresías activas cuentan para el límite de usuarios del plan (C-02, C-03). */
export async function usuariosQueCuentan(c: Cliente, cap: Capacidades): Promise<number> {
  const consultorCuenta = cap.parametros.consultor_cuenta_como_usuario !== false;
  const r = await c.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM app.membresia
      WHERE tenant_id = app.tenant_actual() AND estado = 'activa' AND ($1 OR rol <> 'consultor')`,
    [consultorCuenta],
  );
  return r.rows[0]?.n ?? 0;
}

export interface Consumo {
  claveIdempotencia: string;
  tipo: string;
  cantidad: string;
  unidad: string;
}

/** Registra consumo una sola vez por clave de idempotencia. Devuelve false si ya estaba registrado. */
export async function registrarConsumo(c: Cliente, e: Consumo): Promise<boolean> {
  const r = await c.query(
    `INSERT INTO app.evento_consumo (tenant_id, clave_idempotencia, tipo, cantidad, unidad)
     VALUES (app.tenant_actual(), $1, $2, $3::numeric, $4)
     ON CONFLICT (tenant_id, clave_idempotencia) DO NOTHING`,
    [e.claveIdempotencia, e.tipo, e.cantidad, e.unidad],
  );
  return r.rowCount === 1;
}
