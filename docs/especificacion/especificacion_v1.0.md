# Paquete de desarrollo — Plataforma de inteligencia empresarial

**Versión:** 1.0 · 8 de diciembre de 2026  
**Estado:** línea base funcional para desarrollo; validaciones técnicas y comerciales pendientes.  
**Nombre comercial:** pendiente. No utilizar el nombre provisional como marca pública.

## Instrucciones para Franco

Entrega la carpeta completa a Claude, preferentemente en un repositorio privado. Inicia con el siguiente mensaje:

> Lee todos los archivos Markdown de esta carpeta, comenzando por `01_DOCUMENTO_MAESTRO.md`. Trátalos como la especificación funcional de referencia. Antes de implementar, genera una matriz de requisitos, un registro de decisiones técnicas y un plan de entregas verificables. No inventes requisitos comerciales, no amplíes el MVP ni conectes servicios reales sin autorización. Empieza por la fase 0 de `06_PLAN_DE_DESARROLLO.md`. Trabaja incrementalmente, con pruebas, documentación y commits revisables. Si encuentras contradicciones, utiliza el orden de precedencia del documento maestro y registra las que no puedas resolver. Los parámetros aún no definidos deben ser configurables, sin precios ni límites comerciales inventados. Mantén los datos reales fuera de los entornos de desarrollo y de los prompts. No declares funcional una integración que solo usa datos simulados.

## Índice

| Archivo | Propósito |
|---|---|
| 01_DOCUMENTO_MAESTRO.md | Visión, principios, alcance, decisiones y precedencia |
| 02_MOTOR_ARQUITECTURA.md | Modelo de datos, motor universal, reglas, seguridad, IA e infraestructura |
| 03_EXPERIENCIA_Y_VERTICALES.md | UX, onboarding, comercial, financiera, proyectos y consultoría |
| 04_PLANES_Y_CONSOLA.md | Licencias, monetización, roles, telemetría y autonomía interna |
| 05_INTEGRACIONES_SII.md | RCV, F29, simulación y requisitos de habilitación autorizada |
| 06_PLAN_DE_DESARROLLO.md | Fases, pruebas, aceptación, pendientes y control de cambios |

Los siete archivos constituyen una única línea base. No son código ni certificación de viabilidad. El proyecto es independiente de cualquier empleador u otro emprendimiento del fundador; no reutilizar datos, código, documentación interna ni propiedad intelectual de terceros.


---

# 01 · Documento maestro

## 1. Propósito y visión

Crear una plataforma chilena de inteligencia y gestión empresarial accesible a emprendedores, microempresas, empresas informales y PyMEs, capaz de crecer con ellas. No exigir RUT empresarial para empezar. Democratizar la capacidad de comprender, costear, proyectar, decidir y actuar, con la aspiración de convertirse en una herramienta de uso cotidiano tan ubicua como una hoja de cálculo. El producto no es un ERP tradicional ni un mero tablero de tareas: combina gestión visual, información conectada, análisis de procesos, simulación e IA que ejecuta acciones autorizadas.

La experiencia es una «casa digital»: el usuario descubre su espacio, aprende haciendo y percibe progreso real. Adoptar simplicidad visual y exploración inspirada en experiencias de juego japonesas, sin infantilizar el negocio ni introducir recompensas manipuladoras. La complejidad técnica debe permanecer oculta.

## 2. Principios fundacionales

1. Todo proceso empresarial debe poder visualizarse, medirse, costearse, optimizarse y automatizarse.
2. La información empresarial no debe limitarse a registrar el pasado, sino que debe permitir comprender el presente, anticipar el futuro y actuar sobre él.
3. El crecimiento del consumo tecnológico debe financiar su propia escalabilidad.
4. La tecnología debe adaptarse al crecimiento de la empresa, y no la empresa al crecimiento de la tecnología.
5. La información debe registrarse una sola vez, conectarse transversalmente y generar valor de manera permanente.
6. La complejidad tecnológica debe ser absorbida por el software, nunca trasladada al usuario.
7. El acceso a la inteligencia empresarial no debe depender del tamaño, los recursos ni el grado de formalización de una empresa.
8. Gestionar debe ser tan intuitivo como jugar, aprender tan natural como explorar y crecer tan satisfactorio como alcanzar una meta.
9. El software no debe determinar cómo funciona una empresa, sino proporcionar las herramientas para que cada empresa construya su propia forma de funcionar.
10. La arquitectura debe ser tan simple como sea posible y tan escalable como sea necesario.
11. La excelencia no depende de la cantidad de funcionalidades, sino de la calidad con la que cada una cumple su propósito.
12. La inteligencia artificial debe potenciar la capacidad humana de decidir y actuar, nunca sustituir su autonomía.
13. La confianza del cliente es un activo que debe protegerse desde la primera línea de código.
14. Toda decisión empresarial debe poder simularse antes de comprometer recursos reales.
15. Toda actividad empresarial consume recursos; comprender su costo es el primer paso para mejorar su valor.
16. La tecnología debe transformar la información en conocimiento y el conocimiento en nuevas oportunidades de crecimiento.
17. La automatización debe facilitar las decisiones humanas, nunca impedirlas.
18. Debemos administrar nuestro propio negocio con la misma inteligencia, eficiencia y transparencia que ofrecemos a nuestros clientes.
19. El crecimiento de nuestra organización debe sustentarse en la inteligencia y la automatización, no en el incremento proporcional de sus recursos.

## 3. Alcance obligatorio y fronteras

**MVP (web de escritorio, PC):** identidad y espacios de trabajo; motor universal de objetos/procesos/recursos; vistas conectadas; onboarding asistido; cuatro verticales Comercial, Financiera, Proyectos y Procesos, Consultoría Contable y Empresarial; IA transversal; reglas y automatizaciones; licencia, medición de consumo y consola interna; arquitectura RCV/F29, adaptadores y flujos probados con datos simulados; sincronización real RCV para FREE y pagados cuando se obtengan autorizaciones y se valide el mecanismo. F29 simulación/consulta/comparación cuando corresponda; acceso real condicionado. No retrasar el resto del desarrollo por la autorización SII. No anunciar como disponible la sincronización real antes de validarla.

**Posterior al MVP:** app iOS/Android de lectura, consulta y análisis con IA (no operación transaccional como alcance inicial); carga/presentación automatizada F29 exclusivamente pagada, sujeto a permisos; emisión fiscal propia o mediante proveedor (decisión construir/comprar); nuevos conectores, verticales y países; automatización bancaria directa. Arquitectura/API preparada, sin construir app móvil ahora.

**Fuera del MVP:** emisión de DTE; F22, declaraciones juradas y contabilidad formal completa; cálculo de remuneraciones, ejecución de Previred o trámites DT; inventario avanzado; sincronización bancaria automática; licencias multiempresa; desarrollo móvil. La consultoría solo registra y controla servicios que pueden incluir esos trámites. No confundir venta, solicitud de factura o cotización con un documento fiscal emitido.

