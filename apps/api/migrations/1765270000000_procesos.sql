-- Up Migration
-- Fase 2c: definiciones de proceso (estados y transiciones sobre un campo de opción) y registro de
-- actividad de cada transición (ProcessDefinition, ProcessInstance, Activity; 02§2, CORE.R11).
CREATE TABLE app.proceso_definicion (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL,
  tipo_objeto_id  uuid NOT NULL,
  version         int NOT NULL,
  definicion      jsonb NOT NULL,
  activo          boolean NOT NULL DEFAULT true,
  creado_por      uuid NOT NULL REFERENCES app.usuario (id),
  creado_en       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tipo_objeto_id, version),
  FOREIGN KEY (tenant_id, tipo_objeto_id) REFERENCES app.tipo_objeto (tenant_id, id)
);
CREATE UNIQUE INDEX proceso_activo_unico ON app.proceso_definicion (tipo_objeto_id) WHERE activo;

CREATE TABLE app.proceso_transicion (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id        uuid NOT NULL,
  objeto_id        uuid NOT NULL,
  proceso_version  int NOT NULL,
  desde            text,
  hacia            text NOT NULL,
  actor_id         uuid NOT NULL REFERENCES app.usuario (id),
  correlacion      text,
  ocurrido_en      timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, objeto_id) REFERENCES app.objeto (tenant_id, id)
);
CREATE INDEX proceso_transicion_objeto ON app.proceso_transicion (objeto_id, id);

ALTER TABLE app.proceso_definicion ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.proceso_transicion ENABLE ROW LEVEL SECURITY;
CREATE POLICY proceso_definicion_empresa ON app.proceso_definicion FOR ALL TO plataforma_app
  USING (tenant_id = app.tenant_actual()) WITH CHECK (tenant_id = app.tenant_actual());
CREATE POLICY proceso_transicion_empresa ON app.proceso_transicion FOR ALL TO plataforma_app
  USING (tenant_id = app.tenant_actual()) WITH CHECK (tenant_id = app.tenant_actual());
GRANT SELECT, INSERT, UPDATE ON app.proceso_definicion TO plataforma_app;
GRANT SELECT, INSERT ON app.proceso_transicion TO plataforma_app;

-- Down Migration
REVOKE ALL ON app.proceso_definicion, app.proceso_transicion FROM plataforma_app;
DROP TABLE app.proceso_transicion;
DROP TABLE app.proceso_definicion;
