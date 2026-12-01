const DEFAULT_GAS_URL = "https://script.google.com/macros/s/AKfycbyx6AJxSK14IgU0tPyC25--L7QnJmvc-Xvse_waTG7JcmM9Z_o2tIPosHzHGlm_c5SF/exec";
const STORAGE_KEY_API = "MTC_PMH_GAS_URL";
const STORAGE_KEY_SNAPSHOT = "MTC_PMH_DATA_SNAPSHOT_V1";
const INITIAL_RENDER_ROW_LIMIT = 250;

const PMH_FIELDS = [
  "Date",
  "Equipment No",
  "Equipment Name",
  "Type",
  "Serial No",
  "HM",
  "Service Type",
  "Service Description",
  "Mechanic",
  "Cost",
  "Status",
  "Remarks",
  "Link_Code"
];
const PMH_EDITABLE_FIELDS = PMH_FIELDS.filter(field => field !== "Link_Code");

const FALLBACK_OPTIONS = {
  "Service Type": ["Preventive", "Corrective", "Predictive", "Inspection", "Overhaul", "Calibration"],
  "Status": ["Open", "In Progress", "Done", "Cancelled"]
};

let allRecords = [];
let filteredRecords = [];
let dropdownLists = {};
let fixedAssetCatalog = [];
let selectedRowIndex = null;
let currentView = "all";
let dataSourceLabel = "Server";
let showAllRowsOverride = false;
let filterDebounceTimer = null;
let isInlineEditing = false;

function getGasUrl() {
  return (localStorage.getItem(STORAGE_KEY_API) || DEFAULT_GAS_URL).trim();
}

function resolveUserRole() {
  const params = new URLSearchParams(window.location.search);
  const urlRole = params.get("role");
  if (urlRole) sessionStorage.setItem("MTC_USER_ROLE", urlRole.trim());
  const portalUser = window.parent && (window.parent.currentUser || window.parent._currentUser);
  if (portalUser && (portalUser.role || portalUser.level)) {
    return String(portalUser.role || portalUser.level).trim();
  }
  return (sessionStorage.getItem("MTC_USER_ROLE") || localStorage.getItem("MTC_USER_ROLE") || "").trim();
}

function applyDeveloperAccess() {
  const button = document.getElementById("btnApiConfig");
  if (button) button.style.display = resolveUserRole().toLowerCase() === "developer" ? "inline-flex" : "none";
}

async function callGasApi(payload) {
  const url = getGasUrl();
  if (!url || url.includes("GANTI_DENGAN_ID_DEPLOYMENT")) {
    if (resolveUserRole().toLowerCase() === "developer") openApiConfigModal();
    throw new Error("URL Web App GAS PM Histories belum diatur.");
  }

  let response;
  try {
    response = await fetch(url, {
      method: "POST",
      mode: "cors",
      redirect: "follow",
      credentials: "omit",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(payload)
    });
  } catch (_) {
    throw new Error("Gagal terhubung ke GAS PM Histories. Periksa deployment Web App dan akses Anyone.");
  }

  const text = await response.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch (_) {
    throw new Error("Respons GAS PM Histories bukan JSON valid.");
  }
  if (!response.ok) throw new Error(`Permintaan GAS gagal (${response.status}).`);
  if (data.status === "error" || data.success === false) {
    throw new Error(data.message || "GAS PM Histories melaporkan kegagalan.");
  }
  return data;
}

function showToast(message, type = "success", title = "") {
  const container = document.getElementById("toastContainer");
  if (!container) return;
  const toast = document.createElement("div");
  toast.className = `toast-card toast-${type}`;
  const icon = type === "success" ? "✓" : (type === "error" ? "✕" : "i");
  toast.innerHTML = `
    <div class="toast-icon">${icon}</div>
    <div class="toast-content">
      ${title ? `<div class="toast-title">${escapeHtml(title)}</div>` : ""}
      <div class="toast-message">${escapeHtml(message)}</div>
    </div>
  `;
  container.appendChild(toast);
  setTimeout(() => toast.classList.add("show"), 10);
  setTimeout(() => {
    toast.classList.remove("show");
    setTimeout(() => toast.remove(), 350);
  }, 4000);
}