## 4. Decisiones vinculantes y precedencia

- Una licencia corresponde a una empresa/espacio. Una persona puede pertenecer a varios espacios autorizados, cada uno con licencia independiente; no existe acceso implícito entre ellos. Consultoría ofrece una cartera de espacios autorizados, no una licencia ilimitada multiempresa.
- FREE: seis meses desde activación, una empresa, máximo dos usuarios, sin medio de pago obligatorio. Funciones de las cuatro verticales y RCV sujeto a habilitación, con excepciones expresas: no importaciones masivas, exportadores generales, descargas completas de BBDD, permisos avanzados ni panel avanzado PRO; nunca presentación automatizada F29. Se permite generar/enviar cotizaciones individuales PDF. Límites de consumo configurables. No restringir artificialmente el número de diseños de procesos, sin perjuicio de límites técnicos/consumo.
- Tras FREE: contratación de verticales o paquete completo; de lo contrario, modo consulta sin edición y sin exportación comercial gratuita. Plazo de consulta/retención pendiente. Compra puntual de extracción propuesta; implementar como capacidad configurable, no imponer tarifa. Derechos y obligaciones de acceso, portabilidad y privacidad aplicables no dependen de contratar un plan.
- PRO designa en esta línea base las capacidades premium, y FULL el paquete comercial completo. La equivalencia comercial final de las etiquetas PRO/FULL no está confirmada: usar capacidades y entitlements independientes, no codificar la equivalencia ni asignar funciones PRO a verticales sin decisión comercial.
- En FREE todos los usuarios operativos ven/editan, no eliminan; el administrador sigue siendo responsable de identidad, miembros y configuración de seguridad. En pagado solo el administrador define permisos. Eliminar, editar, ver y sin permiso se modelan explícitamente.
- El valor manual válido de un documento prevalece sobre cualquier regla de negocio; nunca modifica por sí solo las fichas maestras ni elude permisos o validaciones obligatorias.
- La consola de nuestra organización es un producto interno separado, con telemetría, ingresos y costos por cliente, automatización comercial y control de accesos; no autoriza consultar contenido privado indiscriminadamente.

**Precedencia:** las decisiones expresas más recientes prevalecen sobre las anteriores (en especial restricciones FREE y autorización SII); las reglas de seguridad, integridad y cumplimiento son ineludibles. Los archivos complementarios detallan este maestro. Ante conflicto no resuelto, documentar y elegir una implementación reversible o detener solo el componente afectado. No inventar decisiones de negocio.

## 5. Gobierno del desarrollo

Claude implementará; estos documentos definen qué debe lograr el producto, no una obligación de conservar una biblioteca que no supere la evaluación técnica. El código será propietario, repositorio privado, con dependencias de licencia compatible (preferir MIT/BSD/Apache), revisión de licencias y sin incorporación de propiedad intelectual ajena. Las reglas y cálculos estratégicos se ejecutan en servidor. Verificar condiciones y configuración de privacidad del proveedor de IA y del asistente de código antes de usar datos o código sensibles. No enviar secretos ni información real de clientes a modelos por defecto.

El presupuesto aspiracional de infraestructura durante desarrollo/pruebas es inferior a CLP 100.000 mensuales; no es estimación validada, ni incluye necesariamente mano de obra. Medir costos y presentar alternativas antes de comprometer servicios. No convertir el objetivo en una promesa de capacidad o disponibilidad.


---

# 02 · Motor universal, arquitectura y seguridad

## 1. Arquitectura inicial

Preferir monolito modular con límites claros entre identidad, catálogo de objetos, procesos, recursos/costos, documentos, finanzas, integraciones, IA, licencias y consola interna. PostgreSQL relacional para identidades, relaciones, permisos y datos críticos; JSONB para atributos extensibles validados mediante esquemas versionados. React y React Flow como candidatos para experiencia visual; pg-boss como candidato para trabajos asíncronos sobre PostgreSQL. Evaluar Temporal solo si volumen/duración/fiabilidad lo justifican. Validar versiones, compatibilidad, licencias y costo antes de fijar dependencias. API común versionada y documentada para futura aplicación móvil y conectores. Evitar microservicios prematuros y dependencias de servicios específicos innecesarias.

Almacenamiento de documentos compatible con S3 con enlaces temporales autorizados. Separar desarrollo, pruebas y producción. Migraciones reproducibles, rollback o estrategia de recuperación, CI con pruebas y escaneo de dependencias, gestión de secretos, observabilidad de latencia, errores, cola, consumo y costo. Diseñar para desplegar en nube sin prometer proveedor ni región no elegidos.

## 2. Modelo universal (mínimo conceptual)

| Entidad | Responsabilidad |
|---|---|
| User, Tenant, Membership | Identidad, empresa, pertenencia y rol/alcance |
| Workspace, ObjectType, FieldDefinition | Espacios, esquemas y atributos tipados/versionados |
| Object, Relation | Instancia con ID estable y relaciones tipadas |
| ViewDefinition | Filtros, orden, agrupación y visualización del mismo objeto |
| ProcessDefinition, ProcessInstance, Activity | Estados, transiciones, actividades, dependencias |
| Resource, ResourceUsage, CostAllocation | Personas, materiales, equipos, servicios, consumo y costo |
| Event, AuditEntry | Hecho ocurrido, origen, actor, momento, correlación, cambios |
| Rule, RuleVersion, RuleEvaluation | Condición, acción, alcance, precedencia y resultado |
| Document, DocumentLine, ValueOrigin | Documento operativo, valores resueltos y trazabilidad |
| FinancialEntry, Payment, Budget, Scenario | Flujos, obligaciones, presupuesto, escenarios |
| Connector, ExternalRecord | Integración, identidad de origen, estado y deduplicación |
| Entitlement, UsageEvent, Subscription | Capacidades, cuotas, consumo y ciclo comercial |

Todo objeto tiene identidad, atributos, relaciones, comportamiento, recursos, historia e inteligencia. Permitir crear campos y relaciones sin código; tipos de datos, validaciones, obligatoriedad, referencia y valores predeterminados. Un objeto puede aparecer en Kanban, tabla, calendario, Gantt, diagrama, formulario y documento, sin duplicarse. Validar transiciones, relaciones y dependencias; guardar versiones de definiciones y migraciones de esquema. Desactivar/eliminar sin romper referencias, aplicando las restricciones del plan.

Campos de dinero con decimal exacto y moneda ISO; no usar floats para cálculos monetarios. Guardar tipo de cambio, fecha, fuente, moneda original y moneda de reporte; política de redondeo explícita. Chile/CLP y zona horaria local como valores iniciales configurables; separar fecha de negocio y timestamp UTC. Evitar sumar montos de distintas monedas sin conversión registrada.

