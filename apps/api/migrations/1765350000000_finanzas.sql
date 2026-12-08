-- Up Migration
-- Fase 5: finanzas operativas (03§3, FIN.R01–R09). No es contabilidad formal: registra caja, cuentas por
-- cobrar y pagar, presupuesto y escenarios para gestionar el negocio. No se conecta a ningún banco.

-- Categorías de ingreso y gasto, con un nivel de subcategorías. Las define la empresa.
CREATE TABLE app.categoria_financiera (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES app.tenant (id),
  tipo        text NOT NULL CHECK (tipo IN ('ingreso', 'gasto')),
  nombre      text NOT NULL CHECK (length(btrim(nombre)) BETWEEN 1 AND 80),
  padre_id    uuid,
  activa      boolean NOT NULL DEFAULT true,
  version     int NOT NULL DEFAULT 1,
  creado_por  uuid NOT NULL REFERENCES app.usuario (id),
  creado_en   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, padre_id) REFERENCES app.categoria_financiera (tenant_id, id)
);
CREATE UNIQUE INDEX categoria_nombre ON app.categoria_financiera (tenant_id, tipo, coalesce(padre_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(nombre));

CREATE TABLE app.centro_costo (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES app.tenant (id),
  nombre      text NOT NULL CHECK (length(btrim(nombre)) BETWEEN 1 AND 80),
  activo      boolean NOT NULL DEFAULT true,
  version     int NOT NULL DEFAULT 1,
  creado_por  uuid NOT NULL REFERENCES app.usuario (id),
  creado_en   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
CREATE UNIQUE INDEX centro_costo_nombre ON app.centro_costo (tenant_id, lower(nombre));

-- Cuentas donde está el dinero (caja, banco, tarjeta). El saldo inicial vale desde su fecha.
CREATE TABLE app.cuenta_financiera (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           uuid NOT NULL REFERENCES app.tenant (id),
  nombre              text NOT NULL CHECK (length(btrim(nombre)) BETWEEN 1 AND 80),
  tipo                text NOT NULL CHECK (tipo IN ('caja', 'banco', 'tarjeta', 'otra')),
  moneda              char(3) NOT NULL CHECK (moneda ~ '^[A-Z]{3}$'),
  saldo_inicial       numeric(24, 6) NOT NULL DEFAULT 0,
  fecha_saldo_inicial date NOT NULL,
  activa              boolean NOT NULL DEFAULT true,
  version             int NOT NULL DEFAULT 1,
  creado_por          uuid NOT NULL REFERENCES app.usuario (id),
  creado_en           timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
CREATE UNIQUE INDEX cuenta_financiera_nombre ON app.cuenta_financiera (tenant_id, lower(nombre));

-- Configuración: la categoría de ingreso que reciben las ventas y sus cobros.
CREATE TABLE app.config_financiera (
  tenant_id            uuid PRIMARY KEY REFERENCES app.tenant (id),
  categoria_ventas_id  uuid,
  version              int NOT NULL DEFAULT 1,
  FOREIGN KEY (tenant_id, categoria_ventas_id) REFERENCES app.categoria_financiera (tenant_id, id)
);

-- Cuentas por pagar (gastos y compras devengados). Gasto ≠ pago: los pagos van aparte.
CREATE TABLE app.cuenta_por_pagar (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES app.tenant (id),
  numero           int NOT NULL,
  proveedor        text NOT NULL CHECK (length(btrim(proveedor)) BETWEEN 1 AND 120),
  descripcion      text NOT NULL CHECK (length(btrim(descripcion)) BETWEEN 1 AND 300),
  categoria_id     uuid NOT NULL,
  centro_costo_id  uuid,
  proyecto_id      uuid,
  moneda           char(3) NOT NULL CHECK (moneda ~ '^[A-Z]{3}$'),
  neto             numeric(24, 6) NOT NULL CHECK (neto >= 0),
  impuestos        numeric(24, 6) NOT NULL DEFAULT 0 CHECK (impuestos >= 0),
  total            numeric(24, 6) NOT NULL CHECK (total >= 0),
  fecha            date NOT NULL,
  vencimiento      date,
  referencia       text CHECK (length(referencia) <= 120),
  estado           text NOT NULL DEFAULT 'vigente' CHECK (estado IN ('vigente', 'anulada')),
  version          int NOT NULL DEFAULT 1,
  creado_por       uuid NOT NULL REFERENCES app.usuario (id),
  creado_en        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, numero),
  UNIQUE (tenant_id, id),
  CHECK (total = neto + impuestos),
  CHECK (vencimiento IS NULL OR vencimiento >= fecha),
  FOREIGN KEY (tenant_id, categoria_id) REFERENCES app.categoria_financiera (tenant_id, id),
  FOREIGN KEY (tenant_id, centro_costo_id) REFERENCES app.centro_costo (tenant_id, id),
  FOREIGN KEY (tenant_id, proyecto_id) REFERENCES app.objeto (tenant_id, id)
);
ALTER TABLE app.correlativo DROP CONSTRAINT correlativo_clave_check;
ALTER TABLE app.correlativo ADD CONSTRAINT correlativo_clave_check CHECK (clave IN ('cotizacion', 'venta', 'cuenta_por_pagar'));

CREATE TABLE app.pago (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL,
  cuenta_por_pagar_id uuid NOT NULL,
  cuenta_id        uuid,
  monto            numeric(24, 6) NOT NULL CHECK (monto > 0),
  moneda           char(3) NOT NULL CHECK (moneda ~ '^[A-Z]{3}$'),
  fecha            date NOT NULL,
  medio            text NOT NULL CHECK (length(btrim(medio)) BETWEEN 1 AND 60),
  referencia       text CHECK (length(referencia) <= 120),
  anulado_en       timestamptz,
  anulado_por      uuid REFERENCES app.usuario (id),
  motivo_anulacion text CHECK (length(motivo_anulacion) <= 300),
  registrado_por   uuid NOT NULL REFERENCES app.usuario (id),
  creado_en        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, cuenta_por_pagar_id) REFERENCES app.cuenta_por_pagar (tenant_id, id),
  FOREIGN KEY (tenant_id, cuenta_id) REFERENCES app.cuenta_financiera (tenant_id, id),
  CHECK ((anulado_en IS NULL) = (anulado_por IS NULL))
);

-- Los cobros de ventas (fase 4) pueden indicar en qué cuenta entró el dinero.
ALTER TABLE app.cobro ADD CONSTRAINT cobro_tenant_id UNIQUE (tenant_id, id);
ALTER TABLE app.cobro ADD COLUMN cuenta_id uuid;
ALTER TABLE app.cobro ADD CONSTRAINT cobro_cuenta FOREIGN KEY (tenant_id, cuenta_id) REFERENCES app.cuenta_financiera (tenant_id, id);

-- Movimientos de caja: la única fuente de la caja real. Un cobro o un pago genera exactamente uno
-- (único por cobro_id / pago_id), así que el mismo dinero nunca se cuenta dos veces. Las líneas de
-- extracto bancario NO son caja: son evidencia que se concilia contra estos movimientos.
CREATE TABLE app.movimiento (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES app.tenant (id),
  cuenta_id        uuid,
  fecha            date NOT NULL,
  sentido          text NOT NULL CHECK (sentido IN ('ingreso', 'egreso')),
  monto            numeric(24, 6) NOT NULL CHECK (monto > 0),
  moneda           char(3) NOT NULL CHECK (moneda ~ '^[A-Z]{3}$'),
  categoria_id     uuid,
  centro_costo_id  uuid,
  cliente_id       uuid,
  proyecto_id      uuid,
  descripcion      text NOT NULL CHECK (length(btrim(descripcion)) BETWEEN 1 AND 300),
  referencia       text CHECK (length(referencia) <= 120),
  origen           text NOT NULL CHECK (origen IN ('manual', 'cobro', 'pago', 'extracto', 'transferencia')),
  cobro_id         uuid UNIQUE,
  pago_id          uuid UNIQUE,
  transferencia_id uuid,
  anulado_en       timestamptz,
  anulado_por      uuid REFERENCES app.usuario (id),
  motivo_anulacion text CHECK (length(motivo_anulacion) <= 300),
  creado_por       uuid NOT NULL REFERENCES app.usuario (id),
  creado_en        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, cuenta_id) REFERENCES app.cuenta_financiera (tenant_id, id),
  FOREIGN KEY (tenant_id, categoria_id) REFERENCES app.categoria_financiera (tenant_id, id),
  FOREIGN KEY (tenant_id, centro_costo_id) REFERENCES app.centro_costo (tenant_id, id),
  FOREIGN KEY (tenant_id, cliente_id) REFERENCES app.objeto (tenant_id, id),
  FOREIGN KEY (tenant_id, proyecto_id) REFERENCES app.objeto (tenant_id, id),
  FOREIGN KEY (tenant_id, cobro_id) REFERENCES app.cobro (tenant_id, id),
  FOREIGN KEY (tenant_id, pago_id) REFERENCES app.pago (tenant_id, id),
  CHECK ((origen = 'cobro') = (cobro_id IS NOT NULL)),
  CHECK ((origen = 'pago') = (pago_id IS NOT NULL)),
  CHECK ((origen = 'transferencia') = (transferencia_id IS NOT NULL)),
  CHECK ((anulado_en IS NULL) = (anulado_por IS NULL))
);
CREATE INDEX movimiento_fecha ON app.movimiento (tenant_id, fecha) WHERE anulado_en IS NULL;

