-- Up Migration
-- Fase 1e/1g: planes versionados, entitlements, suscripción FREE, ajustes por empresa y consumo (ADR-010).
-- Solo se cargan los valores que fija la especificación (01§4, 04§1). Ningún precio ni límite comercial inventado:
-- los parámetros sin decisión quedan en null («no definido»).

CREATE TABLE app.plan (
  id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clave     text NOT NULL UNIQUE,
  etiqueta  text NOT NULL
);

CREATE TABLE app.plan_version (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id        uuid NOT NULL REFERENCES app.plan (id),
  version        int NOT NULL,
  vigente_desde  timestamptz NOT NULL DEFAULT now(),
  vigente_hasta  timestamptz,
  entitlements   jsonb NOT NULL,
  parametros     jsonb NOT NULL,
  motivo         text NOT NULL,
  aprobado_por   text NOT NULL,
  creado_en      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (plan_id, version)
);

CREATE TABLE app.suscripcion (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES app.tenant (id),
  plan_version_id  uuid NOT NULL REFERENCES app.plan_version (id),
  tipo             text NOT NULL CHECK (tipo IN ('free', 'pagado')),
  activada_en      timestamptz NOT NULL DEFAULT now(),
  fecha_inicio     date NOT NULL,
  fecha_fin        date,
  estado           text NOT NULL DEFAULT 'vigente' CHECK (estado IN ('vigente', 'terminada')),
  creada_en        timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX suscripcion_vigente_unica ON app.suscripcion (tenant_id) WHERE estado = 'vigente';

-- Ajuste puntual de un entitlement o parámetro para una empresa, con vigencia y motivo (PLAN.R14).
CREATE TABLE app.ajuste_plan (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES app.tenant (id),
  tipo           text NOT NULL CHECK (tipo IN ('entitlement', 'parametro')),
  clave          text NOT NULL,
  valor          jsonb,
  vigente_desde  timestamptz NOT NULL DEFAULT now(),
  vigente_hasta  timestamptz,
  motivo         text NOT NULL,
  aprobado_por   text NOT NULL,
  creado_en      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ajuste_plan_tenant ON app.ajuste_plan (tenant_id, clave);

-- Consumo medido de forma idempotente (PLAN.R15): el mismo evento reintentado no se cuenta dos veces.
CREATE TABLE app.evento_consumo (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           uuid NOT NULL REFERENCES app.tenant (id),
  clave_idempotencia  text NOT NULL,
  tipo                text NOT NULL,
  cantidad            numeric(20, 6) NOT NULL CHECK (cantidad >= 0),
  unidad              text NOT NULL,
  ocurrido_en         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, clave_idempotencia)
);

ALTER TABLE app.suscripcion ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.ajuste_plan ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.evento_consumo ENABLE ROW LEVEL SECURITY;

CREATE POLICY suscripcion_empresa ON app.suscripcion FOR ALL TO plataforma_app
  USING (tenant_id = app.tenant_actual()) WITH CHECK (tenant_id = app.tenant_actual());
CREATE POLICY ajuste_empresa ON app.ajuste_plan FOR SELECT TO plataforma_app
  USING (tenant_id = app.tenant_actual());
CREATE POLICY consumo_empresa ON app.evento_consumo FOR ALL TO plataforma_app
  USING (tenant_id = app.tenant_actual()) WITH CHECK (tenant_id = app.tenant_actual());

-- El catálogo de planes es de solo lectura para la aplicación cliente; lo cambia la operación interna.
GRANT SELECT ON app.plan, app.plan_version TO plataforma_app;
GRANT SELECT, INSERT ON app.suscripcion TO plataforma_app;
GRANT SELECT ON app.ajuste_plan TO plataforma_app;
GRANT SELECT, INSERT ON app.evento_consumo TO plataforma_app;

INSERT INTO app.plan (clave, etiqueta) VALUES ('free', 'FREE');
INSERT INTO app.plan_version (plan_id, version, entitlements, parametros, motivo, aprobado_por)
SELECT id, 1,
  '{
    "vertical.com": true, "vertical.fin": true, "vertical.proy": true, "vertical.cons": true,
    "editar": true, "eliminar": false, "cotizacion.pdf": true, "rcv.uso": true, "f29.simulacion": true,
    "importar.masivo": false, "exportar.general": false, "descargar.completa": false,
    "permisos.granulares": false, "reglas.avanzadas": false, "f29.presentacion": false
  }'::jsonb,
  '{
    "duracion_meses": 6, "max_usuarios": 2, "consultor_cuenta_como_usuario": true,
    "almacenamiento_mb": null, "creditos_ia": null, "ejecuciones_automatizadas": null,
    "objetos": null, "frecuencia_sync_externa": null
  }'::jsonb,
  'Línea base de la especificación v1.0 (01§4, 04§1). Límites de consumo sin definir (DP-03).',
  'especificacion-v1.0'
FROM app.plan WHERE clave = 'free';

-- Down Migration
REVOKE ALL ON app.plan, app.plan_version, app.suscripcion, app.ajuste_plan, app.evento_consumo FROM plataforma_app;
DROP TABLE app.evento_consumo;
DROP TABLE app.ajuste_plan;
DROP TABLE app.suscripcion;
DROP TABLE app.plan_version;
DROP TABLE app.plan;