## 3. Eventos, consistencia y automatización

Usar eventos de dominio persistidos, con entrega robusta (p. ej. outbox transaccional), idempotencia, control de concurrencia y reintentos acotados. No se exige event sourcing completo. Los procesos deben admitir disparadores por cambio de estado/campo, creación de objeto, fecha y evento de integración; condiciones por valores y relaciones; acciones permitidas de crear/actualizar/asignar/notificar o solicitar aprobación. Editor sin código con vista previa/simulación, historial, activación/desactivación, protección de ciclos, cuotas y manejo de fallos. No ejecutar código arbitrario introducido por usuarios. Versionar reglas; no aplicar cambios históricos retroactivamente salvo operación explícita y autorizada.

Undo mediante cambios reversibles o eventos compensatorios; no prometer deshacer un correo enviado, una integración externa irreversible ni una operación fiscal. Mostrar confirmación y consecuencias antes de efectos externos. Papelera recuperable para entidades elegibles; eliminación definitiva solo por política autorizada. Mantener auditoría separada, protegida contra alteraciones y con retención definida.

## 4. Resolución universal de reglas

Orden de mayor a menor prioridad para valores de negocio editables:

1. Valor explícitamente escrito en el documento por usuario autorizado.
2. Reglas especiales transversales del panel avanzado PRO.
3. Condiciones específicas del cliente.
4. Condiciones del producto/servicio.
5. Configuración general/predeterminada.

Por encima de todo están permisos, tipos, integridad, límites de seguridad y obligaciones legales; no son valores de negocio sobreescribibles. Las reglas básicas de clientes y productos existen en FREE; panel avanzado solo con entitlement PRO. El panel se oculta a usuarios no autorizados y se protege también en API; no depender de un enlace secreto.

Propuesta técnica: resolución por campo, orden explícito dentro de cada nivel, conflicto ambiguo detectado antes de publicar, resultado con origen y versión; permitir restaurar al valor automático. Distinguir manual de cero, nulo, vacío y ausencia de cambio. Una edición manual persistente no se pierde al recalcular otros campos; las cantidades, totales e impuestos derivados se recalculan según reglas válidas. Guardar en documentos finalizados una instantánea del valor, moneda, reglas aplicadas, actor y fecha. Los cambios de ficha no alteran retrospectivamente documentos finalizados. No modificar fichas maestras al sobrescribir un valor de documento.

Prueba obligatoria: producto CLP 100, cliente CLP 90 y regla PRO CLP 85. Sin edición manual, aplicar 85 si corresponde; en FREE aplicar 90. Al ingresar 120 o 60, prevalece ese valor si es válido, y las fichas permanecen intactas. La misma lógica aplica a cotización/venta y a documentos futuros, no implica facturación MVP.

## 5. Seguridad y privacidad

Autenticación segura, MFA (obligatorio para administración interna y recomendable para administradores cliente), sesiones revocables, mínimo privilegio, aislamiento tenant en todas las capas incluyendo trabajos, caché, búsqueda, IA, archivos, informes, exportaciones y conectores. Usar políticas RLS cuando sean adecuadas, además de autorización de aplicación. Probar accesos directos por ID y pertenencia revocada. Cifrado en tránsito y reposo, gestión de claves/rotación, copias cifradas, pruebas reales de restauración, protección de endpoints públicos, rate limits, límites de payload y prevención de inyección. No registrar secretos ni contenido privado innecesario. Gestionar incidentes, retención y solicitudes de datos; definir RPO/RTO con pruebas, no garantías sin medir.

Los administradores de la plataforma no tienen acceso ordinario a registros empresariales; soporte excepcional con propósito, autorización, tiempo limitado y auditoría, sin impersonación silenciosa. Separar roles internos de roles cliente. Aplicar también a herramientas de IA y automatizaciones. Evaluar requisitos legales y contractuales antes de producción, sin presentar este documento como revisión legal.

## 6. IA transversal

Entender, construir, analizar, recomendar y ejecutar. Capacidades: crear espacios/objetos/vistas/plantillas a partir de intención; consultas en lenguaje natural sobre datos permitidos; explicaciones de costos, desviaciones y escenarios; sugerir mejoras; ejecutar acciones mediante API tipada y permisos. La IA no es fuente de verdad para cálculos financieros o tributarios. Cada respuesta analítica debe referir datos y período, distinguir hechos e hipótesis. Confirmación de acciones sensibles (envío, eliminación, importación, cambios masivos, acceso externo, compromisos de pago), vista previa y auditoría. No confiar en instrucciones encontradas dentro de documentos/datos. Simular en entorno separado antes de acciones de alto impacto.

Capa multimodelo independiente de proveedor, selección por tarea/costo/calidad, presupuesto por tenant, medición por petición y modelo, timeouts y degradación elegante. Registrar metadatos de consumo y no contenido sensible por defecto. Ante falta de datos o incertidumbre, pedir información o informar limitación, no inventar cifras. Agentes sujetos a los mismos permisos del usuario; los procesos internos tienen cuentas de servicio de alcance limitado.


---

# 03 · Experiencia y verticales del MVP

## 1. Experiencia transversal

Web de escritorio, interfaz clara, Inter o equivalente, azul sobrio, acentos moderados, espacios blancos, bordes discretos y sombras sutiles. Navegación izquierda Inicio / Espacios / Información / IA / Configuración; área central de trabajo; panel contextual derecho cuando sea útil. Patrones visuales familiares, sin copiar marcas, recursos ni interfaces propietarias. Adaptación a distintos tamaños de pantalla de computador; no desarrollar aplicación móvil. Accesibilidad de teclado, foco visible, contraste, estados de carga/vacío/error, acciones comprensibles y ayuda contextual.

Onboarding: registro, nombre del negocio, actividad y qué desea gestionar; no requerir RUT ni configuración SII ni medio de pago para FREE. IA propone espacio con objetos, vistas y procesos iniciales y datos de ejemplo claramente separados. Objetivo de preparar el espacio en hasta diez minutos, medido en pruebas; mostrar «¡Ve por un café o al baño, estamos preparando la casa!». Progreso real, sin espera artificial; habilitar inmediatamente al terminar. Si falla, reintentar sin duplicados o permitir plantilla básica. El usuario puede cambiar todo sin código dentro de sus permisos. Mostrar recorrido y próximos pasos, no obligar capacitación formal.

Cada vertical comparte el motor, clientes, catálogo, recursos, relaciones y eventos; evita duplicar información. Abrir una ficha o navegar al origen de cualquier valor o indicador cuando haya permiso. Búsqueda y filtros de negocio según permisos. Las exportaciones y cargas masivas deben comprobar licencia también en servidor; las consultas de datos dentro de la app no son exportadores.

## 2. Comercial (COM)