-- Presupuesto con versiones. Solo un borrador se edita; aprobar fija la versión.
CREATE TABLE app.presupuesto (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES app.tenant (id),
  nombre      text NOT NULL CHECK (length(btrim(nombre)) BETWEEN 1 AND 120),
  moneda      char(3) NOT NULL CHECK (moneda ~ '^[A-Z]{3}$'),
  desde       date NOT NULL,
  hasta       date NOT NULL,
  version     int NOT NULL DEFAULT 1,
  creado_por  uuid NOT NULL REFERENCES app.usuario (id),
  creado_en   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK (hasta >= desde AND extract(day FROM desde) = 1)
);

CREATE TABLE app.presupuesto_version (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL,
  presupuesto_id  uuid NOT NULL,
  numero          int NOT NULL CHECK (numero >= 1),
  estado          text NOT NULL DEFAULT 'borrador' CHECK (estado IN ('borrador', 'aprobada', 'reemplazada')),
  supuestos       text CHECK (length(supuestos) <= 5000),
  responsable     text CHECK (length(responsable) <= 120),
  origen          text CHECK (length(origen) <= 200),
  aprobada_por    uuid REFERENCES app.usuario (id),
  aprobada_en     timestamptz,
  creado_por      uuid NOT NULL REFERENCES app.usuario (id),
  creado_en       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (presupuesto_id, numero),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, presupuesto_id) REFERENCES app.presupuesto (tenant_id, id)
);
CREATE UNIQUE INDEX presupuesto_una_aprobada ON app.presupuesto_version (presupuesto_id) WHERE estado = 'aprobada';

