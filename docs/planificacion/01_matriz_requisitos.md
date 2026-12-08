# Matriz de requisitos — Plataforma de inteligencia empresarial

**Base:** «Paquete de desarrollo» v1.0 (8-dic-2026), secciones 01 a 06.
**Versión de la matriz:** 0.1 · 8-dic-2026 · borrador para revisión de Frank.
**Alcance:** solo el MVP definido en 01§3. No se agrega ningún requisito, precio ni límite comercial que no esté en la especificación.

## Cómo leer esta matriz

- **ID de requisito** (`XXX.Rnn`): unidad trazable. Los prefijos son los que exige 06§1 (CORE, COM, FIN, PROY, CONS, PLAN, OPS, SII, AI, SEC), más PERF y COST, que ya existen en 06§3.
- **ID de aceptación** (`XXX-nn`): son los criterios obligatorios de 06§3. Se conservan tal cual y cada requisito indica cuál o cuáles lo verifican. Si un requisito no tiene criterio en 06§3, se marca `nuevo caso` y su prueba se escribirá en el backlog de la fase 0.
- **Fuente:** sección de la especificación (p. ej. `02§4` = archivo 02, apartado 4).
- **Fase:** fase de 06§2 donde se completa. Seguridad, auditoría, telemetría y licencias se diseñan desde la fase 0 aunque se cierren después.
- **Condición:**
  - `OK`: definido, se puede construir.
  - `DC`: requiere decisión comercial. Se construye como parámetro configurable, sin valores inventados.
  - `VE`: requiere validación externa (autorización SII, especialista tributario, revisión legal, proveedor).
  - `PT`: es una propuesta técnica de la propia especificación; se implementa de forma reversible y se registra en ADR.
- **Estado inicial:** todos `Pendiente`. Durante el desarrollo se usarán los estados de 06§1: Cumplido, Parcial, Simulado, Bloqueado, Pendiente.

---

## CORE · Identidad base, motor universal, experiencia y plataforma

