# SZ TURISMO — Formulario online de reservas y vouchers

Sistema web **responsive** para digitalizar el comprobante de reserva de
excursiones y paseos turísticos de **SZ TURISMO** (Florianópolis, Brasil).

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
  comercial de SZ TURISMO y cambio de contraseña.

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

- Node.js ≥ 22 (usa el módulo integrado `node:sqlite`; no requiere compilación
  ni dependencias nativas).

## Puesta en marcha

```bash
npm install
npm start
```

El servidor se ejecuta en `http://0.0.0.0:3000` (puerto configurable con
`PORT`). Se crea automáticamente la base de datos en `data/szturismo.db`.

### Credenciales de administrador

En la primera ejecución se crea una contraseña de administrador por defecto:

```
szturismo
```

**Cámbiala inmediatamente** desde el panel → *Configuración → Seguridad*. Puedes
definir una contraseña personalizada al iniciar con la variable
`ADMIN_PASSWORD`.

## Panel de administración

Desde la pantalla de acceso (inicio de sesión) se ingresa al panel. Aquí se
configura la **identidad comercial** de SZ TURISMO (nombre, logo texto,
teléfono, WhatsApp, dirección, correo, prefijo de voucher) y se gestionan los
**vendedores**. Ningún dato comercial se inventa: queda libre para que SZ
TURISMO lo complete con sus datos reales.

## Arquitectura

```
server.js      — API Express + auth (token HMAC) + rutas
db.js          — Base de datos SQLite persistente (node:sqlite)
pdf.js         — Generación del voucher en PDF (pdfkit)
public/
  index.html   — Estructura de la interfaz
  styles.css   — Estilos responsive (diseño orientado a celular)
  app.js       — Lógica de la aplicación (SPA)
data/          — Base de datos SQLite (no versionada)
```

## Seguridad y datos

- Las reservas se guardan en una **base de datos persistente** (SQLite).
- El área administrativa está **protegida** con autenticación por token.
- Los números de voucher son **correlativos y únicos** (AUTOINCREMENT, sin
  reutilización tras eliminar).
- **Validación** de campos obligatorios, formato de correo y coherencia de
  importes (seña ≤ total).
- Los datos personales de los pasajeros **no son públicos**: el PDF del voucher
  solo se comparte mediante un **enlace con token seguro** generado al momento
  de compartir por WhatsApp.
