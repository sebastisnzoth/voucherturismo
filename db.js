"use strict";

/**
 * Capa de persistencia para SC BRAZIL TURISMO.
 *
 * Soporta dos motores con la misma interfaz asíncrona:
 *   - PostgreSQL (Neon) cuando existe la variable DATABASE_URL  -> producción (Vercel)
 *   - SQLite (node:sqlite) como respaldo local cuando no hay DATABASE_URL -> desarrollo
 *
 * La información se guarda en una base de datos persistente, por lo que no se
 * pierde al actualizar la página ni al reiniciar el servidor.
 */

const path = require("path");
const fs = require("fs");

const USE_PG = !!process.env.DATABASE_URL;

// ---------------------------------------------------------------------------
// Utilidades compartidas
// ---------------------------------------------------------------------------
function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

function nowStr() {
  // YYYY-MM-DD HH:MM:SS en UTC (compatibilidad con ambos motores)
  return new Date().toISOString().slice(0, 19).replace("T", " ");
}

function mapReservation(row) {
  if (!row) return row;
  return {
    ...row,
    pax: Number(row.pax) || 0,
    free_pax: Number(row.free_pax) || 0,
    total: Number(row.total) || 0,
    deposit_received: Number(row.deposit_received) || 0,
    balance: Number(row.balance) || 0,
  };
}

// Configuración por defecto de SC BRAZIL TURISMO (sin datos comerciales inventados)
const DEFAULT_SETTINGS = {
  company_name: "SC BRAZIL TURISMO",
  company_tagline: "Excursiones y paseos turísticos",
  company_phone: "",
  company_whatsapp: "",
  company_address: "",
  company_email: "",
  company_logo_text: "SC",
  voucher_prefix: "SC",
  admin_password_hash: "",
};