function showSaveLoading(title) {
  Swal.fire({
    title: title,
    html: 'Memproses...<div class="swal2-loader"></div>',
    allowOutsideClick: false,
    allowEscapeKey: false,
    showConfirmButton: false,
    didOpen: () => Swal.showLoading()
  });
}

function formatDate(value) {
  if (!value) return "-";
  const date = String(value).slice(0, 10);
  const parts = date.split("-");
  return parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0]}` : String(value);
}

function formatCurrency(value) {
  if (!value && value !== 0) return "-";
  return Number(value).toLocaleString("id-ID");
}

function getRecordValue(record, field) {
  return record && record.fields ? record.fields[field] : "";
}

function getRecordRowIndex(record, index) {
  return record && record.rowIndex ? record.rowIndex : index + 2;
}

function normalizeDateInput(value) {
  if (!value) return "";
  const text = String(value);
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) return text.slice(0, 10);
  if (/^\d{2}\/\d{2}\/\d{4}/.test(text)) {
    const parts = text.split("/");
    return `${parts[2]}-${parts[1]}-${parts[0]}`;
  }
  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) return "";
  const offset = parsed.getTimezoneOffset() * 60000;
  return new Date(parsed.getTime() - offset).toISOString().slice(0, 10);
}

async function loadData(forceRefresh = false) {
  if (forceRefresh) showToast("Memuat data PM Histories...", "info");
  try {
    const hasCache = await restoreLocalSnapshot();
    if (hasCache && !forceRefresh) {
      dataSourceLabel = "Cache browser";
      applyFilters();
      return;
    }
    const response = await callGasApi({ action: "getData", forceRefresh: Boolean(forceRefresh) });
    if (!Array.isArray(response.records)) throw new Error("Respons server tidak valid.");
    allRecords = response.records;
    dropdownLists = response.dropdowns || {};
    dataSourceLabel = "Server";
    saveLocalSnapshot();
    await loadFixedAssetCatalog(forceRefresh);
    applyFilters();
    if (!forceRefresh) showToast("Data PM Histories berhasil dimuat.", "success");
  } catch (error) {
    console.error("Load PMH error:", error);
    if (!restoreLocalSnapshot()) {
      showToast(`Gagal memuat data: ${error.message}`, "error");
    } else {
      showToast(`Cache ditampilkan, tetapi sinkronisasi gagal: ${error.message}`, "error", "Sinkronisasi Gagal");
    }
  }
}

async function restoreLocalSnapshot() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_SNAPSHOT);
    if (!raw) return false;
    const snapshot = JSON.parse(raw);
    if (!snapshot || !Array.isArray(snapshot.records) ||
        !snapshot.dropdowns || typeof snapshot.dropdowns !== "object") return false;
    allRecords = snapshot.records;
    dropdownLists = snapshot.dropdowns;
    dataSourceLabel = "Cache browser";
    return true;
  } catch (error) {
    console.warn("Cache PMH tidak dapat dibaca.", error);
    return false;
  }
}

function saveLocalSnapshot() {
  try {
    localStorage.setItem(STORAGE_KEY_SNAPSHOT, JSON.stringify({
      savedAt: Date.now(),
      records: allRecords,
      dropdowns: dropdownLists
    }));
  } catch (error) {
    console.warn("Cache PMH tidak dapat disimpan.", error);
  }
}

async function loadFixedAssetCatalog(forceRefresh = false) {
  const snapshot = await MTCFixedAssetCatalogCache.loadCatalog({
    forceRefresh,
    fallbackRecords: fixedAssetCatalog,
    fallbackUpdatedAt: legacyFixedAssetCatalogTimestamp
  });
  fixedAssetCatalog = snapshot.records || [];
  if (!snapshot.stale) return;
  showToast("Katalog Fixed Asset diperbarui.", "info");
}

function applyFilters() {
  const serviceType = document.getElementById("filterServiceType").value;
  const status = document.getElementById("filterStatus").value;
  const search = document.getElementById("filterSearch").value.trim().toLowerCase();

  filteredRecords = allRecords.filter(record => {
    const fields = record.fields || {};
    if (serviceType !== "ALL" && String(fields["Service Type"] || "") !== serviceType) return false;
    if (status !== "ALL" && String(fields["Status"] || "") !== status) return false;
    if (search) {
      const haystack = [
        fields["Equipment No"], fields["Equipment Name"], fields["Service Description"],
        fields["Service Type"], fields["Mechanic"], fields["Remarks"]
      ].join(" ").toLowerCase();
      if (!haystack.includes(search)) return false;
    }
    return true;
  });

  renderList();
  renderTable();
  updateKpi();
}

function updateKpi() {
  const total = filteredRecords.length;
  const open = filteredRecords.filter(r => String(r.fields?.Status || "").toLowerCase() === "open").length;
  const done = filteredRecords.filter(r => String(r.fields?.Status || "").toLowerCase() === "done").length;
  const totalCost = filteredRecords.reduce((sum, r) => sum + Number(r.fields?.Cost || 0), 0);
  const corrective = filteredRecords.filter(r => String(r.fields?.["Service Type"] || "").toLowerCase() === "corrective").length;

  document.getElementById("kpiTotal").textContent = total.toLocaleString("id-ID");
  document.getElementById("kpiOpen").textContent = open.toLocaleString("id-ID");
  document.getElementById("kpiDone").textContent = done.toLocaleString("id-ID");
  document.getElementById("kpiTotalCost").textContent = formatCurrency(totalCost);
  document.getElementById("kpiUrgent").textContent = corrective.toLocaleString("id-ID");
  document.getElementById("pmhListCount").textContent = total.toLocaleString("id-ID");
  document.getElementById("pmhSummaryMeta").textContent = `• ${total} records ${dataSourceLabel !== "Server" ? `(${dataSourceLabel})` : ""}`;
}

function populateFilterOptions() {
  fillSelectOptions("filterServiceType", dropdownLists["Service Type"] || FALLBACK_OPTIONS["Service Type"], "Semua Service Type");
  fillSelectOptions("filterStatus", dropdownLists["Status"] || FALLBACK_OPTIONS["Status"], "Semua Status");
}

function fillSelectOptions(selectId, options, placeholder) {
  const select = document.getElementById(selectId);
  if (!select) return;
  const currentValue = select.value;
  select.innerHTML = `<option value="ALL">${placeholder}</option>` + options.map(opt => `<option value="${escapeHtml(opt)}">${escapeHtml(opt)}</option>`).join("");
  if (options.includes(currentValue)) select.value = currentValue;
}

function renderList() {
  const container = document.getElementById("pmhListContainer");
  const limit = showAllRowsOverride ? filteredRecords.length : INITIAL_RENDER_ROW_LIMIT;
  const recordsToShow = filteredRecords.slice(0, limit);
  const hasMore = filteredRecords.length > limit;

  container.innerHTML = recordsToShow.map((record, index) => {
    const fields = record.fields || {};
    const date = formatDate(fields["Date"]);
    const equipment = `${fields["Equipment No"] || "-"} - ${fields["Equipment Name"] || "-"}`;
    const serviceType = fields["Service Type"] || "-";
    const status = fields["Status"] || "-";
    const statusClass = statusChecklistClass(status);
    const rowIndex = getRecordRowIndex(record, index);
    const isSelected = selectedRowIndex === String(rowIndex);

    return `
      <button type="button" class="mr-list-item ${isSelected ? "active" : ""}" data-row-index="${rowIndex}" onclick="selectRow('${rowIndex}')">
        <div class="mr-list-main">
          <div class="mr-list-code">${escapeHtml(fields["Link_Code"] || `Row ${rowIndex}`)}</div>
          <div class="mr-list-desc">${escapeHtml(fields["Service Description"] || "No description")}</div>
        </div>
        <div class="mr-list-meta">
          <span>${escapeHtml(date)}</span>
          <span>${escapeHtml(equipment)}</span>
          <span class="pill-badge ${statusClass}">${escapeHtml(status)}</span>
          <span>${escapeHtml(serviceType)}</span>
        </div>
      </button>
    `;
  }).join("") || `<div class="empty-box">Tidak ada data PM Histories.</div>`;

  document.getElementById("btnShowAllRows").style.display = hasMore ? "block" : "none";
}

function showAllRows() {
  showAllRowsOverride = true;
  renderList();
}

function selectRow(rowIndex) {
  selectedRowIndex = String(rowIndex);
  document.querySelectorAll("#pmhListContainer .mr-list-item").forEach(el => {
    el.classList.toggle("active", el.dataset.rowIndex === rowIndex);
  });
  if (currentView === "detail") renderDetail();
}

function renderTable() {
  const tbody = document.getElementById("pmhTableBody");
  const limit = showAllRowsOverride ? filteredRecords.length : INITIAL_RENDER_ROW_LIMIT;
  const recordsToShow = filteredRecords.slice(0, limit);

  tbody.innerHTML = recordsToShow.map((record, index) => {
    const fields = record.fields || {};
    const date = formatDate(fields["Date"]);
    const equipmentNo = fields["Equipment No"] || "-";
    const equipmentName = fields["Equipment Name"] || "-";
    const type = fields["Type"] || "-";
    const hm = fields["HM"] || "-";
    const serviceDesc = fields["Service Description"] || "-";
    const serviceType = fields["Service Type"] || "-";
    const mechanic = fields["Mechanic"] || "-";
    const cost = formatCurrency(fields["Cost"]);
    const status = fields["Status"] || "-";
    const statusClass = statusChecklistClass(status);
    const remarks = fields["Remarks"] || "-";
    const rowIndex = getRecordRowIndex(record, index);

    return `
      <tr class="${selectedRowIndex === String(rowIndex) ? "selected" : ""}" onclick="selectRow('${rowIndex}')">
        <td class="text-center">${index + 1}</td>
        <td>${escapeHtml(date)}</td>
        <td>${escapeHtml(equipmentNo)}</td>
        <td>${escapeHtml(equipmentName)}</td>
        <td>${escapeHtml(type)}</td>
        <td class="text-center">${escapeHtml(hm)}</td>
        <td class="wrap-cell">${escapeHtml(serviceDesc)}</td>
        <td>${escapeHtml(serviceType)}</td>
        <td>${escapeHtml(mechanic)}</td>
        <td class="text-end">${escapeHtml(cost)}</td>
        <td class="text-center"><span class="pill-badge ${statusClass}">${escapeHtml(status)}</span></td>
        <td class="wrap-cell">${escapeHtml(remarks)}</td>
      </tr>
    `;
  }).join("") || `<tr><td colspan="12" class="empty-box">Tidak ada data.</td></tr>`;
}

function statusChecklistClass(status) {
  const s = String(status || "").toLowerCase();
  if (s === "done") return "backlog-check-finish";
  if (s === "in progress") return "backlog-check-scheduled";
  return "backlog-check-open";
}

function switchView(view) {
  currentView = view;
  document.getElementById("viewAll").classList.toggle("active", view === "all");
  document.getElementById("viewDetail").classList.toggle("active", view === "detail");
  document.getElementById("tabBtnAll").classList.toggle("active", view === "all");
  document.getElementById("tabBtnDetail").classList.toggle("active", view === "detail");
  if (view === "detail") renderDetail();
}

function renderDetail() {
  const container = document.getElementById("pmhDetailBody");
  if (!selectedRowIndex) {
    container.innerHTML = `<div class="empty-box">Pilih PM History di panel kiri untuk melihat detail.</div>`;
    return;
  }
  const record = allRecords.find((item, index) => String(getRecordRowIndex(item, index)) === String(selectedRowIndex));
  if (!record) {
    container.innerHTML = `<div class="empty-box">PM History tidak ditemukan.</div>`;
    return;
  }

  const fields = record.fields || {};
  const equipment = fields["Equipment Name"] || "(Tanpa Equipment Name)";
  if (isInlineEditing) {
    container.innerHTML = renderInlineEdit(record);
    bindAssetPicker(document.getElementById("pmhInlineForm"));
    document.getElementById("activePmhInfo").textContent = `Edit PM History: ${equipment}`;
    return;
  }

  const compactFieldNames = new Set(["HM", "Service Type", "Status", "Cost"]);
  const detailCards = PMH_EDITABLE_FIELDS.map(field => {
    const raw = fields[field];
    const value = field === "Date" ? formatDate(raw) : field === "Cost" ? formatCurrency(raw) : String(raw ?? "");
    const isWide = ["Service Description", "Remarks"].includes(field);
    const isNarrative = ["Service Description", "Remarks"].includes(field);
    const displayValue = field === "Status"
      ? `${escapeHtml(value || "-")} <i class="bi bi-list-check backlog-status-check ${statusChecklistClass(value)}" aria-label="${escapeHtml(value || "Open")}"></i>`
      : escapeHtml(isNarrative ? value || "-" : value || "-");
    return {
      field,
      html: `
        <div class="backlog-detail-field${isWide ? " wide" : ""}">
          <div class="backlog-detail-label">${escapeHtml(field)}</div>
          <div class="backlog-detail-value${isNarrative ? " backlog-narrative-value" : ""}">${displayValue}</div>
        </div>
      `
    };
  });
  const compactCards = detailCards.filter(item => compactFieldNames.has(item.field)).map(item => item.html).join("");
  const fieldsHtml = detailCards.filter(item => !compactFieldNames.has(item.field)).map(item => item.html).join("");

  container.innerHTML = `
    <div class="doc-summary-box">
      <div>
        <div class="backlog-detail-heading">${escapeHtml(equipment)}</div>
        <div class="backlog-card-sub">${escapeHtml(fields["Equipment No"] || "-")} · ${escapeHtml(fields["Service Type"] || "-")}</div>
      </div>
      <div class="backlog-detail-actions no-print">
        <button type="button" class="btn btn-ghost btn-sm" onclick="startInlineEdit()"><i class="bi bi-pencil"></i> Edit</button>
        <button type="button" class="btn btn-ghost btn-sm backlog-delete" onclick="confirmDelete('${escapeJs(String(selectedRowIndex))}')"><i class="bi bi-trash3"></i> Hapus</button>
      </div>
    </div>
    <div class="backlog-detail-grid backlog-hm-summary-grid">${compactCards}</div>
    <div class="backlog-detail-grid">${fieldsHtml}</div>
  `;
  document.getElementById("activePmhInfo").textContent = `PM History: ${equipment}`;
}

function startInlineEdit() {
  isInlineEditing = true;
  switchView("detail");
}

function cancelInlineEdit() {
  isInlineEditing = false;
  renderDetail();
}

function renderInlineEdit(record) {
  const fields = record.fields || {};
  const formFields = PMH_EDITABLE_FIELDS.map(field => {
    const raw = fields[field];
    let value = field === "Date" ? (raw ? String(raw).slice(0, 10) : "") : field === "Cost" ? (raw || "") : String(raw ?? "");
    return renderPmhFormField(field, value, "backlog-inline");
  }).join("");

  return `
    <form id="pmhInlineForm" class="backlog-inline-form" onsubmit="submitInlineEdit(event)">
      <input type="hidden" name="rowIndex" value="${escapeHtml(String(selectedRowIndex))}" />
      <div class="doc-summary-box">
        <div>
          <div class="backlog-detail-heading">Mode Edit — ${escapeHtml(fields["Equipment Name"] || "PM History")}</div>
          <div class="backlog-card-sub">Ubah field langsung di tab Detail.</div>
        </div>
        <div class="backlog-detail-actions no-print">
          <button type="button" class="btn btn-ghost btn-sm" onclick="cancelInlineEdit()">Batal</button>
          <button type="submit" class="btn btn-primary btn-sm"><i class="bi bi-check2-circle"></i> Simpan Perubahan</button>
        </div>
      </div>
      <div class="backlog-inline-grid">${formFields}</div>
    </form>
  `;
}

function renderPmhFormField(field, value, prefix) {
  const id = `${prefix}_${field.replace(/[^a-z0-9]+/gi, "_")}`;
  const common = `id="${id}" name="${field}" data-field="${escapeHtml(field)}"`;

  if (field === "Date") {
    return `<div class="form-field"><label>${escapeHtml(field)} <span class="required">*</span></label><input ${common} type="date" value="${escapeHtml(value)}" required /></div>`;
  }
  if (field === "Equipment No") {
    return `<div class="form-field"><label>${escapeHtml(field)} <span class="required">*</span></label><input ${common} type="text" placeholder="Pilih dari Fixed Asset..." autocomplete="off" required /></div>`;
  }
  if (field === "Equipment Name") {
    return `<div class="form-field"><label>${escapeHtml(field)} <span class="required">*</span></label><input ${common} type="text" placeholder="Ketik atau pilih dari Fixed Asset..." autocomplete="off" required /></div>`;
  }
  if (field === "Type" || field === "Serial No") {
    return `<div class="form-field"><label>${escapeHtml(field)}</label><input ${common} type="text" value="${escapeHtml(value)}" readonly /></div>`;
  }
  if (field === "HM" || field === "Cost") {
    return `<div class="form-field"><label>${escapeHtml(field)} ${field === "HM" ? '<span class="required">*</span>' : ''}</label><input ${common} type="number" min="0" step="any" value="${escapeHtml(value)}" ${field === "HM" ? "required" : ""} /></div>`;
  }
  if (field === "Service Type" || field === "Status") {
    const options = dropdownLists[field] || FALLBACK_OPTIONS[field];
    return `<div class="form-field"><label>${escapeHtml(field)} <span class="required">*</span></label><select ${common} required>${options.map(opt => `<option value="${escapeHtml(opt)}" ${opt === value ? "selected" : ""}>${escapeHtml(opt)}</option>`).join("")}</select></div>`;
  }
  if (field === "Service Description" || field === "Remarks") {
    return `<div class="form-field wide"><label>${escapeHtml(field)}</label><textarea ${common} rows="3">${escapeHtml(value)}</textarea></div>`;
  }
  return `<div class="form-field"><label>${escapeHtml(field)}</label><input ${common} type="text" value="${escapeHtml(value)}" /></div>`;
}

function bindAssetPicker(form) {
  if (!form) return;
  const equipNoInput = form.querySelector("[name='Equipment No']");
  const equipNameInput = form.querySelector("[name='Equipment Name']");
  const typeInput = form.querySelector("[name='Type']");
  const serialInput = form.querySelector("[name='Serial No']");

  form._applyPmhAsset = function(asset) {
    equipNoInput.value = asset.equipmentNo;
    equipNameInput.value = asset.equipmentName;
    typeInput.value = asset.type || "";
    serialInput.value = asset.serialNo || "";
    hidePmhAssetPopup();
  };

  [equipNoInput, equipNameInput].forEach(input => {
    input.addEventListener("focus", () => showPmhAssetPopup(input));
    input.addEventListener("input", () => {
      if (input === equipNoInput) showPmhAssetPopup(input);
    });
  });
}

function showPmhAssetPopup(input) {
  const popup = document.getElementById("pmhAssetSuggestPopup");
  if (!popup) return;
  const query = input.value.trim().toLowerCase();
  const matches = fixedAssetCatalog.filter(a =>
    a.equipmentNo.toLowerCase().includes(query) ||
    a.equipmentName.toLowerCase().includes(query) ||
    a.type.toLowerCase().includes(query)
  ).slice(0, 20);
  popup._matches = matches;
  popup.innerHTML = matches.map((asset, index) => `
    <button type="button" class="backlog-asset-option" onmousedown="selectPmhAssetFromPopup(${index});return false">
      <strong>${escapeHtml(asset.equipmentNo)}</strong>
      <span>${escapeHtml(asset.equipmentName || "-")}</span>
      <small>${escapeHtml([asset.type, asset.serialNo].filter(Boolean).join(" • ") || "-")}</small>
    </button>
  `).join("");
  const rect = input.getBoundingClientRect();
  popup.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - 360))}px`;
  popup.style.top = `${Math.min(rect.bottom + 3, window.innerHeight - 260)}px`;
  popup.style.display = "block";
  activePmhAssetInput = input;
}

