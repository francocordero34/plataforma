# Registro de decisiones técnicas, pendientes y contradicciones

**Versión:** 0.1 · 8-dic-2026 · borrador para revisión de Frank.
**Base:** «Paquete de desarrollo» v1.0 y la matriz `01_matriz_requisitos.md`.

Este registro tiene tres partes:

- **A. Decisiones técnicas (ADR)** que Claude propone para construir. Son reversibles y técnicas; ninguna fija precios, límites ni reglas comerciales. Quedan en estado *Propuesta* hasta que la evaluación de stack de la fase 0 las confirme o las cambie.
- **B. Decisiones pendientes** que no le corresponden a Claude (negocio, legal, SII, proveedores). Se construyen como parámetros configurables y no bloquean el resto.
- **C. Contradicciones y ambigüedades** encontradas al leer los siete documentos, con su resolución según la precedencia de 01§4.

**Regla de precedencia aplicada (01§4):** (1) seguridad, integridad y cumplimiento son ineludibles; (2) las resoluciones expresas de 06§5 y las decisiones más recientes prevalecen; (3) el documento maestro prevalece sobre los complementarios, que lo detallan; (4) si el conflicto sigue abierto, se documenta y se elige la implementación reversible o se detiene solo el componente afectado. Nunca se inventa una decisión de negocio.

---

## A. Decisiones técnicas propuestas (ADR)

Formato completo de cada ADR (contexto, decisión, alternativas, consecuencias, requisitos afectados) se escribirá en `docs/adr/` del repositorio en la fase 0. Aquí va el resumen.

