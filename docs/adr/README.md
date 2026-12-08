# Decisiones de arquitectura (ADR)

El detalle de cada decisión está resumido en `docs/planificacion/02_registro_decisiones.md` (parte A). Cada ADR pasa a su propio archivo (`NNNN-titulo.md`, plantilla en `0000-plantilla.md`) cuando cambia o cuando se implementa por primera vez.

| ADR | Tema | Estado | Nota tras la evaluación de stack (E0.2) |
|---|---|---|---|
| 000 | Formato de ADR y control de cambios | Aceptada | Implementado en este directorio y `docs/requisitos/cambios.md` |
| 001 | Monolito modular | Propuesta | Módulos detallados en E0.3 |
| 002 | TypeScript en servidor y cliente | Aceptada | Node 26 LTS en CI; TypeScript 7.0 (compilador nativo) desde el PR 4, con tipos y pruebas en verde |
| 003 | PostgreSQL + JSONB con JSON Schema | Aceptada | PostgreSQL 18; Ajv para esquemas de usuario. Fase 1 usa SQL parametrizado con `pg`; Kysely se incorpora cuando las consultas dinámicas del motor (fase 2) lo justifiquen |
| 004 | Multi-tenant con RLS | Aceptada | Rol `plataforma_app` sin BYPASSRLS creado en la migración base |
| 005 | pg-boss + outbox | Aceptada en parte | Outbox implementado (migración `eventos`, `app.reclamar_eventos` con `SKIP LOCKED`, consumidores idempotentes). pg-boss queda diferido: la tabla outbox basta como cola mientras no haya trabajos programados. Desde la fase 4 el servidor entrega el outbox con un publicador periódico (`OUTBOX_INTERVALO_MS`) |
| 006 | Eventos de dominio y concurrencia optimista | Aceptada | If-Match/ETag en objetos; eventos `objeto.creado`/`objeto.actualizado` escritos en la misma transacción; deshacer como versión compensatoria |
| 007 | Dinero decimal | Aceptada | `numeric` + decimal.js (`src/plataforma/dinero.ts`); cotizaciones, ventas y cobros sin floats |
| 008 | Fechas de negocio y UTC | Propuesta | — |
| 009 | Motor de resolución de valores | Aceptada | Función pura `src/resolucion/motor.ts`; reglas en `app.regla_valor` (niveles pro, cliente, general); el nivel producto es la ficha. Las cotizaciones (fase 4) usan `resolverCampo` para el precio de cada línea; descuentos e impuestos se aplican después, en `src/comercial/calculo.ts` |
| 010 | Entitlements atómicos y servicio de políticas | Aceptada | Servicio `src/politicas`; planes versionados en base con ajustes por empresa |
| 011 | Modelo de permisos | Propuesta | — |
| 012 | Auditoría append-only con hash | Aceptada | Implementada en la migración `mfa_auditoria` |
| 013 | Pasarela de IA | Aceptada | `src/ia/pasarela.ts`: proveedor intercambiable, salida validada, tiempo máximo, presupuesto y registro sin contenido. Solo existe el proveedor simulado (`IA_PROVEEDOR=simulado`); uno real requiere autorización |
| 014 | Conectores y SII simulado | Propuesta | — |
| 015 | Consola interna separada | Propuesta | — |
| 016 | Almacenamiento S3 | Propuesta | SeaweedFS (Apache-2.0) en desarrollo; MinIO descartado (AGPL, sin mantenimiento comunitario) |
| 017 | Telemetría propia | Aceptada | Tabla `telemetria_evento`, solo inserción, seudónimos HMAC |
| 018 | CI y entornos | Aceptada | Workflow `.github/workflows/ci.yml` |
| 019 | Orden de fases ajustado | Propuesta | — |
| 020 | Nombre técnico `plataforma` | Aceptada | Repositorio creado con ese nombre |
| 021 | Cotizaciones versionadas, PDF en servidor y enlaces públicos | Aceptada | [0021-documentos-comerciales.md](0021-documentos-comerciales.md) |
| 022 | Finanzas operativas: caja única, presupuesto versionado, escenarios aislados, extractos como evidencia | Aceptada | [0022-finanzas-operativas.md](0022-finanzas-operativas.md) |
| 023 | Órdenes de compra a proveedores, con PDF, enlace y paso a cuentas por pagar | Aceptada | [0023-ordenes-de-compra.md](0023-ordenes-de-compra.md) |

Frank aprobó la fase 0 (PR 1, 2026-12-08). Las propuestas pasan a «Aceptada» al implementarse por primera vez, con su prueba.