function selectPmhAssetFromPopup(index) {
  const popup = document.getElementById("pmhAssetSuggestPopup");
  const input = activePmhAssetInput;
  const asset = popup && popup._matches ? popup._matches[index] : null;
  const form = input && input.closest("form");
  if (!asset || !form || typeof form._applyPmhAsset !== "function") return;
  form._applyPmhAsset(asset);
  hidePmhAssetPopup();
}

function hidePmhAssetPopup() {
  const popup = document.getElementById("pmhAssetSuggestPopup");
  if (popup) popup.style.display = "none";
  activePmhAssetInput = null;
}

let activePmhAssetInput = null;

async function submitPmh(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const rowIndex = form.elements.namedItem("rowIndex").value;
  const fields = {};
  PMH_EDITABLE_FIELDS.forEach(field => {
    const input = form.elements.namedItem(field);
    fields[field] = input ? input.value.trim() : "";
  });

  const selectedAsset = fixedAssetCatalog.find(asset =>
    asset.equipmentNo === fields["Equipment No"] &&
    asset.equipmentName === fields["Equipment Name"] &&
    asset.type === fields["Type"]
  );
  if (!selectedAsset) {
    return showToast("Pilih Equipment dari daftar Fixed Asset sebelum menyimpan.", "error", "Fixed Asset Wajib Dipilih");
  }
  fields["Equipment No"] = selectedAsset.equipmentNo;
  fields["Equipment Name"] = selectedAsset.equipmentName;
  fields["Type"] = selectedAsset.type;
  fields["Serial No"] = selectedAsset.serialNo || "";

  for (const field of ["HM", "Cost"]) {
    if (fields[field] !== "" && (!Number.isFinite(Number(fields[field])) || Number(fields[field]) < 0)) {
      return showToast(`${field} harus berupa angka nol atau lebih.`, "error", "Nilai Tidak Valid");
    }
  }

  const dateVal = fields["Date"];
  if (!dateVal) return showToast("Date wajib diisi.", "error");

  showSaveLoading(rowIndex ? "Memperbarui PM History" : "Menyimpan PM History");
  try {
    const payload = { action: rowIndex ? "updateRecord" : "createRecord" };
    if (rowIndex) payload.rowIndex = Number(rowIndex);
    else payload.linkCode = "PMH-" + Math.random().toString(36).substr(2, 9);
    payload.record = { fields };
    const response = await callGasApi(payload);
    if (!Array.isArray(response.records)) throw new Error("Respons server tidak valid.");
    allRecords = response.records;
    dropdownLists = response.dropdowns || {};
    saveLocalSnapshot();
    selectedRowIndex = null;
    isInlineEditing = false;
    closePmhModal();
    applyFilters();
    Swal.close();
    showToast(rowIndex ? "PM History berhasil diperbarui." : "PM History berhasil ditambahkan.", "success");
  } catch (error) {
    Swal.fire({ icon: "error", title: rowIndex ? "Gagal Update" : "Gagal Tambah", text: error.message });
  }
}

