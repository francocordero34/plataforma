# Estado de requisitos

Estados (06§1): **Cumplido**, **Parcial**, **Simulado**, **Bloqueado**, **Pendiente**. Solo se listan los que dejaron de estar Pendientes. Un requisito es Cumplido cuando tiene una prueba automática que nombra su ID o su criterio de aceptación.

| Requisito | Estado | Evidencia | Falta |
|---|---|---|---|
| CORE.R01 | Parcial | `test/aceptacion/registro.test.ts` (CORE-01) | Suscripción FREE de 6 meses (1g) |
| CORE.R02 | Parcial | `test/seguridad/acceso-cruzado.test.ts` | Licencia por empresa (1e/1g) |
| SEC.R01 | Cumplido | `test/seguridad/revocacion.test.ts`, `test/seguridad/mfa.test.ts` | — |
| SEC.R02 | Parcial | `test/seguridad/mfa.test.ts` (TOTP, recuperación, antirrepetición, bloqueo de desafío) | Obligatoriedad para cuentas internas (llegan con la consola, fase 10) |
| CORE.R16 | Parcial | `test/seguridad/auditoria.test.ts` (append-only, cadena de hash, sin datos sensibles) | Período de retención (DP-05) y consulta para administradores |
| SEC.R03 | Parcial | `test/seguridad/acceso-cruzado.test.ts` (sin contexto no se ve nada) | Trabajos, archivos, búsqueda, IA (fases siguientes) |
| SEC.R04 | Cumplido para las tablas actuales | `test/seguridad/acceso-cruzado.test.ts` (RLS) | Cada tabla nueva |
| SEC.R05 | Cumplido para las rutas actuales | Suite `acceso-cruzado` recorre toda ruta con `:empresaId` | Cada ruta nueva |
| SEC.R06 | Parcial | `revocacion.test.ts`: sesión, todas las sesiones, membresía | Archivos, trabajos, búsqueda, IA |
| SEC.R08 | Parcial | Rate limit en registro e inicio de sesión | Límites en enlaces públicos (fase 4) |
| SEC.R09 | Parcial | Redacción de cookies y claves en logs | Revisión con telemetría (1f) |