- Clientes: datos de contacto, identificación opcional según caso, atributos libres, historial de interacción, reglas, condiciones de pago, moneda y relación con cotizaciones, ventas, proyectos y cobros.
- Productos y servicios: catálogo, precios, costos, moneda, márgenes, condiciones propias y campos adicionales. Historial de cambios; no alterar documentos históricos.
- Oportunidades: pipeline configurable, estados, responsables, fechas, valor esperado y vistas visuales; seguimiento y métricas de conversión.
- Cotizaciones: crear a partir de catálogo o líneas manuales; cantidades, descuentos, totales deterministas, impuestos cuando corresponda, vigencia, términos, plantilla personalizada; generar PDF individual en FREE y pagados, con marca discreta «Creado con [nombre]» cuando se defina la marca. Enviar y compartir enlace público seguro, revocable, de alcance exclusivo, con aprobación/rechazo sin cuenta del destinatario; registrar versión aprobada, fecha, estado y evidencias mínimas, sin atribuir equivalencia a firma electrónica certificada. Evitar doble aprobación y conservar histórico; no cambiar una versión ya aprobada silenciosamente.
- Venta: al aceptar cotización, permitir generar venta y/o proyecto asociado de forma idempotente, ingresos esperados y solicitud de futura factura (no emitir DTE). Registrar ventas manuales y vencimientos; cobros parciales, pagos y saldo. Diferenciar una venta de un pago recibido; evitar contabilizar el mismo ingreso dos veces.
- Márgenes: estimado y real a partir de costos vinculados y pagos/ventas según definición; KPIs por cliente, producto, proyecto, período y estado. IA de análisis y sugerencia de acciones.

Aceptación COM: cotización de varias líneas con precio automático y manual; documento PDF y enlace; aceptación sin cuenta crea una única transición; generación de proyecto vinculado; pago parcial reduce saldo sin duplicar venta; cambios en catálogo no alteran cotización finalizada. Un enlace público no permite acceder a otras cotizaciones, datos internos ni costos.

## 3. Financiera (FIN)

- Ingresos y gastos reales/proyectados, cuentas por cobrar/pagar, vencimientos, pagos parciales, presupuestos y flujo de caja. Separar ventas/devengo operativo, dinero cobrado/pagado, saldos y rentabilidad. No presentar como contabilidad formal ni sustituir libros legales.
- Presupuesto y flujo de caja son centrales: vistas resumida y detallada, drill-down al origen, categorías y subcategorías configurables, períodos diario/semanal/mensual/trimestral/anual; filtros cliente, proyecto, centro de costo y moneda. Presupuesto aprobado vs proyección actual vs real, desviaciones en monto y porcentaje (manejar base cero), saldos iniciales/finales y fechas de pago previstas.
- Presupuesto multidimensional opcional: cuenta/categoría, centro de costo, proyecto, cliente y período; evitar doble conteo en agregaciones. Versiones de presupuesto, supuestos y responsables.
- Escenarios optimista, conservador y pesimista; simulador aislado de datos reales: copia lógica con fecha base y variables editables, comparación y explicación. No generar pagos, ventas ni registros reales desde simulación sin acción explícita y validada.
- Movimientos bancarios Excel/CSV y conciliación básica en plan con importación habilitada; FREE mantiene registro manual y conciliación de datos disponibles, no carga masiva. Sugerir coincidencias por monto, moneda, referencia, fechas y contraparte; confirmación de ambiguos, conciliación parcial, prevención de duplicados, posibilidad de revertir vínculo. No conexión bancaria directa en MVP.
- RCV y registros manuales: asociar documentos externos a registros existentes, no contabilizarlos dos veces ni asumir que emisión implica pago. Utilizar adaptador del archivo 05. Exportación estructurada Excel con categorías/identificadores/fuentes y filtros únicamente con derecho de exportación.
- Rentabilidad por cliente, producto/servicio, proyecto, proceso y centro de costo. IA detecta desviaciones, riesgo de liquidez, vencimientos y oportunidades; siempre sobre cálculos deterministas y con datos/fecha de corte.

Aceptación FIN: venta por 100 y pago por 40 reflejan 100 de venta, 40 de caja y 60 pendiente; conciliar un movimiento y un RCV no duplica venta ni pago; escenarios no alteran libros reales; totales agregados concuerdan con detalle; moneda y cambio trazables; exportación no disponible en FREE.

## 4. Proyectos y Procesos (PROY)

- Proyecto libre o a partir de una cotización aprobada; objetivos, estados configurables, fechas, presupuesto, responsables, ingresos vinculados, tareas/subtareas, dependencias, hitos, asignaciones y avance.
- Vistas Kanban, tabla, Gantt y diagrama del mismo modelo; calendario cuando corresponda. Controlar ciclos de dependencia y retrasos; actualizar sin duplicación.
- Recursos: personas, materiales, equipos y servicios; unidades, costo unitario, tiempos planificados/reales y asignaciones. Horas trabajadas, costos directos/indirectos, costos estimados/reales, presupuestos y rentabilidad. Registrar costo de cualquier actividad empresarial incluso si no pertenece a un proyecto.
- Costeo ABC: recurso → actividad → objeto/proceso/proyecto/cliente; centros de costo; drivers de asignación (horas, unidades, porcentaje u otra base válida). Cada imputación tiene período, moneda, base, origen, regla/versionado y destinatario. No duplicar costos directos ni imputar un total superior al fondo por redondeos o reglas superpuestas. Distinguir costo no asignado; conciliación contra fondos originales. Los métodos avanzados de asignación todavía requieren diseño técnico y validación financiera; no inventar un método único ni confundir costo con flujo de caja.
- Indicadores: costo y duración por actividad, productividad, presupuesto vs real, margen, cuellos de botella, avance. IA propone optimizaciones y puede simular antes de aplicar.

Aceptación PROY: cotización aprobada origina proyecto con vínculo y valores esperados; una tarea aparece en todas las vistas con un ID; imputar dos horas a costo unitario genera costo determinista; reparto indirecto conserva total; comparar estimado y real con drill-down; editar un estado se refleja en vistas autorizadas.

## 5. Consultoría Contable y Empresarial (CONS)

Portafolio central de clientes con autorización expresa para acceder a cada espacio de empresa y alcance permitido. Cada cliente conserva su licencia independiente. Mantener también registros operativos de seguimiento de consultoría conforme a autorización; nunca conceder acceso automático por aparecer en matriz. Revocación efectiva inmediata. Plantillas de servicios/procesos reutilizables sin contenido privado de otro cliente.

### Pantalla principal: matriz mensual de servicios