-- Cada monto pertenece a una sola combinación de dimensiones y mes: sumar líneas nunca cuenta dos veces.
CREATE TABLE app.presupuesto_linea (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL,
  version_id       uuid NOT NULL,
  categoria_id     uuid NOT NULL,
  centro_costo_id  uuid,
  cliente_id       uuid,
  proyecto_id      uuid,
  periodo          date NOT NULL CHECK (extract(day FROM periodo) = 1),
  monto            numeric(24, 6) NOT NULL CHECK (monto >= 0),
  FOREIGN KEY (tenant_id, version_id) REFERENCES app.presupuesto_version (tenant_id, id),
  FOREIGN KEY (tenant_id, categoria_id) REFERENCES app.categoria_financiera (tenant_id, id),
  FOREIGN KEY (tenant_id, centro_costo_id) REFERENCES app.centro_costo (tenant_id, id),
  FOREIGN KEY (tenant_id, cliente_id) REFERENCES app.objeto (tenant_id, id),
  FOREIGN KEY (tenant_id, proyecto_id) REFERENCES app.objeto (tenant_id, id)
);
CREATE UNIQUE INDEX presupuesto_linea_unica ON app.presupuesto_linea (
  version_id, categoria_id, periodo,
  coalesce(centro_costo_id, '00000000-0000-0000-0000-000000000000'::uuid),
  coalesce(cliente_id, '00000000-0000-0000-0000-000000000000'::uuid),
  coalesce(proyecto_id, '00000000-0000-0000-0000-000000000000'::uuid));

-- Escenarios: simulador aislado. Guarda una copia lógica de los datos a la fecha base y sus variables;
-- nunca escribe en las tablas reales (FIN.R05).
CREATE TABLE app.escenario (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES app.tenant (id),
  nombre           text NOT NULL CHECK (length(btrim(nombre)) BETWEEN 1 AND 120),
  tipo             text NOT NULL CHECK (tipo IN ('optimista', 'conservador', 'pesimista', 'otro')),
  fecha_base       date NOT NULL,
  meses            int NOT NULL CHECK (meses BETWEEN 1 AND 36),
  moneda           char(3) NOT NULL,
  variables        jsonb NOT NULL,
  copia            jsonb NOT NULL,
  version          int NOT NULL DEFAULT 1,
  creado_por       uuid NOT NULL REFERENCES app.usuario (id),
  creado_en        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);

-- Extractos bancarios importados (Excel/CSV, solo con importación habilitada). Cada línea tiene una
-- huella: reimportar el mismo archivo no duplica.
CREATE TABLE app.importacion_extracto (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL,
  cuenta_id    uuid NOT NULL,
  archivo      text NOT NULL CHECK (length(archivo) <= 200),
  filas        int NOT NULL,
  nuevas       int NOT NULL,
  duplicadas   int NOT NULL,
  creado_por   uuid NOT NULL REFERENCES app.usuario (id),
  creado_en    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, cuenta_id) REFERENCES app.cuenta_financiera (tenant_id, id)
);