async function submitInlineEdit(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const rowIndex = form.elements.namedItem("rowIndex").value;
  const fields = {};
  PMH_EDITABLE_FIELDS.forEach(field => {
    const input = form.elements.namedItem(field);
    fields[field] = input ? input.value.trim() : "";
  });

  if (!fields["Date"]) return showToast("Date wajib diisi.", "error");
  if (!fields["Equipment No"] || !fields["Equipment Name"]) {
    return showToast("Equipment No & Name wajib diisi.", "error");
  }
  for (const field of ["HM", "Cost"]) {
    if (fields[field] !== "" && (!Number.isFinite(Number(fields[field])) || Number(fields[field]) < 0)) {
      return showToast(`${field} harus berupa angka nol atau lebih.`, "error", "Nilai Tidak Valid");
    }
  }

  showSaveLoading("Memperbarui PM History");
  try {
    const response = await callGasApi({
      action: "updateRecord",
      rowIndex: Number(rowIndex),
      record: { fields }
    });
    if (!Array.isArray(response.records)) throw new Error("Respons server tidak valid.");
    allRecords = response.records;
    dropdownLists = response.dropdowns || {};
    saveLocalSnapshot();
    isInlineEditing = false;
    applyFilters();
    Swal.close();
    showToast("PM History berhasil diperbarui.", "success");
  } catch (error) {
    Swal.fire({ icon: "error", title: "Gagal Update", text: error.message });
  }
}