Primera columna fija: listado de todos los clientes autorizados; permanece visible al desplazarse horizontalmente. Columnas siguientes: F29, Previred, DT, Sueldos, Conciliación, Reportes y columnas personalizadas. Período mensual seleccionable, navegación entre meses e histórico. Estados Pendiente / En proceso / Realizado / No aplica, con texto y señal visual accesible. Cada celda abre detalle con responsable, fecha límite, evidencia/documento, comentarios, tiempo, costo e historial. Filtrar por cliente, responsable, servicio, estado y vencimiento; generar siguiente período con obligaciones recurrentes sin copiar estados de cumplimiento; evitar duplicados. Mostrar avance por columna y total: completadas / aplicables; excluir No aplica; sin datos mostrar no aplicable, no 100% artificial. Configurar recordatorios, solicitudes de documentos y notificaciones autorizadas.

- Asignación, carga de trabajo, costos y rentabilidad por cliente/servicio; tiempo real/estimado, datos financieros vinculados cuando autorizados.
- Seguimiento RCV/F29 según archivo 05; revisión, diferencias y evidencias. Previred, DT y Sueldos se controlan como tareas/servicios, no se ejecutan ni calculan en MVP.
- IA para priorizar vencimientos, resumir estado, detectar atrasos, sugerir distribución y preparar comunicaciones, sin acceso fuera del alcance.

Aceptación CONS: matriz conserva columna fija, filtra período, crea obligaciones sin duplicar, excluye No aplica del denominador; cada celda tiene trazabilidad; revocar acceso a una empresa bloquea detalle, búsqueda, IA y exportaciones; plantillas no filtran información privada.


---

# 04 · Planes, permisos, monetización y consola interna

## 1. Licencias y consumo

| Capacidad | FREE activo | Pagado |
|---|---|---|
| Empresa por licencia | 1 | 1 |
| Usuarios | hasta 2 | cantidad configurable pendiente |
| Vigencia | 6 meses | contractual, pendiente |
| Medio de pago al registro | no requerido | según contratación |
| Verticales | cuatro, salvo restricciones expresas | según contratación; FULL todas |
| Vistas y personalización de procesos | sí | sí |
| Registro manual y edición | sí | según permiso |
| Eliminación | no | según permiso |
| Permisos granulares | no | capacidad premium |
| Importación masiva | no | si habilitada |
| Exportadores generales / extracción completa | no | si habilitada o compra puntual |
| Cotización PDF individual | sí | según alcance |
| RCV | sí, sujeto a autorización y habilitación | sí, mismas condiciones |
| F29 simulación/comparación | sí, cuando habilitada | según alcance |
| F29 presentación automatizada | nunca | etapa posterior y autorizada |
| Panel de reglas avanzadas | no | entitlement PRO |

Tras seis meses: FREE pasa a solo lectura si no contrata; respetar permisos, no autorizar exportación comercial automática; informar anticipadamente vencimiento, opciones y política de conservación. No definir borrado por impago hasta acordar retención y obligaciones aplicables. Evitar bloqueo ilegítimo de solicitudes de acceso/portabilidad que sean obligatorias; gestionar canal separado auditado. La descarga completa se refiere a datos propios de negocio, no a un dump físico de base multi-tenant, secretos, registros internos ni datos ajenos.

Venta de verticales individuales o paquete completo (FULL más económico que suma de verticales); evaluar crédito proporcional al upgrade sin prometer fórmula definitiva. Adicionales de almacenamiento, IA, procesamiento/automatizaciones y otros consumos; opción de extracción puntual pagada propuesta. El plan FREE no requiere pago; avisar límites y ofrecer ampliación voluntaria, sin cobros inesperados. Definir parámetros configurables por plan/tenant/versiones, con vigencia y auditoría: almacenamiento, créditos IA, ejecuciones automatizadas, objetos y frecuencia de sincronización externa. No fijar límites comerciales sin aprobación. No vender ilimitado sin medir. No confundir límites de consumo con cantidad de diseños de procesos. El sistema debe rechazar bypass por API y registrar costos reales. Precios, descuentos, términos de renovación y reglas fiscales de cobro pendientes; ninguna pasarela queda elegida.

## 2. Permisos cliente

Solo el administrador configura permisos de otros usuarios en las versiones habilitadas. Acciones: Ver, Editar, Eliminar y Sin permiso. Modelar permisos por usuario y alcance (vertical, proceso, objeto y campo), con política explícita de herencia; denegar por defecto cuando falte autorización. Propuesta técnica: editar implica ver; eliminar requiere ver y derecho eliminar; las denegaciones específicas prevalecen salvo configuración explícita documentada. Eliminar debe ser recuperable cuando sea compatible con integridad/retención. FREE concede Ver y Editar a ambos usuarios operativos sobre su empresa, sin Eliminar ni personalización de permisos; no significa que ambos administren usuarios, facturación, seguridad o credenciales. La separación de identidad/administración se conserva. No permitir eliminar por API, reglas, IA, importaciones ni acciones indirectas en FREE. En modo consulta, no editar ni eliminar. Los permisos de exportación/importación son entitlements adicionales y alcance de datos autorizado; no se infieren de ver/editar.

## 3. Consola interna (CORE-OPS)

Separada de la interfaz cliente y con autenticación, roles internos, auditoría, MFA y acceso restringido. Permite operar el SaaS sin cambios de código para ajustes comerciales autorizados. Funcionalidades esenciales en MVP:

- Cartera de empresas/usuarios: alta, antigüedad, fecha de registro y de contratación, plan, actividad, último acceso, vencimiento, estado, historial de cambios, búsqueda y segmentación.
- Suscripciones: FREE, verticales, FULL/PRO según configuración, vencimientos, upgrades, renovaciones, adicionales; precios, promociones, límites y entitlements versionados con vigencia, aprobación y auditoría. Cambios no retroactivos de forma silenciosa.
- Ingresos/costos: transacciones, devoluciones, créditos, descuentos, ingresos del mes y acumulados desde inicio de relación; costos directos por empresa y repartidos mediante driver documentado, costo del mes e histórico; margen tecnológico y contribución por cliente. Separar cobros de ingresos reconocidos y MRR de compras únicas; mostrar moneda y fecha de corte. No etiquetar el ingreso histórico como proyección de LTV; mostrar «Ingresos históricos» o LTV realizado. El margen tecnológico no equivale a utilidad total empresarial.
- Consumo: créditos/tokens IA, modelo, ejecuciones, almacenamiento, integraciones, cómputo atribuible; cuotas, errores, costos unitarios, alertas de anomalía; reconciliar con proveedores y mostrar estimaciones cuando atribución incompleta.
- Infraestructura y seguridad: disponibilidad, rendimiento, fallos, colas, capacidad, auditoría e incidentes, no lectura indiscriminada de datos cliente. Control de feature flags por plan/empresa/entorno.
- Comunicaciones y campañas: mensajes, avisos, renovación, fidelización y ofertas; consentimiento y preferencias de contacto, historial, exclusiones, frecuencia limitada, no duplicados, aprobación de campañas/reglas y mecanismo de apagado.

### Ficha individual y búsqueda sobre toda la base

