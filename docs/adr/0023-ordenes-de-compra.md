# ADR-023 · Órdenes de compra a proveedores

- Estado: Aceptada (2026-12-08)
- Requisitos: COM.R11 (nuevo, pedido por Frank), FIN.R01, SEC.R08, SEC.R13

## Contexto

Frank pidió una orden de compra «similar a la cotización, pero con los datos del proveedor». Hasta ahora los proveedores eran solo un texto dentro de cada cuenta por pagar y no había documento para pedir algo a un proveedor.

## Decisión

1. **Proveedores es un tipo del catálogo** (`proveedores`): nombre o razón social, identificación (RUT u otra), giro, dirección, contacto, correo, teléfono, condiciones de pago y moneda. `POST /compras/preparar` lo crea o lo completa sin borrar nada, igual que el módulo comercial.
2. **La orden de compra es una tabla propia** (`app.orden_compra`) con número correlativo por empresa. Guarda una instantánea de los datos del proveedor, las líneas y los totales, calculados con el mismo `calculo.ts` de la cotización (decimal exacto, impuestos definidos por la empresa).
3. **Sin versiones**: a diferencia de la cotización, una orden no se negocia en versiones. Mientras es borrador se edita; al emitirla su contenido queda fijo (un *trigger* lo impide también en la base). Para corregir una orden emitida se anula y se duplica: la copia nace como borrador con otro número y queda enlazada a la original (`origen_id`).
4. **Precio de compra**: una línea de producto toma el **costo** de su ficha (no el precio de venta ni las reglas de precio a clientes); se puede escribir otro. No se modifica ninguna ficha.
5. **PDF y enlace** con las mismas garantías de ADR-021: HTML escapado e impreso por Chromium sin JavaScript ni red; token de 256 bits del que solo se guarda el hash; vencimiento técnico `ENLACE_ORDEN_COMPRA_DIAS_MAXIMO` (30 días por omisión); revocación; anular la orden revoca sus enlaces; inválido, vencido o revocado responden igual (404) con límite por IP. El proveedor no ve identificadores internos.
6. **Respuesta del proveedor**: confirma o rechaza una sola vez (índice único), ligada a la huella de lo que vio, con evidencias mínimas (nombre declarado, fecha, canal, IP, navegador). No equivale a firma electrónica certificada. La empresa también puede registrarla a mano.
7. **Recibir ⇒ cuenta por pagar**: al marcar la orden como recibida se crea, en la misma transacción, la cuenta por pagar con el neto, los impuestos y el total de la orden, la categoría de gasto elegida y opcionalmente centro de costo, proyecto, vencimiento y número de factura. `cuenta_por_pagar.orden_compra_id` es único: una orden nunca genera dos cuentas por pagar. Se puede recibir sin que el proveedor haya confirmado. Recibir no registra un pago (gasto ≠ pago).
8. **Estados**: borrador → emitida → confirmada o rechazada → recibida; anulada desde borrador, emitida, confirmada o rechazada. Una orden recibida no se anula: se anula su cuenta por pagar si corresponde.
9. **Permisos**: crear, emitir, responder y recibir requieren «editar»; ver y el PDF requieren «ver». No se crea un derecho de plan nuevo: si las órdenes de compra quedan o no en FREE es una decisión comercial pendiente.

## Consecuencias

- La creación de la cuenta por pagar es síncrona (no pasa por el outbox) porque la hace una persona con sesión; se publican igual los eventos `orden_compra.*` y `cuenta_por_pagar.creada`.
- No hay recepción parcial ni control de inventario (inventario avanzado está fuera del MVP).
- La clave de espacio `compras` queda reservada.