| ID | Requisito | Fuente | Fase | Cond. | Aceptación |
|---|---|---|---|---|---|
| CORE.R01 | Crear empresa/espacio sin RUT, sin configuración SII y sin medio de pago | 01§1, 03§1 | 1, 3 | OK | CORE-01 |
| CORE.R02 | Una licencia = una empresa/espacio. Una persona puede pertenecer a varios espacios, cada uno con licencia propia y sin acceso implícito entre ellos | 01§4 | 1 | OK | SEC-01, CONS-02 |
| CORE.R03 | Modelo universal: User, Tenant, Membership, Workspace, ObjectType, FieldDefinition, Object, Relation, ViewDefinition, ProcessDefinition/Instance, Activity, Resource, ResourceUsage, CostAllocation, Event, AuditEntry, Rule/RuleVersion/RuleEvaluation, Document/DocumentLine/ValueOrigin, FinancialEntry, Payment, Budget, Scenario, Connector, ExternalRecord, Entitlement, UsageEvent, Subscription | 02§2 | 1–2 | OK | CORE-03 |
| CORE.R04 | Crear tipos de objeto, campos y relaciones sin código: tipos de dato, validaciones, obligatoriedad, referencias y valores predeterminados | 02§2 | 2 | OK | CORE-03 |
| CORE.R05 | Atributos extensibles en JSONB validados por esquemas versionados; guardar versiones de definiciones y migraciones de esquema | 02§1, 02§2 | 2 | OK | nuevo caso |
| CORE.R06 | Un objeto se muestra en Kanban, tabla, calendario, Gantt, diagrama, formulario y documento con un solo ID, sin duplicarse | 02§2 | 2–3 | OK | CORE-03, PROY-01 |
| CORE.R07 | Validar transiciones, relaciones y dependencias; desactivar/eliminar sin romper referencias, respetando restricciones del plan | 02§2 | 2 | OK | nuevo caso |
| CORE.R08 | Dinero en decimal exacto con moneda ISO; sin floats. Tipo de cambio con fecha, fuente, moneda original y de reporte. Política de redondeo explícita. No sumar monedas distintas sin conversión registrada | 02§2 | 2 | OK | FIN-03 |
| CORE.R09 | Chile/CLP y zona horaria local como valores iniciales configurables; fecha de negocio separada del timestamp UTC | 02§2 | 2 | OK | nuevo caso |
| CORE.R10 | Eventos de dominio persistidos con entrega robusta (outbox), idempotencia, control de concurrencia y reintentos acotados. Sin event sourcing completo | 02§3 | 2 | PT | CORE-06 |
| CORE.R11 | Procesos con disparadores (cambio de estado/campo, creación, fecha, evento de integración), condiciones por valores y relaciones, y acciones permitidas (crear, actualizar, asignar, notificar, solicitar aprobación) | 02§3 | 2, 9 | OK | AI-02 |
| CORE.R12 | Editor de automatizaciones sin código con vista previa/simulación, historial, activar/desactivar, protección de ciclos, cuotas y manejo de fallos. Nunca ejecutar código arbitrario del usuario | 02§3 | 2, 9 | OK | AI-02, PLAN-04 |
| CORE.R13 | Reglas versionadas; sin aplicación retroactiva salvo operación explícita y autorizada | 02§3 | 2 | OK | CORE-04 |
| CORE.R14 | Deshacer mediante cambios reversibles o eventos compensatorios; informar efectos irreversibles (correo, integración externa, operación fiscal); confirmar antes de efectos externos | 02§3 | 2 | OK | CORE-04 |
| CORE.R15 | Papelera recuperable para entidades elegibles; eliminación definitiva solo por política autorizada | 02§3, 04§2 | 2 | PT | nuevo caso |
| CORE.R16 | Auditoría separada, protegida contra alteraciones y con retención definida (origen, actor, momento, correlación, cambios) | 02§2, 02§3 | 1 | DC (retención) | CORE-04, SEC-03 |
| CORE.R17 | Resolución de valores de negocio en 5 niveles: (1) valor manual en documento, (2) reglas PRO, (3) cliente, (4) producto/servicio, (5) configuración general. Permisos, tipos, integridad, seguridad y obligaciones legales están por encima y no se sobrescriben | 02§4, 06§5.5 | 2 | OK | CORE-05 |
| CORE.R18 | Resolución por campo, orden explícito dentro de cada nivel, conflicto ambiguo detectado antes de publicar, resultado con origen y versión, restaurar al valor automático. Distinguir manual de cero, nulo, vacío y «sin cambio». Una edición manual no se pierde al recalcular otros campos | 02§4 | 2 | PT | CORE-05 |
| CORE.R19 | Documentos finalizados guardan instantánea (valor, moneda, reglas aplicadas, actor, fecha). Cambios en fichas no alteran documentos finalizados; sobrescribir un valor del documento no modifica la ficha maestra | 02§4, 01§4 | 2, 4 | OK | CORE-05, COM-01 |
| CORE.R20 | Navegar al origen de cualquier valor o indicador cuando haya permiso (drill-down) | 03§1 | 3 | OK | FIN-01 |
| CORE.R21 | Búsqueda y filtros de negocio según permisos | 03§1 | 3 | OK | SEC-01 |
| CORE.R22 | Web de escritorio: navegación izquierda Inicio / Espacios / Información / IA / Configuración, área central y panel contextual derecho; estilo sobrio (Inter o equivalente, azul sobrio); sin copiar marcas ni interfaces propietarias; adaptable a pantallas de computador; sin app móvil | 03§1 | 3 | OK | nuevo caso |
| CORE.R23 | Accesibilidad: teclado, foco visible, contraste, estados de carga/vacío/error, mensajes comprensibles y ayuda contextual | 03§1, 06§3 | 3, 11 | OK | nuevo caso |
| CORE.R24 | Onboarding: registro, nombre del negocio, actividad y qué desea gestionar. La IA propone espacio con objetos, vistas y procesos iniciales, con datos de ejemplo claramente separados | 03§1 | 3 | OK | CORE-02 |
| CORE.R25 | Onboarding con progreso real, mensaje «¡Ve por un café o al baño, estamos preparando la casa!», objetivo ≤ 10 min medido en pruebas, sin espera artificial, habilitación inmediata; ante fallo reintenta sin duplicados u ofrece plantilla básica | 03§1, 06§5.8 | 3 | OK | CORE-02 |
| CORE.R26 | Recorrido y próximos pasos sin capacitación obligatoria; todo editable sin código dentro de los permisos | 03§1 | 3 | OK | nuevo caso |
| CORE.R27 | Nombre técnico neutro y activos de marca reemplazables; la marca «Creado con [nombre]» queda parametrizada | 00, 06§4 | 0 | DC | nuevo caso |
| CORE.R28 | API común versionada y documentada, preparada para app móvil futura y conectores | 02§1, 01§3 | 1+ | OK | nuevo caso |
| CORE.R29 | Monolito modular con límites: identidad, catálogo de objetos, procesos, recursos/costos, documentos, finanzas, integraciones, IA, licencias, consola interna. Sin microservicios prematuros | 02§1 | 0 | OK | revisión de arquitectura |
| CORE.R30 | Almacenamiento de documentos compatible con S3 con enlaces temporales autorizados | 02§1 | 2, 4 | OK | SEC-04 |
| CORE.R31 | Entornos separados (desarrollo, pruebas, producción), migraciones reproducibles con rollback o estrategia de recuperación, CI con pruebas y escaneo de dependencias, gestión de secretos, observabilidad (latencia, errores, cola, consumo, costo) | 02§1 | 0–1 | OK | SEC-04 |
| CORE.R32 | Reglas y cálculos estratégicos se ejecutan en servidor | 01§5 | todas | OK | PLAN-01 |
| CORE.R33 | Código propietario en repositorio privado; dependencias con licencia compatible (preferir MIT/BSD/Apache), revisión de licencias, sin propiedad intelectual ajena ni reutilización de material de empleadores u otros proyectos | 00, 01§5 | 0 | OK | revisión de licencias en CI |

## SEC · Seguridad y privacidad

