-- Up Migration
-- Fase 2h: automatizaciones simples sin código (CORE.R12, CORE.R13). Disparador, condiciones y acciones
-- declarativas; nunca código del usuario. Cada cambio crea una versión: una versión solo actúa sobre
-- eventos ocurridos después de publicarse (sin aplicación retroactiva).
CREATE TABLE app.automatizacion (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES app.tenant (id),
  nombre          text NOT NULL CHECK (length(btrim(nombre)) BETWEEN 1 AND 120),
  version_actual  int NOT NULL DEFAULT 1,
  creado_por      uuid NOT NULL REFERENCES app.usuario (id),
  creado_en       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);

CREATE TABLE app.automatizacion_version (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL,
  automatizacion_id  uuid NOT NULL,
  version            int NOT NULL,
  activa             boolean NOT NULL,
  definicion         jsonb NOT NULL,
  creado_por         uuid NOT NULL REFERENCES app.usuario (id),
  creado_en          timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (automatizacion_id, version),
  FOREIGN KEY (tenant_id, automatizacion_id) REFERENCES app.automatizacion (tenant_id, id)
);
CREATE INDEX automatizacion_version_vigente ON app.automatizacion_version (tenant_id, automatizacion_id, creado_en DESC);

CREATE TABLE app.automatizacion_ejecucion (
  id                 bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id          uuid NOT NULL,
  automatizacion_id  uuid NOT NULL,
  version            int NOT NULL,
  evento_id          bigint NOT NULL,
  objeto_id          uuid,
  resultado          text NOT NULL CHECK (resultado IN ('aplicada', 'sin_cambios', 'no_cumple', 'omitida', 'error')),
  detalle            text,
  ocurrido_en        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (automatizacion_id, evento_id),
  FOREIGN KEY (tenant_id, automatizacion_id) REFERENCES app.automatizacion (tenant_id, id)
);
CREATE INDEX automatizacion_ejecucion_lista ON app.automatizacion_ejecucion (automatizacion_id, id DESC);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['automatizacion', 'automatizacion_version', 'automatizacion_ejecucion'] LOOP
    EXECUTE format('ALTER TABLE app.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I ON app.%I FOR ALL TO plataforma_app
                      USING (tenant_id = app.tenant_actual()) WITH CHECK (tenant_id = app.tenant_actual())', t || '_empresa', t);
  END LOOP;
END
$$;
GRANT SELECT, INSERT, UPDATE ON app.automatizacion TO plataforma_app;
GRANT SELECT, INSERT ON app.automatizacion_version, app.automatizacion_ejecucion TO plataforma_app;

-- Down Migration
REVOKE ALL ON app.automatizacion, app.automatizacion_version, app.automatizacion_ejecucion FROM plataforma_app;
DROP TABLE app.automatizacion_ejecucion;
DROP TABLE app.automatizacion_version;
DROP TABLE app.automatizacion;
