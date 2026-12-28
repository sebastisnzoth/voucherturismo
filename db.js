"use strict";

/**
 * Base de datos persistente SQLite para SZ TURISMO (módulo integrado node:sqlite).
 * Todas las reservas, vendedores y configuraciones se guardan en un archivo
 * persistente dentro de ./data, por lo que la información no se pierde al
 * actualizar la página o reiniciar el servidor.
 */

const { DatabaseSync } = require("node:sqlite");
const path = require("path");
const fs = require("fs");

const DATA_DIR = path.join(__dirname, "data");
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const DB_PATH = path.join(DATA_DIR, "szturismo.db");

const db = new DatabaseSync(DB_PATH);
db.exec("PRAGMA journal_mode = WAL;");
db.exec("PRAGMA foreign_keys = ON;");

// ---------------------------------------------------------------------------
// Esquema
// ---------------------------------------------------------------------------
db.exec(`
CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS vendors (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL,
  phone      TEXT,
  active     INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS reservations (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  voucher_number  TEXT    NOT NULL UNIQUE,
  vendor_id       INTEGER,
  passenger_name  TEXT    NOT NULL,
  apartment       TEXT,
  address         TEXT,
  phone           TEXT,
  email           TEXT,
  service_name    TEXT    NOT NULL,
  excursion_date  TEXT    NOT NULL,
  departure_time  TEXT,
  pax             INTEGER NOT NULL DEFAULT 0,
  free_pax        INTEGER NOT NULL DEFAULT 0,
  observations    TEXT,
  payment_method  TEXT    NOT NULL,
  total           REAL    NOT NULL DEFAULT 0,
  deposit_received REAL   NOT NULL DEFAULT 0,
  balance         REAL    NOT NULL DEFAULT 0,
  status          TEXT    NOT NULL DEFAULT 'pendiente',
  created_at      TEXT    NOT NULL DEFAULT (datetime('now')),
  updated_at      TEXT    NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (vendor_id) REFERENCES vendors(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_reservations_name  ON reservations(passenger_name);
CREATE INDEX IF NOT EXISTS idx_reservations_phone ON reservations(phone);
CREATE INDEX IF NOT EXISTS idx_reservations_voucher ON reservations(voucher_number);
CREATE INDEX IF NOT EXISTS idx_reservations_date  ON reservations(excursion_date);
CREATE INDEX IF NOT EXISTS idx_reservations_vendor ON reservations(vendor_id);

CREATE TABLE IF NOT EXISTS share_tokens (
  token         TEXT PRIMARY KEY,
  reservation_id INTEGER NOT NULL,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (reservation_id) REFERENCES reservations(id) ON DELETE CASCADE
);
`);

// ---------------------------------------------------------------------------
// Configuración por defecto (sin datos comerciales inventados)
// ---------------------------------------------------------------------------
const DEFAULT_SETTINGS = {
  company_name: "SZ TURISMO",
  company_tagline: "Excursiones y paseos turísticos",
  company_phone: "",
  company_whatsapp: "",
  company_address: "",
  company_email: "",
  company_logo_text: "SZ",
  voucher_prefix: "SZ",
  admin_password_hash: "",
};

const insertSetting = db.prepare(
  "INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)"
);
for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
  insertSetting.run(key, value);
}

// ---------------------------------------------------------------------------
// Helpers de configuración
// ---------------------------------------------------------------------------
function getSetting(key) {
  const row = db.prepare("SELECT value FROM settings WHERE key = ?").get(key);
  return row ? row.value : null;
}

function getAllSettings() {
  const rows = db.prepare("SELECT key, value FROM settings").all();
  const out = {};
  for (const r of rows) out[r.key] = r.value;
  return out;
}

function setSetting(key, value) {
  db.prepare(
    "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
  ).run(key, value == null ? "" : String(value));
}

// ---------------------------------------------------------------------------
// Vendedores
// ---------------------------------------------------------------------------
const VENDOR_COLUMNS = "id, name, phone, active, created_at";

function listVendors() {
  return db.prepare(`SELECT ${VENDOR_COLUMNS} FROM vendors ORDER BY name`).all();
}

function getVendor(id) {
  return db.prepare(`SELECT ${VENDOR_COLUMNS} FROM vendors WHERE id = ?`).get(id);
}