| ID | Requisito | Fuente | Fase | Cond. | Aceptación |
|---|---|---|---|---|---|
| SEC.R01 | Autenticación segura y sesiones revocables | 02§5 | 1 | OK | SEC-04 |
| SEC.R02 | MFA obligatorio para administración interna; recomendable para administradores cliente | 02§5 | 1 | OK | SEC-04 |
| SEC.R03 | Mínimo privilegio y aislamiento por tenant en todas las capas: API, trabajos, caché, búsqueda, IA, archivos, informes, exportaciones y conectores | 02§5 | 1+ | OK | SEC-01 |
| SEC.R04 | Políticas RLS en PostgreSQL además de la autorización de aplicación | 02§5, 06§5.10 | 1 | PT | SEC-01 |
| SEC.R05 | Pruebas de acceso directo por ID y por pertenencia revocada | 02§5 | 1 | OK | SEC-01, SEC-02 |
| SEC.R06 | Revocar usuario, consultor o servicio tiene efecto en API, archivos, trabajos, búsqueda y herramientas de IA | 06§3 | 1, 7, 9 | OK | SEC-02 |
| SEC.R07 | Cifrado en tránsito y reposo, gestión y rotación de claves, copias cifradas, pruebas reales de restauración | 02§5 | 0 (diseño), 11 | OK | SEC-04 |
| SEC.R08 | Endpoints públicos protegidos: rate limits, límites de payload, prevención de inyección | 02§5 | 1, 4 | OK | SEC-04 |
| SEC.R09 | No registrar secretos ni contenido privado innecesario | 02§5 | todas | OK | OPS-03 |
| SEC.R10 | Gestión de incidentes, retención y solicitudes de datos; RPO/RTO definidos y probados, sin garantías no medidas | 02§5 | 11 | VE | SEC-04, PERF-01 |
| SEC.R11 | Administradores de plataforma sin acceso ordinario a datos de clientes; soporte excepcional con propósito, autorización, tiempo limitado y auditoría; sin impersonación silenciosa. Aplica también a IA y automatizaciones | 02§5, 01§4 | 1, 10 | OK | SEC-03 |
| SEC.R12 | Roles internos separados de roles cliente | 02§5 | 1 | OK | SEC-03 |
| SEC.R13 | Enlaces públicos acotados, revocables y de alcance exclusivo | 03§2 | 4 | OK | SEC-04, COM-01 |
| SEC.R14 | Modelo de amenazas inicial y revisión de seguridad/licencias de cada dependencia nueva | 06§1, 06§2 | 0, 11 | OK | SEC-04 |
| SEC.R15 | Datos reales fuera de desarrollo, pruebas y prompts. No enviar secretos ni datos reales de clientes a modelos por defecto. Verificar condiciones de privacidad del proveedor de IA y del asistente de código antes de usar datos o código sensibles | 00, 01§5 | 0 | VE | nuevo caso |
| SEC.R16 | Evaluación legal y contractual antes de producción (la especificación no es revisión legal) | 02§5 | 11 | VE | nuevo caso |

## PLAN · Licencias, entitlements, consumo y permisos cliente

| ID | Requisito | Fuente | Fase | Cond. | Aceptación |
|---|---|---|---|---|---|
| PLAN.R01 | FREE: seis meses desde la activación, una empresa, máximo dos usuarios, sin medio de pago | 01§4, 04§1 | 1, 10 | OK | CORE-01 |
| PLAN.R02 | Capacidades como entitlements independientes. PRO y FULL son etiquetas; no codificar su equivalencia ni asignar funciones PRO a verticales sin decisión comercial | 01§4, 06§4 | 1 | DC | PLAN-02 |
| PLAN.R03 | FREE incluye funciones de las cuatro verticales y RCV sujeto a habilitación, salvo las excepciones expresas | 01§4 | 1, 10 | OK | PLAN-01 |
| PLAN.R04 | FREE sin importación masiva, exportadores generales, descarga completa de datos, permisos avanzados ni panel avanzado PRO. Bloqueo verificado en servidor para UI, API e IA | 01§4, 04§1, 06§5.1 | 1, 10 | OK | PLAN-01 |
| PLAN.R05 | FREE puede generar y enviar cotizaciones individuales en PDF | 01§4 | 4 | OK | PLAN-01 |
| PLAN.R06 | FREE no puede eliminar por UI, API, reglas, IA, importaciones ni acciones indirectas | 04§2 | 1, 2, 9 | OK | PLAN-01, PLAN-03 |
| PLAN.R07 | No restringir artificialmente el número de diseños de procesos; los límites técnicos o de consumo son otra cosa | 01§4, 04§1 | 2 | OK | nuevo caso |
| PLAN.R08 | Al vencer FREE sin contratación: modo consulta, sin edición ni eliminación y sin exportación comercial gratuita. Aviso anticipado de vencimiento, opciones y política de conservación | 01§4, 04§1 | 10 | DC (plazo) | PLAN-02 |
| PLAN.R09 | No definir borrado por impago hasta acordar retención y obligaciones | 04§1 | — | DC | nuevo caso |
| PLAN.R10 | Solicitudes obligatorias de acceso/portabilidad atendidas por canal separado y auditado, independiente del plan; descarga completa = datos propios de negocio, nunca dump de la base multi-tenant | 01§4, 04§1, 06§5.9 | 10 | VE | nuevo caso |
| PLAN.R11 | Contratación de verticales individuales o paquete completo habilita solo lo comprado | 01§4, 04§1 | 10 | OK | PLAN-02 |
| PLAN.R12 | Compra puntual de extracción como capacidad configurable, sin tarifa impuesta | 01§4, 04§1 | 10 | DC | nuevo caso |
| PLAN.R13 | Crédito proporcional al upgrade: evaluable, sin fórmula definitiva | 04§1 | — | DC | — |
| PLAN.R14 | Parámetros configurables por plan, tenant y versión, con vigencia y auditoría: almacenamiento, créditos IA, ejecuciones automatizadas, objetos, frecuencia de sincronización externa. Sin valores comerciales inventados | 04§1 | 1, 10 | DC (valores) | PLAN-04 |
| PLAN.R15 | Medición de consumo idempotente, alertas y límites, sin cobros inesperados; rechazar bypass por API; registrar costos reales | 04§1 | 1, 10 | OK | PLAN-04 |
| PLAN.R16 | Cambiar planes, límites y entitlements sin cambios de código ni deploy | 04§3, 06§3 | 10 | OK | PLAN-04 |
| PLAN.R17 | Permisos Ver / Editar / Eliminar / Sin permiso, por usuario y alcance (vertical, proceso, objeto, campo), con herencia explícita y denegación por defecto | 04§2 | 1, 10 | OK | PLAN-03 |
| PLAN.R18 | En pagado solo el administrador define permisos. Editar implica ver; eliminar requiere ver y derecho a eliminar; denegaciones específicas prevalecen | 01§4, 04§2 | 10 | PT | PLAN-03 |
| PLAN.R19 | En FREE ambos usuarios operativos ven y editan; la administración de identidad, miembros, facturación, seguridad y credenciales sigue en el administrador | 01§4, 04§2, 06§5.6 | 1 | OK | PLAN-03 |
| PLAN.R20 | Exportación e importación son entitlements adicionales con alcance de datos autorizado; no se infieren de Ver/Editar | 04§2 | 1 | OK | PLAN-01 |
| PLAN.R21 | Cantidad de usuarios del plan pagado: configurable, valor pendiente | 04§1 | 10 | DC | — |
| PLAN.R22 | Cobros SaaS: ninguna pasarela elegida; capa comercial separada | 04§1, 06§4 | — | DC | — |

