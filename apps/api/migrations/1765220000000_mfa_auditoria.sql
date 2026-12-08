-- Up Migration
-- Fase 1c: MFA con TOTP. Fase 1d: auditoría append-only con cadena de hash (ADR-012).

ALTER TABLE app.usuario
  ADD COLUMN mfa_activo boolean NOT NULL DEFAULT false,
  ADD COLUMN mfa_secreto_cifrado bytea,
  ADD COLUMN mfa_pendiente_cifrado bytea,
  ADD COLUMN mfa_ultimo_paso bigint;

-- Códigos de recuperación de un solo uso (solo su hash).
CREATE TABLE app.codigo_recuperacion (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  usuario_id  uuid NOT NULL REFERENCES app.usuario (id),
  hash_codigo bytea NOT NULL,
  usado_en    timestamptz
);
CREATE INDEX codigo_recuperacion_usuario ON app.codigo_recuperacion (usuario_id) WHERE usado_en IS NULL;

-- Desafío entre la clave correcta y el segundo factor; vida corta y un solo uso.
CREATE TABLE app.desafio_mfa (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  usuario_id  uuid NOT NULL REFERENCES app.usuario (id),
  hash_token  bytea NOT NULL UNIQUE,
  expira_en   timestamptz NOT NULL,
  intentos    int NOT NULL DEFAULT 0,
  usado_en    timestamptz
);

GRANT SELECT, INSERT, UPDATE, DELETE ON app.codigo_recuperacion TO plataforma_app;
GRANT SELECT, INSERT, UPDATE ON app.desafio_mfa TO plataforma_app;

-- Auditoría: la aplicación no puede escribir la tabla directamente, solo a través de la función.
CREATE TABLE app.auditoria (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id    uuid,
  actor_id     uuid,
  accion       text NOT NULL,
  objetivo     text,
  cambios      jsonb NOT NULL DEFAULT '{}'::jsonb,
  correlacion  text,
  ocurrido_en  timestamptz NOT NULL DEFAULT clock_timestamp(),
  hash_previo  bytea,
  hash         bytea NOT NULL
);
CREATE INDEX auditoria_tenant ON app.auditoria (tenant_id, id);

CREATE FUNCTION app.hash_auditoria(a app.auditoria) RETURNS bytea LANGUAGE sql IMMUTABLE
SET search_path = app, public, pg_temp AS $$
  SELECT digest(
    coalesce(encode(a.hash_previo, 'hex'), '') || '|' || a.id::text || '|' || coalesce(a.tenant_id::text, '') || '|' ||
    coalesce(a.actor_id::text, '') || '|' || a.accion || '|' || coalesce(a.objetivo, '') || '|' || a.cambios::text || '|' ||
    coalesce(a.correlacion, '') || '|' || extract(epoch FROM a.ocurrido_en)::text,
    'sha256')
$$;

-- Registra un evento encadenado al anterior de la misma empresa (o de la cadena global si no hay empresa).
CREATE FUNCTION app.auditar(p_accion text, p_objetivo text, p_cambios jsonb, p_correlacion text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public, pg_temp AS $$
DECLARE
  v_tenant uuid := app.tenant_actual();
  v_previo bytea;
  v_fila app.auditoria;
BEGIN
  -- Serializa la escritura por cadena para que el encadenamiento sea consistente.
  PERFORM pg_advisory_xact_lock(hashtextextended('auditoria:' || coalesce(v_tenant::text, 'global'), 0));
  SELECT hash INTO v_previo FROM app.auditoria
   WHERE tenant_id IS NOT DISTINCT FROM v_tenant ORDER BY id DESC LIMIT 1;
  INSERT INTO app.auditoria (tenant_id, actor_id, accion, objetivo, cambios, correlacion, hash_previo, hash)
  VALUES (v_tenant, app.actor_actual(), p_accion, p_objetivo, coalesce(p_cambios, '{}'::jsonb), p_correlacion, v_previo, '\x00')
  RETURNING * INTO v_fila;
  UPDATE app.auditoria SET hash = app.hash_auditoria(v_fila) WHERE id = v_fila.id;
END
$$;

-- Devuelve el id del primer registro alterado de una cadena, o NULL si está íntegra.
CREATE FUNCTION app.verificar_auditoria(p_tenant uuid) RETURNS bigint LANGUAGE plpgsql STABLE
SET search_path = app, public, pg_temp AS $$
DECLARE
  v_previo bytea := NULL;
  r app.auditoria;
BEGIN
  FOR r IN SELECT * FROM app.auditoria WHERE tenant_id IS NOT DISTINCT FROM p_tenant ORDER BY id LOOP
    IF r.hash_previo IS DISTINCT FROM v_previo OR r.hash <> app.hash_auditoria(r) THEN
      RETURN r.id;
    END IF;
    v_previo := r.hash;
  END LOOP;
  RETURN NULL;
END
$$;

-- Defensa adicional: ni siquiera el dueño puede modificar o borrar filas sin desactivar el disparador.
CREATE FUNCTION app.auditoria_inmutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.hash = '\x00' THEN RETURN NEW; END IF; -- cierre del hash recién insertado
  RAISE EXCEPTION 'la auditoría es de solo anexado';
END
$$;
CREATE TRIGGER auditoria_inmutable BEFORE UPDATE OR DELETE ON app.auditoria
  FOR EACH ROW EXECUTE FUNCTION app.auditoria_inmutable();

REVOKE ALL ON app.auditoria FROM PUBLIC;
REVOKE ALL ON FUNCTION app.auditar(text, text, jsonb, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.auditar(text, text, jsonb, text) TO plataforma_app;

-- Down Migration
DROP TRIGGER auditoria_inmutable ON app.auditoria;
DROP FUNCTION app.auditoria_inmutable();
DROP FUNCTION app.verificar_auditoria(uuid);
DROP FUNCTION app.auditar(text, text, jsonb, text);
DROP FUNCTION app.hash_auditoria(app.auditoria);
DROP TABLE app.auditoria;
REVOKE ALL ON app.desafio_mfa, app.codigo_recuperacion FROM plataforma_app;
DROP TABLE app.desafio_mfa;
DROP TABLE app.codigo_recuperacion;
ALTER TABLE app.usuario
  DROP COLUMN mfa_ultimo_paso,
  DROP COLUMN mfa_pendiente_cifrado,
  DROP COLUMN mfa_secreto_cifrado,
  DROP COLUMN mfa_activo;
