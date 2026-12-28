"use strict";

/**
 * Servidor de SZ TURISMO — API de reservas y vouchers.
 * Express + SQLite (persistente). Protección de zona administrativa con token.
 */

const path = require("path");
const crypto = require("crypto");
const express = require("express");
const dbm = require("./db");
const { buildVoucherPdf } = require("./pdf");

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, "public"), { maxAge: 0 }));

// ---------------------------------------------------------------------------
// Autenticación administrativa (token HMAC)
// ---------------------------------------------------------------------------
function ensureSessionSecret() {
  let secret = dbm.getSetting("session_secret");
  if (!secret) {
    secret = crypto.randomBytes(32).toString("hex");
    dbm.setSetting("session_secret", secret);
  }
  return secret;
}
const SECRET = ensureSessionSecret();

function hashPassword(password) {
  return crypto.createHash("sha256").update(password).digest("hex");
}

function makeToken(ttlMs = 1000 * 60 * 60 * 12) {
  const exp = Date.now() + ttlMs;
  const payload = Buffer.from(JSON.stringify({ exp })).toString("base64url");
  const sig = crypto.createHmac("sha256", SECRET).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

function verifyToken(token) {
  if (!token || typeof token !== "string") return false;
  const [payload, sig] = token.split(".");
  if (!payload || !sig) return false;
  const expected = crypto.createHmac("sha256", SECRET).update(payload).digest("base64url");
  try {
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;
    const { exp } = JSON.parse(Buffer.from(payload, "base64url").toString());
    return Date.now() < exp;
  } catch {
    return false;
  }
}

// Garantizar que exista una contraseña de administrador.
function ensureAdminPassword() {
  const hash = dbm.getSetting("admin_password_hash");
  if (!hash) {
    const initial = process.env.ADMIN_PASSWORD || "szturismo";
    dbm.setSetting("admin_password_hash", hashPassword(initial));
    // La contraseña inicial se muestra una sola vez en la consola.
    if (!process.env.ADMIN_PASSWORD) {
      console.log("\n[SZ TURISMO] Contraseña de administrador inicial: szturismo");
      console.log("[SZ TURISMO] Cambia la contraseña desde el panel de administración.\n");
    }
  }
}
ensureAdminPassword();

function auth(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;
  if (!verifyToken(token)) {
    return res.status(401).json({ error: "Autenticación requerida" });
  }
  next();
}

// ---------------------------------------------------------------------------
// Utilidades de validación
// ---------------------------------------------------------------------------
const PAYMENT_METHODS = ["pix", "efectivo", "credito", "debito"];

function validateReservation(body, { partial = false } = {}) {
  const errors = [];
  const clean = {};
  const required = ["passenger_name", "service_name", "excursion_date", "payment_method"];

  for (const field of required) {
    if (body[field] == null || String(body[field]).trim() === "") {
      errors.push(`El campo "${field}" es obligatorio.`);
    }
  }

  if (body.pax !== undefined && body.pax !== "" && Number(body.pax) < 0) {
    errors.push("La cantidad de pasajeros pagos no puede ser negativa.");
  }
  if (body.free_pax !== undefined && body.free_pax !== "" && Number(body.free_pax) < 0) {
    errors.push("La cantidad de pasajeros gratuitos no puede ser negativa.");
  }
  if (body.total !== undefined && body.total !== "" && Number(body.total) < 0) {
    errors.push("El total no puede ser negativo.");
  }
  if (body.deposit_received !== undefined && body.deposit_received !== "" && Number(body.deposit_received) < 0) {
    errors.push("La seña recibida no puede ser negativa.");
  }
  if (body.deposit_received !== undefined && body.deposit_received !== "" && Number(body.deposit_received) > Number(body.total || 0)) {
    errors.push("La seña recibida no puede ser mayor que el total.");
  }
  if (body.payment_method && !PAYMENT_METHODS.includes(body.payment_method)) {
    errors.push("Forma de pago no válida.");
  }
  if (body.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(body.email))) {
    errors.push("El correo electrónico no tiene un formato válido.");
  }

  if (errors.length) return { errors };

  for (const f of [
    "passenger_name", "apartment", "address", "phone", "email",
    "service_name", "excursion_date", "departure_time",
    "observations", "payment_method", "status", "voucher_number",
  ]) {
    if (body[f] !== undefined) clean[f] = body[f] == null ? null : String(body[f]).trim();
  }
  for (const f of ["vendor_id", "pax", "free_pax", "total", "deposit_received"]) {
    if (body[f] !== undefined && body[f] !== "") clean[f] = body[f];
  }
  return { value: clean };
}

// ---------------------------------------------------------------------------
// Rutas de autenticación
// ---------------------------------------------------------------------------
app.post("/api/auth/login", (req, res) => {
  const password = String(req.body.password || "");
  const stored = dbm.getSetting("admin_password_hash");
  if (!password || hashPassword(password) !== stored) {
    return res.status(401).json({ error: "Contraseña incorrecta" });
  }
  res.json({ token: makeToken(), ok: true });
});