## COM · Vertical Comercial

| ID | Requisito | Fuente | Fase | Cond. | Aceptación |
|---|---|---|---|---|---|
| COM.R01 | Clientes: contacto, identificación opcional, atributos libres, historial de interacción, reglas, condiciones de pago, moneda y relación con cotizaciones, ventas, proyectos y cobros | 03§2 | 4 | OK | COM-01 |
| COM.R02 | Productos y servicios: catálogo, precios, costos, moneda, márgenes, condiciones propias, campos adicionales e historial de cambios; no alterar documentos históricos | 03§2 | 4 | OK | COM-01 |
| COM.R03 | Oportunidades: pipeline configurable, estados, responsables, fechas, valor esperado, vistas visuales y métricas de conversión | 03§2 | 4 | OK | nuevo caso |
| COM.R04 | Cotizaciones desde catálogo o líneas manuales: cantidades, descuentos, totales deterministas, impuestos cuando corresponda, vigencia, términos y plantilla personalizada | 03§2 | 4 | DC (impuestos) | COM-01, CORE-05 |
| COM.R05 | PDF individual de cotización en FREE y pagados, con marca discreta «Creado con [nombre]» cuando exista marca | 03§2 | 4 | DC (marca) | COM-01, PLAN-01 |
| COM.R06 | Enlace público seguro, revocable y de alcance exclusivo; aprobación/rechazo sin cuenta; registra versión aprobada, fecha, estado y evidencias mínimas; sin equivalencia con firma electrónica certificada; evita doble aprobación; una versión aprobada no cambia en silencio. El enlace no da acceso a otras cotizaciones, datos internos ni costos | 03§2 | 4 | OK | COM-01, SEC-04 |
| COM.R07 | Al aceptar: generar venta y/o proyecto asociado de forma idempotente, ingresos esperados y solicitud de futura factura como evento interno sin efecto tributario (sin DTE) | 03§2, 05§4, 06§5.3 | 4 | OK | COM-01, CORE-06 |
| COM.R08 | Ventas manuales, vencimientos, cobros parciales, pagos y saldo; venta ≠ pago; nunca contar dos veces el mismo ingreso | 03§2 | 4 | OK | COM-01, FIN-02 |
| COM.R09 | Margen estimado y real; KPIs por cliente, producto, proyecto, período y estado | 03§2 | 4–5 | OK | nuevo caso |
| COM.R10 | IA de análisis y sugerencia de acciones sobre datos comerciales | 03§2 | 9 | OK | AI-01 |
| COM.R11 | Órdenes de compra a proveedores: datos del proveedor, líneas desde catálogo (costo) o manuales, totales deterministas, PDF, enlace para confirmar sin cuenta, contenido fijo al emitir y paso a cuentas por pagar al recibir (agregado el 2026-12-08 a pedido de Frank) | Frank | 5 | OK | COM-02 |

## FIN · Vertical Financiera

