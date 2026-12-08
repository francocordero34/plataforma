# Registro de cambios de requisitos

Según 06§6 de la especificación: todo cambio de requisito registra ID, origen, fecha, razón e impacto en plan, seguridad, costos y pruebas. Las restricciones comerciales no se modifican sin aprobación.

| Fecha | ID | Origen | Cambio | Razón | Impacto (plan / seguridad / costos / pruebas) |
|---|---|---|---|---|---|
| 2026-12-08 | — | Especificación v1.0 | Línea base inicial | Inicio del proyecto | — |
| 2026-12-08 | PLAN.R01, C-02, C-03 | Registro de decisiones | El administrador y los consultores cuentan dentro del límite de usuarios FREE; parámetro `consultor_cuenta_como_usuario` (por defecto sí) | Lectura literal de «máximo dos usuarios»; reversible | Plan: ninguno · Seguridad: ninguno · Costos: ninguno · Pruebas: `plan-free.test.ts` |
| 2026-12-08 | PLAN.R01, C-06 | Registro de decisiones | Activación = creación de la empresa; fin = misma fecha seis meses calendario después, en la zona horaria de la empresa | La especificación no define «activación» | Pruebas: `plan-free.test.ts` |
| 2026-12-08 | PLAN.R08 | Plan de entregas | El paso a modo consulta al vencer FREE se adelanta de la fase 10 a la 1 (solo el cálculo y la denegación de edición) | Costo mínimo y evita deuda en el servicio de políticas | Plan: 10c más pequeña · Pruebas: `politicas.test.ts`, `plan-free.test.ts` |
| 2026-12-08 | CORE.R08, DP-18 | Fase 2f | Modo de redondeo por empresa (`mitad_arriba`, `mitad_par` o `truncar`); por omisión `mitad_arriba`, a los decimales ISO 4217 de cada moneda. Los totales suman montos ya redondeados | La especificación pide una política explícita pero no la fija. Es un valor técnico, no comercial, y se puede cambiar | Plan: ninguno · Seguridad: ninguno · Costos: ninguno · Pruebas: `dinero-recursos.test.ts` |
| 2026-12-08 | CORE.R12 | Fase 2h | Una automatización actúa con los permisos actuales de quien la creó; si esa persona pierde el acceso o la empresa queda en modo consulta, no actúa y queda anotado | La especificación pide aplicar mínimo privilegio también a automatizaciones (02§5) sin fijar con qué identidad actúan | Seguridad: evita que una automatización sobreviva a una revocación · Pruebas: `automatizaciones.test.ts` |