async function confirmDelete(rowIndex) {
  const record = allRecords.find((item, index) => String(getRecordRowIndex(item, index)) === String(rowIndex));
  if (!record) return;
  const fields = record.fields || {};

  Swal.fire({
    icon: "warning",
    title: "Hapus PM History?",
    html: `Yakin hapus <strong>${escapeHtml(fields["Link_Code"] || `Row ${rowIndex}`)}</strong>?<br>
      <small>${escapeHtml(fields["Equipment Name"] || "")} - ${escapeHtml(fields["Service Description"] || "")}</small>`,
    showCancelButton: true,
    confirmButtonText: "Ya, Hapus",
    cancelButtonText: "Batal",
    reverseButtons: true
  }).then(async result => {
    if (!result.isConfirmed) return;
    showSaveLoading("Menghapus PM History");
    try {
      const response = await callGasApi({ action: "deleteRecord", rowIndex });
      if (!Array.isArray(response.records)) throw new Error("Respons hapus tidak valid.");
      allRecords = response.records;
      saveLocalSnapshot();
      selectedRowIndex = null;
      Swal.close();
      applyFilters();
      switchView("all");
      showToast("PM History berhasil dihapus.", "success");
    } catch (error) {
      Swal.fire({ icon: "error", title: "Gagal Hapus", text: error.message });
    }
  });
}

