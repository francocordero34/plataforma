# ADR-022 · Finanzas operativas: caja única, presupuesto versionado, escenarios aislados y extractos como evidencia

- Estado: Aceptada (fase 5, 2026-12-08)
- Requisitos: FIN.R01–R10, COM.R08, CORE.R08, CORE.R20, PLAN.R04, PLAN.R20

## Contexto

La especificación pide separar devengo, caja, saldos y rentabilidad sin presentarse como contabilidad formal; nunca contar dos veces el mismo dinero; presupuestos con versiones; escenarios que no toquen datos reales; importación de extractos solo con derecho y sin conexión bancaria; y exportación solo con derecho.

## Decisión

1. **Una sola fuente de caja: `app.movimiento`.**
   - Cada cobro de venta y cada pago de cuenta por pagar crea exactamente un movimiento (`cobro_id` y `pago_id` son únicos). Anular el cobro o el pago anula su movimiento.
   - Los movimientos manuales cubren lo que no tiene documento.
   - Una transferencia son dos movimientos con el mismo `transferencia_id`. No es ingreso ni gasto, y solo aparece al filtrar por cuenta.
   - La cuenta es opcional. Sin cuenta, el dinero cuenta igual en la caja total, como «Sin cuenta asignada».
2. **Las líneas del extracto bancario no son caja.** Son evidencia que se concilia contra los movimientos, total o parcialmente. Por eso importar un extracto nunca cambia saldos. Una línea sin movimiento se puede «registrar como movimiento», que crea el movimiento y lo concilia en el mismo paso.
3. **Devengo ≠ caja ≠ saldos.**
   - Devengo: ventas y cuentas por pagar del período, más los movimientos sin documento.
   - Caja: movimientos del período, sin transferencias.
   - Saldos: por cobrar, por pagar y cuentas, a la fecha de corte.
   - Rentabilidad: netos sin impuestos, con un aviso fijo de que no es contabilidad formal.
4. **Flujo de caja desde una sola lista de entradas** (`entradasFlujo`):
   - Lo real son los movimientos. Lo previsto son los saldos pendientes de ventas y cuentas por pagar, en su vencimiento, u hoy si ya vencieron.
   - La agregación por categoría y período, el drill-down, la comparación con el presupuesto y la exportación usan esa misma lista.
   - Cada entrada se convierte y redondea por separado a la moneda de reporte, con el tipo de cambio registrado a la fecha de corte. Así el total es siempre la suma exacta del detalle (FIN-01), y la traza de tipos de cambio viaja en la respuesta.
   - Con filtros de cliente, proyecto, centro de costo o moneda no se muestran saldos, porque repartirlos exigiría inventar asignaciones.
5. **Presupuesto versionado.**
   - Una versión pasa de borrador a aprobada y luego a reemplazada. Solo un borrador se edita, y aprobarlo exige un responsable.
   - Un índice único impide repetir la misma combinación de categoría, mes y dimensiones, para que nada se cuente dos veces.
   - La comparación es en base caja: presupuesto vs real vs proyección. Con base cero, la desviación tiene monto pero no porcentaje (null).
6. **Escenarios como copia lógica en JSON.**
   - La copia guarda, a la fecha base, el saldo de caja, los pendientes y las líneas del presupuesto aprobado.
   - Las variables (porcentajes, retrasos, tasa de cobro) se aplican con funciones puras y deterministas. La explicación es texto generado sin IA.
   - Lo único que escribe datos reales es «crear presupuesto desde escenario», que exige `confirmar: true` y deja el presupuesto nuevo en borrador.
7. **Importación de extractos** (derecho `importar.masivo`):
   - CSV o .xlsx con `read-excel-file`, previsualización, mapeo de columnas y todo o nada ante errores.
   - La huella sha256 combina cuenta, fecha, monto, referencia, descripción y número de ocurrencia, con un índice único. Reimportar no duplica, y dos movimientos idénticos del mismo día siguen siendo dos.
   - El tamaño y las filas máximas son parámetros técnicos configurables, no límites de plan.
8. **Sugerencias de conciliación por puntaje:** monto exacto 50, referencia 25, fecha a ≤3 días 15 (≤10 días 5), contraparte 10. Un empate en el primer lugar es ambiguo y lo resuelve la persona. La conciliación automática solo toma monto exacto con puntaje ≥65 y sin empate. Revertir deja rastro (`revertida_en`, `revertida_por`).
9. **Exportación a Excel** (derecho `exportar.general`): un escritor xlsx mínimo sobre `fflate`, con texto en línea que nunca es fórmula, una hoja «Datos» con IDs, categorías y fuentes, y una hoja «Filtros». Se descartó `write-excel-file` porque arrastraba dependencias con avisos de `npm audit`.

## Consecuencias

- Las categorías y los centros de costo los define la empresa; no se precargan.
- Las claves `nuevo`, `comercial` y `finanzas` quedan reservadas para espacios, porque son rutas de la interfaz.
- RCV/SII (FIN.R08, segunda mitad) se asociará en la fase 8 sobre esta misma regla: un documento emitido no es caja.