| ADR | Decisión propuesta | Por qué | Alternativa considerada | Requisitos |
|---|---|---|---|---|
| ADR-000 | Usar ADR en Markdown dentro del repositorio y un registro de cambios de requisitos con ID, origen, fecha, razón e impacto (plan, seguridad, costos, pruebas) | Lo exige 06§6 | — | 06§6 |
| ADR-001 | Monolito modular con módulos: identidad, catálogo de objetos, procesos, recursos/costos, documentos, finanzas, integraciones, IA, licencias y consola interna. Reglas de dependencia entre módulos verificadas en CI | 02§1, principio 10 | Microservicios (descartado: prematuro y más caro) | CORE.R29 |
| ADR-002 | TypeScript en servidor y cliente (Node.js LTS + React) | React y pg-boss, candidatos de la especificación, son del ecosistema JavaScript; un solo lenguaje reduce costo y permite compartir tipos y validaciones entre API, UI e IA | Python/Django + React (dos lenguajes, pg-boss no aplica) | CORE.R28, R32 |
| ADR-003 | PostgreSQL como base única: tablas relacionales para identidad, permisos, relaciones y datos críticos; JSONB para atributos extensibles validados con JSON Schema versionado | 02§1 | Base documental (descartada: pierde integridad relacional) | CORE.R03–R05 |
| ADR-004 | Multi-tenant en esquema compartido: `tenant_id` obligatorio en toda tabla de negocio, RLS en PostgreSQL activada por sesión + autorización en la aplicación. Prueba automática de acceso cruzado en cada endpoint nuevo | 02§5, SEC-01 | Esquema o base por tenant (más costo operativo; se reevalúa si hay requisito contractual) | SEC.R03–R05 |
| ADR-005 | Trabajos asíncronos con pg-boss sobre PostgreSQL y outbox transaccional; claves de idempotencia en todo efecto. Temporal solo si volumen/duración lo justifican | 02§1, 02§3 | Redis/BullMQ (suma un servicio); Temporal (prematuro) | CORE.R10, CORE-06 |
| ADR-006 | Eventos de dominio persistidos + concurrencia optimista (columna de versión). Deshacer por eventos compensatorios. Sin event sourcing completo | 02§3 | Event sourcing (descartado por la propia especificación) | CORE.R10, R14 |
| ADR-007 | Dinero: `NUMERIC` en PostgreSQL y librería decimal en la aplicación; moneda ISO 4217 en cada monto; redondeo por moneda declarado en configuración (CLP sin decimales como valor inicial configurable); tipo de cambio como entidad con fecha, fuente y monedas | 02§2 | Enteros en unidad mínima (válido, pero complica tasas de cambio) | CORE.R08, FIN-03 |
| ADR-008 | Fechas: `date` para fecha de negocio y `timestamptz` UTC para instantes; zona `America/Santiago` como valor inicial configurable por tenant | 02§2 | — | CORE.R09 |
| ADR-009 | Motor de resolución de valores por campo que devuelve valor + `ValueOrigin` (nivel, regla, versión). Estado de campo explícito: `auto`, `manual`, `manual_nulo`, `manual_vacío`; «sin cambio» no se persiste. Conflictos ambiguos se detectan al publicar una regla | 02§4 | Precio calculado solo en cliente (prohibido: cálculos en servidor) | CORE.R17–R19, CORE-05 |
| ADR-010 | Entitlements atómicos (`export.general`, `import.bulk`, `rules.advanced`, `vertical.com`, etc.). Planes = paquetes configurables y versionados en base de datos, con vigencia. Un único servicio de políticas decide capacidades y permisos, y lo usan UI, API, IA, reglas, importaciones y trabajos. PRO/FULL son solo etiquetas | 01§4, 04§1, PLAN-01 | Chequeos dispersos por módulo (riesgo de bypass) | PLAN.R02–R06, R14–R16 |
| ADR-011 | Permisos Ver/Editar/Eliminar/Sin permiso con denegación por defecto; herencia vertical → proceso → objeto → campo; editar ⇒ ver; eliminar exige ver + eliminar; denegación específica prevalece. En FREE la política está fijada (ver+editar, sin eliminar) | 04§2 (propuesta técnica), 06§5.6 | — | PLAN.R17–R19 |
| ADR-012 | Auditoría en tabla append-only separada, sin permisos de UPDATE/DELETE para la aplicación, con encadenamiento por hash para detectar alteraciones | 02§3 | Servicio externo de logs (costo y dependencia) | CORE.R16, SEC-03 |
| ADR-013 | Pasarela interna de IA: interfaz única por proveedor, herramientas tipadas que llaman la misma API con los permisos del usuario, medición por petición/modelo/tenant, timeouts y degradación. En desarrollo y pruebas se usa un proveedor simulado; ningún dato real va a modelos | 02§6, 01§5 | Llamar al proveedor directamente desde cada módulo | AI.R04, R09–R12 |
| ADR-014 | Conectores con interfaz común (capacidades declaradas, autorización, estado, sincronización, auditoría). SII se implementa solo con adaptador simulado y feature flags separados (simulación / real / consulta oficial / presentación), con la presentación sin implementar | 05§2, 05§5 | — | SII.R01, R12–R16 |
| ADR-015 | Consola interna como aplicación separada dentro del mismo repositorio, con su propio login, roles internos, MFA obligatorio y sin consultas directas a datos de clientes; acceso excepcional (break-glass) con propósito, tiempo límite y auditoría | 04§3, 02§5 | Sección de administración dentro de la app cliente (mezcla roles) | OPS.R01, SEC.R11–R12 |
| ADR-016 | Almacenamiento compatible con S3 a través de una interfaz propia; en desarrollo, un servidor S3 local de licencia compatible (a elegir en fase 0, cuidando que no sea AGPL) | 02§1, 01§5 | Sistema de archivos local (no prueba enlaces temporales) | CORE.R30 |
| ADR-017 | Telemetría propia en PostgreSQL (tabla de eventos seudonimizados) al inicio; se reevalúa una herramienta externa si el volumen lo justifica | 04§3, costo | SaaS de analítica (costo y privacidad) | OPS.R10 |
| ADR-018 | CI con pruebas, lint, escaneo de vulnerabilidades y verificación de licencias en cada cambio; entornos desarrollo / pruebas / producción separados; secretos fuera del repositorio | 02§1, 06§1 | — | CORE.R31, R33 |
| ADR-019 | Orden de fases ajustado (ver C-09): fase 1 incluye telemetría base y entitlements configurables sin UI; fase 3 incluye un corte mínimo de la pasarela de IA para el onboarding | 06§2 permite ajustar por ADR | Orden literal (onboarding con IA antes de existir la capa de IA) | CORE-02, PLAN-04 |
| ADR-020 | Nombre técnico neutro provisional para repositorio y código: `plataforma`. Marca y textos de marca en configuración | 06§4 | — | CORE.R27 |

