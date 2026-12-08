-- Up Migration
-- Órdenes de compra a proveedores (COM.R11, pedido de Frank del 2026-12-08). Siguen el modelo de la
-- cotización, pero hacia el proveedor: documento con número correlativo, contenido fijo una vez emitido,
-- PDF, enlace privado para que el proveedor la confirme o rechace sin cuenta y, al recibir lo comprado,
-- una cuenta por pagar en finanzas. Proveedores es un tipo del catálogo (campos libres, historial, vistas).

ALTER TABLE app.correlativo DROP CONSTRAINT correlativo_clave_check;
ALTER TABLE app.correlativo ADD CONSTRAINT correlativo_clave_check CHECK (clave IN ('cotizacion', 'venta', 'cuenta_por_pagar', 'orden_compra'));

-- Una orden no tiene versiones: mientras es borrador se edita; al emitirla su contenido queda fijo. Para
-- corregir una orden emitida se anula y se duplica (la copia nace como borrador con otro número).
CREATE TABLE app.orden_compra (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES app.tenant (id),
  numero           int NOT NULL,
  proveedor_id     uuid NOT NULL,
  moneda           char(3) NOT NULL CHECK (moneda ~ '^[A-Z]{3}$'),
  -- borrador → emitida (enviada) → confirmada / rechazada por el proveedor → recibida (genera la cuenta por pagar).
  estado           text NOT NULL DEFAULT 'borrador' CHECK (estado IN ('borrador', 'emitida', 'confirmada', 'rechazada', 'recibida', 'anulada')),
  contenido        jsonb NOT NULL,
  totales          jsonb NOT NULL,
  huella           text,
  emitida_en       timestamptz,
  emitida_por      uuid REFERENCES app.usuario (id),
  recibida_en      date,
  recibida_por     uuid REFERENCES app.usuario (id),
  origen_id        uuid,
  version          int NOT NULL DEFAULT 1,
  creado_por       uuid NOT NULL REFERENCES app.usuario (id),
  creado_en        timestamptz NOT NULL DEFAULT now(),
  actualizado_en   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, numero),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, proveedor_id) REFERENCES app.objeto (tenant_id, id),
  FOREIGN KEY (tenant_id, origen_id) REFERENCES app.orden_compra (tenant_id, id),
  CHECK (estado <> 'borrador' OR huella IS NULL),
  CHECK (estado IN ('borrador', 'anulada') OR huella IS NOT NULL),
  CHECK ((recibida_en IS NULL) = (recibida_por IS NULL))
);

-- La base impide el cambio silencioso: lo emitido no se modifica y solo valen las transiciones previstas.
CREATE FUNCTION app.proteger_orden_compra() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.estado <> 'borrador' AND (NEW.contenido IS DISTINCT FROM OLD.contenido OR NEW.totales IS DISTINCT FROM OLD.totales
      OR NEW.huella IS DISTINCT FROM OLD.huella OR NEW.emitida_en IS DISTINCT FROM OLD.emitida_en
      OR NEW.proveedor_id <> OLD.proveedor_id OR NEW.moneda <> OLD.moneda OR NEW.numero <> OLD.numero) THEN
    RAISE EXCEPTION 'La orden de compra N.º % ya fue emitida y no se puede modificar', OLD.numero USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.estado <> NEW.estado AND NOT (
       (OLD.estado = 'borrador' AND NEW.estado IN ('emitida', 'anulada'))
    OR (OLD.estado = 'emitida' AND NEW.estado IN ('confirmada', 'rechazada', 'recibida', 'anulada'))
    OR (OLD.estado = 'confirmada' AND NEW.estado IN ('recibida', 'anulada'))
    OR (OLD.estado = 'rechazada' AND NEW.estado = 'anulada')) THEN
    RAISE EXCEPTION 'Transición de estado no permitida: % → %', OLD.estado, NEW.estado USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER orden_compra_inmutable BEFORE UPDATE ON app.orden_compra
  FOR EACH ROW EXECUTE FUNCTION app.proteger_orden_compra();

-- Enlace privado para el proveedor: solo se guarda el hash del token; vence, se revoca y deja de servir al anular.
CREATE TABLE app.enlace_orden_compra (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL,
  orden_compra_id  uuid NOT NULL,
  token_hash       bytea NOT NULL UNIQUE,
  expira_en        timestamptz NOT NULL,
  revocado_en      timestamptz,
  usos             int NOT NULL DEFAULT 0,
  ultimo_uso       timestamptz,
  creado_por       uuid NOT NULL REFERENCES app.usuario (id),
  creado_en        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, orden_compra_id) REFERENCES app.orden_compra (tenant_id, id)
);

