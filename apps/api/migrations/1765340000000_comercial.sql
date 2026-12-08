-- Up Migration
-- Fase 4: módulo comercial (03§2, COM.R01–R09). Clientes, productos y oportunidades son objetos del
-- catálogo (campos libres, historial, vistas); aquí van los documentos con reglas propias: cotizaciones
-- versionadas e inmutables una vez emitidas, enlaces públicos, respuestas del cliente, ventas y cobros.

-- Configuración comercial de la empresa. Las etapas que significan «ganada» o «perdida» las elige la
-- empresa (el pipeline es configurable); los impuestos también (COM.R04 es una decisión pendiente).
CREATE TABLE app.config_comercial (
  tenant_id       uuid PRIMARY KEY REFERENCES app.tenant (id),
  etapa_ganada    text CHECK (length(etapa_ganada) BETWEEN 1 AND 80),
  etapa_perdida   text CHECK (length(etapa_perdida) BETWEEN 1 AND 80),
  version         int NOT NULL DEFAULT 1,
  actualizado_en  timestamptz NOT NULL DEFAULT now()
);

-- Impuestos definidos por la empresa. No se crea ninguno por omisión: qué impuesto aplica y con qué
-- tasa es una decisión pendiente (DC en COM.R04), no algo que el sistema invente.
CREATE TABLE app.impuesto (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES app.tenant (id),
  nombre          text NOT NULL CHECK (length(btrim(nombre)) BETWEEN 1 AND 80),
  tasa            numeric(9, 6) NOT NULL CHECK (tasa >= 0 AND tasa <= 100),
  activo          boolean NOT NULL DEFAULT true,
  version         int NOT NULL DEFAULT 1,
  creado_por      uuid NOT NULL REFERENCES app.usuario (id),
  creado_en       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, nombre)
);

-- Numeración correlativa por empresa y tipo de documento (sin huecos dentro de una transacción confirmada).
CREATE TABLE app.correlativo (
  tenant_id  uuid NOT NULL REFERENCES app.tenant (id),
  clave      text NOT NULL CHECK (clave IN ('cotizacion', 'venta')),
  ultimo     int NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, clave)
);

CREATE TABLE app.cotizacion (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES app.tenant (id),
  numero           int NOT NULL,
  cliente_id       uuid NOT NULL,
  oportunidad_id   uuid,
  moneda           char(3) NOT NULL CHECK (moneda ~ '^[A-Z]{3}$'),
  -- borrador: la versión vigente se puede editar; emitida: hay una versión enviada esperando respuesta.
  estado           text NOT NULL DEFAULT 'borrador' CHECK (estado IN ('borrador', 'emitida', 'aceptada', 'rechazada', 'anulada')),
  version_vigente  int NOT NULL DEFAULT 1,
  crear_proyecto   boolean NOT NULL DEFAULT false,
  version          int NOT NULL DEFAULT 1,
  creado_por       uuid NOT NULL REFERENCES app.usuario (id),
  creado_en        timestamptz NOT NULL DEFAULT now(),
  actualizado_en   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, numero),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, cliente_id) REFERENCES app.objeto (tenant_id, id),
  FOREIGN KEY (tenant_id, oportunidad_id) REFERENCES app.objeto (tenant_id, id)
);

-- Cada versión guarda la instantánea completa (líneas con precio resuelto, origen y reglas aplicadas,
-- datos del cliente, términos, vigencia y totales). Una vez emitida no se puede modificar: un cambio
-- exige una versión nueva (COM.R06, CORE.R19). Los costos van aparte y nunca salen por el enlace público.
CREATE TABLE app.cotizacion_version (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL,
  cotizacion_id   uuid NOT NULL,
  numero_version  int NOT NULL CHECK (numero_version >= 1),
  estado          text NOT NULL DEFAULT 'borrador' CHECK (estado IN ('borrador', 'emitida', 'reemplazada', 'aceptada', 'rechazada', 'anulada')),
  contenido       jsonb NOT NULL,
  totales         jsonb NOT NULL,
  costos          jsonb NOT NULL DEFAULT '{}'::jsonb,
  huella          text,
  emitida_en      timestamptz,
  emitida_por     uuid REFERENCES app.usuario (id),
  creado_en       timestamptz NOT NULL DEFAULT now(),
  actualizado_en  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (cotizacion_id, numero_version),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, cotizacion_id) REFERENCES app.cotizacion (tenant_id, id)
);

