-- Up Migration
-- Fase 2d: eventos de dominio con outbox transaccional, consumo idempotente y claves de idempotencia
-- para peticiones (ADR-005, ADR-006, CORE.R10, CORE-06).

CREATE TABLE app.outbox (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id       uuid NOT NULL REFERENCES app.tenant (id),
  tipo            text NOT NULL,
  agregado_id     uuid,
  payload         jsonb NOT NULL,
  correlacion     text,
  profundidad     int NOT NULL DEFAULT 0 CHECK (profundidad >= 0),
  creado_en       timestamptz NOT NULL DEFAULT clock_timestamp(),
  reclamado_hasta timestamptz,
  publicado_en    timestamptz,
  intentos        int NOT NULL DEFAULT 0,
  ultimo_error    text
);
CREATE INDEX outbox_pendiente ON app.outbox (id) WHERE publicado_en IS NULL;
CREATE INDEX outbox_agregado ON app.outbox (tenant_id, agregado_id, id);

-- Cada consumidor procesa un evento una sola vez, aunque el evento se entregue varias veces.
CREATE TABLE app.consumo_evento (
  consumidor    text NOT NULL,
  evento_id     bigint NOT NULL REFERENCES app.outbox (id),
  tenant_id     uuid NOT NULL,
  externo       boolean NOT NULL DEFAULT false,
  procesado_en  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (consumidor, evento_id)
);

-- Respuesta guardada para repetir el mismo resultado ante un reintento con la misma clave.
CREATE TABLE app.clave_idempotencia (
  tenant_id    uuid NOT NULL,
  actor_id     uuid NOT NULL,
  clave        text NOT NULL CHECK (length(clave) BETWEEN 8 AND 200),
  ruta         text NOT NULL,
  huella       text NOT NULL,
  estado_http  int NOT NULL,
  respuesta    jsonb NOT NULL,
  creado_en    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, actor_id, clave)
);

ALTER TABLE app.outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.consumo_evento ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.clave_idempotencia ENABLE ROW LEVEL SECURITY;
CREATE POLICY outbox_empresa ON app.outbox FOR ALL TO plataforma_app
  USING (tenant_id = app.tenant_actual()) WITH CHECK (tenant_id = app.tenant_actual());
CREATE POLICY consumo_evento_empresa ON app.consumo_evento FOR ALL TO plataforma_app
  USING (tenant_id = app.tenant_actual()) WITH CHECK (tenant_id = app.tenant_actual());
CREATE POLICY clave_idempotencia_empresa ON app.clave_idempotencia FOR ALL TO plataforma_app
  USING (tenant_id = app.tenant_actual()) WITH CHECK (tenant_id = app.tenant_actual());
GRANT SELECT, INSERT ON app.outbox, app.consumo_evento, app.clave_idempotencia TO plataforma_app;

-- El publicador necesita ver eventos de todas las empresas, pero solo lo mínimo: reclama un lote
-- (id, empresa, tipo) y después procesa cada evento dentro del contexto de su empresa.
-- p_tenant opcional: permite vaciar la cola de una sola empresa (pruebas aisladas, reprocesos dirigidos).
CREATE FUNCTION app.reclamar_eventos(p_limite int, p_segundos int, p_tenant uuid DEFAULT NULL)
RETURNS TABLE (id bigint, tenant_id uuid) LANGUAGE sql SECURITY DEFINER SET search_path = app, pg_temp AS $$
  UPDATE app.outbox o SET reclamado_hasta = clock_timestamp() + make_interval(secs => p_segundos), intentos = o.intentos + 1
   WHERE o.id IN (
     SELECT x.id FROM app.outbox x
      WHERE x.publicado_en IS NULL AND (x.reclamado_hasta IS NULL OR x.reclamado_hasta < clock_timestamp()) AND x.intentos < 10
        AND (p_tenant IS NULL OR x.tenant_id = p_tenant)
      ORDER BY x.id LIMIT p_limite FOR UPDATE SKIP LOCKED)
  RETURNING o.id, o.tenant_id
$$;

-- Marcar publicado o anotar el error de un evento, siempre de la empresa del contexto.
CREATE FUNCTION app.cerrar_evento(p_id bigint, p_error text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = app, pg_temp AS $$
  UPDATE app.outbox SET
    publicado_en = CASE WHEN p_error IS NULL THEN clock_timestamp() ELSE NULL END,
    reclamado_hasta = NULL,
    ultimo_error = left(p_error, 500)
   WHERE id = p_id AND tenant_id = app.tenant_actual()
$$;

REVOKE ALL ON FUNCTION app.reclamar_eventos(int, int, uuid), app.cerrar_evento(bigint, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.reclamar_eventos(int, int, uuid), app.cerrar_evento(bigint, text) TO plataforma_app;

-- Down Migration
DROP FUNCTION app.cerrar_evento(bigint, text);
DROP FUNCTION app.reclamar_eventos(int, int, uuid);
REVOKE ALL ON app.outbox, app.consumo_evento, app.clave_idempotencia FROM plataforma_app;
DROP TABLE app.clave_idempotencia;
DROP TABLE app.consumo_evento;
DROP TABLE app.outbox;