-- Respuesta del proveedor (por el enlace o registrada por la empresa), una sola vez, con evidencias mínimas.
-- No equivale a firma electrónica certificada.
CREATE TABLE app.respuesta_orden_compra (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL,
  orden_compra_id  uuid NOT NULL UNIQUE,
  decision         text NOT NULL CHECK (decision IN ('confirmada', 'rechazada')),
  canal            text NOT NULL CHECK (canal IN ('enlace', 'interno')),
  enlace_id        uuid,
  registrada_por   uuid REFERENCES app.usuario (id),
  nombre_declarado text NOT NULL CHECK (length(btrim(nombre_declarado)) BETWEEN 1 AND 120),
  comentario       text CHECK (length(comentario) <= 1000),
  huella           text NOT NULL,
  ip               text,
  agente           text CHECK (length(agente) <= 300),
  creado_en        timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, orden_compra_id) REFERENCES app.orden_compra (tenant_id, id),
  FOREIGN KEY (tenant_id, enlace_id) REFERENCES app.enlace_orden_compra (tenant_id, id),
  CHECK (canal <> 'enlace' OR enlace_id IS NOT NULL),
  CHECK (canal <> 'interno' OR registrada_por IS NOT NULL)
);

-- La cuenta por pagar recuerda de qué orden y de qué proveedor del catálogo viene. Una orden genera a lo
-- sumo una cuenta por pagar (el mismo gasto nunca se cuenta dos veces).
ALTER TABLE app.cuenta_por_pagar ADD COLUMN orden_compra_id uuid UNIQUE;
ALTER TABLE app.cuenta_por_pagar ADD COLUMN proveedor_id uuid;
ALTER TABLE app.cuenta_por_pagar ADD CONSTRAINT cxp_orden_compra FOREIGN KEY (tenant_id, orden_compra_id) REFERENCES app.orden_compra (tenant_id, id);
ALTER TABLE app.cuenta_por_pagar ADD CONSTRAINT cxp_proveedor FOREIGN KEY (tenant_id, proveedor_id) REFERENCES app.objeto (tenant_id, id);

CREATE FUNCTION app.buscar_enlace_orden_compra(p_hash bytea)
RETURNS TABLE (enlace_id uuid, tenant_id uuid) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, pg_temp AS $$
  SELECT e.id, e.tenant_id FROM app.enlace_orden_compra e
   WHERE e.token_hash = p_hash AND e.revocado_en IS NULL AND e.expira_en > clock_timestamp()
$$;
REVOKE ALL ON FUNCTION app.buscar_enlace_orden_compra(bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.buscar_enlace_orden_compra(bytea) TO plataforma_app;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['orden_compra', 'enlace_orden_compra', 'respuesta_orden_compra'] LOOP
    EXECUTE format('ALTER TABLE app.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I ON app.%I FOR ALL TO plataforma_app
                      USING (tenant_id = app.tenant_actual()) WITH CHECK (tenant_id = app.tenant_actual())', t || '_empresa', t);
  END LOOP;
END
$$;
GRANT SELECT, INSERT, UPDATE ON app.orden_compra, app.enlace_orden_compra TO plataforma_app;
GRANT SELECT, INSERT ON app.respuesta_orden_compra TO plataforma_app;

-- Down Migration
REVOKE ALL ON app.orden_compra, app.enlace_orden_compra, app.respuesta_orden_compra FROM plataforma_app;
DROP FUNCTION app.buscar_enlace_orden_compra(bytea);
ALTER TABLE app.cuenta_por_pagar DROP CONSTRAINT cxp_proveedor;
ALTER TABLE app.cuenta_por_pagar DROP CONSTRAINT cxp_orden_compra;
ALTER TABLE app.cuenta_por_pagar DROP COLUMN proveedor_id;
ALTER TABLE app.cuenta_por_pagar DROP COLUMN orden_compra_id;
DROP TABLE app.respuesta_orden_compra;
DROP TABLE app.enlace_orden_compra;
DROP TABLE app.orden_compra;
DROP FUNCTION app.proteger_orden_compra();
DELETE FROM app.correlativo WHERE clave = 'orden_compra';
ALTER TABLE app.correlativo DROP CONSTRAINT correlativo_clave_check;
ALTER TABLE app.correlativo ADD CONSTRAINT correlativo_clave_check CHECK (clave IN ('cotizacion', 'venta', 'cuenta_por_pagar'));
