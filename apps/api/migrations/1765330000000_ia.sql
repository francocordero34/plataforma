-- Up Migration
-- Fase 3c: registro de peticiones a la pasarela de IA (AI.R10, AI.R11, ADR-013). Solo metadatos de
-- consumo: tarea, proveedor, modelo, resultado, duración y tamaños. Nunca el contenido.
CREATE TABLE app.ia_peticion (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id        uuid NOT NULL REFERENCES app.tenant (id),
  actor_id         uuid REFERENCES app.usuario (id),
  tarea            text NOT NULL CHECK (tarea ~ '^[a-z_.]{1,60}$'),
  proveedor        text NOT NULL,
  modelo           text NOT NULL,
  resultado        text NOT NULL CHECK (resultado IN ('ok', 'invalida', 'error', 'tiempo_agotado', 'sin_presupuesto')),
  degradada        boolean NOT NULL DEFAULT false,
  duracion_ms      int NOT NULL CHECK (duracion_ms >= 0),
  caracteres_entrada int NOT NULL DEFAULT 0,
  caracteres_salida  int NOT NULL DEFAULT 0,
  creado_en        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ia_peticion_mes ON app.ia_peticion (tenant_id, creado_en);
ALTER TABLE app.ia_peticion ENABLE ROW LEVEL SECURITY;
CREATE POLICY ia_peticion_empresa ON app.ia_peticion FOR ALL TO plataforma_app
  USING (tenant_id = app.tenant_actual()) WITH CHECK (tenant_id = app.tenant_actual());
GRANT SELECT, INSERT ON app.ia_peticion TO plataforma_app;

-- Down Migration
REVOKE ALL ON app.ia_peticion FROM plataforma_app;
DROP TABLE app.ia_peticion;