Ingresos mes calendario y acumulados, costo mensual/histórico, margen, plan y vencimiento, antigüedad, historial comercial, usuarios activos, último acceso, promedio de sesiones por día/semana/mes, ranking de funcionalidades más usadas y nunca utilizadas, tendencias y alertas. Permitir buscar/filtrar/combinar indicadores y períodos, con drill-down a registros comerciales/telemetría permitidos. Mostrar cohortes, altas, conversión FREE→pagado, retención, churn, MRR, clientes por plan, costo tecnológico medio, clientes no rentables y oportunidades de adopción/upgrade. Definiciones centralizadas, explícitas y comprobables.

**Aniversario:** detectar empresas que están a dos meses de cumplir un año desde registro y, por separado, desde contratación; segmentar dentro de los próximos 60 días (criterio operativo propuesto), distinguir fecha de renovación contractual y fecha final FREE. Alertar y ofrecer campañas de fidelización/renovación cuando correspondan. Calcular aniversario por calendario, no por sumar 365 días; aclarar tratamiento de fechas especiales. Registrar notificación para no repetir diariamente. Preparar aniversarios posteriores configurables, sin confundirlos con vencimientos.

### Telemetría y autonomía

Instrumentar desde el inicio eventos de sesión y funcionalidad con identificadores de tenant/usuario seudonimizables, fecha, módulo, evento, resultado y correlación; no almacenar contenido de documentos, texto libre, credenciales ni valores privados por defecto. Propuesta técnica: sesión nueva tras inactividad configurable (valor inicial técnico sugerido 30 minutos); excluir bots, reintentos y eventos duplicados; medir usuarios y sesiones por período incluyendo días sin actividad, documentar denominadores. Ranking por interacciones útiles (p. ej. cotización creada, escenario consultado), no por clics indiscriminados; distinguir recuentos de porcentaje de adopción. Definir retención, acceso, aviso y tratamiento de datos conforme a evaluación de privacidad. Telemetría no es vigilancia del contenido empresarial.

Motor de inteligencia de cartera: detectar descenso de uso, riesgo de abandono, oportunidades de upgrade, aniversario, baja adopción, costo superior a ingresos, anomalías de consumo y demanda de funcionalidades. Reglas deterministas primero, IA para explicación y recomendación cuando aporte valor, no tratar probabilidades sin calibrar como certezas. Automatizar comunicaciones y tareas internas dentro de políticas y presupuestos aprobados; intervención humana ante cambios de precio, cobros, suspensiones, acciones sensibles o excepciones. Registrar origen, regla, explicación, destinatario, resultado y costo de cada acción; impedir ciclos y duplicaciones. Objetivo: crecer sin incremento proporcional del equipo, sin sacrificar privacidad ni servicio.

### Aceptación CORE-OPS

Crear datos de prueba de tres empresas y comprobar búsqueda por ingresos del mes y acumulados, accesos promedio, funcionalidad más usada, próxima fecha de aniversario y renovación distinta; alertar al entrar en ventana de 60 días una sola vez según regla; conciliar métricas de cartera con transacciones, distinguir importe único de recurrente, identificar cliente con contribución tecnológica negativa. Verificar que cambiar un límite no requiere deploy y que un operador interno no puede abrir registros privados de cliente sin autorización excepcional. Campaña simulada no envía mensajes reales.


---

# 05 · Integraciones SII (Chile)

## 1. Alcance y condición de activación

La integración RCV (Registro de Compras y Ventas) es un requisito del producto para FREE y pagados. F29: simulación, consulta/comparación y seguimiento, con reglas deterministas y fuentes verificadas. La presentación/carga automatizada del F29 queda para segunda etapa y exclusivamente pagada; nunca FREE. No se requiere conectar el SII para crear un espacio. Desarrollar adaptadores, estados, interfaz, simuladores, pruebas y flujos con datos sintéticos antes de contar con acceso real. La autorización pertinente y la validación de un método de acceso permitido son bloqueantes únicamente de la conexión real, no del desarrollo general. No se ha confirmado una API pública adecuada ni la certificación aplicable; no inventar endpoint, contrato, permiso o método de autenticación. No usar automatizaciones que evadan controles de acceso, captchas o mecanismos de seguridad. No realizar operaciones fiscales reales desde desarrollo/pruebas.

## 2. RCV

Diseñar interfaz de conector independiente del proveedor con capacidades declaradas, autorización por empresa, revocación, última sincronización, períodos disponibles, error recuperable y auditoría. Incorporar compras y ventas, histórico y sincronización programada diaria propuesta, además de solicitud manual, sujetas a mecanismos autorizados, cuotas y límites configurados. Mostrar última actualización, estado de conexión, cobertura y origen. Al recibir registros: validar esquema, tenant, período, identificadores tributarios, tipo, folio, emisor/receptor, moneda, montos y fecha según datos efectivamente disponibles. Conservar referencias y versiones, evitar duplicación por clave de origen y huella; gestionar rectificaciones, anulaciones/notas relacionadas y discrepancias. Distinguir RCV de cobros/pagos bancarios y de ventas manuales. Proponer asociación de registros y confirmar ambiguos. No convertir de forma automática un documento emitido en efectivo recibido.

Fallback técnico de importación de archivos RCV para pruebas y contingencia en plan habilitado; no sustituye el objetivo de sincronización real ni crea una excepción a la prohibición de carga masiva FREE. Cualquier mecanismo específico de contingencia FREE requiere decisión comercial y de cumplimiento posterior. No introducir credenciales tributarias en prompts, logs ni archivos de configuración. Almacenar secretos únicamente cuando el método autorizado lo requiera, cifrados y con revocación y acceso de servicio mínimos.

## 3. F29

Simular según período, datos de origen y reglas tributarias versionadas, revisadas por especialista y vigentes para el caso. El RCV por sí solo no es suficiente para determinar todos los campos; identificar datos faltantes, ajustes, créditos/débitos, retenciones, arrastres u otros antecedentes cuando corresponda. No completar campos desconocidos como cero. Identificar datos calculados, ingresados, importados, faltantes y fuente de cada uno. Mostrar diferencias entre simulación, propuesta/consulta oficial cuando esté disponible y declaración efectivamente presentada, conservando versiones y fecha de obtención. No confundir simulación con declaración válida; no emitir consejo tributario definitivo generado por IA. IA explica diferencias y solicita revisión, no calcula montos oficiales por generación de texto. Estado de conciliación, validaciones, documentos de respaldo y revisión humana. No presentar ni pagar en MVP.

Segunda etapa: presentación automática pagada solo después de verificar autorización, requisitos técnicos, representación, autenticación y controles pertinentes. Confirmación explícita de usuario autorizado, vista previa íntegra, período, empresa, montos, acuse/estado oficial y protocolo de incertidumbre de envío (no reenviar a ciegas). Nunca habilitar a FREE. No habilitar como efecto secundario de una simulación o automatización genérica.

