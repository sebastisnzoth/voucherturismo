"use strict";

/* SC BRAZIL TURISMO — aplicación web de reservas y vouchers */
(() => {
  const $ = (id) => document.getElementById(id);
  const api = async (path, opts = {}) => {
    const headers = { "Content-Type": "application/json", ...(opts.headers || {}) };
    const token = localStorage.getItem("sz_token");
    if (token) headers["Authorization"] = "Bearer " + token;
    let res = await fetch(path, { ...opts, headers });
    if (res.status === 401 && token) {
      // sesión expirada
      localStorage.removeItem("sz_token");
      showLogin();
      throw new Error("Sesión expirada");
    }
    return res;
  };

  const toast = (msg, type = "") => {
    const t = $("toast");
    t.textContent = msg;
    t.className = "toast " + type;
    setTimeout(() => t.classList.add("hidden"), 2600);
  };

  const fmtMoney = (n) =>
    (Number(n) || 0).toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  const PAYMENT_LABELS = {
    pix: "PIX",
    efectivo: "Dinero en efectivo",
    credito: "Tarjeta de crédito",
    debito: "Tarjeta de débito",
  };
  const STATUS_LABELS = {
    pendiente: "Pendiente",
    parcial: "Parcial",
    pagado: "Pagado",
    cancelado: "Cancelado",
  };
  const esc = (s) =>
    String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  // ---------------------------------------------------------------------------
  // Estado
  // ---------------------------------------------------------------------------
  const state = {
    currentReservationId: null,
    publicConfig: {},
    vendorMap: {},
  };

  // ---------------------------------------------------------------------------
  // Autenticación
  // ---------------------------------------------------------------------------
  function showLogin() {
    $("app").classList.add("hidden");
    $("login-view").classList.remove("hidden");
  }
  function showApp() {
    $("login-view").classList.add("hidden");
    $("app").classList.remove("hidden");
  }

  $("login-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const err = $("login-error");
    err.classList.add("hidden");
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: $("login-password").value }),
      });
      if (!res.ok) {
        err.textContent = "Contraseña incorrecta";
        err.classList.remove("hidden");
        return;
      }
      const data = await res.json();
      localStorage.setItem("sz_token", data.token);
      $("login-password").value = "";
      showApp();
      await initApp();
    } catch (ex) {
      err.textContent = "No se pudo conectar con el servidor";
      err.classList.remove("hidden");
    }
  });

  $("logout-btn").addEventListener("click", () => {
    localStorage.removeItem("sz_token");
    showLogin();
  });

  // ---------------------------------------------------------------------------
  // Navegación
  // ---------------------------------------------------------------------------
  $("tabs").addEventListener("click", (e) => {
    const btn = e.target.closest(".tab");
    if (!btn) return;
    document.querySelectorAll(".tab").forEach((t) => t.classList.remove("active"));
    btn.classList.add("active");
    document.querySelectorAll(".view").forEach((v) => v.classList.remove("active"));
    $("view-" + btn.dataset.view).classList.add("active");
    if (btn.dataset.view === "list") renderList();
    if (btn.dataset.view === "panel") renderPanel();
    if (btn.dataset.view === "admin") { loadSettings(); loadVendors(); }
  });

  // ---------------------------------------------------------------------------
  // Inicialización
  // ---------------------------------------------------------------------------
  async function initApp() {
    // Configuración pública (no sensible)
    try {
      const res = await fetch("/api/public/config");
      state.publicConfig = await res.json();
      applyBrand();
    } catch {}
    await loadVendorSelects();
    bindForm();
    bindList();
    bindAdmin();
    bindVoucher();
    renderBalance();
  }

  function applyBrand() {
    const c = state.publicConfig;
    const logo = (c.company_logo_text || "SC").slice(0, 3).toUpperCase();
    $("login-logo").textContent = logo;
    $("brand-logo").textContent = logo;
    $("login-brand").textContent = c.company_name || "SC BRAZIL TURISMO";
    $("brand-name").textContent = c.company_name || "SC BRAZIL TURISMO";
    $("brand-sub").textContent = c.company_tagline || "Excursiones y paseos turísticos";
    $("login-sub").textContent = "Panel de administración";
    document.title = (c.company_name || "SC BRAZIL TURISMO") + " — Reservas y Vouchers";
  }

  async function loadVendorSelects() {
    try {
      const res = await api("/api/vendors");
      const vendors = await res.json();
      state.vendorMap = {};
      let fHtml = '<option value="">Todos los vendedores</option>';
      const optHtml = ['<option value="">Sin asignar</option>'];
      for (const v of vendors) {
        state.vendorMap[v.id] = v.name;
        optHtml.push(`<option value="${v.id}">${esc(v.name)}</option>`);
        fHtml += `<option value="${v.id}">${esc(v.name)}</option>`;
      }
      $("f-vendor_id").innerHTML = optHtml.join("");
      $("filter-vendor").innerHTML = fHtml;
    } catch {}
  }

  // ---------------------------------------------------------------------------
  // Formulario de nuevo voucher
  // ---------------------------------------------------------------------------
  function getFormValues() {
    return {
      passenger_name: $("f-passenger_name").value,
      apartment: $("f-apartment").value,
      address: $("f-address").value,
      phone: $("f-phone").value,
      email: $("f-email").value,
      vendor_id: $("f-vendor_id").value || null,
      service_name: $("f-service_name").value,
      excursion_date: $("f-excursion_date").value,
      departure_time: $("f-departure_time").value,
      pax: $("f-pax").value || 0,
      free_pax: $("f-free_pax").value || 0,
      observations: $("f-observations").value,
      payment_method: (document.querySelector('input[name="payment_method"]:checked') || {}).value || "",
      total: $("f-total").value || 0,
      deposit_received: $("f-deposit_received").value || 0,
    };
  }

  function renderBalance() {
    const total = Number($("f-total").value) || 0;
    const dep = Number($("f-deposit_received").value) || 0;
    $("balance-preview").textContent = "R$ " + fmtMoney(Math.max(0, total - dep));
  }

  function bindForm() {
    for (const id of ["f-total", "f-deposit_received"]) {
      $(id).addEventListener("input", renderBalance);
    }

    $("reset-form").addEventListener("click", () => {
      document.querySelectorAll("#view-new input:not([type=radio]), #view-new textarea").forEach((el) => {
        if (el.type === "number") el.value = el.id === "f-pax" || el.id === "f-free_pax" ? "0" : "0";
        else if (el.type === "date" || el.type === "time") el.value = "";
        else el.value = "";
      });
      document.querySelectorAll('input[name="payment_method"]').forEach((el) => (el.checked = false));
      $("f-pax").value = "0";
      $("f-free_pax").value = "0";
      hideAfterSave();
      renderBalance();
      showErrors([]);
    });

    $("save-reservation").addEventListener("click", saveReservation);
    $("edit-reservation").addEventListener("click", () => editCurrent());
    $("duplicate-reservation").addEventListener("click", duplicateCurrent);
    $("view-voucher").addEventListener("click", () => state.currentReservationId && openVoucher(state.currentReservationId));
    $("download-pdf").addEventListener("click", () => state.currentReservationId && downloadPdf(state.currentReservationId));
    $("print-voucher").addEventListener("click", () => state.currentReservationId && openVoucher(state.currentReservationId, true));
    $("share-whatsapp").addEventListener("click", () => state.currentReservationId && shareWhatsApp(state.currentReservationId));
  }

  async function saveReservation() {
    showErrors([]);
    const data = getFormValues();
    try {
      const res = await api("/api/reservations", { method: "POST", body: JSON.stringify(data) });
      const text = await res.text();
      let saved;
      try { saved = JSON.parse(text); } catch { saved = {}; }
      if (!res.ok) {
        const errors = saved.errors || ["No se pudo guardar la reserva."];
        showErrors(errors);
        return;
      }
      state.currentReservationId = saved.id;
      $("saved-voucher").textContent = saved.voucher_number;
      $("after-save").classList.remove("hidden");
      $("after-save").scrollIntoView({ behavior: "smooth", block: "center" });
      toast("Reserva guardada — " + saved.voucher_number, "success");
    } catch (ex) {
      toast("Error al guardar la reserva", "error");
    }
  }

  async function editCurrent() {
    if (!state.currentReservationId) return;
    try {
      const res = await api("/api/reservations/" + state.currentReservationId);
      const r = await res.json();
      $("f-passenger_name").value = r.passenger_name || "";
      $("f-apartment").value = r.apartment || "";
      $("f-address").value = r.address || "";
      $("f-phone").value = r.phone || "";
      $("f-email").value = r.email || "";
      $("f-vendor_id").value = r.vendor_id || "";
      $("f-service_name").value = r.service_name || "";
      $("f-excursion_date").value = r.excursion_date || "";
      $("f-departure_time").value = r.departure_time || "";
      $("f-pax").value = r.pax || 0;
      $("f-free_pax").value = r.free_pax || 0;
      $("f-observations").value = r.observations || "";
      $("f-total").value = r.total || 0;
      $("f-deposit_received").value = r.deposit_received || 0;
      const pm = document.querySelector(`input[name="payment_method"][value="${r.payment_method}"]`);
      if (pm) pm.checked = true;
      renderBalance();
      $("saved-voucher").textContent = r.voucher_number;
      $("after-save").classList.remove("hidden");
      document.querySelector('.tab[data-view="new"]').click();
      $("view-new").scrollIntoView({ behavior: "smooth" });
      toast("Reserva cargada para editar");
    } catch (ex) {
      toast("No se pudo cargar la reserva", "error");
    }
  }

  async function duplicateCurrent() {
    if (!state.currentReservationId) return;
    try {
      const res = await api("/api/reservations/" + state.currentReservationId + "/duplicate", { method: "POST" });
      const text = await res.text();
      if (!res.ok) { toast("No se pudo duplicar", "error"); return; }
      const created = JSON.parse(text);
      state.currentReservationId = created.id;
      $("saved-voucher").textContent = created.voucher_number;
      // cargar los datos duplicados en el formulario
      await editCurrent();
      toast("Reserva duplicada — " + created.voucher_number, "success");
    } catch (ex) {
      toast("No se pudo duplicar", "error");
    }
  }

  function hideAfterSave() { $("after-save").classList.add("hidden"); }
  function showErrors(errors) {
    const box = $("form-errors");
    if (!errors.length) { box.classList.add("hidden"); return; }
    box.innerHTML = "<ul>" + errors.map((e) => "<li>" + esc(e) + "</li>").join("") + "</ul>";
    box.classList.remove("hidden");
  }

  // ---------------------------------------------------------------------------
  // Lista de reservas
  // ---------------------------------------------------------------------------
  function bindList() {
    let timer;
    $("search-input").addEventListener("input", () => {
      clearTimeout(timer);
      timer = setTimeout(renderList, 300);
    });
    $("filter-vendor").addEventListener("change", renderList);
    $("filter-status").addEventListener("change", renderList);
    $("filter-from").addEventListener("change", renderList);
    $("filter-to").addEventListener("change", renderList);
    $("clear-filters").addEventListener("click", () => {
      $("search-input").value = "";
      $("filter-vendor").value = "";
      $("filter-status").value = "";
      $("filter-from").value = "";
      $("filter-to").value = "";
      renderList();
    });
  }

  async function renderList() {
    const q = $("search-input").value.trim();
    const params = new URLSearchParams();
    if (q) params.set("q", q);
    if ($("filter-vendor").value) params.set("vendor", $("filter-vendor").value);
    if ($("filter-status").value) params.set("status", $("filter-status").value);
    if ($("filter-from").value) params.set("from", $("filter-from").value);
    if ($("filter-to").value) params.set("to", $("filter-to").value);

    try {
      const res = await api("/api/reservations?" + params.toString());
      const data = await res.json();
      const items = data.items || [];
      $("list-count").textContent = items.length;
      const container = $("list-container");
      if (!items.length) {
        container.innerHTML = '<div class="empty">No hay reservas que coincidan con la búsqueda.</div>';
        return;
      }
      container.innerHTML = items
        .map(
          (r) => `
        <div class="res-item">
          <div class="res-item-head">
            <div>
              <div class="res-voucher">${esc(r.voucher_number)}</div>
              <div class="res-service">${esc(r.service_name)}</div>
              <div class="res-meta">${esc(r.passenger_name)} · ${esc(r.excursion_date)} ${esc(r.departure_time || "")}</div>
            </div>
            <span class="badge ${esc(r.status)}">${esc(STATUS_LABELS[r.status] || r.status)}</span>
          </div>
          <div class="res-bottom">
            <div class="res-amount">Total R$ ${fmtMoney(r.total)} · Saldo R$ ${fmtMoney(r.balance)}</div>
            <div class="res-actions">
              <button class="btn btn-sm" data-act="view" data-id="${r.id}">Voucher</button>
              <button class="btn btn-sm" data-act="pdf" data-id="${r.id}">PDF</button>
              <button class="btn btn-sm" data-act="share" data-id="${r.id}">WhatsApp</button>
              <button class="btn btn-sm" data-act="edit" data-id="${r.id}">Editar</button>
              <button class="btn btn-sm btn-ghost" data-act="dup" data-id="${r.id}">Dup</button>
              <button class="btn btn-sm btn-ghost" data-act="del" data-id="${r.id}">✕</button>
            </div>
          </div>
        </div>`
        )
        .join("");
    } catch (ex) {
      $("list-container").innerHTML = '<div class="empty">Error al cargar las reservas.</div>';
    }
  }

  $("list-container").addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-act]");
    if (!btn) return;
    const id = Number(btn.dataset.id);
    const act = btn.dataset.act;
    if (act === "view") openVoucher(id);
    else if (act === "pdf") downloadPdf(id);
    else if (act === "share") shareWhatsApp(id);
    else if (act === "edit") {
      const r = await fetchReservation(id);
      loadReservationIntoForm(r);
      document.querySelector('.tab[data-view="new"]').click();
    } else if (act === "dup") {
      try {
        const res = await api("/api/reservations/" + id + "/duplicate", { method: "POST" });
        if (!res.ok) { toast("No se pudo duplicar", "error"); return; }
        const created = await res.json();
        toast("Reserva duplicada — " + created.voucher_number, "success");
        renderList();
      } catch (ex) { toast("No se pudo duplicar", "error"); }
    } else if (act === "del") {
      if (!confirm("¿Eliminar esta reserva? Esta acción no se puede deshacer.")) return;
      const res = await api("/api/reservations/" + id, { method: "DELETE" });
      if (res.ok) { toast("Reserva eliminada"); renderList(); }
      else toast("No se pudo eliminar", "error");
    }
  });

  async function fetchReservation(id) {
    const res = await api("/api/reservations/" + id);
    return res.json();
  }

  function loadReservationIntoForm(r) {
    $("f-passenger_name").value = r.passenger_name || "";
    $("f-apartment").value = r.apartment || "";
    $("f-address").value = r.address || "";
    $("f-phone").value = r.phone || "";
    $("f-email").value = r.email || "";
    $("f-vendor_id").value = r.vendor_id || "";
    $("f-service_name").value = r.service_name || "";
    $("f-excursion_date").value = r.excursion_date || "";
    $("f-departure_time").value = r.departure_time || "";
    $("f-pax").value = r.pax || 0;
    $("f-free_pax").value = r.free_pax || 0;
    $("f-observations").value = r.observations || "";
    $("f-total").value = r.total || 0;
    $("f-deposit_received").value = r.deposit_received || 0;
    const pm = document.querySelector(`input[name="payment_method"][value="${r.payment_method}"]`);
    if (pm) pm.checked = true;
    renderBalance();
    state.currentReservationId = r.id;
    $("saved-voucher").textContent = r.voucher_number;
    $("after-save").classList.remove("hidden");
  }

  // ---------------------------------------------------------------------------
  // Panel
  // ---------------------------------------------------------------------------
  async function renderPanel() {
    try {
      const res = await api("/api/stats");
      const s = await res.json();
      $("stats-grid").innerHTML = `
        <div class="stat-card accent"><div class="stat-label">Total vendido</div><div class="stat-value">R$ ${fmtMoney(s.total_sales)}</div></div>
        <div class="stat-card green"><div class="stat-label">Total recibido</div><div class="stat-value">R$ ${fmtMoney(s.total_received)}</div></div>
        <div class="stat-card amber"><div class="stat-label">Saldos pendientes</div><div class="stat-value">R$ ${fmtMoney(s.total_pending)}</div></div>
        <div class="stat-card"><div class="stat-label">Reservas</div><div class="stat-value">${s.total_reservations}</div></div>`;
      $("vendor-stats").innerHTML = (s.by_vendor && s.by_vendor.length)
        ? s.by_vendor.map((v) => `<div class="stat-row"><span class="stat-row-label">${esc(v.vendor || "Sin asignar")}</span><span class="stat-row-value">${v.count} · R$ ${fmtMoney(v.total)}</span></div>`).join("")
        : '<div class="empty">Sin vendedores registrados.</div>';
      $("method-stats").innerHTML = (s.by_payment_method && s.by_payment_method.length)
        ? s.by_payment_method.map((m) => `<div class="stat-row"><span class="stat-row-label">${esc(PAYMENT_LABELS[m.method] || m.method)}</span><span class="stat-row-value">${m.count} · R$ ${fmtMoney(m.total)}</span></div>`).join("")
        : '<div class="empty">Sin datos.</div>';
    } catch (ex) {
      $("stats-grid").innerHTML = '<div class="empty">No se pudieron cargar las estadísticas.</div>';
    }
  }

  // ---------------------------------------------------------------------------
  // Configuración y vendedores
  // ---------------------------------------------------------------------------
  async function loadSettings() {
    try {
      const res = await api("/api/settings");
      const s = await res.json();
      for (const id of ["company_name", "company_logo_text", "company_phone", "company_email", "company_address", "company_tagline", "voucher_prefix"]) {
        const el = $("s-" + id);
        if (el) el.value = s[id] || "";
      }
    } catch {}
  }

  function bindAdmin() {
    $("save-settings").addEventListener("click", async () => {
      const body = {};
      for (const id of ["company_name", "company_logo_text", "company_phone", "company_email", "company_address", "company_tagline", "voucher_prefix"]) {
        body[id] = $("s-" + id).value;
      }
      const res = await api("/api/settings", { method: "PUT", body: JSON.stringify(body) });
      if (res.ok) {
        const s = await res.json();
        state.publicConfig = { ...state.publicConfig, ...s };
        applyBrand();
        toast("Configuración guardada", "success");
      } else toast("No se pudo guardar la configuración", "error");
    });

    $("vendor-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const id = $("v-id").value;
      const body = { name: $("v-name").value, phone: $("v-phone").value };
      const url = id ? "/api/vendors/" + id : "/api/vendors";
      const method = id ? "PUT" : "POST";
      const res = await api(url, { method, body: JSON.stringify(body) });
      if (res.ok) {
        clearVendorForm();
        await loadVendors();
        await loadVendorSelects();
        toast("Vendedor guardado", "success");
      } else toast("No se pudo guardar el vendedor", "error");
    });

    $("vendor-cancel").addEventListener("click", clearVendorForm);

    $("vendor-list").addEventListener("click", async (e) => {
      const editBtn = e.target.closest("[data-v-edit]");
      const delBtn = e.target.closest("[data-v-del]");
      if (editBtn) {
        const id = editBtn.dataset.vEdit;
        const vendors = await (await api("/api/vendors")).json();
        const v = vendors.find((x) => x.id == id);
        if (v) {
          $("v-id").value = v.id;
          $("v-name").value = v.name;
          $("v-phone").value = v.phone || "";
          $("vendor-submit").textContent = "Guardar";
          $("vendor-cancel").classList.remove("hidden");
        }
      } else if (delBtn) {
        const id = delBtn.dataset.vDel;
        if (!confirm("¿Eliminar este vendedor?")) return;
        const res = await api("/api/vendors/" + id, { method: "DELETE" });
        if (res.ok) { await loadVendors(); await loadVendorSelects(); toast("Vendedor eliminado"); }
        else toast("No se pudo eliminar", "error");
      }
    });

    $("password-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const res = await api("/api/auth/change-password", {
        method: "POST",
        body: JSON.stringify({ current: $("p-current").value, next: $("p-next").value }),
      });
      if (res.ok) {
        $("p-current").value = "";
        $("p-next").value = "";
        toast("Contraseña actualizada", "success");
      } else {
        const j = await res.json().catch(() => ({}));
        toast(j.error || "No se pudo cambiar la contraseña", "error");
      }
    });
  }

  function clearVendorForm() {
    $("v-id").value = "";
    $("v-name").value = "";
    $("v-phone").value = "";
    $("vendor-submit").textContent = "Agregar";
    $("vendor-cancel").classList.add("hidden");
  }

  async function loadVendors() {
    try {
      const vendors = await (await api("/api/vendors")).json();
      $("vendor-list").innerHTML = vendors.length
        ? vendors.map((v) => `
          <div class="vendor-row">
            <span class="vname">${esc(v.name)}</span>
            <span class="vphone">${esc(v.phone || "—")}</span>
            <span class="v-actions">
              <button class="btn btn-sm" data-v-edit="${v.id}">Editar</button>
              <button class="btn btn-sm btn-ghost" data-v-del="${v.id}">✕</button>
            </span>
          </div>`).join("")
        : '<div class="empty">Sin vendedores registrados.</div>';
    } catch {}
  }

  // ---------------------------------------------------------------------------
  // Voucher visual
  // ---------------------------------------------------------------------------
  function renderVoucherPaper(r) {
    const c = state.publicConfig;
    const logo = (c.company_logo_text || "SC").slice(0, 3).toUpperCase();
    const rows = [];
    rows.push(`<div class="v-rows">
      <div class="v-row"><span class="v-k">Nombre y apellido</span><span class="v-val">${esc(r.passenger_name) || "—"}</span></div>
      <div class="v-row"><span class="v-k">Apartamento</span><span class="v-val">${esc(r.apartment) || "—"}</span></div>
      <div class="v-row"><span class="v-k">Teléfono / WhatsApp</span><span class="v-val">${esc(r.phone) || "—"}</span></div>
      <div class="v-row"><span class="v-k">Correo electrónico</span><span class="v-val">${esc(r.email) || "—"}</span></div>
      <div class="v-row span"><span class="v-k">Dirección</span><span class="v-val">${esc(r.address) || "—"}</span></div>
    </div>`);
    rows.push(`<div class="v-rows">
      <div class="v-row"><span class="v-k">Servicio / excursión</span><span class="v-val">${esc(r.service_name) || "—"}</span></div>
      <div class="v-row"><span class="v-k">Fecha del paseo</span><span class="v-val">${esc(r.excursion_date) || "—"}</span></div>
      <div class="v-row"><span class="v-k">Horario de salida</span><span class="v-val">${esc(r.departure_time) || "—"}</span></div>
      <div class="v-row"><span class="v-k">Pasajeros PAX / FREE</span><span class="v-val">${r.pax} / ${r.free_pax}</span></div>
      ${r.observations ? `<div class="v-row span"><span class="v-k">Observaciones</span><span class="v-val">${esc(r.observations)}</span></div>` : ""}
    </div>`);
    return `
      <div class="v-head">
        <div class="v-logo">${esc(logo)}</div>
        <div>
          <div class="v-name">${esc(c.company_name || "SC BRAZIL TURISMO")}</div>
          <div class="v-sub">${esc(c.company_tagline || "")}</div>
        </div>
      </div>
      <div class="v-voucher-box"><span class="v-label">Número de voucher</span><span class="v-number">${esc(r.voucher_number)}</span></div>
      <div class="v-section"><h4>Datos del pasajero</h4>${rows[0]}</div>
      <div class="v-section"><h4>Datos del paseo</h4>${rows[1]}</div>
      <div class="v-section"><h4>Forma de pago</h4>
        <div class="v-row"><span class="v-k">Método</span><span class="v-val">${esc(PAYMENT_LABELS[r.payment_method] || r.payment_method)}</span></div>
        <div class="v-row"><span class="v-k">Estado</span><span class="v-val">${esc(STATUS_LABELS[r.status] || r.status)}</span></div>
      </div>
      <div class="v-summary">
        <div class="v-sum-row"><span>Total de la reserva</span><span>R$ ${fmtMoney(r.total)}</span></div>
        <div class="v-sum-row"><span>Seña / anticipo recibido</span><span>R$ ${fmtMoney(r.deposit_received)}</span></div>
        <div class="v-sum-row total"><span>Saldo pendiente</span><span>R$ ${fmtMoney(r.balance)}</span></div>
      </div>
      <div class="v-foot">${esc(c.company_phone || "")} ${esc(c.company_whatsapp ? "· " + c.company_whatsapp : "")} ${esc(c.company_address || "")}</div>
    `;
  }

  async function openVoucher(id, printIt = false) {
    try {
      const r = await fetchReservation(id);
      state.currentReservationId = id;
      $("voucher-paper").innerHTML = renderVoucherPaper(r);
      $("voucher-modal").classList.remove("hidden");
      if (printIt) setTimeout(() => window.print(), 200);
    } catch {
      toast("No se pudo cargar el voucher", "error");
    }
  }

  function bindVoucher() {
    $("voucher-close").addEventListener("click", () => $("voucher-modal").classList.add("hidden"));
    $("voucher-backdrop").addEventListener("click", () => $("voucher-modal").classList.add("hidden"));
    $("voucher-print").addEventListener("click", () => window.print());
    $("voucher-pdf").addEventListener("click", () => state.currentReservationId && downloadPdf(state.currentReservationId));
    $("voucher-share").addEventListener("click", () => state.currentReservationId && shareWhatsApp(state.currentReservationId));
  }

  function downloadPdf(id) {
    // descarga vía token seguro (misma sesión administrativa)
    window.open("/api/voucher/" + id + "/pdf", "_blank");
  }

  // ---------------------------------------------------------------------------
  // WhatsApp
  // ---------------------------------------------------------------------------
  async function shareWhatsApp(id) {
    try {
      const r = await fetchReservation(id);
      const c = state.publicConfig;
      // Crear enlace seguro para adjuntar/compartir el PDF
      let pdfUrl = "";
      try {
        const share = await api("/api/voucher/" + id + "/share", { method: "POST" });
        const s = await share.json();
        pdfUrl = s.pdf_url;
      } catch {}

      const payLabel = PAYMENT_LABELS[r.payment_method] || r.payment_method;
      const msg =
        `*${esc(c.company_name || "SC BRAZIL TURISMO")} — Confirmación de reserva*\n\n` +
        `🎫 *Voucher:* ${r.voucher_number}\n` +
        `👤 *Pasajero:* ${r.passenger_name}\n` +
        `🚢 *Excursión:* ${r.service_name}\n` +
        `📅 *Fecha:* ${r.excursion_date}${r.departure_time ? " " + r.departure_time : ""}\n` +
        `👥 *Pasajeros:* ${r.pax} pagos / ${r.free_pax} gratuitos\n` +
        `💳 *Forma de pago:* ${payLabel}\n` +
        `💰 *Total:* R$ ${fmtMoney(r.total)}\n` +
        `✅ *Seña recibida:* R$ ${fmtMoney(r.deposit_received)}\n` +
        `⏳ *Saldo pendiente:* R$ ${fmtMoney(r.balance)}\n\n` +
        (pdfUrl ? `📎 Comprobante PDF: ${pdfUrl}\n` : "") +
        `_Contáctanos para cualquier consulta. Gracias por su reserva!_`;

      const waNumber = (c.company_whatsapp || c.company_phone || "").replace(/[^0-9]/g, "");
      const url = waNumber
        ? "https://wa.me/" + waNumber + "?text=" + encodeURIComponent(msg)
        : "https://wa.me/?text=" + encodeURIComponent(msg);
      window.open(url, "_blank");
      toast("Mensaje de WhatsApp preparado", "success");
    } catch {
      toast("No se pudo preparar el mensaje", "error");
    }
  }

  // ---------------------------------------------------------------------------
  // Arranque
  // ---------------------------------------------------------------------------
  (async function start() {
    const token = localStorage.getItem("sz_token");
    if (!token) { showLogin(); return; }
    // Verificar token con una llamada protegida
    try {
      const res = await api("/api/settings");
      if (!res.ok) { showLogin(); return; }
      showApp();
      await initApp();
    } catch {
      showLogin();
    }
  })();
})();
