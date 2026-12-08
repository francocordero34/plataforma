# plataforma

Nombre técnico provisional de la plataforma chilena de inteligencia y gestión empresarial. El nombre comercial está pendiente y no debe usarse como marca pública.

Repositorio privado y propietario. No incorporar código, datos ni documentación de terceros.

## Documentación

| Ruta | Contenido |
|---|---|
| `docs/especificacion/` | Especificación funcional de referencia (v1.0) |
| `docs/planificacion/01_matriz_requisitos.md` | Requisitos trazables y criterios de aceptación |
| `docs/planificacion/02_registro_decisiones.md` | ADR propuestos, decisiones pendientes y contradicciones |
| `docs/planificacion/03_plan_entregas.md` | Fases y entregas verificables |
| `docs/adr/` | Decisiones de arquitectura (una por archivo) |
| `docs/requisitos/cambios.md` | Registro de cambios de requisitos |

## Estado

Fase 0 en curso. Todavía no hay código ejecutable.

## Reglas de trabajo

- Solo datos sintéticos en desarrollo y pruebas; nunca datos reales ni secretos en el repositorio o en prompts.
- Ningún servicio real (SII, bancos, correo, pagos, IA con datos reales) se conecta sin autorización expresa.
- No se fijan precios ni límites comerciales: se configuran.
- Cada cambio llega con pruebas y documentación, en commits revisables.