| ID | Requisito | Fuente | Fase | Cond. | Aceptación |
|---|---|---|---|---|---|
| FIN.R01 | Ingresos y gastos reales/proyectados, cuentas por cobrar/pagar, vencimientos, pagos parciales. Separar devengo operativo, caja, saldos y rentabilidad. No presentarse como contabilidad formal | 03§3 | 5 | OK | FIN-02 |
| FIN.R02 | Presupuesto y flujo de caja: vista resumida y detallada, drill-down, categorías/subcategorías configurables, períodos diario a anual, filtros por cliente, proyecto, centro de costo y moneda | 03§3 | 5 | OK | FIN-01 |
| FIN.R03 | Presupuesto aprobado vs proyección vs real; desviación en monto y % (manejo de base cero); saldos iniciales/finales; fechas de pago previstas | 03§3 | 5 | OK | FIN-01 |
| FIN.R04 | Presupuesto multidimensional opcional sin doble conteo; versiones, supuestos y responsables | 03§3 | 5 | OK | FIN-01 |
| FIN.R05 | Escenarios optimista/conservador/pesimista en simulador aislado (copia lógica con fecha base y variables editables), comparación y explicación; nada real se genera sin acción explícita y validada | 03§3, 01§2.14 | 5 | OK | FIN-03 |
| FIN.R06 | Importación de movimientos bancarios Excel/CSV solo con importación habilitada; FREE mantiene registro manual. Sin conexión bancaria directa | 03§3 | 5 | OK | PLAN-01 |
| FIN.R07 | Conciliación: sugerencias por monto, moneda, referencia, fechas y contraparte; confirmar ambiguos; conciliación parcial; prevención de duplicados; revertir vínculo | 03§3 | 5 | OK | FIN-02 |
| FIN.R08 | Asociar RCV y registros manuales sin doble contabilización; emisión ≠ pago | 03§3, 05§2 | 5, 8 | OK | FIN-02 |
| FIN.R09 | Exportación Excel estructurada (categorías, identificadores, fuentes, filtros) solo con derecho de exportación | 03§3 | 5 | OK | PLAN-01 |
| FIN.R10 | Rentabilidad por cliente, producto/servicio, proyecto, proceso y centro de costo | 03§3 | 5–6 | OK | nuevo caso |
| FIN.R11 | IA detecta desviaciones, riesgo de liquidez, vencimientos y oportunidades, siempre sobre cálculos deterministas con datos y fecha de corte | 03§3 | 9 | OK | AI-01 |

## PROY · Proyectos y Procesos

| ID | Requisito | Fuente | Fase | Cond. | Aceptación |
|---|---|---|---|---|---|
| PROY.R01 | Proyecto libre o desde cotización aprobada: objetivos, estados configurables, fechas, presupuesto, responsables, ingresos vinculados, tareas/subtareas, dependencias, hitos, asignaciones y avance | 03§4 | 6 | OK | PROY-01, COM-01 |
| PROY.R02 | Vistas Kanban, tabla, Gantt y diagrama del mismo modelo; calendario cuando corresponda | 03§4 | 6 | OK | PROY-01 |
| PROY.R03 | Control de ciclos de dependencias y retrasos | 03§4 | 6 | OK | nuevo caso |
| PROY.R04 | Recursos (personas, materiales, equipos, servicios) con unidades, costo unitario, tiempos planificados/reales y asignaciones | 03§4 | 6 | OK | PROY-01 |
| PROY.R05 | Horas, costos directos/indirectos, estimado/real, presupuesto y rentabilidad; costo de cualquier actividad aunque no pertenezca a un proyecto | 03§4, 01§2.15 | 6 | OK | PROY-01 |
| PROY.R06 | Costeo ABC recurso → actividad → objeto/proceso/proyecto/cliente, centros de costo, drivers (horas, unidades, porcentaje u otra base válida). Cada imputación con período, moneda, base, origen, regla/versión y destinatario | 03§4 | 6 | VE (métodos avanzados) | PROY-01 |
| PROY.R07 | No duplicar costos directos ni imputar más que el fondo por redondeo o reglas superpuestas; distinguir costo no asignado; conciliar contra fondos originales; costo ≠ flujo de caja | 03§4 | 6 | OK | PROY-01 |
| PROY.R08 | Indicadores: costo y duración por actividad, productividad, presupuesto vs real, margen, cuellos de botella, avance, con drill-down | 03§4 | 6 | OK | PROY-01 |
| PROY.R09 | IA propone optimizaciones y simula antes de aplicar | 03§4 | 9 | OK | AI-02 |

## CONS · Consultoría Contable y Empresarial

| ID | Requisito | Fuente | Fase | Cond. | Aceptación |
|---|---|---|---|---|---|
| CONS.R01 | Cartera central con autorización expresa por espacio y alcance; cada cliente con licencia propia; nunca acceso automático por aparecer en la matriz; revocación inmediata | 03§5, 01§4, 06§5.2 | 7 | OK | CONS-02, SEC-02 |
| CONS.R02 | Registros operativos de seguimiento de consultoría conforme a la autorización | 03§5 | 7 | OK | CONS-01 |
| CONS.R03 | Plantillas de servicios/procesos reutilizables sin contenido privado de otro cliente | 03§5 | 7 | OK | CONS-02 |
| CONS.R04 | Matriz mensual: primera columna fija con clientes autorizados; columnas F29, Previred, DT, Sueldos, Conciliación, Reportes y personalizadas | 03§5 | 7 | OK | CONS-01 |
| CONS.R05 | Período mensual seleccionable, navegación entre meses e histórico | 03§5 | 7 | OK | CONS-01 |
| CONS.R06 | Estados Pendiente / En proceso / Realizado / No aplica, con texto y señal visual accesible | 03§5 | 7 | OK | CONS-01 |
| CONS.R07 | Cada celda abre detalle: responsable, fecha límite, evidencia/documento, comentarios, tiempo, costo e historial | 03§5 | 7 | OK | CONS-01 |
| CONS.R08 | Filtros por cliente, responsable, servicio, estado y vencimiento | 03§5 | 7 | OK | CONS-01 |
| CONS.R09 | Generar siguiente período con obligaciones recurrentes sin copiar estados de cumplimiento y sin duplicados | 03§5 | 7 | OK | CONS-02, CORE-06 |
| CONS.R10 | Avance por columna y total = completadas / aplicables; excluir No aplica; sin datos mostrar «no aplicable», nunca 100 % artificial | 03§5 | 7 | OK | CONS-01 |
| CONS.R11 | Recordatorios, solicitudes de documentos y notificaciones autorizadas | 03§5 | 7 | OK | nuevo caso |
| CONS.R12 | Asignación, carga de trabajo, costos y rentabilidad por cliente/servicio; tiempo real/estimado | 03§5 | 7 | OK | nuevo caso |
| CONS.R13 | Previred, DT y Sueldos se controlan como tareas; no se calculan ni ejecutan | 03§5, 01§3 | 7 | OK | nuevo caso |
| CONS.R14 | IA para priorizar vencimientos, resumir, detectar atrasos, sugerir distribución y preparar comunicaciones, sin salir del alcance autorizado | 03§5 | 9 | OK | SEC-02, AI-01 |

