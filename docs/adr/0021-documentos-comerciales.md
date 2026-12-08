# ADR-021 · Cotizaciones versionadas, PDF en servidor y enlaces públicos

- Estado: Aceptada (fase 4, 2026-12-08)
- Requisitos: COM.R04–R08, CORE.R19, SEC.R08, SEC.R13

## Contexto

Una cotización se envía a un cliente que no tiene cuenta, puede cambiar antes de que la acepten y, una vez aceptada, genera una venta. La especificación exige que una versión aprobada no cambie en silencio, que el enlace sea revocable y de alcance exclusivo, que no exponga costos y que la venta se genere de forma idempotente.

## Decisión

1. **Clientes, productos y oportunidades son tipos del catálogo** (`clientes`, `productos`, `oportunidades`). La empresa les agrega campos, los ve en tabla o Kanban y tienen historial. `POST /comercial/preparar` los crea o completa sin borrar nada.
2. **Cotizaciones y ventas son tablas propias**, porque tienen reglas que el catálogo genérico no garantiza:
   - cada versión guarda una instantánea completa (líneas, precio resuelto con su origen y reglas, cliente, términos y totales);
   - un *trigger* impide modificar una versión ya emitida, incluso con acceso directo a la base;
   - editar una cotización emitida crea una versión nueva;
   - los costos se guardan aparte y nunca salen por el enlace ni en el PDF.
3. **Totales deterministas** (`src/comercial/calculo.ts`):
   - el neto de cada línea se redondea a la moneda;
   - cada impuesto se calcula una vez sobre la suma de los netos que lo llevan;
   - total = neto + impuestos;
   - no hay impuestos predefinidos: los crea la empresa (COM.R04 sigue como decisión pendiente).
4. **PDF con HTML/CSS impreso por Chromium** (Playwright, como decidió E0.2), mediante `playwright-core` (Apache-2.0), sin descargar navegadores en `npm install`. Para imprimir:
   - se escapa todo el contenido del usuario;
   - JavaScript va apagado y toda petición de red bloqueada;
   - el número de PDF simultáneos está acotado.

   «Creado con [nombre]» solo aparece si `MARCA_NOMBRE` está configurada (DP-01 pendiente).
5. **Enlaces públicos**:
   - el token es aleatorio de 256 bits y solo se guarda su hash SHA-256;
   - cada enlace apunta a una sola versión;
   - vence al terminar la vigencia o a los `ENLACE_COTIZACION_DIAS_MAXIMO` días, lo que ocurra antes;
   - se revoca a mano, o solo al emitirse otra versión o anularse la cotización;
   - la búsqueda sin empresa la hace una función `SECURITY DEFINER` que devuelve solo el enlace y su empresa, y el resto se lee con RLS;
   - inválido, vencido o revocado responden igual (404), con límite por IP.
6. **Respuesta del cliente**: la respuesta debe traer la huella de la versión que se mostró. Un índice único impide aceptar dos veces. Se guardan como evidencias mínimas:
   - nombre declarado;
   - fecha;
   - huella;
   - canal;
   - IP;
   - navegador.

   No equivale a firma electrónica certificada.
7. **Venta desde la aceptación**: la genera un consumidor del outbox (`comercial.venta_desde_cotizacion`), con unicidad `venta.cotizacion_id`. El consumidor:
   - crea un proyecto si se pidió y es posible;
   - mueve la oportunidad a la etapa «ganada» configurada;
   - publica `factura.solicitada` con `efectoTributario: false` (no hay DTE).

   El servidor entrega el outbox con un publicador periódico (`OUTBOX_INTERVALO_MS`).
8. **Venta ≠ pago**: los cobros son filas aparte y nunca superan el saldo (bloqueo de la venta e idempotencia por `Idempotency-Key`). Se anulan con motivo; no se borran.

## Consecuencias

- El servidor necesita un Chromium. En CI se instala con `npx playwright-core install --with-deps chromium`; en otros entornos se puede indicar uno ya instalado con `PDF_NAVEGADOR_RUTA`. Antes de producción hay que medir memoria y tiempo por PDF (riesgo anotado en E0.2).
- Chromium corre sin su sandbox propio (opción por omisión de Playwright). Lo mitiga que el HTML esté escapado y que no haya JavaScript ni red; en producción conviene aislar el proceso, y se revisa en la fase 11.
- El límite por IP usa la IP de la conexión: detrás de un proxy hay que configurar `trustProxy` al desplegar.
- La IP del cliente es dato personal que se guarda como evidencia de aceptación; su retención depende de DP-05.
