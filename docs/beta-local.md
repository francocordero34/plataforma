# Beta privada local

Versión de prueba que corre solo en el computador de quien la instala (`localhost`). No se publica, no se conecta a servicios reales y usa solo datos inventados. Sirve para recorrer el producto y preparar las decisiones de planes y precios (DP-02, DP-03, DP-04) sin fijar ningún valor comercial.

## Empresa de ejemplo

Con la API y la web corriendo:

```bash
npm run datos-ejemplo
```

Crea una cuenta de demostración y la empresa «Ferretería Los Aromos (ejemplo)» en FREE, con seis meses de ventas, cobros, gastos, cuentas por pagar, cotizaciones, proveedores con órdenes de compra, un presupuesto aprobado y tres escenarios. Todos los nombres, montos y precios son ficticios y deterministas.

Para comparar con un plan pagado, indica una conexión con permisos de administración de la base local:

```bash
ADMIN_DATABASE_URL=postgres://<usuario>@localhost:5432/plataforma npm run datos-ejemplo
```

Se crea además una segunda empresa igual, con todas las funciones de pago activadas mediante un ajuste de plan rotulado «Demostración». No es un plan comercial: PRO y FULL siguen sin definir (PLAN.R02).

Para cargar las empresas en una cuenta ya creada: `DEMO_EMAIL=... DEMO_CLAVE=...`. El script se niega a correr contra cualquier dirección que no sea `localhost`.

## Actualizar la beta con cambios nuevos

Cuando se acepta (merge) un cambio en GitHub, la beta local se pone al día así, desde la carpeta del repositorio:

```bash
git pull                     # trae el código nuevo de main
npm install                  # por si hay dependencias nuevas
npm run migrate -- up        # aplica las migraciones nuevas a la base local (usa DATABASE_URL)
```

Luego se reinicia la API y la web. Los datos ya cargados se conservan. Las funciones nuevas que necesitan activarse (por ejemplo, «Órdenes de compra», que crea el espacio Proveedores) muestran un botón «Activar» la primera vez; para tener datos de ejemplo de una función nueva se puede volver a correr `npm run datos-ejemplo`, que crea una empresa de ejemplo nueva sin tocar las anteriores.
