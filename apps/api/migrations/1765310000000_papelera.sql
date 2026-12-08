-- Up Migration
-- Fase 2g: papelera recuperable (CORE.R15). Enviar a la papelera es un borrado lógico; la eliminación
-- definitiva queda sin ruta hasta que se defina su política y la retención (DP-05, DP-16).
ALTER TABLE app.objeto ADD COLUMN eliminado_por uuid REFERENCES app.usuario (id);
CREATE INDEX objeto_papelera ON app.objeto (tenant_id, eliminado_en DESC) WHERE eliminado_en IS NOT NULL;

-- Down Migration
DROP INDEX app.objeto_papelera;
ALTER TABLE app.objeto DROP COLUMN eliminado_por;
