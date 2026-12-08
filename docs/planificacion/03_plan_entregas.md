# Plan de entregas verificables

**Versión:** 0.1 · 8-dic-2026 · borrador para revisión de Frank.
**Base:** 06§2 (fases), 06§3 (aceptación), `01_matriz_requisitos.md` y `02_registro_decisiones.md`.

## Reglas del plan

1. Cada entrega es un corte pequeño y revisable: un conjunto de commits con pruebas automáticas, documentación y una lista de evidencias (resultado de pruebas, capturas o informe).
2. Nada se declara terminado sin cumplir la definición de 06§6: implementación, autorización y licencias comprobadas, pruebas, documentación, auditoría cuando corresponda y sin fallos críticos conocidos. Una simulación no cuenta como integración real.
3. El estado de cada requisito se mantiene en el repositorio como Cumplido / Parcial / Simulado / Bloqueado / Pendiente.
4. Solo datos sintéticos en desarrollo y pruebas. Ningún servicio real (SII, banco, correo, pasarela, IA con datos reales) se conecta sin autorización expresa.
5. Al cerrar cada fase se revisa con Frank antes de seguir. Abrir un piloto es una decisión, no una consecuencia automática (06§6).

---

## Fase 0 · Diseño, evaluación y base del repositorio

**Condición de avance (06§2):** arquitectura simple, plan de pruebas, estimación de costo con supuestos, sin SII real.

| Entrega | Qué se entrega | Cómo se verifica | Requisitos |
|---|---|---|---|
| E0.1 | Repositorio privado con estructura de monorepo, README, licencia propietaria, plantilla de ADR, registro de cambios de requisitos y estos tres documentos versionados | El repositorio existe, es privado y contiene los documentos | CORE.R33, ADR-000 |
| E0.2 | Evaluación de stack: tabla de candidatos con versión, licencia, mantenimiento, seguridad y costo (Node, PostgreSQL, ORM/migraciones, decimal, PDF, Gantt, React Flow, pg-boss, autenticación/MFA, S3 local). ADR-001 a ADR-020 pasan a Aceptado o Cambiado | Cada dependencia elegida tiene licencia compatible documentada | CORE.R29, R33, SEC.R14 |
| E0.3 | Diseño técnico: diagrama de contexto y de módulos, modelo de datos inicial de las entidades universales, convenciones de API versionada, estrategia multi-tenant y de eventos | Revisión del documento contra 02§1–§3 | CORE.R03, R28, R29 |
| E0.4 | Modelo de amenazas (STRIDE) por superficie: autenticación, aislamiento de tenants, enlaces públicos, consola interna, IA (inyección de instrucciones), conectores, exportaciones, trabajos | Cada amenaza tiene control y prueba asociada | SEC.R14, AI.R07 |
| E0.5 | Plan de pruebas: niveles (unitarias, integración, aceptación), cada ID de 06§3 mapeado a una suite, generador de datos sintéticos y suite automática de acceso cruzado entre tenants | Mapa completo de los 30 criterios de 06§3 | Todos |
| E0.6 | Estimación de costo con supuestos: dos o tres alternativas de infraestructura para desarrollo/pruebas, contrastadas con el objetivo de menos de CLP 100.000/mes, sin contratar nada | Informe con supuestos explícitos | COST.R01, DP-12 |
| E0.7 | Backlog: historias de usuario y criterios para las fases 1 y 2; épicas para el resto | Cada historia referencia IDs de requisito | 06§1 |
| E0.8 | Esqueleto ejecutable: entorno local con contenedores (PostgreSQL, S3 local), aplicación vacía con verificación de salud, migración inicial, CI con lint, pruebas, escaneo de vulnerabilidades y licencias | CI en verde; `levantar → probar` documentado | CORE.R31, ADR-018 |
| E0.9 | Revisión de cierre de fase con Frank: decisiones pendientes actualizadas y contradicciones confirmadas | Frank aprueba pasar a fase 1 | 06§6 |

**Dependencia para empezar:** el repositorio privado (DP-17). E0.2 a E0.7 son documentos y pueden avanzar en paralelo mientras se crea.

---

## Fases 1 a 11

Orden de 06§2 con los ajustes de ADR-019 (marcados ⚑).