function exportToExcel() {
  if (!filteredRecords.length) return showToast("Tidak ada data untuk diexport.", "info");
  if (!window.XLSX) return showToast("Library export Excel belum termuat.", "error");
  const data = [
    PMH_EDITABLE_FIELDS,
    ...filteredRecords.map(record => PMH_EDITABLE_FIELDS.map(field => {
      const val = record.fields?.[field];
      return field === "Date" ? formatDate(val) : field === "Cost" ? formatCurrency(val) : val ?? "";
    }))
  ];
  const workbook = XLSX.utils.book_new();
  const worksheet = XLSX.utils.aoa_to_sheet(data);
  XLSX.utils.book_append_sheet(workbook, worksheet, "PM Histories");
  XLSX.writeFile(workbook, `PM_Histories_${new Date().toISOString().slice(0, 10)}.xlsx`);
}

function openPmhModal() {
  const form = document.getElementById("pmhForm");
  form.reset();
  populateFilterOptions();
  form.elements.namedItem("rowIndex").value = "";
  form.elements.namedItem("Date").value = new Date().toISOString().slice(0, 10);
  form.elements.namedItem("Status").value = "Open";
  isInlineEditing = false;
  document.getElementById("pmhModal").classList.add("active");
}

function closePmhModal() {
  document.getElementById("pmhModal").classList.remove("active");
}