app.post("/api/auth/change-password", auth, (req, res) => {
  const { current, next } = req.body || {};
  const stored = dbm.getSetting("admin_password_hash");
  if (hashPassword(String(current || "")) !== stored) {
    return res.status(400).json({ error: "Contraseña actual incorrecta" });
  }
  if (!next || String(next).length < 4) {
    return res.status(400).json({ error: "La nueva contraseña debe tener al menos 4 caracteres" });
  }
  dbm.setSetting("admin_password_hash", hashPassword(String(next)));
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// Configuración de SZ TURISMO
// ---------------------------------------------------------------------------
app.get("/api/settings", auth, (req, res) => {
  const s = dbm.getAllSettings();
  delete s.admin_password_hash;
  delete s.session_secret;
  res.json(s);
});

app.put("/api/settings", auth, (req, res) => {
  const allowed = [
    "company_name", "company_tagline", "company_phone", "company_whatsapp",
    "company_address", "company_email", "company_logo_text", "voucher_prefix",
  ];
  for (const key of allowed) {
    if (req.body[key] !== undefined) dbm.setSetting(key, req.body[key]);
  }
  const s = dbm.getAllSettings();
  delete s.admin_password_hash;
  delete s.session_secret;
  res.json(s);
});

// ---------------------------------------------------------------------------
// Vendedores
// ---------------------------------------------------------------------------
app.get("/api/vendors", auth, (req, res) => res.json(dbm.listVendors()));

app.post("/api/vendors", auth, (req, res) => {
  const name = String(req.body.name || "").trim();
  if (!name) return res.status(400).json({ error: "El nombre del vendedor es obligatorio" });
  res.json(dbm.addVendor({ name, phone: req.body.phone }));
});

app.put("/api/vendors/:id", auth, (req, res) => {
  const name = String(req.body.name || "").trim();
  if (!name) return res.status(400).json({ error: "El nombre del vendedor es obligatorio" });
  res.json(dbm.updateVendor(Number(req.params.id), req.body));
});

app.delete("/api/vendors/:id", auth, (req, res) => {
  dbm.deleteVendor(Number(req.params.id));
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// Reservas / Vouchers
// ---------------------------------------------------------------------------
app.get("/api/reservations", auth, (req, res) => {
  const result = dbm.searchReservations({
    q: req.query.q,
    vendor: req.query.vendor,
    from: req.query.from,
    to: req.query.to,
    status: req.query.status,
    page: req.query.page || 1,
    limit: req.query.limit || 200,
  });
  res.json(result);
});

app.get("/api/reservations/:id", auth, (req, res) => {
  const r = dbm.getReservation(Number(req.params.id));
  if (!r) return res.status(404).json({ error: "Reserva no encontrada" });
  res.json(r);
});

app.post("/api/reservations", auth, (req, res) => {
  const { errors, value } = validateReservation(req.body);
  if (errors) return res.status(400).json({ errors });
  const r = dbm.createReservation(value);
  res.status(201).json(r);
});

app.put("/api/reservations/:id", auth, (req, res) => {
  const existing = dbm.getReservation(Number(req.params.id));
  if (!existing) return res.status(404).json({ error: "Reserva no encontrada" });
  const merged = { ...existing, ...req.body };
  const { errors, value } = validateReservation(merged);
  if (errors) return res.status(400).json({ errors });
  res.json(dbm.updateReservation(Number(req.params.id), value));
});

app.delete("/api/reservations/:id", auth, (req, res) => {
  dbm.deleteReservation(Number(req.params.id));
  res.json({ ok: true });
});

// Duplicar una reserva (nueva venta con datos del pasajero)
app.post("/api/reservations/:id/duplicate", auth, (req, res) => {
  const src = dbm.getReservation(Number(req.params.id));
  if (!src) return res.status(404).json({ error: "Reserva no encontrada" });
  const copy = {
    ...src,
    voucher_number: undefined, // se genera uno nuevo
    excursion_date: req.body.excursion_date || src.excursion_date,
    departure_time: req.body.departure_time || src.departure_time,
    status: "pendiente",
  };
  const { errors, value } = validateReservation(copy);
  if (errors) return res.status(400).json({ errors });
  res.status(201).json(dbm.createReservation(value));
});

// Estadísticas del panel
app.get("/api/stats", auth, (req, res) => res.json(dbm.getStats()));

// ---------------------------------------------------------------------------
// PDF del voucher
// ---------------------------------------------------------------------------
app.get("/api/voucher/:id/pdf", auth, (req, res) => {
  const r = dbm.getReservation(Number(req.params.id));
  if (!r) return res.status(404).json({ error: "Reserva no encontrada" });
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="voucher-${r.voucher_number}.pdf"`
  );
  buildVoucherPdf(r).pipe(res);
});

// Crear enlace seguro de compartir (para WhatsApp)
app.post("/api/voucher/:id/share", auth, (req, res) => {
  const r = dbm.getReservation(Number(req.params.id));
  if (!r) return res.status(404).json({ error: "Reserva no encontrada" });
  const token = dbm.createShareToken(Number(req.params.id));
  const host = req.get("host");
  const proto = req.protocol;
  res.json({
    token,
    pdf_url: `${proto}://${host}/api/share/${token}/pdf`,
    view_url: `${proto}://${host}/?share=${token}`,
  });
});

// Descarga pública del PDF mediante token (solo accesible con el enlace)
app.get("/api/share/:token/pdf", (req, res) => {
  const r = dbm.getReservationByShareToken(req.params.token);
  if (!r) return res.status(404).json({ error: "Enlace inválido o expirado" });
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="voucher-${r.voucher_number}.pdf"`
  );
  buildVoucherPdf(r).pipe(res);
});

// Configuración de SZ TURISMO pública (solo datos comerciales no sensibles)
app.get("/api/public/config", (req, res) => {
  const s = dbm.getAllSettings();
  res.json({
    company_name: s.company_name,
    company_tagline: s.company_tagline,
    company_phone: s.company_phone,
    company_whatsapp: s.company_whatsapp,
    company_address: s.company_address,
    company_email: s.company_email,
    company_logo_text: s.company_logo_text,
  });
});

app.get("/api/health", (req, res) => res.json({ ok: true, service: "voucherturismo" }));

// SPA: cualquier ruta no API devuelve el index
app.get(/^\/(?!api\/).*/, (req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`[SZ TURISMO] Servidor escuchando en http://0.0.0.0:${PORT}`);
});

module.exports = app;