| Fase | Cortes verificables | Aceptación que debe pasar | Depende de |
|---|---|---|---|
| 1 · Identidad y tenant | 1a registro e inicio de sesión con sesiones revocables · 1b tenants, membresías y RLS · 1c MFA · 1d auditoría append-only · 1e servicio de políticas con entitlements configurables (sin UI) ⚑ · 1f telemetría base seudonimizada ⚑ · 1g ciclo FREE inicial (6 meses, 2 usuarios) | SEC-01, SEC-02, SEC-03 (parte interna), CORE-01, PLAN-03 (FREE), PLAN-01 (eliminar) | F0 |
| 2 · Motor universal | 2a tipos de objeto, campos y relaciones con JSON Schema versionado · 2b vistas sobre el mismo objeto · 2c procesos y transiciones · 2d eventos, outbox, idempotencia, deshacer · 2e motor de resolución de valores · 2f recursos y uso · 2g papelera | CORE-03, CORE-04, CORE-05, CORE-06 | F1 |
| 3 · UI y onboarding | 3a estructura de navegación y accesibilidad base · 3b vistas Kanban/tabla/formulario · 3c corte mínimo de la pasarela de IA con proveedor simulado ⚑ · 3d onboarding con progreso real, medición de tiempo y plantilla básica de respaldo | CORE-02 | F2 |
| 4 · Comercial | 4a clientes y catálogo · 4b cotización con precios resueltos · 4c PDF · 4d enlace público y aprobación sin cuenta · 4e venta/proyecto idempotente y cobros parciales · 4f oportunidades y márgenes | COM-01, PLAN-01 (PDF), SEC-04 (enlaces) | F2, F3 |
| 5 · Financiera | 5a movimientos, CxC/CxP y caja · 5b presupuesto y versiones · 5c escenarios aislados · 5d importación bancaria y conciliación (con entitlement) · 5e exportación con derecho | FIN-01, FIN-02, FIN-03 | F4 |
| 6 · Proyectos y Procesos | 6a proyectos, tareas y dependencias · 6b Gantt y diagrama · 6c recursos y horas · 6d costeo ABC con drivers simples y conciliación · 6e indicadores | PROY-01 | F2, F4 |
| 7 · Consultoría | 7a cartera autorizada y revocación · 7b matriz mensual con columna fija · 7c detalle de celda · 7d generación del siguiente período · 7e avance, filtros y recordatorios | CONS-01, CONS-02, SEC-02 | F1, F2 |
| 8 · SII simulado | 8a interfaz de conector y flags · 8b adaptador RCV simulado con dedup y rectificaciones · 8c asociación con ventas/pagos · 8d simulador F29 con faltantes y diferencias (reglas de ejemplo rotuladas) · 8e puerta de habilitación documentada. Conexión real solo si DP-08 se resuelve | SII-01, SII-02 | F5. No bloquea fases 9–11 |
| 9 · IA y automatizaciones | 9a herramientas tipadas con permisos del usuario · 9b consultas con citas de datos y período · 9c aprobación y auditoría de acciones sensibles · 9d editor de automatizaciones con simulación y protección de ciclos · 9e presupuesto y medición por tenant | AI-01, AI-02, PLAN-04 (IA) | F2–F7 |
| 10 · Planes y consola | 10a consola separada con MFA y break-glass · 10b planes y límites editables sin deploy · 10c expiración FREE y modo consulta · 10d permisos granulares pagados · 10e ingresos, costos y consumo · 10f fichas, búsqueda, aniversarios y alertas · 10g campañas simuladas | PLAN-01 a PLAN-04, OPS-01 a OPS-03, SEC-03 | F1, F9 |
| 11 · Integración y piloto | 11a pruebas de extremo a extremo · 11b carga según perfil de piloto · 11c copias cifradas y restauración real · 11d revisión de amenazas y dependencias · 11e informe de costos · 11f lista de riesgos residuales con dueño | SEC-04, PERF-01, COST-01 y regresión completa | Todo |

Cada fase termina con: suite de aceptación en verde, estado de requisitos actualizado, documentación de uso/operación y revisión con Frank.

---

## Qué se necesita de Frank para empezar la fase 0

Solo una cosa bloquea: **dónde vive el código**. La especificación pide un repositorio privado (01§5, 06§1). Propuesta más simple:

1. Crear una cuenta gratuita en GitHub (github.com), si no tiene una.
2. Conectarla a Claude en https://claude.ai/connect-github.
3. Claude crea el repositorio privado `plataforma`, sube estos documentos y empieza la fase 0.

Alternativa sin GitHub: empezar en una carpeta de su computador como repositorio local y subirlo a GitHub más adelante. Funciona, pero no tiene CI ni respaldo fuera del equipo, así que solo se recomienda como paso temporal.

Además, antes de usar datos o código sensibles conviene que Frank revise las condiciones de privacidad del proveedor de IA y del asistente de código (01§5, DP-11, DP-17). Para la fase 0 no hace falta, porque solo se usan documentos y datos sintéticos.