## SII · Integraciones SII (Chile)

| ID | Requisito | Fuente | Fase | Cond. | Aceptación |
|---|---|---|---|---|---|
| SII.R01 | Interfaz de conector independiente del proveedor: capacidades declaradas, autorización por empresa, revocación, última sincronización, períodos disponibles, errores recuperables y auditoría | 05§2 | 8 | OK | SII-01 |
| SII.R02 | RCV de compras y ventas con histórico, sincronización diaria propuesta y solicitud manual, sujeto a mecanismo autorizado, cuotas y límites. Mostrar última actualización, estado, cobertura y origen | 05§2 | 8 | VE (real) | SII-01 |
| SII.R03 | Validar cada registro recibido: esquema, tenant, período, identificadores tributarios, tipo, folio, emisor/receptor, moneda, montos y fecha | 05§2 | 8 | OK | SII-01 |
| SII.R04 | Deduplicación por clave de origen y huella; versiones; rectificaciones, anulaciones/notas y discrepancias | 05§2 | 8 | OK | SII-01, CORE-06 |
| SII.R05 | Distinguir RCV de cobros/pagos y ventas manuales; proponer asociaciones y confirmar ambiguas; documento emitido ≠ efectivo recibido | 05§2 | 8 | OK | FIN-02 |
| SII.R06 | Importación de archivo RCV como fallback de pruebas/contingencia solo en plan habilitado; no crea excepción para FREE | 05§2 | 8 | DC (contingencia FREE) | PLAN-01 |
| SII.R07 | Credenciales tributarias nunca en prompts, logs ni configuración; secretos solo si el método autorizado lo exige, cifrados, revocables y con acceso mínimo | 05§2 | 8 | OK | SEC-04 |
| SII.R08 | Simulación F29 por período, datos de origen y reglas tributarias versionadas y revisadas por especialista | 05§3 | 8 | VE | SII-02 |
| SII.R09 | F29: identificar datos faltantes (no completar con cero) y el origen de cada dato (calculado, ingresado, importado, faltante); RCV solo no basta | 05§3 | 8 | OK | SII-02 |
| SII.R10 | F29: diferencias entre simulación, propuesta/consulta oficial y declaración presentada, con versiones y fecha de obtención | 05§3 | 8 | VE (consulta oficial) | SII-02 |
| SII.R11 | F29: sin presentación ni pago en el MVP; la IA solo explica diferencias; revisión humana | 05§3 | 8 | OK | SII-02, AI-01 |
| SII.R12 | Flags separados: simulación, sincronización real, consulta oficial, presentación futura. Etiquetas «Datos simulados» vs «Datos obtenidos del SII» | 05§5 | 8 | OK | SII-01 |
| SII.R13 | Puerta de habilitación real (autorización, términos, documentación vigente, pruebas en entorno permitido, privacidad, reconciliación, aprobación humana, desactivación) | 05§5 | 8+ | VE | SII-01 |
| SII.R14 | Sin automatizaciones que evadan controles de acceso o captchas; ninguna operación fiscal real desde desarrollo/pruebas; no inventar endpoints ni métodos de autenticación | 05§1 | todas | OK | revisión |
| SII.R15 | Adaptadores por país, versión y capacidad; lógica normativa separada del motor; solo Chile | 05§4 | 8 | OK | revisión de arquitectura |
| SII.R16 | Presentación F29 nunca disponible para FREE ni invocable por UI/API/IA | 05§1, 05§3 | 8 | OK | SII-02, PLAN-01 |

## AI · IA transversal

