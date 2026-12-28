"use strict";

/**
 * Generación del voucher en PDF con identidad visual de SZ TURISMO.
 * Todos los datos comerciales (logo texto, teléfono, dirección) se toman de la
 * configuración de administración, no hay datos inventados.
 */

const PDFDocument = require("pdfkit");
const dbm = require("./db");

const ACCENT = "#0F5B8C"; // azul institucional
const ACCENT_LIGHT = "#E8F1F7";
const GRAY = "#555";

function fmtMoney(n) {
  const v = Number(n) || 0;
  return v.toLocaleString("es-ES", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function drawHeader(doc, s) {
  const name = s.company_name || "SZ TURISMO";
  const logoText = s.company_logo_text || "SZ";
  const width = doc.page.width;

  doc.save();
  // Marca SZ
  doc.fillColor(ACCENT);
  doc.rect(doc.page.margins.left, doc.page.margins.top, 46, 46).fill();
  doc.fillColor("#ffffff");
  doc.font("Helvetica-Bold").fontSize(22).text(
    logoText.slice(0, 3),
    doc.page.margins.left,
    doc.page.margins.top + 9,
    { width: 46, align: "center" }
  );
  doc.restore();

  doc.fillColor(name).font("Helvetica-Bold").fontSize(20);
  doc.text(name, doc.page.margins.left + 54, doc.page.margins.top + 8, {
    width: width - doc.page.margins.left * 2 - 54,
    align: "left",
  });
  doc.fillColor(GRAY).font("Helvetica").fontSize(10);
  if (s.company_tagline) {
    doc.text(s.company_tagline, doc.page.margins.left + 54, doc.page.margins.top + 28, {
      width: width - doc.page.margins.left * 2 - 54,
      align: "left",
    });
  }

  // Línea divisoria
  doc.save();
  doc.strokeColor(ACCENT).lineWidth(2);
  doc
    .moveTo(doc.page.margins.left, doc.page.margins.top + 58)
    .lineTo(width - doc.page.margins.right, doc.page.margins.top + 58)
    .stroke();
  doc.restore();
}

function drawFooter(doc, s) {
  const width = doc.page.width;
  const bottom = doc.page.margins.top + doc.page.height - doc.page.margins.bottom;
  doc.save();
  doc.strokeColor("#cccccc").lineWidth(1);
  doc
    .moveTo(doc.page.margins.left, bottom - 44)
    .lineTo(width - doc.page.margins.right, bottom - 44)
    .stroke();
  doc.restore();

  doc.fillColor(GRAY).font("Helvetica").fontSize(9);
  const contactParts = [];
  if (s.company_phone) contactParts.push(`Tel: ${s.company_phone}`);
  if (s.company_whatsapp) contactParts.push(`WhatsApp: ${s.company_whatsapp}`);
  if (s.company_address) contactParts.push(s.company_address);
  if (s.company_email) contactParts.push(s.company_email);
  doc.text(
    contactParts.join("    |    "),
    doc.page.margins.left,
    bottom - 34,
    { width: width - doc.page.margins.left * 2, align: "left" }
  );
  doc.fillColor(ACCENT).font("Helvetica-Oblique").fontSize(8);
  doc.text(
    "Documento de reserva — SZ TURISMO. Voucher válido para la reserva indicada.",
    doc.page.margins.left,
    bottom - 22,
    { width: width - doc.page.margins.left * 2, align: "left" }
  );
}

function sectionTitle(doc, title) {
  doc.save();
  doc.fillColor(ACCENT);
  doc.rect(doc.page.margins.left, doc.y + 2, 4, 14).fill();
  doc.restore();
  doc.fillColor(ACCENT).font("Helvetica-Bold").fontSize(11);
  doc.text(title, doc.page.margins.left + 10, doc.y + 2);
  doc.y += 20;
}

function kv(doc, label, value) {
  const left = doc.page.margins.left;
  const width = doc.page.width - doc.page.margins.right - left;
  doc.fillColor(GRAY).font("Helvetica").fontSize(10).text(label, left, doc.y, { width: 150 });
  doc.fillColor("#222").font("Helvetica-Bold").fontSize(10).text(value || "—", left + 150, doc.y, {
    width: width - 150,
  });
  doc.y += 16;
}

function buildVoucherPdf(reservation) {
  const s = dbm.getAllSettings();
  const doc = new PDFDocument({ margin: 48, size: "A4" });
  const stream = doc;

  drawHeader(doc, s);
  doc.y = doc.page.margins.top + 70;

  // Caja del número de voucher
  doc.save();
  doc.fillColor(ACCENT_LIGHT);
  doc.roundedRect(doc.page.margins.left, doc.y, doc.page.width - doc.page.margins.left - doc.page.margins.right, 34, 6).fill();
  doc.restore();
  doc.fillColor(ACCENT).font("Helvetica-Bold").fontSize(12);
  doc.text("NÚMERO DE VOUCHER", doc.page.margins.left + 14, doc.y + 8);
  doc.fillColor("#222").font("Helvetica-Bold").fontSize(14);
  doc.text(reservation.voucher_number, doc.page.margins.left + 150, doc.y + 7);
  doc.y += 44;

  sectionTitle(doc, "DATOS DEL PASAJERO");
  kv(doc, "Nombre y apellido", reservation.passenger_name);
  kv(doc, "Número de apartamento", reservation.apartment);
  kv(doc, "Dirección", reservation.address);
  kv(doc, "Teléfono / WhatsApp", reservation.phone);
  kv(doc, "Correo electrónico", reservation.email);
  doc.y += 6;

  sectionTitle(doc, "DATOS DEL PASEO");
  kv(doc, "Servicio / excursión", reservation.service_name);
  kv(doc, "Fecha del paseo", reservation.excursion_date);
  kv(doc, "Horario de salida", reservation.departure_time);
  kv(doc, "Pasajeros pagos (PAX)", String(reservation.pax));
  kv(doc, "Pasajeros gratuitos (FREE)", String(reservation.free_pax));
  if (reservation.observations) {
    kv(doc, "Observaciones", reservation.observations);
  }
  doc.y += 6;

  sectionTitle(doc, "FORMA DE PAGO");
  kv(doc, "Forma de pago", paymentLabel(reservation.payment_method));
  kv(doc, "Estado", statusLabel(reservation.status));

  // Resumen económico
  sectionTitle(doc, "RESUMEN ECONÓMICO");
  const left = doc.page.margins.left;
  const rightX = doc.page.width - doc.page.margins.right;
  const rows = [
    ["Total de la reserva", fmtMoney(reservation.total)],
    ["Seña / anticipo recibido", fmtMoney(reservation.deposit_received)],
    ["Saldo pendiente de pago", fmtMoney(reservation.balance)],
  ];
  rows.forEach((r, i) => {
    const isTotal = i === 2;
    doc.save();
    if (isTotal) {
      doc.fillColor(ACCENT_LIGHT);
      doc.roundedRect(left, doc.y, rightX - left, 30, 5).fill();
    }
    doc.restore();
    doc.fillColor(isTotal ? ACCENT : GRAY).font(isTotal ? "Helvetica-Bold" : "Helvetica").fontSize(isTotal ? 12 : 10);
    doc.text(r[0], left + 12, doc.y + (isTotal ? 8 : 6), { width: rightX - left - 140 });
    doc.fillColor(isTotal ? ACCENT : "#222").font("Helvetica-Bold").fontSize(isTotal ? 13 : 10);
    doc.text(r[1], rightX - 130, doc.y + (isTotal ? 8 : 6), { width: 118, align: "right" });
    doc.y += isTotal ? 38 : 22;
  });

  drawFooter(doc, s);
  doc.end();
  return stream;
}

function paymentLabel(m) {
  const map = {
    pix: "PIX",
    efectivo: "Dinero en efectivo",
    credito: "Tarjeta de crédito",
    debito: "Tarjeta de débito",
  };
  return map[m] || m || "—";
}

function statusLabel(st) {
  const map = {
    pendiente: "Pendiente de pago",
    parcial: "Pago parcial",
    pagado: "Pagado",
    cancelado: "Cancelado",
  };
  return map[st] || st || "—";
}

module.exports = { buildVoucherPdf, paymentLabel, statusLabel, fmtMoney };