function addVendor({ name, phone }) {
  const info = db
    .prepare("INSERT INTO vendors (name, phone) VALUES (?, ?)")
    .run(name, phone || null);
  return getVendor(Number(info.lastInsertRowid));
}

function updateVendor(id, { name, phone, active }) {
  db.prepare(
    "UPDATE vendors SET name = ?, phone = ?, active = ? WHERE id = ?"
  ).run(name, phone || null, active ? 1 : 0, id);
  return getVendor(id);
}

function deleteVendor(id) {
  db.prepare("DELETE FROM vendors WHERE id = ?").run(id);
}

// ---------------------------------------------------------------------------
// Reservas
// ---------------------------------------------------------------------------
function nextVoucherNumber(prefix) {
  // El AUTOINCREMENT garantiza que el id nunca se repita, incluso tras borrados.
  const row = db
    .prepare("SELECT seq FROM sqlite_sequence WHERE name = 'reservations'")
    .get();
  const next = (row && row.seq ? Number(row.seq) : 0) + 1;
  const pad = String(next).padStart(6, "0");
  return `${prefix || "SZ"}-${pad}`;
}

function mapReservation(row) {
  if (!row) return row;
  return {
    ...row,
    pax: Number(row.pax),
    free_pax: Number(row.free_pax),
    total: Number(row.total),
    deposit_received: Number(row.deposit_received),
    balance: Number(row.balance),
  };
}