## 4. Preparación internacional y facturación futura

Adaptadores por país, versión y capacidad; mantener modelo de origen y moneda, separar lógica normativa de motor universal. MVP solo Chile; no implementar otros países ni productos fiscales. Facturación propia o proveedor externo se evaluará por costo, cumplimiento, certificación, fiabilidad y mantenimiento; no construir emisión DTE ahora. La solicitud de factura en venta es un evento interno sin efecto tributario.

## 5. Puerta de habilitación real

Antes de activar un conector en producción: verificar autorización/representación y términos del mecanismo, documentación vigente, alcance y seguridad, prueba en entorno permitido, reglas de privacidad/retención, validaciones de datos, reconciliación, control de errores, aprobación humana responsable y auditoría. Definir procedimiento de desactivación y soporte. Mantener flags separados para simulación, sincronización real, consulta oficial y futura presentación. La interfaz debe identificar inequívocamente «Datos simulados» frente a «Datos obtenidos del SII». No prometer acceso real hasta cumplir esta puerta.

Pruebas: mismo registro recibido dos veces produce una instancia; documento rectificado conserva histórico; caída del conector reintenta sin duplicados; falta de autorización impide acceso y muestra estado claro; falta de antecedentes F29 impide declarar simulación completa; FREE puede usar simulación/RCV habilitado y no puede invocar presentación por UI/API/IA.


---

# 06 · Plan de desarrollo, aceptación y control de decisiones

## 1. Modo de trabajo de Claude

Leer los siete archivos antes de escribir código. Producir matriz trazable de requisitos (IDs CORE, COM, FIN, PROY, CONS, PLAN, OPS, SII, AI, SEC), historias de usuario, casos de prueba, dependencias, amenazas y decisiones de arquitectura (ADR). Identificar requisitos que requieren decisión comercial o validación externa. No pedir revisión de toda la conversación: los documentos son referencia suficiente para iniciar; plantear solo bloqueos concretos que no admiten decisión reversible. Mantener repositorio privado, cambios incrementales, documentación técnica, migraciones, pruebas automáticas y estado de implementación. No generar todo en una sola ejecución ni declarar finalizado lo no probado. Mantener una lista de requisitos cumplidos, parcialmente cumplidos, simulados, bloqueados y pendientes. Revisar licencias y seguridad de nuevas dependencias.

## 2. Fases (orden recomendado, ajustable mediante ADR)

| Fase | Entrega verificable | Condición de avance |
|---|---|---|
| 0 | Diseño técnico, modelo de amenazas, evaluación de stack, presupuesto, backlog, repositorio y decisiones pendientes | Arquitectura simple, plan de pruebas, estimación de costo con supuestos; no conectar SII real |
| 1 | Identidad, tenant, membresías, aislamiento, MFA, entitlements básicos y auditoría | Pruebas de acceso cruzado y revocación aprobadas |
| 2 | Tipos de objeto, atributos, relaciones, vistas, recursos, eventos/versionado y reglas | Un objeto visible en varias vistas sin duplicados; origen de valores y undo verificables |
| 3 | UI de escritorio y onboarding asistido | Espacio creado con propuesta editable, progreso real, límite de tiempo medido |
| 4 | Vertical Comercial | Cotización, aceptación segura, venta, cobro y vínculo a proyecto |
| 5 | Vertical Financiera | Caja, presupuesto, escenarios, conciliación y costos sin doble conteo |
| 6 | Proyectos y Procesos | Recursos, horas, dependencias, costos, vistas y rentabilidad |
| 7 | Consultoría | Matriz mensual, cartera autorizada, servicios, métricas y recurrencia |
| 8 | Adaptadores SII y F29 | Datos sintéticos, dedup, diferencias y puerta de autorización; real solo si habilitado |
| 9 | IA y automatizaciones transversales | Herramientas tipadas, permisos, simulación, aprobación, medición de consumo |
| 10 | Ciclo FREE/pagado, monetización y consola interna | Entitlements, expiración, costos, ingresos, telemetría, alertas y campañas simuladas |
| 11 | Integración, seguridad, carga, recuperación y piloto | Aceptación de extremo a extremo, restauración, revisión de riesgos y costos |

Seguridad, telemetría, licencias, IA, auditoría y pruebas se diseñan desde la base; las fases indican cuándo completar experiencia y aceptación, no cuándo pensar en ellas. La fase 8 no bloquea fases restantes si autorización pendiente. Si se elige un orden alternativo, preservar dependencias y registrar por qué. Entregar verticales completas en pequeños cortes funcionales, sin construir características futuras antes de validar las actuales.

## 3. Criterios de aceptación transversales

| ID | Prueba obligatoria / resultado esperado |
|---|---|
| CORE-01 | Crear empresa sin RUT ni medio de pago; FREE inicia por seis meses, hasta dos usuarios. |
| CORE-02 | Onboarding propone espacio editable; medir hasta diez minutos como objetivo y no introducir espera artificial; recuperarse de fallo. |
| CORE-03 | Crear objeto/campo/proceso sin código; editar una vez y ver reflejo en vistas relacionadas sin duplicación. |
| CORE-04 | Rastrear origen, actor, fecha y versión; deshacer una modificación elegible; informar efecto irreversible. |
| CORE-05 | Regla manual 120 o 60 prevalece sobre precio 100 y reglas 90/85; no modifica fichas; restaurar automático. |
| CORE-06 | Evento duplicado o reintento no crea venta, proyecto, obligación ni notificación duplicada. |
| SEC-01 | Usuario A no lee, escribe, exporta, busca ni consulta vía IA datos de tenant B mediante ningún endpoint ni enlace. |
| SEC-02 | Revocar usuario/consultor/servicio tiene efecto en API, archivos, trabajos, búsqueda y herramientas IA. |
| SEC-03 | Operador interno sin autorización especial no accede a contenido privado; acceso excepcional registrado y limitado. |
| SEC-04 | Probar MFA, revocación, enlaces públicos acotados, copias cifradas y restauración; revisar amenazas y dependencias. |
| COM-01 | Cotización personalizada PDF, enlace seguro, aprobación sin cuenta, venta/proyecto vinculado y cobro parcial. |
| FIN-01 | Presupuesto y caja con vista resumen/detalle, categorías, filtros y períodos; totales conciliables. |
| FIN-02 | Venta 100, cobro 40, saldo 60; RCV y banco asociados no duplican valores. |
| FIN-03 | Escenario simulado no altera datos reales; moneda y conversión verificables. |
| PROY-01 | Tarea única visible en vistas; costo estimado/real y distribución de costos conserva montos. |
| CONS-01 | Matriz mensual con clientes fijos y servicios configurables, estados, responsables, fechas y evidencias. |
| CONS-02 | Siguiente período no duplica obligaciones ni hereda cumplimiento; cartera solo autorizada. |
| PLAN-01 | FREE no puede importar masivamente, eliminar, exportar general ni descargar datos completos vía UI/API/IA. PDF individual permitido. |
| PLAN-02 | FREE expira y queda en consulta sin extracción comercial gratuita; contratación habilita solo capacidades compradas. |
| PLAN-03 | Administrador pagado asigna Ver/Editar/Eliminar/Sin acceso; no administradores no alteran permisos; FREE ambos ven/editan sin eliminar. |
| PLAN-04 | Consumo contabilizado con reintentos idempotentes, alertas y límites; sin cobro inesperado; cambios de planes sin código. |
| AI-01 | Consultas sobre datos autorizados y cálculos deterministas; modelo no inventa montos ni amplía permisos. |
| AI-02 | Acciones sensibles requieren aprobación y quedan auditadas; simulación no causa efectos externos. |
| OPS-01 | Ficha y búsqueda por ingresos mensuales/históricos, costo, margen, acceso promedio, uso por función, vencimiento y aniversario. |
| OPS-02 | Ventana de aniversario dos meses/60 días según regla, sin duplicación, distinta de renovación y vencimiento FREE. |
| OPS-03 | Telemetría no recoge contenido privado innecesario; automatización de campañas respeta límites y preferencias. |
| SII-01 | RCV simulado sincroniza compras/ventas, maneja revisiones/errores y evita duplicados; real deshabilitado sin autorización. |
| SII-02 | F29 muestra fuentes, faltantes y diferencias; no presenta declaración ni asume que RCV basta; FREE jamás presenta automáticamente. |
| PERF-01 | Definir carga esperada de piloto, objetivos medibles de latencia, capacidad y disponibilidad; ensayar y reportar resultados. |
| COST-01 | Reportar gasto de desarrollo/pruebas y costo por tenant; contrastar objetivo inferior a CLP 100.000/mes, sin afirmar factibilidad no medida. |

