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
| `docs/fase0/` | Entregables de la fase 0 (stack, diseño, amenazas, pruebas, costos, backlog) |

## Estado

Fase 0 en curso. Hay un esqueleto ejecutable (API con verificación de salud, migración base y CI); todavía no hay funciones de negocio.

## Cómo levantarlo localmente

Requisitos: Node.js ≥ 22.12 y Docker.

```bash
cp .env.example .env
docker compose up -d          # PostgreSQL 18 y almacenamiento S3 local
npm install
npx playwright-core install chromium   # navegador para los PDF de cotización (una vez)
export $(grep -v '^#' .env | xargs)
npm run migrate -- up
npm test
npm run dev                   # API en http://localhost:3000/api/v1/salud
npm run dev:web               # web en http://localhost:5173 (en otra terminal)
```

## Reglas de trabajo

- Solo datos sintéticos en desarrollo y pruebas; nunca datos reales ni secretos en el repositorio o en prompts.
- Ningún servicio real (SII, bancos, correo, pagos, IA con datos reales) se conecta sin autorización expresa.
- No se fijan precios ni límites comerciales: se configuran.
- Cada cambio llega con pruebas y documentación, en commits revisables.