-- La base impide el cambio silencioso: el contenido de una versión emitida es de solo lectura, y solo
-- se permiten las transiciones de estado previstas.
CREATE FUNCTION app.proteger_version_cotizacion() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.estado <> 'borrador' AND (NEW.contenido IS DISTINCT FROM OLD.contenido OR NEW.totales IS DISTINCT FROM OLD.totales
      OR NEW.costos IS DISTINCT FROM OLD.costos OR NEW.huella IS DISTINCT FROM OLD.huella
      OR NEW.emitida_en IS DISTINCT FROM OLD.emitida_en OR NEW.numero_version <> OLD.numero_version) THEN
    RAISE EXCEPTION 'La versión % de la cotización ya fue emitida y no se puede modificar', OLD.numero_version
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.estado <> NEW.estado AND NOT (
       (OLD.estado = 'borrador' AND NEW.estado IN ('emitida', 'anulada'))
    OR (OLD.estado = 'emitida' AND NEW.estado IN ('reemplazada', 'aceptada', 'rechazada', 'anulada'))) THEN
    RAISE EXCEPTION 'Transición de estado no permitida: % → %', OLD.estado, NEW.estado USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER cotizacion_version_inmutable BEFORE UPDATE ON app.cotizacion_version
  FOR EACH ROW EXECUTE FUNCTION app.proteger_version_cotizacion();

-- Enlace público: solo se guarda el hash del token. Apunta a una sola versión; emitir otra versión,
-- revocarlo o que venza lo deja sin efecto (SEC.R13).
CREATE TABLE app.enlace_cotizacion (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL,
  cotizacion_id  uuid NOT NULL,
  version_id     uuid NOT NULL,
  token_hash     bytea NOT NULL UNIQUE,
  expira_en      timestamptz NOT NULL,
  revocado_en    timestamptz,
  usos           int NOT NULL DEFAULT 0,
  ultimo_uso     timestamptz,
  creado_por     uuid NOT NULL REFERENCES app.usuario (id),
  creado_en      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, cotizacion_id) REFERENCES app.cotizacion (tenant_id, id),
  FOREIGN KEY (tenant_id, version_id) REFERENCES app.cotizacion_version (tenant_id, id)
);

-- Respuesta del cliente (o registrada por la empresa) con evidencias mínimas. No equivale a firma
-- electrónica certificada. Una cotización se acepta a lo sumo una vez (evita doble aprobación).
CREATE TABLE app.respuesta_cotizacion (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL,
  cotizacion_id    uuid NOT NULL,
  version_id       uuid NOT NULL,
  decision         text NOT NULL CHECK (decision IN ('aceptada', 'rechazada')),
  canal            text NOT NULL CHECK (canal IN ('enlace', 'interno')),
  enlace_id        uuid,
  registrada_por   uuid REFERENCES app.usuario (id),
  nombre_declarado text NOT NULL CHECK (length(btrim(nombre_declarado)) BETWEEN 1 AND 120),
  comentario       text CHECK (length(comentario) <= 1000),
  huella_version   text NOT NULL,
  ip               text,
  agente           text CHECK (length(agente) <= 300),
  creado_en        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (version_id),
  FOREIGN KEY (tenant_id, cotizacion_id) REFERENCES app.cotizacion (tenant_id, id),
  FOREIGN KEY (tenant_id, version_id) REFERENCES app.cotizacion_version (tenant_id, id),
  FOREIGN KEY (tenant_id, enlace_id) REFERENCES app.enlace_cotizacion (tenant_id, id),
  CHECK (canal <> 'enlace' OR enlace_id IS NOT NULL),
  CHECK (canal <> 'interno' OR registrada_por IS NOT NULL)
);
CREATE UNIQUE INDEX respuesta_una_aceptacion ON app.respuesta_cotizacion (cotizacion_id) WHERE decision = 'aceptada';

