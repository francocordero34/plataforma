# Instrucciones para Claude en este repositorio

- La especificación de referencia está en `docs/especificacion/especificacion_v1.0.md`. La matriz, las decisiones y el plan están en `docs/planificacion/`; los entregables de la fase 0 en `docs/fase0/`.
- Escribir documentación, mensajes de commit y textos de interfaz en español.
- No inventar requisitos comerciales, precios ni límites: todo parámetro no definido va a configuración sin valor comercial por defecto.
- No ampliar el MVP (ver «Fuera del MVP» en la matriz) ni conectar servicios reales (SII, bancos, correo, pagos, IA con datos reales).
- Solo datos sintéticos en desarrollo y pruebas. Nunca secretos en el repositorio.
- Toda tabla de negocio lleva `tenant_id` y política RLS; todo endpoint nuevo entra en la suite de acceso cruzado.
- Dinero con decimal exacto y moneda ISO; nunca `float`.
- Cada requisito marcado Cumplido necesita una prueba que nombre su ID. Una simulación nunca cuenta como integración real.
- Decisiones de arquitectura nuevas o cambiadas: ADR en `docs/adr/`. Cambios de requisito: `docs/requisitos/cambios.md`.
- Dependencias nuevas: licencia permitida (ver `scripts/verificar-licencias.mjs`) y revisión de seguridad.
