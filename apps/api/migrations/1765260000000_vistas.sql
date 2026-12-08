-- Up Migration
-- Fase 2b: definiciones de vista sobre un tipo de objeto (ViewDefinition, 02§2). Una vista no copia
-- datos: filtra, ordena y agrupa los mismos objetos (CORE.R06).
CREATE TABLE app.definicion_vista (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL,
  tipo_objeto_id  uuid NOT NULL,
  nombre          text NOT NULL CHECK (length(btrim(nombre)) BETWEEN 1 AND 80),
  tipo_vista      text NOT NULL CHECK (tipo_vista IN ('tabla', 'kanban', 'calendario', 'gantt', 'diagrama', 'formulario', 'documento')),
  config          jsonb NOT NULL,
  version         int NOT NULL DEFAULT 1,
  creado_por      uuid NOT NULL REFERENCES app.usuario (id),
  creado_en       timestamptz NOT NULL DEFAULT now(),
  actualizado_en  timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, tipo_objeto_id) REFERENCES app.tipo_objeto (tenant_id, id)
);
ALTER TABLE app.definicion_vista ENABLE ROW LEVEL SECURITY;
CREATE POLICY definicion_vista_empresa ON app.definicion_vista FOR ALL TO plataforma_app
  USING (tenant_id = app.tenant_actual()) WITH CHECK (tenant_id = app.tenant_actual());
GRANT SELECT, INSERT, UPDATE ON app.definicion_vista TO plataforma_app;

-- Down Migration
REVOKE ALL ON app.definicion_vista FROM plataforma_app;
DROP TABLE app.definicion_vista;