Validar también accesibilidad, errores comprensibles, navegación teclado, privacidad, migraciones, fallos de cola, límites, concurrencia, tiempo de respuesta, copias y recuperación. Evaluar usabilidad con usuarios reales de piloto: completar cotización, presupuesto, costeo y seguimiento sin entrenamiento formal obligatorio. No confundir objetivo UX con garantía antes de pruebas. La matriz final de Claude debe expandir cada ID a pruebas ejecutables con evidencia.

## 4. Decisiones pendientes (no bloquean toda la construcción)

| Tema | Estado / acción |
|---|---|
| Nombre y marca | Pendiente; utilizar nombre técnico neutro y activos reemplazables. |
| PRO / FULL | Relación comercial no confirmada; separar etiquetas de entitlements. |
| Precios y límites | Pendientes de validar costo/mercado; usar configuración, no tarifas definitivas. |
| Usuarios pagados, plazo consulta/retención, extracción puntual y crédito upgrade | Parámetros/propuestas a aprobar; no codificar política irreversible. |
| SII | Autorizaciones futuras, método permitido, reglas tributarias vigentes y revisión especializada; pruebas sintéticas hasta habilitación. |
| Costeo avanzado | Validar drivers, reglas de distribución y bases financieras; implementar fórmulas deterministas y trazables. |
| Infraestructura | Proveedor, región, capacidad, objetivos RPO/RTO, presupuesto y costos reales a validar. |
| IA | Proveedores, contratos, privacidad, medición, calidad y costo por tarea. |
| Cobros SaaS | Pasarela, fiscalidad, eventos de pago, reembolsos y reconocimiento de ingresos; separar capa comercial. |
| Privacidad y comunicaciones | Revisar normativa aplicable, políticas de datos, conservación, contactos comerciales y accesos excepcionales. |
| Telemetría | Definir período de retención, sesión, métricas, ventanas de alertas y reglas de campaña; valores sugeridos no definitivos. |
| Reglas/roles | Validar herencia por campo, desempate interno, papelera, ámbitos de administración y exportación; decisiones reversibles documentadas. |

## 5. Resolución de contradicciones y supuestos

1. El FREE inicialmente contemplaba acceso a todas las funciones y exportación al vencer: prevalece la restricción posterior. No hay importación masiva, extracción completa ni exportadores generales; PDF de cotización individual sí. Consulta al vencimiento, extracción comercial pagada. Las obligaciones de acceso a datos aplicables se gestionan independientemente.
2. La idea de compartir datos entre empresas se resuelve con membresías y cartera autorizada, no con licencia multiempresa.
3. La facturación se usa como ejemplo de reglas; no amplía el MVP a emitir DTE. Solo cotización/venta y solicitud futura de factura.
4. El RCV sigue como requisito para todos; la disponibilidad real no es un prerrequisito de desarrollo. No afirmar integración funcional en producción si es un mock. La futura presentación F29 es pagada, no gratuita.
5. «Reglas que se sobrepongan ante todo escenario» se refiere a reglas de negocio automáticas; edición manual válida siempre tiene prioridad y seguridad/cumplimiento nunca se omiten. Prioridad cliente antes de producto adoptada como línea base propuesta en conversación.
6. FREE da Ver y Editar a ambos usuarios, no permisos administrativos indistintos ni eliminación. PRO puede configurar derechos por alcance. Papelera y reglas de herencia son decisiones técnicas propuestas.
7. La autonomía interna se concreta con reglas y ejecución autorizada, no acceso indiscriminado ni campañas sin controles. Aniversario y renovación se calculan por separado; ventana de 60 días es criterio operativo propuesto y configurable.
8. El plazo de onboarding es un objetivo medible, no un retraso obligatorio ni garantía. El presupuesto de infraestructura es objetivo, no costo validado.
9. Exportar datos del cliente no significa entregar la base física completa del SaaS ni datos ajenos; el derecho a datos se limita al alcance autorizado y las obligaciones aplicables.
10. Los nombres de stack son candidatos de arquitectura, no decisiones de versión irrevocables. La duración de sesión de 30 minutos, fórmulas métricas, RLS/outbox y controles operativos adicionales son propuestas técnicas para verificar, no exigencias comerciales nuevas.

## 6. Control de cambios y definición de terminado

Cada cambio de requisito debe registrar ID, origen, fecha, razón, impacto en plan, seguridad, costos y pruebas. No modificar restricciones comerciales ni incorporar funciones de otros proyectos sin aprobación. Mantener decisiones técnicas en ADR y estado en backlog; documentar desviaciones y limitaciones. Una función está terminada cuando tiene implementación, autorización y licencias comprobadas, pruebas automatizadas/aceptación, documentación de uso/operación, auditoría cuando corresponde y ausencia de fallos críticos conocidos; una simulación no satisface una integración real. Preparar lista explícita de riesgos residuales antes de producción, con dueño y condición de resolución. La apertura de un piloto debe ser una decisión informada, no una consecuencia automática de completar una fase.