function createReservation(data) {
  const prefix = getSetting("voucher_prefix") || "SZ";
  const number = nextVoucherNumber(prefix);
  const total = round2(Number(data.total) || 0);
  const deposit = round2(Number(data.deposit_received) || 0);
  const balance = round2(total - deposit);

  const info = db
    .prepare(
      `INSERT INTO reservations (
         voucher_number, vendor_id, passenger_name, apartment, address, phone, email,
         service_name, excursion_date, departure_time, pax, free_pax, observations,
         payment_method, total, deposit_received, balance, status
       ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
    )
    .run(
      number,
      data.vendor_id ? Number(data.vendor_id) : null,
      data.passenger_name,
      data.apartment || null,
      data.address || null,
      data.phone || null,
      data.email || null,
      data.service_name,
      data.excursion_date,
      data.departure_time || null,
      Math.max(0, parseInt(data.pax, 10) || 0),
      Math.max(0, parseInt(data.free_pax, 10) || 0),
      data.observations || null,
      data.payment_method,
      total,
      deposit,
      balance,
      data.status || "pendiente"
    );
  return getReservation(Number(info.lastInsertRowid));
}

function getReservation(id) {
  return mapReservation(
    db.prepare("SELECT * FROM reservations WHERE id = ?").get(id)
  );
}

function getReservationByNumber(number) {
  return mapReservation(
    db
      .prepare("SELECT * FROM reservations WHERE voucher_number = ? COLLATE NOCASE")
      .get(number)
  );
}

function updateReservation(id, data) {
  const total = round2(Number(data.total) || 0);
  const deposit = round2(Number(data.deposit_received) || 0);
  const balance = round2(total - deposit);
  db.prepare(
    `UPDATE reservations SET
       voucher_number = ?, vendor_id = ?, passenger_name = ?, apartment = ?, address = ?,
       phone = ?, email = ?, service_name = ?, excursion_date = ?, departure_time = ?,
       pax = ?, free_pax = ?, observations = ?, payment_method = ?, total = ?,
       deposit_received = ?, balance = ?, status = ?, updated_at = datetime('now')
     WHERE id = ?`
  ).run(
    data.voucher_number,
    data.vendor_id ? Number(data.vendor_id) : null,
    data.passenger_name,
    data.apartment || null,
    data.address || null,
    data.phone || null,
    data.email || null,
    data.service_name,
    data.excursion_date,
    data.departure_time || null,
    Math.max(0, parseInt(data.pax, 10) || 0),
    Math.max(0, parseInt(data.free_pax, 10) || 0),
    data.observations || null,
    data.payment_method,
    total,
    deposit,
    balance,
    data.status || "pendiente",
    id
  );
  return getReservation(id);
}

function deleteReservation(id) {
  db.prepare("DELETE FROM reservations WHERE id = ?").run(id);
}

function searchReservations({ q, vendor, from, to, status, page = 1, limit = 50 }) {
  const where = [];
  const params = [];
  if (q && q.trim()) {
    where.push("(passenger_name LIKE ? OR phone LIKE ? OR voucher_number LIKE ? OR email LIKE ?)");
    const like = `%${q.trim()}%`;
    params.push(like, like, like, like);
  }
  if (vendor) {
    where.push("vendor_id = ?");
    params.push(Number(vendor));
  }
  if (status) {
    where.push("status = ?");
    params.push(status);
  }
  if (from) {
    where.push("excursion_date >= ?");
    params.push(from);
  }
  if (to) {
    where.push("excursion_date <= ?");
    params.push(to);
  }
  const clause = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const count = db
    .prepare(`SELECT COUNT(*) AS c FROM reservations ${clause}`)
    .get(...params).c;
  const offset = (Math.max(1, Number(page)) - 1) * limit;
  const rows = db
    .prepare(
      `SELECT * FROM reservations ${clause} ORDER BY id DESC LIMIT ? OFFSET ?`
    )
    .all(...params, limit, offset);
  return { total: Number(count), page: Number(page), limit: Number(limit), items: rows.map(mapReservation) };
}

function listReservations() {
  return db.prepare("SELECT * FROM reservations ORDER BY id DESC").all().map(mapReservation);
}

// ---------------------------------------------------------------------------
// Estadísticas del panel
// ---------------------------------------------------------------------------
function getStats() {
  const one = db.prepare("SELECT COALESCE(SUM(total),0) AS v FROM reservations").get();
  const two = db.prepare("SELECT COALESCE(SUM(deposit_received),0) AS v FROM reservations").get();
  const three = db.prepare("SELECT COALESCE(SUM(balance),0) AS v FROM reservations").get();
  const count = db.prepare("SELECT COUNT(*) AS c FROM reservations").get();
  const byMethod = db
    .prepare("SELECT payment_method, COUNT(*) AS c, COALESCE(SUM(total),0) AS v FROM reservations GROUP BY payment_method")
    .all();
  const byStatus = db
    .prepare("SELECT status, COUNT(*) AS c, COALESCE(SUM(balance),0) AS v FROM reservations GROUP BY status")
    .all();
  const byVendor = db
    .prepare(
      `SELECT v.name AS vendor, COUNT(r.id) AS c, COALESCE(SUM(r.total),0) AS v
       FROM vendors v LEFT JOIN reservations r ON r.vendor_id = v.id
       GROUP BY v.id ORDER BY v.name`
    )
    .all();
  return {
    total_sales: Number(one.v),
    total_received: Number(two.v),
    total_pending: Number(three.v),
    total_reservations: Number(count.c),
    by_payment_method: byMethod.map((r) => ({ method: r.payment_method, count: Number(r.c), total: Number(r.v) })),
    by_status: byStatus.map((r) => ({ status: r.status, count: Number(r.c), pending: Number(r.v) })),
    by_vendor: byVendor.map((r) => ({ vendor: r.vendor, count: Number(r.c), total: Number(r.v) })),
  };
}

function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

// ---------------------------------------------------------------------------
// Enlaces de compartir (token seguro para PDF público sin autenticación)
// ---------------------------------------------------------------------------
function createShareToken(reservationId) {
  const crypto = require("crypto");
  const token = crypto.randomBytes(24).toString("hex");
  db.prepare("DELETE FROM share_tokens WHERE reservation_id = ?").run(reservationId);
  db.prepare("INSERT INTO share_tokens (token, reservation_id) VALUES (?, ?)").run(token, reservationId);
  return token;
}

function getReservationByShareToken(token) {
  const row = db
    .prepare(
      "SELECT r.* FROM share_tokens s JOIN reservations r ON r.id = s.reservation_id WHERE s.token = ?"
    )
    .get(token);
  return mapReservation(row);
}

module.exports = {
  db,
  getSetting,
  getAllSettings,
  setSetting,
  listVendors,
  getVendor,
  addVendor,
  updateVendor,
  deleteVendor,
  createReservation,
  getReservation,
  getReservationByNumber,
  updateReservation,
  deleteReservation,
  searchReservations,
  listReservations,
  getStats,
  createShareToken,
  getReservationByShareToken,
};
