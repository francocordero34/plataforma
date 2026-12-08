-- Up Migration
-- Fase 2a: tipos de objeto con definiciones versionadas, objetos, relaciones e historial (02§2, CORE.R03–R07).

CREATE TABLE app.tipo_objeto (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES app.tenant (id),
  clave           text NOT NULL CHECK (clave ~ '^[a-z][a-z0-9_]{0,39}$'),
  nombre          text NOT NULL CHECK (length(btrim(nombre)) BETWEEN 1 AND 80),
  version_actual  int NOT NULL DEFAULT 1,
  estado          text NOT NULL DEFAULT 'activo' CHECK (estado IN ('activo', 'inactivo')),
  creado_por      uuid NOT NULL REFERENCES app.usuario (id),
  creado_en       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, clave),
  UNIQUE (tenant_id, id)
);

CREATE TABLE app.tipo_objeto_version (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL,
  tipo_objeto_id uuid NOT NULL,
  version        int NOT NULL CHECK (version >= 1),
  campos         jsonb NOT NULL,
  esquema        jsonb NOT NULL,
  creado_por     uuid NOT NULL REFERENCES app.usuario (id),
  creado_en      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tipo_objeto_id, version),
  FOREIGN KEY (tenant_id, tipo_objeto_id) REFERENCES app.tipo_objeto (tenant_id, id)
);

CREATE TABLE app.objeto (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL,
  tipo_objeto_id  uuid NOT NULL,
  esquema_version int NOT NULL,
  atributos       jsonb NOT NULL,
  version         int NOT NULL DEFAULT 1,
  creado_por      uuid NOT NULL REFERENCES app.usuario (id),
  creado_en       timestamptz NOT NULL DEFAULT now(),
  actualizado_en  timestamptz NOT NULL DEFAULT now(),
  eliminado_en    timestamptz,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, tipo_objeto_id) REFERENCES app.tipo_objeto (tenant_id, id)
);
CREATE INDEX objeto_tipo ON app.objeto (tenant_id, tipo_objeto_id) WHERE eliminado_en IS NULL;

-- Relaciones tipadas derivadas de los campos de referencia; permiten ver quién apunta a quién.
CREATE TABLE app.relacion (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL,
  campo       text NOT NULL,
  origen_id   uuid NOT NULL,
  destino_id  uuid NOT NULL,
  creado_en   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (origen_id, campo),
  FOREIGN KEY (tenant_id, origen_id) REFERENCES app.objeto (tenant_id, id),
  FOREIGN KEY (tenant_id, destino_id) REFERENCES app.objeto (tenant_id, id)
);
CREATE INDEX relacion_destino ON app.relacion (tenant_id, destino_id);

-- Historial de versiones de cada objeto: base para trazabilidad y deshacer (CORE-04).
CREATE TABLE app.objeto_historial (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id    uuid NOT NULL,
  objeto_id    uuid NOT NULL,
  version      int NOT NULL,
  esquema_version int NOT NULL,
  atributos    jsonb NOT NULL,
  eliminado    boolean NOT NULL DEFAULT false,
  causa        text NOT NULL CHECK (causa IN ('crear', 'actualizar', 'eliminar', 'restaurar', 'deshacer')),
  actor_id     uuid NOT NULL REFERENCES app.usuario (id),
  correlacion  text,
  ocurrido_en  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (objeto_id, version),
  FOREIGN KEY (tenant_id, objeto_id) REFERENCES app.objeto (tenant_id, id)
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['tipo_objeto', 'tipo_objeto_version', 'objeto', 'relacion', 'objeto_historial'] LOOP
    EXECUTE format('ALTER TABLE app.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I ON app.%I FOR ALL TO plataforma_app
                      USING (tenant_id = app.tenant_actual()) WITH CHECK (tenant_id = app.tenant_actual())', t || '_empresa', t);
  END LOOP;
END
$$;

GRANT SELECT, INSERT, UPDATE ON app.tipo_objeto, app.objeto TO plataforma_app;
GRANT SELECT, INSERT ON app.tipo_objeto_version, app.objeto_historial TO plataforma_app;
GRANT SELECT, INSERT, DELETE ON app.relacion TO plataforma_app;

-- Down Migration
REVOKE ALL ON app.tipo_objeto, app.tipo_objeto_version, app.objeto, app.relacion, app.objeto_historial FROM plataforma_app;
DROP TABLE app.objeto_historial;
DROP TABLE app.relacion;
DROP TABLE app.objeto;
DROP TABLE app.tipo_objeto_version;
DROP TABLE app.tipo_objeto;