**Versiones y librerías concretas** (versión de Node, de PostgreSQL, ORM o herramienta de migraciones, librería de PDF, de Gantt, de autenticación/MFA, servidor S3 local) no se fijan aquí: se evalúan en la fase 0 por licencia, mantenimiento, seguridad y costo (02§1). Riesgo conocido: varias librerías de Gantt son comerciales o GPL; si no hay una compatible, el Gantt se construye sobre una base MIT.

---

## B. Decisiones pendientes (no son de Claude)

Se construyen como parámetros o puntos de extensión. Ninguna bloquea el inicio salvo donde se indica.

| ID | Tema | Qué falta decidir | Qué hace el sistema mientras tanto | Bloquea |
|---|---|---|---|---|
| DP-01 | Nombre y marca | Nombre comercial, logo, texto «Creado con [nombre]» | Nombre técnico neutro; marca en configuración | Nada |
| DP-02 | PRO / FULL | Qué entitlements incluye cada etiqueta y si coinciden | Entitlements sueltos; paquetes configurables | Venta, no desarrollo |
| DP-03 | Precios, descuentos, renovación, límites de consumo | Valores | Parámetros sin valores por defecto comerciales | Venta |
| DP-04 | Usuarios del plan pagado | Cantidad | Parámetro por plan | Venta |
| DP-05 | Plazo de modo consulta y retención tras FREE | Plazo y política de borrado | Modo consulta sin plazo de borrado; nada se borra por impago | Nada en desarrollo; sí antes de producción |
| DP-06 | Extracción puntual pagada y crédito por upgrade | Si se ofrece, precio, fórmula | Capacidad configurable sin tarifa | Venta |
| DP-07 | Pasarela de cobro SaaS | Proveedor, fiscalidad, reembolsos, reconocimiento de ingresos | Contrataciones registradas manualmente en la consola (ver C-08) | Cobro automático |
| DP-08 | SII | Autorización, método permitido, reglas tributarias vigentes revisadas por especialista | Solo datos sintéticos, rotulados «Datos simulados» | Conexión real y F29 con reglas reales |
| DP-09 | Contingencia RCV para FREE | Si existe algún mecanismo de contingencia en FREE | FREE sin importación de archivo RCV (ver C-01) | Nada |
| DP-10 | Impuestos en cotizaciones | Qué impuestos, tasas y exenciones aplicar | Tasa de impuesto como dato configurable por producto/tenant, sin valor inventado; se propone confirmar IVA como valor inicial | Cotizaciones con impuesto |
| DP-11 | Proveedor de IA | Proveedor(es), contrato, condiciones de privacidad y retención | Proveedor simulado en desarrollo | Onboarding con IA real |
| DP-12 | Infraestructura | Nube, región, capacidad, RPO/RTO, presupuesto real | Contenedores portables; alternativas con costo en fase 0 | Despliegue de pruebas en nube |
| DP-13 | Costeo avanzado | Drivers, reglas de distribución y bases financieras | Drivers simples deterministas (horas, unidades, porcentaje) | Métodos avanzados |
| DP-14 | Privacidad y comunicaciones | Normativa aplicable, políticas de datos, contactos comerciales, accesos excepcionales | Telemetría mínima seudonimizada; campañas solo simuladas | Producción y campañas reales |
| DP-15 | Telemetría | Retención, definición de sesión, métricas, ventanas de alerta | Valores técnicos sugeridos (30 min, 60 días) como parámetros | Nada |
| DP-16 | Reglas y roles | Herencia por campo, desempate interno, papelera, ámbitos de administración y exportación | ADR-011 y papelera reversibles | Nada |
| DP-17 | Asistente de código y repositorio | Dónde vive el repositorio privado y condiciones de privacidad del asistente de código (01§5) | — | **Inicio de la fase 0 (repositorio)** |
| DP-18 | Redondeo monetario | Modo de redondeo (mitad hacia arriba, al par o truncar) y si se redondea por línea o sobre el total | Por línea, a los decimales ISO 4217, `mitad_arriba` configurable por empresa (2f) | Nada |

---

## C. Contradicciones y ambigüedades

### Ya resueltas por la especificación (06§5)

Se aplican tal cual y no se reabren: FREE restringido prevalece sobre la versión inicial (06§5.1); datos entre empresas solo por membresía/cartera (§5.2); facturación es ejemplo, no DTE (§5.3); RCV es requisito pero el acceso real no es prerrequisito de desarrollo (§5.4); edición manual prevalece y cliente antes que producto (§5.5); FREE ver+editar sin eliminar (§5.6); aniversario y renovación separados, 60 días configurable (§5.7); plazo de onboarding es objetivo, no espera (§5.8); exportar ≠ dump de base (§5.9); stack y valores técnicos son propuestas (§5.10).

