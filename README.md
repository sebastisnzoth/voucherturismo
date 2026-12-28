# SC BRAZIL TURISMO — Formulario online de reservas y vouchers

Sistema web **responsive** para digitalizar el comprobante de reserva de
excursiones y paseos turísticos de **SC BRAZIL TURISMO** (Florianópolis, Brasil).

Permite completar un formulario desde el celular, generar automáticamente un
**voucher numerado correlativo**, guardar la reserva en una base de datos
persistente, y compartir el comprobante con el cliente por **WhatsApp** (con
enlace seguro al PDF). Incluye un **panel de administración** privado.

## Funcionalidades

- **Nuevo voucher** — formulario completo con validación de campos obligatorios.
- **Guardar reserva** — persistencia en base de datos (no se pierde al actualizar).
- **Editar reserva**.
- **Buscar reservas** por nombre, teléfono, correo o número de voucher.
- **Consultar reservas anteriores** con filtros (vendedor, estado, fechas).
- **Generar PDF** descargable del voucher.
- **Imprimir voucher** (vista optimizada para impresión).
- **Compartir por WhatsApp** — genera un mensaje profesional con número de
  voucher, excursión, fecha, horario, pasajeros, importe y saldo, además de un
  enlace seguro al PDF.
- **Duplicar reserva** para facilitar nuevas ventas.
- **Panel** con listado de reservas y estado de pago, total vendido, total
  recibido, saldos pendientes, resumen por vendedor y por forma de pago.
- **Administración**: gestión de vendedores, configuración de la identidad
  comercial de SC BRAZIL TURISMO y cambio de contraseña.

## Campos del formulario

- **Encabezado**: logo (texto configurable), número de voucher automático y
  correlativo, vendedor, fecha de emisión.
- **Datos del pasajero**: nombre y apellido, número de apartamento, dirección,
  teléfono / WhatsApp, correo electrónico.
- **Datos del paseo**: servicio o excursión, fecha, horario de salida,
  pasajeros pagos (PAX), pasajeros gratuitos (FREE), observaciones.
- **Forma de pago**: PIX, dinero en efectivo, tarjeta de crédito, tarjeta de débito.
- **Resumen económico**: total, seña / anticipo recibido y **saldo pendiente**
  (calculado automáticamente como total − seña).

## Requisitos

- Node.js ≥ 18 (usa `pg` para Postgres y `node:sqlite` como respaldo local).

## Puesta en marcha (desarrollo local)

```bash
npm install
npm start
```

Sin `DATABASE_URL` la app usa SQLite local (archivo `data/sczturismo.db`),
ideal para desarrollo. El servidor se ejecuta en `http://0.0.0.0:3000`.

### Credenciales de administrador

En la primera ejecución se crea una contraseña de administrador por defecto:

```
scbrazil
```

**Cámbiala inmediatamente** desde el panel → *Configuración → Seguridad*. Puedes
definir una contraseña personalizada con la variable `ADMIN_PASSWORD`.

## Deploy en Vercel (producción con Postgres/Neon)

La app es compatible con Vercel serverless. Para persistencia en producción se
usa **PostgreSQL (Neon)**, ya que los servidores serverless de Vercel no guardan
datos en disco.

1. Conectar el repositorio en Vercel (framework **Node.js**).
2. Definir la variable de entorno **`DATABASE_URL`** con la conexión Postgres
   de Neon (ver `.env.example`).
3. Definir **`ADMIN_PASSWORD`** (opcional, contraseña inicial de administrador).
4. Verificar el despliegue y la URL pública.

`vercel.json` ya configura el build (`npm install`), la función serverless
(`api/index.js`, 1024 MB, 30 s) y un rewrite que dirige todas las rutas a la
app Express.

## Panel de administración

Desde la pantalla de acceso (inicio de sesión) se ingresa al panel. Aquí se
configura la **identidad comercial** de SC BRAZIL TURISMO (nombre, logo texto,
teléfono, WhatsApp, dirección, correo, prefijo de voucher) y se gestionan los
**vendedores**. Ningún dato comercial se inventa: queda libre para que SC
BRAZIL TURISMO lo complete con sus datos reales.

## Arquitectura

```
server.js      — API Express + auth (token HMAC) + rutas (exporta app para Vercel)
db.js          — Capa de persistencia: Postgres (Neon) o SQLite local
pdf.js         — Generación del voucher en PDF (pdfkit)
api/index.js   — Entrypoint serverless de Vercel
public/
  index.html   — Estructura de la interfaz
  styles.css   — Estilos responsive (diseño orientado a celular)
  app.js       — Lógica de la aplicación (SPA)
vercel.json    — Configuración de Vercel
data/          — Base de datos SQLite local (solo respaldo, no versionada)
```

## Seguridad y datos

- Las reservas se guardan en una **base de datos persistente** (Postgres en
  Vercel, SQLite local).
- El área administrativa está **protegida** con autenticación por token.
- Los números de voucher son **correlativos y únicos** (sin reutilización).
- **Validación** de campos obligatorios, formato de correo y coherencia de
  importes (seña ≤ total).
- Los datos personales de los pasajeros **no son públicos**: el PDF del voucher
  solo se comparte mediante un **enlace con token seguro** generado al momento
  de compartir por WhatsApp.