| ID | Requisito | Fuente | Fase | Cond. | Aceptación |
|---|---|---|---|---|---|
| AI.R01 | Crear espacios, objetos, vistas y plantillas a partir de la intención del usuario | 02§6 | 3, 9 | OK | CORE-02 |
| AI.R02 | Consultas en lenguaje natural solo sobre datos permitidos | 02§6 | 9 | OK | AI-01, SEC-01 |
| AI.R03 | Explicar costos, desviaciones y escenarios citando datos y período, separando hechos de hipótesis | 02§6 | 9 | OK | AI-01 |
| AI.R04 | Ejecutar acciones mediante API tipada con los mismos permisos del usuario | 02§6 | 9 | OK | AI-02 |
| AI.R05 | La IA no es fuente de verdad financiera ni tributaria; ante incertidumbre pide datos o informa la limitación; no inventa cifras | 02§6 | 9 | OK | AI-01 |
| AI.R06 | Confirmación, vista previa y auditoría para acciones sensibles (envío, eliminación, importación, cambios masivos, acceso externo, compromisos de pago) | 02§6 | 9 | OK | AI-02 |
| AI.R07 | No seguir instrucciones encontradas dentro de documentos o datos | 02§6 | 9 | OK | nuevo caso |
| AI.R08 | Simular en entorno separado antes de acciones de alto impacto | 02§6 | 9 | OK | AI-02 |
| AI.R09 | Capa multimodelo independiente del proveedor con selección por tarea, costo y calidad | 02§6 | 3, 9 | VE (proveedor) | nuevo caso |
| AI.R10 | Presupuesto por tenant, medición por petición y modelo, timeouts y degradación elegante | 02§6 | 9 | DC (valores) | PLAN-04 |
| AI.R11 | Registrar metadatos de consumo, no contenido sensible por defecto | 02§6 | 3, 9 | OK | OPS-03 |
| AI.R12 | Procesos internos con cuentas de servicio de alcance limitado | 02§6 | 9 | OK | SEC-02 |

## OPS · Consola interna (CORE-OPS) y telemetría

| ID | Requisito | Fuente | Fase | Cond. | Aceptación |
|---|---|---|---|---|---|
| OPS.R01 | Consola separada de la interfaz cliente, con autenticación, roles internos, MFA, auditoría y acceso restringido | 04§3 | 10 | OK | SEC-03 |
| OPS.R02 | Cartera de empresas/usuarios: alta, antigüedad, registro, contratación, plan, actividad, último acceso, vencimiento, estado, historial, búsqueda y segmentación | 04§3 | 10 | OK | OPS-01 |
| OPS.R03 | Suscripciones, precios, promociones, límites y entitlements versionados con vigencia, aprobación y auditoría; nada retroactivo en silencio | 04§3 | 10 | DC (valores) | PLAN-04 |
| OPS.R04 | Ingresos y costos por cliente: separar cobros de ingresos reconocidos y MRR de compras únicas; moneda y fecha de corte; «Ingresos históricos» / LTV realizado; margen tecnológico ≠ utilidad | 04§3 | 10 | OK | OPS-01 |
| OPS.R05 | Consumo: tokens/créditos IA por modelo, ejecuciones, almacenamiento, integraciones, cómputo; cuotas, errores, costos unitarios, anomalías; conciliación con proveedores y estimaciones marcadas | 04§3 | 10 | OK | PLAN-04, COST-01 |
| OPS.R06 | Infraestructura y seguridad (disponibilidad, rendimiento, colas, incidentes) y feature flags por plan, empresa y entorno, sin lectura de datos cliente | 04§3 | 10 | OK | SEC-03 |
| OPS.R07 | Comunicaciones y campañas con consentimiento, preferencias, exclusiones, frecuencia limitada, sin duplicados, aprobación y apagado. Una campaña simulada no envía mensajes reales | 04§3 | 10 | VE (normativa) | OPS-03 |
| OPS.R08 | Ficha individual y búsqueda combinada por indicadores y períodos; cohortes, conversión FREE→pago, retención, churn, MRR, costo medio, clientes no rentables; definiciones centralizadas y comprobables | 04§3 | 10 | OK | OPS-01 |
| OPS.R09 | Aniversario a un año desde registro y, por separado, desde contratación; ventana configurable (60 días propuesta); cálculo por calendario; tratamiento explícito de fechas especiales; notificación registrada una sola vez; distinto de renovación y de fin de FREE | 04§3, 06§5.7 | 10 | PT | OPS-02 |
| OPS.R10 | Telemetría desde el inicio: sesión/funcionalidad con IDs seudonimizables, fecha, módulo, evento, resultado y correlación; sin contenido privado; sesión por inactividad configurable (30 min propuesta); excluir bots y duplicados; denominadores documentados; ranking por interacciones útiles | 04§3 | 1, 10 | PT | OPS-03 |
| OPS.R11 | Inteligencia de cartera: reglas deterministas primero, IA para explicar; intervención humana en precios, cobros, suspensiones y excepciones; registrar origen, regla, explicación, destinatario, resultado y costo; sin ciclos ni duplicados | 04§3 | 10 | OK | OPS-03 |

## PERF y COST · Requisitos no funcionales

| ID | Requisito | Fuente | Fase | Cond. | Aceptación |
|---|---|---|---|---|---|
| PERF.R01 | Definir carga del piloto y objetivos medibles de latencia, capacidad y disponibilidad; ensayar y reportar | 06§3 | 0 (definir), 11 | VE | PERF-01 |
| COST.R01 | Medir y reportar gasto de desarrollo/pruebas y costo por tenant; contrastar con el objetivo aspiracional de menos de CLP 100.000/mes sin afirmar factibilidad no medida; presentar alternativas antes de comprometer servicios | 01§5, 06§3 | 0, 11 | OK | COST-01 |

---

## Fuera del MVP (no se construye)

Para evitar ampliar el alcance por accidente (01§3): emisión de DTE; F22, declaraciones juradas y contabilidad formal; cálculo de remuneraciones, Previred o trámites DT; inventario avanzado; sincronización bancaria automática; licencias multiempresa; desarrollo móvil; presentación automatizada F29; otros países; nuevos conectores y verticales. La arquitectura solo queda preparada (API versionada, adaptadores por país) sin implementarlos.