function openApiConfigModal() {
  if (resolveUserRole().toLowerCase() !== "developer") return;
  document.getElementById("gasApiUrlInput").value = localStorage.getItem(STORAGE_KEY_API) || "";
  document.getElementById("apiConfigModal").classList.add("active");
}

function closeApiConfigModal() {
  document.getElementById("apiConfigModal").classList.remove("active");
}

function saveApiConfig() {
  const value = document.getElementById("gasApiUrlInput").value.trim();
  if (!value.startsWith("https://script.google.com/")) {
    return showToast("URL harus diawali https://script.google.com/", "error");
  }
  localStorage.setItem(STORAGE_KEY_API, value);
  closeApiConfigModal();
  loadData(true);
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&")
    .replace(/"/g, """)
    .replace(/</g, "<")
    .replace(/>/g, ">")
    .replace(/'/g, "'");
}

function escapeJs(value) {
  return String(value).replace(/\\/g, "\\\\").replace(/'/g, "\\'").replace(/[\r\n]/g, " ");
}

function renderDashboard() {
  populateFilterOptions();
  applyFilters();
}

document.addEventListener("DOMContentLoaded", () => {
  applyDeveloperAccess();
  renderDashboard();
  setTimeout(() => loadData(false), 100);
  document.addEventListener("click", e => {
    if (!e.target.closest("#pmhAssetSuggestPopup") && !e.target.closest("[name='Equipment No'], [name='Equipment Name']")) {
      hidePmhAssetPopup();
    }
  });
});