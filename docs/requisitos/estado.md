# Estado de requisitos

Estados (06§1): **Cumplido**, **Parcial**, **Simulado**, **Bloqueado**, **Pendiente**. Solo se listan los que dejaron de estar Pendientes. Un requisito es Cumplido cuando tiene una prueba automática que nombra su ID o su criterio de aceptación.

| Requisito | Estado | Evidencia | Falta |
|---|---|---|---|
| CORE.R01 | Cumplido (API) | `test/aceptacion/registro.test.ts`, `test/aceptacion/plan-free.test.ts` (CORE-01) | Pantallas (fase 3) |
| CORE.R02 | Cumplido (API) | `acceso-cruzado.test.ts`; cada empresa tiene su propia suscripción | — |
| SEC.R01 | Cumplido | `test/seguridad/revocacion.test.ts`, `test/seguridad/mfa.test.ts` | — |
| SEC.R02 | Parcial | `test/seguridad/mfa.test.ts` (TOTP, recuperación, antirrepetición, bloqueo de desafío) | Obligatoriedad para cuentas internas (llegan con la consola, fase 10) |
| CORE.R16 | Parcial | `test/seguridad/auditoria.test.ts` (append-only, cadena de hash, sin datos sensibles) | Período de retención (DP-05) y consulta para administradores |
| SEC.R03 | Parcial | `test/seguridad/acceso-cruzado.test.ts` (sin contexto no se ve nada) | Trabajos, archivos, búsqueda, IA (fases siguientes) |
| SEC.R04 | Cumplido para las tablas actuales | `test/seguridad/acceso-cruzado.test.ts` (RLS) | Cada tabla nueva |
| SEC.R05 | Cumplido para las rutas actuales | Suite `acceso-cruzado` recorre toda ruta con `:empresaId` | Cada ruta nueva |
| SEC.R06 | Parcial | `revocacion.test.ts`: sesión, todas las sesiones, membresía | Archivos, trabajos, búsqueda, IA |
| SEC.R08 | Parcial | Rate limit en registro e inicio de sesión y en los endpoints públicos de cotización (`comercial.test.ts`, SEC-04) | Límites de payload por ruta y revisión con un proxy delante (despliegue) |
| SEC.R09 | Parcial | Redacción de cookies y claves en logs | Revisión con telemetría (1f) |
| PLAN.R01 | Cumplido (API) | `plan-free.test.ts`: 6 meses calendario, máximo 2 usuarios, sin pago | — |
| PLAN.R02 | Parcial | Entitlements atómicos en `plan_version`; PRO/FULL sin codificar | Planes pagados (DP-02) |
| PLAN.R04 | Parcial | `test/unidad/politicas.test.ts` (PLAN-01); `finanzas.test.ts` (PLAN-01): FREE no importa extractos ni exporta, en API y en pantalla | IA y panel avanzado (fases 9 y 10) |
| PLAN.R05 | Parcial | Entitlement `cotizacion.pdf` permitido en FREE | Generación de PDF (fase 4) |
| PLAN.R06 | Parcial | `eliminar` negado en FREE en el servicio de políticas; `papelera.test.ts`: FREE no envía a la papelera | Aplicarlo en reglas, IA e importaciones |
| PLAN.R08 | Parcial | `plan-free.test.ts`: FREE vencido → consulta (PLAN-02) | Avisos previos y política de conservación (DP-05, fase 10) |
| PLAN.R14 | Parcial | Parámetros por plan/versión y ajustes por empresa con vigencia, motivo y aprobación | UI de consola (fase 10) |
| PLAN.R15 | Parcial | `plan-free.test.ts`: consumo idempotente | Alertas y cobro (fase 10) |
| PLAN.R16 | Parcial | `plan-free.test.ts`: ajuste sin deploy con efecto inmediato (PLAN-04) | UI de consola (fase 10) |
| PLAN.R19 | Cumplido (API) | `politicas.test.ts` (PLAN-03): ambos ven/editan, solo admin gestiona usuarios | — |
| SII.R16 | Parcial | FREE nunca obtiene `f29.presentacion`, ni por ajuste | Bloqueo en UI/API/IA cuando existan (fase 8) |
| OPS.R10 | Parcial | `test/seguridad/telemetria.test.ts` (OPS-03): seudónimos, plantillas de ruta, sin contenido | Sesiones por inactividad, exclusión de bots, retención (DP-15) |
| CORE.R03 | Parcial | Tablas `tipo_objeto`, `tipo_objeto_version`, `objeto`, `relacion`, `objeto_historial` | Vistas, procesos, recursos, reglas, documentos (resto de fase 2) |
| CORE.R04 | Cumplido (API y web) | `test/aceptacion/objetos.test.ts`, `vistas.test.ts` (CORE-03); `apps/web/test/espacio.test.tsx`: editor sin código de espacios y campos | Más tipos de campo en el editor (fase 3+) |
| CORE.R05 | Cumplido (API) | `objetos.test.ts`: JSON Schema versionado por tipo; cambios incompatibles rechazados | Migraciones explícitas de datos (cuando haga falta) |
| CORE.R07 | Cumplido (API) | `objetos.test.ts`, `procesos.test.ts`, `test/aceptacion/papelera.test.ts`: referencias validadas, eliminar bloqueado si otro registro activo lo usa, restaurar bloqueado si rompería una referencia, sujeto al plan | — |
| CORE.R08 | Cumplido (API) | `objetos.test.ts` (floats rechazados), `test/aceptacion/dinero-recursos.test.ts`: tipo de cambio con fecha, fuente, moneda original y de reporte; redondeo explícito por moneda ISO 4217 y configurable; no se suman monedas sin conversión registrada | Pantallas (fase 3) |
| PLAN.R07 | Cumplido | `objetos.test.ts`: FREE crea 25 tipos sin límite artificial | — |
| CORE.R06 | Cumplido (API); Parcial (web) | `test/aceptacion/vistas.test.ts` (CORE-03); `apps/web/test/espacio.test.tsx`: tabla, Kanban y formulario en pantalla sobre el mismo registro | Pantallas de calendario, Gantt, diagrama y documento |
| CORE.R11 | Parcial | `test/aceptacion/procesos.test.ts`: estados, transiciones, roles, actividad registrada | Disparadores y acciones automáticas (2h, fase 9) |
| PROY.R03 | Parcial | `procesos.test.ts`: dependencias sin ciclos y sin cerrar con dependencia abierta | Retrasos y Gantt de proyecto (fase 6) |
| CORE.R10 | Parcial | `test/aceptacion/eventos.test.ts`: evento en la misma transacción que el cambio, entrega sin efectos repetidos, reintento tras fallo, corte de cadenas profundas (T12) | Consumidores reales (reglas 2h, notificaciones, búsqueda) |
| CORE.R14 | Parcial | `eventos.test.ts` (CORE-04): deshacer crea una versión nueva, conserva la historia y avisa de efectos externos irreversibles | Deshacer eliminaciones (2g) y lotes |
| CORE-06 (criterio) | Cumplido (API) | `eventos.test.ts`: misma `Idempotency-Key` no duplica, ni en reintentos simultáneos; clave reutilizada con otro cuerpo → 422 | — |
| CORE.R17 | Cumplido (API) | `test/aceptacion/resolucion.test.ts`, `test/unidad/resolucion.test.ts` (CORE-05): cinco niveles, PRO 85 / FREE 90, manual 120 y 60 prevalecen, fichas intactas | Uso en cotizaciones y ventas (fase 4) |
| CORE.R18 | Parcial | `resolucion.test.ts`: prioridad explícita, conflicto ambiguo rechazado al publicar, origen y versión, restaurar al automático, cero manual ≠ sin valor | Recalcular derivados (cantidades, totales, impuestos) junto con los documentos (fase 4) |
| CORE.R19 | Parcial | `resolucion.test.ts`: la resolución entrega la instantánea (valor, moneda, regla aplicada, actor, fecha) y no toca fichas | Guardarla al finalizar documentos (fase 4) |
| CORE.R09 | Parcial | CLP y America/Santiago como valores iniciales de la empresa; `dinero-recursos.test.ts`: fecha de negocio separada del registro UTC | Cambiar moneda y zona desde configuración (fase 3) |
| PROY.R04 | Parcial | `dinero-recursos.test.ts`: recursos (persona, material, equipo, servicio), unidad, costo unitario, uso planificado y real imputado a cualquier registro, costo congelado al registrar | Asignaciones, horas, presupuestos y costeo ABC (fase 6) |
| CORE.R15 | Parcial | `papelera.test.ts`: papelera recuperable con historial, solo con permiso de eliminar; sin ruta de eliminación definitiva | Eliminación definitiva y vaciado de papelera cuando se definan política y retención (DP-05, DP-16) |
| CORE.R12 | Parcial | `test/aceptacion/automatizaciones.test.ts`: disparador, condiciones y acciones declarativas (sin código del usuario), vista previa sin guardar, historial de ejecuciones, activar/desactivar, protección de ciclos (validación, convergencia y límite de profundidad), cuota por parámetro del plan y fallos aislados | Editor visual (fase 3) y más acciones y disparadores (fase 9) |
| CORE.R13 | Parcial | `automatizaciones.test.ts`: cada cambio crea una versión y solo actúa sobre eventos posteriores; reglas de valor versionadas (`resolucion.test.ts`) | Aplicación retroactiva explícita y autorizada (no se ofrece todavía) |
| CORE.R22 | Parcial | `apps/web/test/marco.test.tsx`: navegación izquierda Inicio / Espacios / Información / IA / Configuración, área central y panel contextual; estilo sobrio sin marcas ajenas | Ajuste a distintos anchos de escritorio con pruebas visuales (3b) |
| CORE.R23 | Parcial | `marco.test.tsx`, `acceso.test.tsx`: enlace para saltar al contenido, teclado, foco visible, etiquetas y errores asociados, estados de carga, vacío y error con reintento | Revisión de contraste y lector de pantalla en todas las vistas (fase 11) |
| CORE.R27 | Parcial | Nombre neutro `Plataforma` configurable con `VITE_NOMBRE_PRODUCTO` (`apps/web/src/marca.ts`) | Logo e insignia «Creado con [nombre]» parametrizada (fase 4) |
| AI.R01 | Simulado | `test/aceptacion/ia.test.ts`, `apps/web/test/onboarding.test.tsx` (CORE-02): propone espacios, campos y vistas según el negocio y los crea al confirmar. El proveedor es simulado (reglas por palabras clave), no un modelo real | Proveedor real con autorización (fase 9) |
| AI.R09 | Parcial | `src/ia/pasarela.ts`: interfaz única de proveedor, salida estructurada validada; `ia.test.ts` cambia de proveedor sin tocar los módulos | Selección por tarea, costo y calidad (fase 9) |
| AI.R10 | Parcial | `ia.test.ts`: tiempo máximo, degradación a plantilla, presupuesto por parámetro `creditos_ia` (sin valor comercial) | Medición de costo por modelo (fase 9) |
| AI.R11 | Cumplido para la pasarela | `ia.test.ts`: `app.ia_peticion` guarda tarea, proveedor, modelo, resultado, duración y tamaños; nunca el texto | — |
| CORE.R24 | Parcial | `onboarding.test.tsx`: tras crear la empresa, el asistente pregunta qué gestionar y propone espacios con objetos y vistas | Datos de ejemplo claramente separados |
| CORE.R25 | Parcial | `onboarding.test.tsx`: progreso por pasos reales, mensaje «¡Ve por un café o al baño, estamos preparando la casa!», reintento sin duplicados; `ia.test.ts`: plantilla básica ante fallo. Recorrido completo en navegador real medido en 1 s (objetivo ≤ 10 min) | Medición automática del tiempo en una prueba de extremo a extremo en CI |
| CORE.R26 | Parcial | `onboarding.test.tsx`: se puede saltar el asistente; todo lo creado se edita sin código | Recorrido guiado de próximos pasos |
| COM.R01 | Cumplido (API y pantallas) | `comercial.test.ts`: tipo Clientes con identificación opcional, contacto, condiciones de pago y moneda; campos libres; relación con cotizaciones, ventas, cobros y saldo (`/clientes/:id/comercial`); historial de la ficha | Reglas por cliente ya existen (CORE.R17); proyectos completos en fase 6 |
| COM.R02 | Cumplido (API) | `comercial.test.ts`: Productos y servicios con precio, costo, moneda, campos adicionales e historial; cambiar la ficha no altera una cotización emitida | Pantalla propia del catálogo (hoy se usa el espacio genérico) |
| COM.R03 | Parcial | `comercial.test.ts`: Oportunidades con etapas editables, responsable, fecha, valor esperado, vistas tabla/Kanban del catálogo y tasa de conversión ganadas/cerradas | Métricas de tiempo por etapa y responsables como usuarios (fase 10) |
| COM.R04 | Cumplido, impuestos configurables (DC) | `comercial.test.ts`, `test/unidad/comercial.test.ts`: líneas desde catálogo o manuales, precio resuelto con origen, descuentos, impuestos definidos por la empresa, vigencia, términos y plantilla (título, color, nota) | Qué impuestos aplican por defecto: decisión pendiente |
| COM.R05 | Cumplido, marca pendiente (DC) | `comercial.test.ts` (PDF real en FREE), `test/unidad/comercial.test.ts` (escape, marca solo si está configurada) | Nombre de la marca (DP-01) |
| COM.R06 | Cumplido | `comercial.test.ts`: enlace exclusivo de una versión, sin costos ni IDs internos, revocable, con vencimiento; aceptación o rechazo sin cuenta, una sola vez, ligada a la huella; evidencias mínimas; versión emitida inmutable (también en la base) | — |
| COM.R07 | Cumplido (sin DTE) | `comercial.test.ts`: venta y proyecto idempotentes ante reentrega del evento, ingreso esperado, `factura.solicitada` interno sin efecto tributario | Emisión de factura: fuera del MVP |
| COM.R08 | Cumplido | `comercial.test.ts`: ventas manuales, vencimiento, cobros parciales idempotentes, saldo, tope en el saldo, anulación con motivo; venta ≠ pago | — |
| COM.R09 | Parcial | `comercial.test.ts`: margen estimado (costos de la ficha) y real (costos reales del proyecto); indicadores por cliente, producto, proyecto, mes y estado de pago, con conversión de moneda verificable | Período/proyecto más finos y exportación (fase 5) |
| COM.R11 | Cumplido (API y pantallas) | `compras.test.ts` (COM-02): proveedores del catálogo con RUT, giro, dirección y condiciones; orden con totales deterministas; contenido fijo al emitir (también en la base); PDF; enlace exclusivo sin cuenta, revocable y con vencimiento; confirmación una sola vez ligada a la huella; recibir crea una sola cuenta por pagar; modo consulta | Si las órdenes de compra quedan en FREE (decisión comercial pendiente); recepción parcial |
| SEC.R13 | Cumplido para cotizaciones | `comercial.test.ts` (SEC-04): token de 256 bits guardado como hash, alcance de una versión, revocación, vencimiento, respuestas idénticas para enlaces inválidos | Otros enlaces públicos cuando existan |
| PLAN.R05 | Cumplido | `comercial.test.ts` (PLAN-01): una empresa FREE genera el PDF individual | Envío por correo: no hay correo real (se comparte el enlace) |
| CORE.R19 | Cumplido para cotizaciones | `comercial.test.ts`: instantánea con valor, moneda, origen, reglas, actor y fecha; un *trigger* bloquea cambios en versiones emitidas | Otros documentos cuando existan |
| FIN.R01 | Cumplido | `finanzas.test.ts` (FIN-02): venta 100, cobro 40 → venta 100, caja 40, saldo 60; cuentas por pagar con pagos parciales; resumen que separa devengo, caja, saldos y rentabilidad, con aviso de que no es contabilidad formal | — |
| FIN.R02 | Cumplido | `finanzas.test.ts` (FIN-01): flujo resumido y detallado, subcategorías, períodos de día a año, filtros por cuenta, cliente, centro de costo y moneda, drill-down | Filtro por proyecto en pantalla (la API ya lo tiene) |
| FIN.R03 | Cumplido | `finanzas.test.ts`: presupuesto vs real vs proyección, desviación en monto y % sin % con base cero, saldos inicial, final y proyectado, fechas previstas | — |
| FIN.R04 | Cumplido | `finanzas.test.ts`: versiones (borrador, aprobada, reemplazada), supuestos y responsable, dimensiones opcionales sin doble conteo | — |
| FIN.R05 | Cumplido | `finanzas.test.ts` (FIN-03): copia lógica a la fecha base, variables editables, comparación y explicación determinista, datos reales intactos, presupuesto solo con confirmación explícita | — |
| FIN.R06 | Cumplido | `finanzas.test.ts`: importación de CSV y Excel solo con `importar.masivo`; FREE mantiene el registro manual; no hay conexión bancaria | — |
| FIN.R07 | Cumplido | `finanzas.test.ts` (FIN-02): sugerencias por monto, referencia, fecha y contraparte, ambiguos para confirmar, conciliación parcial, sin duplicados al reimportar, reversión con rastro | — |
| FIN.R08 | Parcial | `finanzas.test.ts`: cada cobro y pago crea un único movimiento, y lo emitido no es caja | Asociar el RCV (fase 8) |
| FIN.R09 | Cumplido | `finanzas.test.ts`, `test/unidad/finanzas.test.ts`: Excel con IDs, categorías, fuentes y hoja de filtros, leído de vuelta; solo con `exportar.general` | — |
| FIN.R10 | Parcial | `finanzas.test.ts`: rentabilidad por cliente, centro de costo y producto (y proyecto, con los costos de recursos) | Por proceso (fase 6) |
| PLAN.R20 | Cumplido | `finanzas.test.ts`: importar y exportar son derechos propios, que no se infieren de ver o editar | — |
