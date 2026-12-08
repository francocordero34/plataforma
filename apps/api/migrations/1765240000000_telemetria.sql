-- Up Migration
-- Fase 1f: telemetría de uso sin contenido privado (OPS.R10). No es una tabla de negocio: no tiene
-- tenant_id sino seudónimos, y la aplicación solo puede insertar (no leer, cambiar ni borrar).
CREATE TABLE app.telemetria_evento (
  id                bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_seudonimo  text,
  usuario_seudonimo text,
  modulo            text NOT NULL CHECK (modulo ~ '^[a-z0-9_.-]{1,40}$'),
  evento            text NOT NULL CHECK (evento ~ '^[A-Za-z0-9_.:/ -]{1,120}$'),
  resultado         text NOT NULL CHECK (resultado IN ('ok', 'denegado', 'error_cliente', 'error')),
  duracion_ms       int,
  correlacion       text,
  ocurrido_en       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX telemetria_fecha ON app.telemetria_evento (ocurrido_en);
GRANT INSERT ON app.telemetria_evento TO plataforma_app;

-- Down Migration
REVOKE ALL ON app.telemetria_evento FROM plataforma_app;
DROP TABLE app.telemetria_evento;