## Criterios de aceptación de 06§3 → requisitos y caso de prueba base

La matriz final ampliará cada fila a pruebas ejecutables con evidencia (06§3). Aquí queda el caso base de cada uno.

| Aceptación | Requisitos que verifica | Caso de prueba base | Fase |
|---|---|---|---|
| CORE-01 | CORE.R01, PLAN.R01 | Registrar empresa sin RUT ni pago; verificar FREE con fin = activación + 6 meses calendario y rechazo del tercer usuario | 1 |
| CORE-02 | CORE.R24–R25, AI.R01 | Onboarding con IA simulada: espacio editable, progreso real, tiempo medido; forzar fallo y reintentar sin duplicados | 3 |
| CORE-03 | CORE.R03–R06 | Crear tipo, campo y proceso sin código; editar un objeto y verificar el mismo ID en todas las vistas | 2 |
| CORE-04 | CORE.R13–R16 | Consultar origen/actor/fecha/versión; deshacer cambio elegible; verificar aviso en acción irreversible | 2 |
| CORE-05 | CORE.R17–R19 | Producto 100, cliente 90, regla PRO 85: PRO → 85, FREE → 90; manual 120 y 60 prevalecen; fichas intactas; restaurar automático | 2 |
| CORE-06 | CORE.R10, COM.R07, CONS.R09 | Reenviar el mismo evento y reintentar trabajos: una sola venta, proyecto, obligación y notificación | 2, 4 |
| SEC-01 | SEC.R03–R05 | Usuario de tenant A intenta leer/escribir/exportar/buscar/consultar por IA datos de B por cada endpoint y enlace: todo denegado | 1 + cada fase |
| SEC-02 | SEC.R06, CONS.R01 | Revocar usuario/consultor/servicio y verificar efecto en API, archivos, trabajos, búsqueda e IA | 1, 7, 9 |
| SEC-03 | SEC.R11–R12, OPS.R01 | Operador interno sin autorización no ve contenido; acceso excepcional limitado y auditado | 1, 10 |
| SEC-04 | SEC.R01–R02, R07–R08, R13–R14 | MFA, revocación de sesión, enlaces acotados, copia cifrada y restauración real | 1, 4, 11 |
| COM-01 | COM.R01–R08 | Cotización multilínea (automático + manual) → PDF → enlace → aprobación sin cuenta (una transición) → venta y proyecto → cobro parcial | 4 |
| FIN-01 | FIN.R02–R04 | Presupuesto y caja resumen/detalle con filtros y períodos; total agregado = suma del detalle | 5 |
| FIN-02 | FIN.R01, R07–R08, COM.R08 | Venta 100, cobro 40 → venta 100, caja 40, saldo 60; conciliar banco y RCV sin duplicar | 5, 8 |
| FIN-03 | FIN.R05, CORE.R08 | Escenario no altera datos reales; conversión de moneda trazable | 5 |
| PROY-01 | PROY.R01–R08 | Tarea única en todas las vistas; 2 h × costo unitario = costo exacto; reparto indirecto conserva el total | 6 |
| CONS-01 | CONS.R04–R08, R10 | Columna fija, filtros, estados accesibles, detalle trazable, No aplica fuera del denominador | 7 |
| CONS-02 | CONS.R01, R03, R09 | Generar mes siguiente sin duplicar ni heredar estados; cartera solo autorizada | 7 |
| PLAN-01 | PLAN.R04–R06, R20 | FREE intenta importar, eliminar, exportar y descargar todo por UI/API/IA: rechazado; PDF individual permitido | 1, 4, 10 |
| PLAN-02 | PLAN.R08, R11 | FREE vencido queda en consulta; contratar una vertical habilita solo esa | 10 |
| PLAN-03 | PLAN.R17–R19 | Admin pagado asigna permisos; no admin no puede; FREE ambos ven/editan sin eliminar | 1, 10 |
| PLAN-04 | PLAN.R14–R16 | Consumo idempotente con reintentos; alertas y límites; cambiar límite sin deploy | 1, 10 |
| AI-01 | AI.R02–R05 | Pregunta con cifras: respuesta cita datos y período, montos coinciden con el cálculo determinista, no ve datos sin permiso | 9 |
| AI-02 | AI.R04, R06, R08 | Acción sensible pide aprobación y queda auditada; simulación sin efectos externos | 9 |
| OPS-01 | OPS.R02, R04, R08 | Tres empresas sintéticas: búsqueda por ingresos mes/acumulado, accesos promedio, función más usada, aniversario | 10 |
| OPS-02 | OPS.R09 | Entrar en la ventana genera una alerta una sola vez; aniversario ≠ renovación ≠ fin FREE | 10 |
| OPS-03 | OPS.R07, R10, SEC.R09 | Inspeccionar telemetría: sin contenido privado; campaña respeta preferencias y límites; simulada no envía | 10 |
| SII-01 | SII.R01–R04, R12 | RCV simulado: mismo registro dos veces = una instancia; rectificación conserva histórico; caída reintenta sin duplicar; real deshabilitado | 8 |
| SII-02 | SII.R08–R11, R16 | F29 con faltantes no se declara completa; diferencias con fuente; FREE no puede presentar por UI/API/IA | 8 |
| PERF-01 | PERF.R01 | Prueba de carga con el perfil de piloto definido | 11 |
| COST-01 | COST.R01 | Informe mensual de gasto real y por tenant vs objetivo | 0, 11 |
