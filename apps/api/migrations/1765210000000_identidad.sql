-- Up Migration
-- Fase 1a/1b: identidad global, empresas (tenants), membresías y aislamiento con RLS (ADR-004).

-- Identidad global: no pertenece a un tenant. Solo el módulo de identidad la usa.
CREATE TABLE app.usuario (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text NOT NULL,
  nombre        text,
  hash_clave    text NOT NULL,
  estado        text NOT NULL DEFAULT 'activo' CHECK (estado IN ('activo', 'bloqueado')),
  creado_en     timestamptz NOT NULL DEFAULT now(),
  actualizado_en timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT usuario_email_normalizado CHECK (email = lower(btrim(email)))
);
CREATE UNIQUE INDEX usuario_email_unico ON app.usuario (email);

CREATE TABLE app.sesion (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  usuario_id   uuid NOT NULL REFERENCES app.usuario (id),
  hash_token   bytea NOT NULL UNIQUE,
  creada_en    timestamptz NOT NULL DEFAULT now(),
  expira_en    timestamptz NOT NULL,
  revocada_en  timestamptz,
  ultimo_uso_en timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sesion_usuario ON app.sesion (usuario_id) WHERE revocada_en IS NULL;

-- Empresa = tenant. Una licencia por empresa (CORE.R02).
CREATE TABLE app.tenant (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nombre        text NOT NULL CHECK (length(btrim(nombre)) > 0),
  actividad     text,
  zona_horaria  text NOT NULL DEFAULT 'America/Santiago',
  moneda_base   char(3) NOT NULL DEFAULT 'CLP',
  creado_por    uuid NOT NULL REFERENCES app.usuario (id),
  creado_en     timestamptz NOT NULL DEFAULT now(),
  estado        text NOT NULL DEFAULT 'activo' CHECK (estado IN ('activo', 'suspendido'))
);

CREATE TABLE app.membresia (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES app.tenant (id),
  usuario_id   uuid NOT NULL REFERENCES app.usuario (id),
  rol          text NOT NULL CHECK (rol IN ('admin', 'operativo', 'consultor')),
  estado       text NOT NULL DEFAULT 'activa' CHECK (estado IN ('activa', 'revocada')),
  creada_en    timestamptz NOT NULL DEFAULT now(),
  revocada_en  timestamptz,
  revocada_por uuid REFERENCES app.usuario (id)
);
CREATE UNIQUE INDEX membresia_unica_activa ON app.membresia (tenant_id, usuario_id) WHERE estado = 'activa';

-- Contexto de la transacción: lo fija la aplicación con SET LOCAL.
CREATE FUNCTION app.tenant_actual() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('app.tenant_id', true), '')::uuid $$;
CREATE FUNCTION app.actor_actual() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('app.actor_id', true), '')::uuid $$;

-- Membresías activas del actor, sin pasar por RLS (para decidir a qué empresas puede entrar).
CREATE FUNCTION app.tenants_del_actor() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, pg_temp AS
$$ SELECT tenant_id FROM app.membresia WHERE usuario_id = app.actor_actual() AND estado = 'activa' $$;
REVOKE ALL ON FUNCTION app.tenants_del_actor() FROM PUBLIC;

ALTER TABLE app.tenant ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.membresia ENABLE ROW LEVEL SECURITY;

-- Tenant: se ve el tenant del contexto o los tenants donde el actor es miembro activo.
CREATE POLICY tenant_lectura ON app.tenant FOR SELECT TO plataforma_app
  USING (id = app.tenant_actual() OR id IN (SELECT app.tenants_del_actor()));
CREATE POLICY tenant_alta ON app.tenant FOR INSERT TO plataforma_app
  WITH CHECK (creado_por = app.actor_actual());
CREATE POLICY tenant_cambio ON app.tenant FOR UPDATE TO plataforma_app
  USING (id = app.tenant_actual()) WITH CHECK (id = app.tenant_actual());

-- Membresía: se ven las del tenant del contexto y las propias del actor.
CREATE POLICY membresia_lectura ON app.membresia FOR SELECT TO plataforma_app
  USING (tenant_id = app.tenant_actual() OR usuario_id = app.actor_actual());
CREATE POLICY membresia_alta ON app.membresia FOR INSERT TO plataforma_app
  WITH CHECK (tenant_id = app.tenant_actual());
CREATE POLICY membresia_cambio ON app.membresia FOR UPDATE TO plataforma_app
  USING (tenant_id = app.tenant_actual()) WITH CHECK (tenant_id = app.tenant_actual());

GRANT SELECT, INSERT, UPDATE ON app.usuario, app.sesion TO plataforma_app;
GRANT SELECT, INSERT, UPDATE ON app.tenant, app.membresia TO plataforma_app;
GRANT EXECUTE ON FUNCTION app.tenant_actual(), app.actor_actual(), app.tenants_del_actor() TO plataforma_app;

-- Down Migration
REVOKE ALL ON app.usuario, app.sesion, app.tenant, app.membresia FROM plataforma_app;
DROP TABLE app.membresia;
DROP TABLE app.tenant;
DROP FUNCTION app.tenants_del_actor();
DROP FUNCTION app.actor_actual();
DROP FUNCTION app.tenant_actual();
DROP TABLE app.sesion;
DROP TABLE app.usuario;
