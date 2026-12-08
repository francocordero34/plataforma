-- Up Migration
-- Fase 2e: reglas de valor para el motor de resolución (02§4, CORE.R17–R19, ADR-009).
-- Niveles guardados aquí: «pro» (panel avanzado, requiere entitlement), «cliente» (condición de un
-- cliente, opcionalmente para un producto) y «general» (predeterminado de la empresa). El nivel
-- «producto» es la propia ficha del producto, y el «manual» lo escribe el usuario en el documento.
CREATE TABLE app.regla_valor (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES app.tenant (id),
  campo        text NOT NULL CHECK (campo ~ '^[a-z][a-z0-9_]{0,39}$'),
  nivel        text NOT NULL CHECK (nivel IN ('pro', 'cliente', 'general')),
  cliente_id   uuid,
  producto_id  uuid,
  prioridad    int NOT NULL DEFAULT 0,
  monto        numeric(24, 6) NOT NULL,
  moneda       char(3) NOT NULL CHECK (moneda ~ '^[A-Z]{3}$'),
  nombre       text NOT NULL CHECK (length(btrim(nombre)) BETWEEN 1 AND 120),
  activa       boolean NOT NULL DEFAULT true,
  version      int NOT NULL DEFAULT 1,
  creado_por   uuid NOT NULL REFERENCES app.usuario (id),
  creado_en    timestamptz NOT NULL DEFAULT now(),
  actualizado_en timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, cliente_id) REFERENCES app.objeto (tenant_id, id),
  FOREIGN KEY (tenant_id, producto_id) REFERENCES app.objeto (tenant_id, id),
  CHECK (nivel <> 'cliente' OR cliente_id IS NOT NULL),
  CHECK (nivel <> 'general' OR (cliente_id IS NULL AND producto_id IS NULL))
);
CREATE INDEX regla_valor_busqueda ON app.regla_valor (tenant_id, campo, moneda) WHERE activa;

ALTER TABLE app.regla_valor ENABLE ROW LEVEL SECURITY;
CREATE POLICY regla_valor_empresa ON app.regla_valor FOR ALL TO plataforma_app
  USING (tenant_id = app.tenant_actual()) WITH CHECK (tenant_id = app.tenant_actual());
GRANT SELECT, INSERT, UPDATE ON app.regla_valor TO plataforma_app;

-- Down Migration
REVOKE ALL ON app.regla_valor FROM plataforma_app;
DROP TABLE app.regla_valor;