-- Venta: ingreso esperado (devengado). Venta ≠ pago: los cobros van aparte y nunca superan el total.
-- Una cotización genera a lo sumo una venta (idempotencia, COM.R07).
CREATE TABLE app.venta (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             uuid NOT NULL REFERENCES app.tenant (id),
  numero                int NOT NULL,
  cliente_id            uuid NOT NULL,
  cotizacion_id         uuid UNIQUE,
  cotizacion_version_id uuid,
  proyecto_id           uuid,
  origen                text NOT NULL CHECK (origen IN ('manual', 'cotizacion')),
  descripcion           text NOT NULL CHECK (length(btrim(descripcion)) BETWEEN 1 AND 300),
  moneda                char(3) NOT NULL CHECK (moneda ~ '^[A-Z]{3}$'),
  neto                  numeric(24, 6) NOT NULL CHECK (neto >= 0),
  impuestos             numeric(24, 6) NOT NULL DEFAULT 0 CHECK (impuestos >= 0),
  total                 numeric(24, 6) NOT NULL CHECK (total >= 0),
  costo_estimado        numeric(24, 6) CHECK (costo_estimado >= 0),
  detalle               jsonb NOT NULL DEFAULT '[]'::jsonb,
  fecha                 date NOT NULL,
  vencimiento           date,
  estado                text NOT NULL DEFAULT 'vigente' CHECK (estado IN ('vigente', 'anulada')),
  factura_solicitada_en timestamptz,
  version               int NOT NULL DEFAULT 1,
  creado_por            uuid NOT NULL REFERENCES app.usuario (id),
  creado_en             timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, numero),
  UNIQUE (tenant_id, id),
  CHECK (total = neto + impuestos),
  CHECK (vencimiento IS NULL OR vencimiento >= fecha),
  CHECK (origen <> 'cotizacion' OR cotizacion_id IS NOT NULL),
  FOREIGN KEY (tenant_id, cliente_id) REFERENCES app.objeto (tenant_id, id),
  FOREIGN KEY (tenant_id, cotizacion_id) REFERENCES app.cotizacion (tenant_id, id),
  FOREIGN KEY (tenant_id, cotizacion_version_id) REFERENCES app.cotizacion_version (tenant_id, id),
  FOREIGN KEY (tenant_id, proyecto_id) REFERENCES app.objeto (tenant_id, id)
);

-- Cobro (pago recibido) de una venta. Se anula con motivo, nunca se borra.
CREATE TABLE app.cobro (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL,
  venta_id        uuid NOT NULL,
  monto           numeric(24, 6) NOT NULL CHECK (monto > 0),
  moneda          char(3) NOT NULL CHECK (moneda ~ '^[A-Z]{3}$'),
  fecha           date NOT NULL,
  medio           text NOT NULL CHECK (length(btrim(medio)) BETWEEN 1 AND 60),
  referencia      text CHECK (length(referencia) <= 120),
  anulado_en      timestamptz,
  anulado_por     uuid REFERENCES app.usuario (id),
  motivo_anulacion text CHECK (length(motivo_anulacion) <= 300),
  registrado_por  uuid NOT NULL REFERENCES app.usuario (id),
  creado_en       timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, venta_id) REFERENCES app.venta (tenant_id, id),
  CHECK ((anulado_en IS NULL) = (anulado_por IS NULL))
);
CREATE INDEX cobro_venta ON app.cobro (venta_id) WHERE anulado_en IS NULL;

-- Busca un enlace público vigente por el hash de su token, sin contexto de empresa. Devuelve solo el
-- enlace y su empresa; el resto se lee después con RLS dentro de esa empresa.
CREATE FUNCTION app.buscar_enlace_cotizacion(p_hash bytea)
RETURNS TABLE (enlace_id uuid, tenant_id uuid) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, pg_temp AS $$
  SELECT e.id, e.tenant_id FROM app.enlace_cotizacion e
   WHERE e.token_hash = p_hash AND e.revocado_en IS NULL AND e.expira_en > clock_timestamp()
$$;
REVOKE ALL ON FUNCTION app.buscar_enlace_cotizacion(bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.buscar_enlace_cotizacion(bytea) TO plataforma_app;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['config_comercial', 'impuesto', 'correlativo', 'cotizacion', 'cotizacion_version', 'enlace_cotizacion',
                           'respuesta_cotizacion', 'venta', 'cobro'] LOOP
    EXECUTE format('ALTER TABLE app.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I ON app.%I FOR ALL TO plataforma_app
                      USING (tenant_id = app.tenant_actual()) WITH CHECK (tenant_id = app.tenant_actual())', t || '_empresa', t);
  END LOOP;
END
$$;
GRANT SELECT, INSERT, UPDATE ON app.config_comercial, app.impuesto, app.correlativo, app.cotizacion, app.cotizacion_version,
  app.enlace_cotizacion, app.venta, app.cobro TO plataforma_app;
GRANT SELECT, INSERT ON app.respuesta_cotizacion TO plataforma_app;

-- Down Migration
REVOKE ALL ON app.config_comercial, app.impuesto, app.correlativo, app.cotizacion, app.cotizacion_version,
  app.enlace_cotizacion, app.respuesta_cotizacion, app.venta, app.cobro FROM plataforma_app;
DROP FUNCTION app.buscar_enlace_cotizacion(bytea);
DROP TABLE app.cobro;
DROP TABLE app.venta;
DROP TABLE app.respuesta_cotizacion;
DROP TABLE app.enlace_cotizacion;
DROP TABLE app.cotizacion_version;
DROP FUNCTION app.proteger_version_cotizacion();
DROP TABLE app.cotizacion;
DROP TABLE app.correlativo;
DROP TABLE app.impuesto;
DROP TABLE app.config_comercial;