### Nuevas, encontradas en esta lectura

| ID | Hallazgo | Dónde | Resolución aplicada | Estado |
|---|---|---|---|---|
| C-01 | El RCV es requisito para FREE (01§3), pero mientras no haya sincronización real FREE tampoco puede importar archivos RCV (05§2). En la práctica, FREE no tendrá datos RCV reales durante el MVP | 01§3, 05§2 | Se respeta la restricción más específica y posterior: FREE ve el RCV simulado y el estado «pendiente de habilitación». Cualquier contingencia FREE queda en DP-09 | Abierta, no bloquea |
| C-02 | FREE permite «máximo dos usuarios», pero no dice si un consultor con acceso autorizado (CONS) ocupa uno de esos cupos | 01§4, 03§5 | Implementación reversible: el consultor cuenta como membresía y el límite es un parámetro; regla configurable `consultor_cuenta_como_usuario` | Requiere decisión comercial |
| C-03 | Tampoco se dice si el administrador es uno de los dos usuarios FREE | 01§4, 04§2 | Se asume que sí (lectura literal de «máximo dos usuarios»); parámetro configurable | Confirmar |
| C-04 | La matriz de consultoría lista «clientes autorizados», pero también dice que aparecer en la matriz no da acceso. No queda claro si se puede seguir a un cliente que no tiene espacio en la plataforma | 03§5 | Cada fila es un objeto «cliente de consultoría» en el espacio del consultor; puede vincularse opcionalmente a un espacio autorizado. Sin vínculo, solo hay datos propios del consultor | Confirmar |
| C-05 | «Dos meses antes del aniversario» y «próximos 60 días» no son lo mismo (dos meses calendario ≠ 60 días) | 04§3, 06§3 OPS-02 | Ventana configurable en días o meses; valor inicial 60 días (criterio operativo explícito); fecha de aniversario por calendario; 29 de febrero → 28 de febrero en años no bisiestos (propuesta, configurable) | Propuesta técnica |
| C-06 | «Seis meses desde activación»: no se define «activación» | 01§4, 06§3 CORE-01 | Activación = creación del espacio FREE; fin = misma fecha seis meses calendario después; ambas fechas guardadas | Confirmar |
| C-07 | 01§5 prohíbe enviar información real de clientes a modelos «por defecto», pero la IA en producción (onboarding, consultas) necesita datos del cliente | 01§5, 02§6 | Se interpreta «por defecto» como: en desarrollo y pruebas nunca; en producción solo con proveedor cuyas condiciones de privacidad estén verificadas (DP-11) y con datos mínimos | Requiere validación |
| C-08 | El MVP incluye «licencia y consola interna» con contratación de planes, pero no hay pasarela elegida | 01§3, 04§1 | En el MVP las contrataciones se registran manualmente en la consola (auditadas); la capa de cobro queda como interfaz sin proveedor | Reversible |
| C-09 | El onboarding de la fase 3 depende de la IA (fase 9); el cambio de límites sin deploy y los entitlements se prueban en fase 10 pero se usan desde la fase 1; la telemetría debe existir «desde el inicio» | 06§2, 03§1, 04§3 | ADR-019: adelantar un corte mínimo de cada uno sin construir su experiencia completa | Propuesta técnica |
| C-10 | Los siete documentos tienen la misma versión y fecha, así que «la decisión más reciente» no se puede determinar por fecha | 01§4 | Se usan las resoluciones expresas de 06§5 y, si no alcanzan, el documento maestro sobre los complementarios | Criterio fijado |
| C-11 | Cotizaciones con «impuestos cuando corresponda» sin reglas definidas | 03§2 | Ver DP-10; no se codifican tasas | Requiere decisión |
| C-12 | F29 exige reglas tributarias revisadas por especialista; sin ellas el simulador solo puede usar reglas de ejemplo | 05§3 | El simulador se construye con reglas versionadas de ejemplo marcadas «no válidas para declarar» hasta la revisión | Requiere validación externa |

Ninguna de estas contradicciones obliga a detener un componente: todas admiten una implementación reversible.