CREATE TABLE app.linea_extracto (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL,
  cuenta_id      uuid NOT NULL,
  importacion_id uuid NOT NULL,
  fecha          date NOT NULL,
  monto          numeric(24, 6) NOT NULL CHECK (monto <> 0),
  descripcion    text NOT NULL CHECK (length(descripcion) <= 300),
  referencia     text CHECK (length(referencia) <= 120),
  contraparte    text CHECK (length(contraparte) <= 120),
  huella         text NOT NULL,
  ignorada       boolean NOT NULL DEFAULT false,
  creado_en      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (cuenta_id, huella),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, cuenta_id) REFERENCES app.cuenta_financiera (tenant_id, id),
  FOREIGN KEY (tenant_id, importacion_id) REFERENCES app.importacion_extracto (tenant_id, id)
);

-- Vínculo entre una línea del extracto y un movimiento, total o parcial. Revertir deja rastro.
CREATE TABLE app.conciliacion (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL,
  linea_id       uuid NOT NULL,
  movimiento_id  uuid NOT NULL,
  monto          numeric(24, 6) NOT NULL CHECK (monto > 0),
  creado_por     uuid NOT NULL REFERENCES app.usuario (id),
  creado_en      timestamptz NOT NULL DEFAULT now(),
  revertida_en   timestamptz,
  revertida_por  uuid REFERENCES app.usuario (id),
  FOREIGN KEY (tenant_id, linea_id) REFERENCES app.linea_extracto (tenant_id, id),
  FOREIGN KEY (tenant_id, movimiento_id) REFERENCES app.movimiento (tenant_id, id)
);
CREATE UNIQUE INDEX conciliacion_vigente ON app.conciliacion (linea_id, movimiento_id) WHERE revertida_en IS NULL;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['categoria_financiera', 'centro_costo', 'cuenta_financiera', 'config_financiera', 'cuenta_por_pagar', 'pago',
                           'movimiento', 'presupuesto', 'presupuesto_version', 'presupuesto_linea', 'escenario', 'importacion_extracto',
                           'linea_extracto', 'conciliacion'] LOOP
    EXECUTE format('ALTER TABLE app.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I ON app.%I FOR ALL TO plataforma_app
                      USING (tenant_id = app.tenant_actual()) WITH CHECK (tenant_id = app.tenant_actual())', t || '_empresa', t);
  END LOOP;
END
$$;
GRANT SELECT, INSERT, UPDATE ON app.categoria_financiera, app.centro_costo, app.cuenta_financiera, app.config_financiera,
  app.cuenta_por_pagar, app.pago, app.movimiento, app.presupuesto, app.presupuesto_version, app.escenario,
  app.importacion_extracto, app.linea_extracto, app.conciliacion TO plataforma_app;
-- Las líneas de un borrador de presupuesto se reemplazan completas al guardarlo.
GRANT SELECT, INSERT, DELETE ON app.presupuesto_linea TO plataforma_app;

-- Down Migration
REVOKE ALL ON app.categoria_financiera, app.centro_costo, app.cuenta_financiera, app.config_financiera, app.cuenta_por_pagar,
  app.pago, app.movimiento, app.presupuesto, app.presupuesto_version, app.presupuesto_linea, app.escenario,
  app.importacion_extracto, app.linea_extracto, app.conciliacion FROM plataforma_app;
DROP TABLE app.conciliacion;
DROP TABLE app.linea_extracto;
DROP TABLE app.importacion_extracto;
DROP TABLE app.escenario;
DROP TABLE app.presupuesto_linea;
DROP TABLE app.presupuesto_version;
DROP TABLE app.presupuesto;
DROP TABLE app.movimiento;
ALTER TABLE app.cobro DROP CONSTRAINT cobro_cuenta;
ALTER TABLE app.cobro DROP COLUMN cuenta_id;
ALTER TABLE app.cobro DROP CONSTRAINT cobro_tenant_id;
DROP TABLE app.pago;
ALTER TABLE app.correlativo DROP CONSTRAINT correlativo_clave_check;
ALTER TABLE app.correlativo ADD CONSTRAINT correlativo_clave_check CHECK (clave IN ('cotizacion', 'venta'));
DROP TABLE app.cuenta_por_pagar;
DROP TABLE app.config_financiera;
DROP TABLE app.cuenta_financiera;
DROP TABLE app.centro_costo;
DROP TABLE app.categoria_financiera;
