-- Up Migration
-- Fase 2f: tipos de cambio registrados (CORE.R08), política de redondeo por empresa, y recursos con su
-- uso y costo (Resource, ResourceUsage; 02§2). Fechas de negocio separadas del timestamp UTC (CORE.R09).

-- Política de redondeo explícita y configurable. El modo por omisión es técnico (DP-18 en
-- docs/requisitos/cambios.md), no un parámetro comercial; los decimales salen de ISO 4217.
ALTER TABLE app.tenant
  ADD COLUMN redondeo text NOT NULL DEFAULT 'mitad_arriba' CHECK (redondeo IN ('mitad_arriba', 'mitad_par', 'truncar'));

CREATE TABLE app.tipo_cambio (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES app.tenant (id),
  moneda_origen   char(3) NOT NULL CHECK (moneda_origen ~ '^[A-Z]{3}$'),
  moneda_destino  char(3) NOT NULL CHECK (moneda_destino ~ '^[A-Z]{3}$'),
  fecha           date NOT NULL,
  tasa            numeric(24, 10) NOT NULL CHECK (tasa > 0),
  fuente          text NOT NULL CHECK (length(btrim(fuente)) BETWEEN 1 AND 120),
  registrado_por  uuid NOT NULL REFERENCES app.usuario (id),
  creado_en       timestamptz NOT NULL DEFAULT now(),
  CHECK (moneda_origen <> moneda_destino),
  UNIQUE (tenant_id, moneda_origen, moneda_destino, fecha, fuente)
);
CREATE INDEX tipo_cambio_busqueda ON app.tipo_cambio (tenant_id, moneda_origen, moneda_destino, fecha DESC);

CREATE TABLE app.recurso (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES app.tenant (id),
  nombre          text NOT NULL CHECK (length(btrim(nombre)) BETWEEN 1 AND 120),
  clase           text NOT NULL CHECK (clase IN ('persona', 'material', 'equipo', 'servicio')),
  unidad          text NOT NULL CHECK (length(btrim(unidad)) BETWEEN 1 AND 40),
  costo_unitario  numeric(24, 6) NOT NULL CHECK (costo_unitario >= 0),
  moneda          char(3) NOT NULL CHECK (moneda ~ '^[A-Z]{3}$'),
  activo          boolean NOT NULL DEFAULT true,
  version         int NOT NULL DEFAULT 1,
  creado_por      uuid NOT NULL REFERENCES app.usuario (id),
  creado_en       timestamptz NOT NULL DEFAULT now(),
  actualizado_en  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);

-- Cada uso guarda el costo unitario vigente al registrarlo: cambiar el recurso no reescribe el pasado.
CREATE TABLE app.uso_recurso (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL,
  recurso_id      uuid NOT NULL,
  objeto_id       uuid NOT NULL,
  tipo            text NOT NULL CHECK (tipo IN ('planificado', 'real')),
  cantidad        numeric(24, 6) NOT NULL CHECK (cantidad > 0),
  costo_unitario  numeric(24, 6) NOT NULL,
  costo           numeric(24, 6) NOT NULL,
  moneda          char(3) NOT NULL,
  fecha_negocio   date NOT NULL,
  nota            text CHECK (length(nota) <= 500),
  registrado_por  uuid NOT NULL REFERENCES app.usuario (id),
  creado_en       timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, recurso_id) REFERENCES app.recurso (tenant_id, id),
  FOREIGN KEY (tenant_id, objeto_id) REFERENCES app.objeto (tenant_id, id)
);
CREATE INDEX uso_recurso_objeto ON app.uso_recurso (objeto_id, fecha_negocio);

ALTER TABLE app.tipo_cambio ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.recurso ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.uso_recurso ENABLE ROW LEVEL SECURITY;
CREATE POLICY tipo_cambio_empresa ON app.tipo_cambio FOR ALL TO plataforma_app
  USING (tenant_id = app.tenant_actual()) WITH CHECK (tenant_id = app.tenant_actual());
CREATE POLICY recurso_empresa ON app.recurso FOR ALL TO plataforma_app
  USING (tenant_id = app.tenant_actual()) WITH CHECK (tenant_id = app.tenant_actual());
CREATE POLICY uso_recurso_empresa ON app.uso_recurso FOR ALL TO plataforma_app
  USING (tenant_id = app.tenant_actual()) WITH CHECK (tenant_id = app.tenant_actual());
GRANT SELECT, INSERT ON app.tipo_cambio TO plataforma_app;
GRANT SELECT, INSERT, UPDATE ON app.recurso TO plataforma_app;
GRANT SELECT, INSERT ON app.uso_recurso TO plataforma_app;

-- Down Migration
REVOKE ALL ON app.tipo_cambio, app.recurso, app.uso_recurso FROM plataforma_app;
DROP TABLE app.uso_recurso;
DROP TABLE app.recurso;
DROP TABLE app.tipo_cambio;
ALTER TABLE app.tenant DROP COLUMN redondeo;
