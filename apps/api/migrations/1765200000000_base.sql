-- Up Migration
-- Base de la fase 0: extensiones y rol de aplicación sin privilegios para RLS (ADR-004).
CREATE EXTENSION IF NOT EXISTS pgcrypto;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'plataforma_app') THEN
    CREATE ROLE plataforma_app NOLOGIN NOBYPASSRLS;
  END IF;
END
$$;

CREATE SCHEMA IF NOT EXISTS app;
GRANT USAGE ON SCHEMA app TO plataforma_app;

-- Down Migration
REVOKE USAGE ON SCHEMA app FROM plataforma_app;
DROP SCHEMA IF EXISTS app;
DROP ROLE IF EXISTS plataforma_app;