// ===========================================================================
// IMPLEMENTACIÓN SQLITE (respaldo local)
// ===========================================================================
const SQLITE_IMPL = (() => {
  let sqlite = null;
  let DatabaseSync = null;
  let dataDir = null;
  let dbPath = null;

  function ensure() {
    if (sqlite) return;
    const { DatabaseSync: DS } = require("node:sqlite");
    DatabaseSync = DS;
    dataDir = path.join(__dirname, "data");
    if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });
    dbPath = path.join(dataDir, "sczturismo.db");
    sqlite = new DatabaseSync(dbPath);
    sqlite.exec("PRAGMA journal_mode = WAL;");
    sqlite.exec("PRAGMA foreign_keys = ON;");
  }

  async function init() {
    ensure();
    sqlite.exec(`
      CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS vendors (
        id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, phone TEXT,
        active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS reservations (
        id INTEGER PRIMARY KEY AUTOINCREMENT, voucher_number TEXT NOT NULL UNIQUE,
        vendor_id INTEGER, passenger_name TEXT NOT NULL, apartment TEXT, address TEXT,
        phone TEXT, email TEXT, service_name TEXT NOT NULL, excursion_date TEXT NOT NULL,
        departure_time TEXT, pax INTEGER NOT NULL DEFAULT 0, free_pax INTEGER NOT NULL DEFAULT 0,
        observations TEXT, payment_method TEXT NOT NULL, total REAL NOT NULL DEFAULT 0,
        deposit_received REAL NOT NULL DEFAULT 0, balance REAL NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'pendiente', created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
        FOREIGN KEY (vendor_id) REFERENCES vendors(id) ON DELETE SET NULL
      );
      CREATE INDEX IF NOT EXISTS idx_res_name ON reservations(passenger_name);
      CREATE INDEX IF NOT EXISTS idx_res_phone ON reservations(phone);
      CREATE INDEX IF NOT EXISTS idx_res_voucher ON reservations(voucher_number);
      CREATE INDEX IF NOT EXISTS idx_res_date ON reservations(excursion_date);
      CREATE INDEX IF NOT EXISTS idx_res_vendor ON reservations(vendor_id);
      CREATE TABLE IF NOT EXISTS share_tokens (
        token TEXT PRIMARY KEY, reservation_id INTEGER NOT NULL, created_at TEXT NOT NULL,
        FOREIGN KEY (reservation_id) REFERENCES reservations(id) ON DELETE CASCADE
      );
    `);
    for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
      sqlite.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)").run(k, v);
    }
  }

  function getSetting(key) {
    const row = sqlite.prepare("SELECT value FROM settings WHERE key = ?").get(key);
    return row ? row.value : null;
  }
  function getAllSettings() {
    const out = {};
    for (const r of sqlite.prepare("SELECT key, value FROM settings").all()) out[r.key] = r.value;
    return out;
  }
  function setSetting(key, value) {
    sqlite.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
      .run(key, value == null ? "" : String(value));
  }

  function listVendors() {
    return sqlite.prepare("SELECT id, name, phone, active, created_at FROM vendors ORDER BY name").all();
  }
  function getVendor(id) {
    return sqlite.prepare("SELECT id, name, phone, active, created_at FROM vendors WHERE id = ?").get(id);
  }
  function addVendor({ name, phone }) {
    const info = sqlite.prepare("INSERT INTO vendors (name, phone, created_at) VALUES (?, ?, ?)").run(name, phone || null, nowStr());
    return getVendor(Number(info.lastInsertRowid));
  }
  function updateVendor(id, { name, phone, active }) {
    sqlite.prepare("UPDATE vendors SET name = ?, phone = ?, active = ? WHERE id = ?").run(name, phone || null, active ? 1 : 0, id);
    return getVendor(id);
  }
  function deleteVendor(id) { sqlite.prepare("DELETE FROM vendors WHERE id = ?").run(id); }

  function nextVoucherNumber(prefix) {
    const row = sqlite.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'reservations'").get();
    const next = (row && row.seq ? Number(row.seq) : 0) + 1;
    return `${prefix || "SC"}-${String(next).padStart(6, "0")}`;
  }

  function createReservation(data) {
    const prefix = getSetting("voucher_prefix") || "SC";
    const number = nextVoucherNumber(prefix);
    const total = round2(Number(data.total) || 0);
    const deposit = round2(Number(data.deposit_received) || 0);
    const balance = round2(total - deposit);
    const now = nowStr();
    const info = sqlite.prepare(`INSERT INTO reservations (
      voucher_number, vendor_id, passenger_name, apartment, address, phone, email,
      service_name, excursion_date, departure_time, pax, free_pax, observations,
      payment_method, total, deposit_received, balance, status, created_at, updated_at
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      number, data.vendor_id ? Number(data.vendor_id) : null, data.passenger_name,
      data.apartment || null, data.address || null, data.phone || null, data.email || null,
      data.service_name, data.excursion_date, data.departure_time || null,
      Math.max(0, parseInt(data.pax, 10) || 0), Math.max(0, parseInt(data.free_pax, 10) || 0),
      data.observations || null, data.payment_method, total, deposit, balance,
      data.status || "pendiente", now, now
    );
    return getReservation(Number(info.lastInsertRowid));
  }
  function getReservation(id) {
    return mapReservation(sqlite.prepare("SELECT * FROM reservations WHERE id = ?").get(id));
  }
  function getReservationByNumber(number) {
    return mapReservation(sqlite.prepare("SELECT * FROM reservations WHERE voucher_number = ? COLLATE NOCASE").get(number));
  }
  function updateReservation(id, data) {
    const total = round2(Number(data.total) || 0);
    const deposit = round2(Number(data.deposit_received) || 0);
    const balance = round2(total - deposit);
    sqlite.prepare(`UPDATE reservations SET
      voucher_number = ?, vendor_id = ?, passenger_name = ?, apartment = ?, address = ?,
      phone = ?, email = ?, service_name = ?, excursion_date = ?, departure_time = ?,
      pax = ?, free_pax = ?, observations = ?, payment_method = ?, total = ?,
      deposit_received = ?, balance = ?, status = ?, updated_at = ? WHERE id = ?`).run(
      data.voucher_number, data.vendor_id ? Number(data.vendor_id) : null, data.passenger_name,
      data.apartment || null, data.address || null, data.phone || null, data.email || null,
      data.service_name, data.excursion_date, data.departure_time || null,
      Math.max(0, parseInt(data.pax, 10) || 0), Math.max(0, parseInt(data.free_pax, 10) || 0),
      data.observations || null, data.payment_method, total, deposit, balance,
      data.status || "pendiente", nowStr(), id
    );
    return getReservation(id);
  }
  function deleteReservation(id) { sqlite.prepare("DELETE FROM reservations WHERE id = ?").run(id); }

  function searchReservations(opts) {
    const where = [];
    const params = [];
    if (opts.q && opts.q.trim()) {
      where.push("(passenger_name LIKE ? OR phone LIKE ? OR voucher_number LIKE ? OR email LIKE ?)");
      const like = `%${opts.q.trim()}%`;
      params.push(like, like, like, like);
    }
    if (opts.vendor) { where.push("vendor_id = ?"); params.push(Number(opts.vendor)); }
    if (opts.status) { where.push("status = ?"); params.push(opts.status); }
    if (opts.from) { where.push("excursion_date >= ?"); params.push(opts.from); }
    if (opts.to) { where.push("excursion_date <= ?"); params.push(opts.to); }
    const clause = where.length ? `WHERE ${where.join(" AND ")}` : "";
    const count = sqlite.prepare(`SELECT COUNT(*) AS c FROM reservations ${clause}`).get(...params).c;
    const offset = (Math.max(1, Number(opts.page) || 1) - 1) * Number(opts.limit) || 50;
    const rows = sqlite.prepare(`SELECT * FROM reservations ${clause} ORDER BY id DESC LIMIT ? OFFSET ?`).all(...params, Number(opts.limit) || 50, offset);
    return { total: Number(count), page: Number(opts.page) || 1, limit: Number(opts.limit) || 50, items: rows.map(mapReservation) };
  }
  function listReservations() {
    return sqlite.prepare("SELECT * FROM reservations ORDER BY id DESC").all().map(mapReservation);
  }

  function getStats() {
    const agg = (sql) => Number(sqlite.prepare(sql).get().v) || 0;
    const byMethod = sqlite.prepare("SELECT payment_method, COUNT(*) AS c, COALESCE(SUM(total),0) AS v FROM reservations GROUP BY payment_method").all();
    const byStatus = sqlite.prepare("SELECT status, COUNT(*) AS c, COALESCE(SUM(balance),0) AS v FROM reservations GROUP BY status").all();
    const byVendor = sqlite.prepare(`SELECT v.name AS vendor, COUNT(r.id) AS c, COALESCE(SUM(r.total),0) AS v
      FROM vendors v LEFT JOIN reservations r ON r.vendor_id = v.id GROUP BY v.id ORDER BY v.name`).all();
    return {
      total_sales: agg("SELECT COALESCE(SUM(total),0) AS v FROM reservations"),
      total_received: agg("SELECT COALESCE(SUM(deposit_received),0) AS v FROM reservations"),
      total_pending: agg("SELECT COALESCE(SUM(balance),0) AS v FROM reservations"),
      total_reservations: Number(sqlite.prepare("SELECT COUNT(*) AS c FROM reservations").get().c),
      by_payment_method: byMethod.map((r) => ({ method: r.payment_method, count: Number(r.c), total: Number(r.v) })),
      by_status: byStatus.map((r) => ({ status: r.status, count: Number(r.c), pending: Number(r.v) })),
      by_vendor: byVendor.map((r) => ({ vendor: r.vendor, count: Number(r.c), total: Number(r.v) })),
    };
  }

  function createShareToken(reservationId) {
    const crypto = require("crypto");
    const token = crypto.randomBytes(24).toString("hex");
    sqlite.prepare("DELETE FROM share_tokens WHERE reservation_id = ?").run(reservationId);
    sqlite.prepare("INSERT INTO share_tokens (token, reservation_id, created_at) VALUES (?, ?, ?)").run(token, reservationId, nowStr());
    return token;
  }
  function getReservationByShareToken(token) {
    const row = sqlite.prepare("SELECT r.* FROM share_tokens s JOIN reservations r ON r.id = s.reservation_id WHERE s.token = ?").get(token);
    return mapReservation(row);
  }

  return {
    init, getSetting, getAllSettings, setSetting,
    listVendors, getVendor, addVendor, updateVendor, deleteVendor,
    nextVoucherNumber, createReservation, getReservation, getReservationByNumber,
    updateReservation, deleteReservation, searchReservations, listReservations,
    getStats, createShareToken, getReservationByShareToken,
  };
})();

// ===========================================================================
// IMPLEMENTACIÓN POSTGRES (Neon)
// ===========================================================================
const PG_IMPL = (() => {
  let pool = null;

  async function init() {
    if (!pool) {
      const { Pool } = require("pg");
      // Neon URLs pueden incluir channel_binding, que node-postgres no maneja:
      // se retira para evitar fallos de conexión.
      const raw = process.env.DATABASE_URL || "";
      const connectionString = raw.replace(/[?&]channel_binding=[^&]*/g, "");
      pool = new Pool({ connectionString });
      pool.on("error", (err) => console.error("[PG] error de pool:", err.message));
    }
    const ddl = `
      CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS vendors (
        id SERIAL PRIMARY KEY, name TEXT NOT NULL, phone TEXT,
        active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS reservations (
        id SERIAL PRIMARY KEY, voucher_number TEXT NOT NULL UNIQUE,
        vendor_id INTEGER, passenger_name TEXT NOT NULL, apartment TEXT, address TEXT,
        phone TEXT, email TEXT, service_name TEXT NOT NULL, excursion_date TEXT NOT NULL,
        departure_time TEXT, pax INTEGER NOT NULL DEFAULT 0, free_pax INTEGER NOT NULL DEFAULT 0,
        observations TEXT, payment_method TEXT NOT NULL, total NUMERIC(12,2) NOT NULL DEFAULT 0,
        deposit_received NUMERIC(12,2) NOT NULL DEFAULT 0, balance NUMERIC(12,2) NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'pendiente', created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
        FOREIGN KEY (vendor_id) REFERENCES vendors(id) ON DELETE SET NULL
      );
      CREATE INDEX IF NOT EXISTS idx_res_name ON reservations(passenger_name);
      CREATE INDEX IF NOT EXISTS idx_res_phone ON reservations(phone);
      CREATE INDEX IF NOT EXISTS idx_res_voucher ON reservations(voucher_number);
      CREATE INDEX IF NOT EXISTS idx_res_date ON reservations(excursion_date);
      CREATE INDEX IF NOT EXISTS idx_res_vendor ON reservations(vendor_id);
      CREATE TABLE IF NOT EXISTS share_tokens (
        token TEXT PRIMARY KEY, reservation_id INTEGER NOT NULL, created_at TEXT NOT NULL,
        FOREIGN KEY (reservation_id) REFERENCES reservations(id) ON DELETE CASCADE
      );
      CREATE SEQUENCE IF NOT EXISTS voucher_seq;
    `;
    await pool.query(ddl);
    for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
      await pool.query("INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT(key) DO NOTHING", [k, v]);
    }
  }

  async function getSetting(key) {
    const r = await pool.query("SELECT value FROM settings WHERE key = $1", [key]);
    return r.rows[0] ? r.rows[0].value : null;
  }
  async function getAllSettings() {
    const r = await pool.query("SELECT key, value FROM settings");
    const out = {};
    for (const row of r.rows) out[row.key] = row.value;
    return out;
  }
  async function setSetting(key, value) {
    await pool.query("INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT(key) DO UPDATE SET value = EXCLUDED.value", [key, value == null ? "" : String(value)]);
  }

  async function listVendors() {
    const r = await pool.query("SELECT id, name, phone, active, created_at FROM vendors ORDER BY name");
    return r.rows;
  }
  async function getVendor(id) {
    const r = await pool.query("SELECT id, name, phone, active, created_at FROM vendors WHERE id = $1", [id]);
    return r.rows[0] || null;
  }
  async function addVendor({ name, phone }) {
    const r = await pool.query("INSERT INTO vendors (name, phone, created_at) VALUES ($1, $2, $3) RETURNING id, name, phone, active, created_at", [name, phone || null, nowStr()]);
    return r.rows[0];
  }
  async function updateVendor(id, { name, phone, active }) {
    const r = await pool.query("UPDATE vendors SET name = $1, phone = $2, active = $3 WHERE id = $4 RETURNING id, name, phone, active, created_at", [name, phone || null, active ? 1 : 0, id]);
    return r.rows[0];
  }
  async function deleteVendor(id) { await pool.query("DELETE FROM vendors WHERE id = $1", [id]); }

  async function nextVoucherNumber(prefix) {
    const r = await pool.query("SELECT nextval('voucher_seq') AS v");
    const next = Number(r.rows[0].v);
    return `${prefix || "SC"}-${String(next).padStart(6, "0")}`;
  }

  async function createReservation(data) {
    const prefix = (await getSetting("voucher_prefix")) || "SC";
    const number = await nextVoucherNumber(prefix);
    const total = round2(Number(data.total) || 0);
    const deposit = round2(Number(data.deposit_received) || 0);
    const balance = round2(total - deposit);
    const now = nowStr();
    const r = await pool.query(`INSERT INTO reservations (
      voucher_number, vendor_id, passenger_name, apartment, address, phone, email,
      service_name, excursion_date, departure_time, pax, free_pax, observations,
      payment_method, total, deposit_received, balance, status, created_at, updated_at
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)
    RETURNING *`, [
      number, data.vendor_id ? Number(data.vendor_id) : null, data.passenger_name,
      data.apartment || null, data.address || null, data.phone || null, data.email || null,
      data.service_name, data.excursion_date, data.departure_time || null,
      Math.max(0, parseInt(data.pax, 10) || 0), Math.max(0, parseInt(data.free_pax, 10) || 0),
      data.observations || null, data.payment_method, total, deposit, balance,
      data.status || "pendiente", now, now
    ]);
    return mapReservation(r.rows[0]);
  }
  async function getReservation(id) {
    const r = await pool.query("SELECT * FROM reservations WHERE id = $1", [id]);
    return mapReservation(r.rows[0] || null);
  }
  async function getReservationByNumber(number) {
    const r = await pool.query("SELECT * FROM reservations WHERE voucher_number = $1", [number]);
    return mapReservation(r.rows[0] || null);
  }
  async function updateReservation(id, data) {
    const total = round2(Number(data.total) || 0);
    const deposit = round2(Number(data.deposit_received) || 0);
    const balance = round2(total - deposit);
    const r = await pool.query(`UPDATE reservations SET
      voucher_number = $1, vendor_id = $2, passenger_name = $3, apartment = $4, address = $5,
      phone = $6, email = $7, service_name = $8, excursion_date = $9, departure_time = $10,
      pax = $11, free_pax = $12, observations = $13, payment_method = $14, total = $15,
      deposit_received = $16, balance = $17, status = $18, updated_at = $19 WHERE id = $20 RETURNING *`, [
      data.voucher_number, data.vendor_id ? Number(data.vendor_id) : null, data.passenger_name,
      data.apartment || null, data.address || null, data.phone || null, data.email || null,
      data.service_name, data.excursion_date, data.departure_time || null,
      Math.max(0, parseInt(data.pax, 10) || 0), Math.max(0, parseInt(data.free_pax, 10) || 0),
      data.observations || null, data.payment_method, total, deposit, balance,
      data.status || "pendiente", nowStr(), id
    ]);
    return mapReservation(r.rows[0]);
  }
  async function deleteReservation(id) { await pool.query("DELETE FROM reservations WHERE id = $1", [id]); }

  async function searchReservations(opts) {
    const where = [];
    const params = [];
    let i = 1;
    if (opts.q && opts.q.trim()) {
      where.push(`(passenger_name ILIKE $${i} OR phone ILIKE $${i + 1} OR voucher_number ILIKE $${i + 2} OR email ILIKE $${i + 3})`);
      const like = `%${opts.q.trim()}%`;
      params.push(like, like, like, like);
      i += 4;
    }
    if (opts.vendor) { where.push(`vendor_id = $${i}`); params.push(Number(opts.vendor)); i++; }
    if (opts.status) { where.push(`status = $${i}`); params.push(opts.status); i++; }
    if (opts.from) { where.push(`excursion_date >= $${i}`); params.push(opts.from); i++; }
    if (opts.to) { where.push(`excursion_date <= $${i}`); params.push(opts.to); i++; }
    const clause = where.length ? `WHERE ${where.join(" AND ")}` : "";
    const count = await pool.query(`SELECT COUNT(*)::int AS c FROM reservations ${clause}`, params);
    const limit = Number(opts.limit) || 50;
    const offset = (Math.max(1, Number(opts.page) || 1) - 1) * limit;
    const rows = await pool.query(`SELECT * FROM reservations ${clause} ORDER BY id DESC LIMIT $${i} OFFSET $${i + 1}`, [...params, limit, offset]);
    return { total: Number(count.rows[0].c), page: Number(opts.page) || 1, limit, items: rows.rows.map(mapReservation) };
  }
  async function listReservations() {
    const r = await pool.query("SELECT * FROM reservations ORDER BY id DESC");
    return r.rows.map(mapReservation);
  }

  async function getStats() {
    const one = await pool.query("SELECT COALESCE(SUM(total),0)::float8 AS v FROM reservations");
    const two = await pool.query("SELECT COALESCE(SUM(deposit_received),0)::float8 AS v FROM reservations");
    const three = await pool.query("SELECT COALESCE(SUM(balance),0)::float8 AS v FROM reservations");
    const count = await pool.query("SELECT COUNT(*)::int AS c FROM reservations");
    const byMethod = await pool.query("SELECT payment_method, COUNT(*)::int AS c, COALESCE(SUM(total),0)::float8 AS v FROM reservations GROUP BY payment_method");
    const byStatus = await pool.query("SELECT status, COUNT(*)::int AS c, COALESCE(SUM(balance),0)::float8 AS v FROM reservations GROUP BY status");
    const byVendor = await pool.query(`SELECT v.name AS vendor, COUNT(r.id)::int AS c, COALESCE(SUM(r.total),0)::float8 AS v
      FROM vendors v LEFT JOIN reservations r ON r.vendor_id = v.id GROUP BY v.id ORDER BY v.name`);
    return {
      total_sales: Number(one.rows[0].v),
      total_received: Number(two.rows[0].v),
      total_pending: Number(three.rows[0].v),
      total_reservations: Number(count.rows[0].c),
      by_payment_method: byMethod.rows.map((r) => ({ method: r.payment_method, count: r.c, total: Number(r.v) })),
      by_status: byStatus.rows.map((r) => ({ status: r.status, count: r.c, pending: Number(r.v) })),
      by_vendor: byVendor.rows.map((r) => ({ vendor: r.vendor, count: r.c, total: Number(r.v) })),
    };
  }

  async function createShareToken(reservationId) {
    const crypto = require("crypto");
    const token = crypto.randomBytes(24).toString("hex");
    await pool.query("DELETE FROM share_tokens WHERE reservation_id = $1", [reservationId]);
    await pool.query("INSERT INTO share_tokens (token, reservation_id, created_at) VALUES ($1, $2, $3)", [token, reservationId, nowStr()]);
    return token;
  }
  async function getReservationByShareToken(token) {
    const r = await pool.query("SELECT r.* FROM share_tokens s JOIN reservations r ON r.id = s.reservation_id WHERE s.token = $1", [token]);
    return mapReservation(r.rows[0] || null);
  }

  return {
    init, getSetting, getAllSettings, setSetting,
    listVendors, getVendor, addVendor, updateVendor, deleteVendor,
    nextVoucherNumber, createReservation, getReservation, getReservationByNumber,
    updateReservation, deleteReservation, searchReservations, listReservations,
    getStats, createShareToken, getReservationByShareToken,
  };
})();

// ---------------------------------------------------------------------------
// Selector de implementación y exparación unificada
// ---------------------------------------------------------------------------
const impl = USE_PG ? PG_IMPL : SQLITE_IMPL;

async function init() {
  await impl.init();
}

// Wrappers asíncronos: funcionan tanto para SQLite (síncrono) como para
// Postgres (asíncrono). `await` sobre un valor no-Promise es válido.
const wrap = (fn) => async (...args) => fn(...args);

module.exports = {
  init,
  getSetting: wrap(impl.getSetting),
  getAllSettings: wrap(impl.getAllSettings),
  setSetting: wrap(impl.setSetting),
  listVendors: wrap(impl.listVendors),
  getVendor: wrap(impl.getVendor),
  addVendor: wrap(impl.addVendor),
  updateVendor: wrap(impl.updateVendor),
  deleteVendor: wrap(impl.deleteVendor),
  createReservation: wrap(impl.createReservation),
  getReservation: wrap(impl.getReservation),
  getReservationByNumber: wrap(impl.getReservationByNumber),
  updateReservation: wrap(impl.updateReservation),
  deleteReservation: wrap(impl.deleteReservation),
  searchReservations: wrap(impl.searchReservations),
  listReservations: wrap(impl.listReservations),
  getStats: wrap(impl.getStats),
  createShareToken: wrap(impl.createShareToken),
  getReservationByShareToken: wrap(impl.getReservationByShareToken),
};
