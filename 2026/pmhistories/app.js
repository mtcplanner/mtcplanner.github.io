const DEFAULT_GAS_URL = "https://script.google.com/macros/s/AKfycbyoXmRIQP36JsbaDkQbdnVhNO_WPKrfuyjXbYryyt1bLJNltCA0pdLkJ4Pe6MRP0B8rEQ/exec";
const STORAGE_KEY_API = "MTC_PMH_GAS_URL";
const STORAGE_KEY_SNAPSHOT = "MTC_PMH_INPUT_DATA_SNAPSHOT_V3";
let PMH_SHEETS = []; // Diisi dari backend (Data sheet column "Nama Sheet untuk module pmhistories")

const PMH_MAIN_FIELDS = [
  { key: "equipmentName", label: "Equipment Name", type: "asset-name", editable: true, assetBound: true },
  { key: "equipmentNo", label: "Equipment No", type: "asset-number", editable: true, assetBound: true },
  { key: "type", label: "Type", type: "text", editable: false, assetBound: true },
  { key: "description", label: "Description", type: "text", editable: true },
  { key: "location", label: "Lokasi", type: "select", editable: true, optionKey: "locations" },
  { key: "interval", label: "Interval", type: "select", editable: true, optionKey: "intervals" },
  { key: "manufacturer", label: "Manufacture", type: "text", editable: false, assetBound: true },
  { key: "planDate", label: "Date", type: "date", editable: true, group: "Planning" },
  { key: "planHours", label: "Number", type: "number", editable: true, group: "Planning" },
  { key: "actualDate", label: "Date", type: "date", editable: true, group: "Actual" },
  { key: "actualHours", label: "Number", type: "number", editable: true, group: "Actual" },
  { key: "startExecution", label: "Start Execution", type: "datetime-local", editable: true, group: "Execution" },
  { key: "finishExecution", label: "Finish Execution", type: "datetime-local", editable: true, group: "Execution" },
  { key: "downtimeHours", label: "Downtime Hours", type: "number", editable: false },
  { key: "status", label: "Status", type: "status", editable: false }
];

const MASTER_EQUIPMENT_ASSET_FIELDS = {
  1: "equipmentName",
  2: "equipmentNo",
  3: "serialNo",
  4: "type",
  5: "manufacturer"
};

const PMH_DETAIL_FIELDS = {
  base: [
    { key: "accuracy", label: "Accuracy", type: "number", editable: false, suffix: "%" },
    { key: "variantRh", label: "Variant RH", type: "number", editable: false }
  ],
  overdue: [
    { key: "overdueStatus", label: "Overdue Status", type: "text", editable: false },
    { key: "contract", label: "Contract (C)", type: "number", editable: true },
    { key: "parts", label: "Parts (Pr)", type: "number", editable: true },
    { key: "permit", label: "Permit (P)", type: "number", editable: true },
    { key: "operation", label: "Operation (Op)", type: "number", editable: true },
    { key: "manPower", label: "Man Power (M)", type: "number", editable: true }
  ],
  premature: [
    { key: "prematureStatus", label: "Premature Status", type: "text", editable: false },
    { key: "prematureOperation", label: "Operation (Op)", type: "number", editable: true },
    { key: "prematureManPower", label: "Man Power (M)", type: "number", editable: true },
    { key: "prematureParts", label: "Parts (P)", type: "number", editable: true }
  ],
  progress: [
    { key: "progressActivity", label: "Progress Activity Remarks", type: "select", editable: true, optionKey: "progressActivities" }
  ]
};

let allRecords = [];
let filteredRecords = [];
let draftRecord = null;
let dataSourceLabel = "Server";
let selectedRowIndex = null;
let currentView = "all";
let currentSheet = "";
let sheetReadOnly = false;
let apiReady = false;
let pmhLoadRequestId = 0;
let dropdownOptions = { locations: [], intervals: [], progressActivities: [] };
let fixedAssetRecords = [];
let assetCatalogPromise = null;
let pmhLoadError = "";
let masterEquipmentHeaders = [];
let masterEquipmentRows = [];
let masterEquipmentColumnTypes = [];
let masterEquipmentEdits = Object.create(null);
let masterEquipmentPage = 0;
let masterEquipmentSearch = "";
let masterEquipmentSheet = "";
let masterEquipmentLoadRequestId = 0;
let masterEquipmentDraftCounter = 0;
const MASTER_EQUIPMENT_PAGE_SIZE = 20;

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
  } catch (error) {
    throw new Error("Gagal terhubung ke GAS PM Histories. Periksa deployment Web App dan akses Anyone.");
  }

  const text = await response.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch (error) {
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
    title,
    html: 'Memproses...<div class="swal2-loader"></div>',
    allowOutsideClick: false,
    allowEscapeKey: false,
    showConfirmButton: false,
    didOpen: () => Swal.showLoading()
  });
}

function escapeHtml(value) {
  return String(value == null ? "" : value)
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/'/g, "&#39;");
}

function normalizeStatus(value) {
  return String(value || "").toLowerCase().replace(/[\s_-]+/g, "");
}

function getVisibleRecords() {
  return filteredRecords;
}

function currentSheetIsReadOnly() {
  return !apiReady || sheetReadOnly || !currentSheet;
}

// Fungsi cek apakah sheet adalah rig sheet (untuk Calculate Schedule)
function isRigSheet(sheetName) {
  if (!sheetName) return false;
  // Cek apakah sheet ada di Master_Equipment (via data yang sudah load)
  // Atau pakai pattern umum: bukan "Data", bukan "Master_Equipment"
  const excluded = ["Data", "Master_Equipment", "Data_Entry", "Entry", "Template"];
  return !excluded.some(ex => sheetName.toLowerCase() === ex.toLowerCase());
}

function validatePmhResponse(response, sheetName) {
  const expectedKeys = getExpectedFieldKeys();
  const columnKeys = Array.isArray(response.columns) ? response.columns.map(field => field.key) : [];
  const sheets = Array.isArray(response.sheets)
    ? response.sheets.filter(name => typeof name === "string" && name.trim())
    : [];
  const validSheet = sheetName
    ? response.sheet === sheetName && sheets.includes(response.sheet)
    : response.sheet === (sheets[0] || "");
  const options = response.options || {};
  const validOptions = ["locations", "intervals", "progressActivities"].every(key =>
    Array.isArray(options[key])
  );
  const validRecords = Array.isArray(response.records) && response.records.every(record =>
    record && record.fields && hasExpectedFields(record.fields, expectedKeys)
  );
  if (!validSheet || !expectedKeys.every(key => columnKeys.includes(key)) ||
      !validOptions || !validRecords) {
    throw new Error("Skema GAS PM Histories belum sesuai. Deploy versi terbaru GAS/pmhistories.gs lalu muat ulang.");
  }
}

function getExpectedFieldKeys() {
  const expectedKeys = [
    ...PMH_MAIN_FIELDS.map(field => field.key),
    ...PMH_DETAIL_FIELDS.base,
    ...PMH_DETAIL_FIELDS.overdue,
    ...PMH_DETAIL_FIELDS.premature,
    ...PMH_DETAIL_FIELDS.progress
  ].map(field => typeof field === "string" ? field : field.key);
  return expectedKeys;
}

function hasExpectedFields(fields, expectedKeys) {
  return expectedKeys.every(key => Object.prototype.hasOwnProperty.call(fields, key));
}

function loadAssetCatalog() {
  if (assetCatalogPromise) return assetCatalogPromise;
  const catalogCache = window.MTCFixedAssetCatalogCache;
  if (!catalogCache) {
    return Promise.reject(new Error("Katalog Fixed Asset belum tersedia."));
  }
  const cachedSnapshotPromise = typeof catalogCache.getSnapshot === "function"
    ? catalogCache.getSnapshot().catch(error => {
      console.warn("Cache bersama Fixed Asset tidak dapat dibaca.", error);
      return null;
    })
    : Promise.resolve(null);
  assetCatalogPromise = cachedSnapshotPromise
    .then(cachedSnapshot => {
      const hasCachedRecords = cachedSnapshot && Array.isArray(cachedSnapshot.records);
      if (hasCachedRecords) {
        fixedAssetRecords = cachedSnapshot.records;
        renderGrid();
      }

      const refreshPromise = catalogCache.loadCatalog().then(snapshot => {
        fixedAssetRecords = Array.isArray(snapshot.records) ? snapshot.records : [];
        if (snapshot.error) {
          showToast(`Katalog aset lokal ditampilkan; sinkronisasi gagal: ${snapshot.error}`, "error");
        }
        renderGrid();
        return fixedAssetRecords;
      }).catch(error => {
        if (!hasCachedRecords) throw error;
        console.warn("Sinkronisasi katalog Fixed Asset gagal; memakai cache lokal.", error);
        showToast(`Katalog aset lokal tetap digunakan: ${error.message}`, "error");
        return fixedAssetRecords;
      });

      return hasCachedRecords ? fixedAssetRecords : refreshPromise;
    })
    .catch(error => {
      assetCatalogPromise = null;
      fixedAssetRecords = [];
      showToast(`Gagal memuat katalog Fixed Asset: ${error.message}`, "error");
      renderGrid();
      throw error;
    });
  return assetCatalogPromise;
}

function sheetSnapshotKey(sheetName) {
  return `${STORAGE_KEY_SNAPSHOT}:${sheetName}`;
}

function applyFilters() {
  populateFilterOptions();
  const activity = document.getElementById("filterActivity").value;
  const status = document.getElementById("filterStatus").value;
  const search = document.getElementById("filterSearch").value.trim().toLowerCase();

  filteredRecords = allRecords.filter(record => {
    const fields = record.fields || {};
    if (activity !== "ALL" && String(fields.description || "") !== activity) return false;
    if (status !== "ALL" && String(fields.status || "") !== status) return false;
    if (search) {
      const searchable = [
        fields.equipmentName, fields.equipmentNo, fields.type,
        fields.description, fields.location, fields.interval
      ].join(" ").toLowerCase();
      if (!searchable.includes(search)) return false;
    }
    return true;
  });

  renderList();
  renderGrid();
  updateKpi();
}

function populateFilterOptions() {
  const activitySelect = document.getElementById("filterActivity");
  const statusSelect = document.getElementById("filterStatus");
  const activityValue = activitySelect.value;
  const statusValue = statusSelect.value;
  const activities = Array.from(new Set(allRecords.map(record =>
    String(record.fields && record.fields.description || "").trim()
  ).filter(Boolean))).sort((a, b) => a.localeCompare(b, "id"));
  const statuses = Array.from(new Set(allRecords.map(record =>
    String(record.fields && record.fields.status || "").trim()
  ).filter(Boolean))).sort((a, b) => a.localeCompare(b, "id"));
  activitySelect.innerHTML = `<option value="ALL">Semua Description</option>${activities.map(value =>
    `<option value="${escapeHtml(value)}">${escapeHtml(value)}</option>`
  ).join("")}`;
  statusSelect.innerHTML = `<option value="ALL">Semua Status</option>${statuses.map(value =>
    `<option value="${escapeHtml(value)}">${escapeHtml(value)}</option>`
  ).join("")}`;
  activitySelect.value = activities.includes(activityValue) ? activityValue : "ALL";
  statusSelect.value = statuses.includes(statusValue) ? statusValue : "ALL";
}

function updateKpi() {
  const records = filteredRecords;
  const statusCount = status => records.filter(record =>
    normalizeStatus(record.fields && record.fields.status) === normalizeStatus(status)
  ).length;
  const totalDowntime = records.reduce((sum, record) =>
    sum + (Number(record.fields && record.fields.downtimeHours) || 0), 0
  );
  document.getElementById("kpiTotal").textContent = records.length.toLocaleString("id-ID");
  document.getElementById("kpiOpen").textContent = statusCount("Accurate").toLocaleString("id-ID");
  document.getElementById("kpiDone").textContent = statusCount("Over due").toLocaleString("id-ID");
  document.getElementById("kpiTotalCost").textContent = totalDowntime.toLocaleString("id-ID");
  document.getElementById("kpiUrgent").textContent = statusCount("Premature").toLocaleString("id-ID");
}

function renderList() {
  const container = document.getElementById("pmhListContainer");
  container.innerHTML = filteredRecords.map(record => {
    const fields = record.fields || {};
    const rowIndex = Number(record.rowIndex);
    const selected = String(selectedRowIndex) === String(rowIndex) ? " active" : "";
    return `<button type="button" class="mr-list-item${selected}" data-row-index="${rowIndex}" onclick="selectRow(${rowIndex})">
      <div class="mr-list-main">
        <span class="mr-list-code">${escapeHtml(fields.equipmentName || fields.equipmentNo || `Row ${rowIndex}`)}</span>
        <span class="pill-badge ${statusBadgeClass(fields.status)}">${escapeHtml(fields.status || "-")}</span>
      </div>
      <div class="mr-list-desc">${escapeHtml(fields.description || fields.type || "No description")}</div>
      <div class="mr-list-meta"><span>${escapeHtml(fields.equipmentNo || "-")}</span><span>${escapeHtml(fields.location || "-")}</span></div>
    </button>`;
  }).join("") || `<div class="empty-box">Tidak ada data PM Histories.</div>`;
  document.getElementById("pmhListCount").textContent = filteredRecords.length.toLocaleString("id-ID");
}

function statusBadgeClass(value) {
  const status = normalizeStatus(value);
  if (status === "accurate") return "pill-done";
  if (status === "overdue") return "pill-urgent";
  if (status === "premature") return "pill-pending";
  return "pill-info";
}

function renderSheetTabs(sheets) {
  PMH_SHEETS = Array.isArray(sheets)
    ? [...new Set(sheets.filter(name => typeof name === "string" && name.trim()))]
    : [];
  if (!PMH_SHEETS.includes(currentSheet)) currentSheet = PMH_SHEETS[0] || "";
  document.getElementById("pmhSheetTabs").innerHTML = PMH_SHEETS.map(name =>
    `<button type="button" class="pmh-sheet-tab${name === currentSheet ? " active" : ""}" role="tab"
      aria-selected="${name === currentSheet}" onclick="switchSheet(${escapeHtml(JSON.stringify(name))})">${escapeHtml(name)}</button>`
  ).join("");
}

function updateSheetControls() {
  const readOnly = currentSheetIsReadOnly();
  const rigSheet = isRigSheet(currentSheet);
  const isDev = resolveUserRole().toLowerCase() === "developer";
  document.getElementById("btnAddPmh").hidden = !apiReady || !currentSheet || readOnly;
  document.getElementById("btnCalcSchedule").hidden = !apiReady || !currentSheet || readOnly || !rigSheet;
  document.getElementById("btnDeleteSchedule").hidden = !apiReady || !currentSheet || readOnly || !rigSheet || !isDev;
}

async function switchSheet(sheetName) {
  if (!PMH_SHEETS.includes(sheetName) || sheetName === currentSheet) return;
  if (draftRecord) {
    showToast("Simpan atau batalkan baris baru sebelum berpindah tab.", "info");
    return;
  }
  currentSheet = sheetName;
  selectedRowIndex = null;
  apiReady = false;
  sheetReadOnly = false;
  renderSheetTabs(PMH_SHEETS);
  updateSheetControls();
  await loadData(false);
  if (currentSheet !== sheetName) return;
  if (filteredRecords.length) selectRow(Number(filteredRecords[0].rowIndex));
}

function selectRow(rowIndex) {
  selectedRowIndex = Number(rowIndex);
  document.querySelectorAll(".mr-list-item").forEach(item => {
    item.classList.toggle("active", Number(item.dataset.rowIndex) === selectedRowIndex);
  });
  document.querySelectorAll("#pmhTableBody tr[data-record-row]").forEach(row => {
    row.classList.toggle("selected", Number(row.dataset.recordRow) === selectedRowIndex);
  });
  if (currentView === "detail") renderDetail();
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
  const record = allRecords.find(item => Number(item.rowIndex) === Number(selectedRowIndex));
  if (!record) {
    container.innerHTML = `<div class="empty-box">Pilih PM History di panel kiri untuk melihat detail.</div>`;
    return;
  }

  const fields = record.fields || {};
  const equipment = fields.equipmentName || fields.equipmentNo || "PM History";
  const status = normalizeStatus(fields.status);
  const mainDetails = PMH_MAIN_FIELDS.map(field => ({
    ...field,
    label: field.group && field.group !== "Execution" ? `${field.group} ${field.label}` : field.label,
    type: field.type === "asset-name" || field.type === "asset-number" ? "text" : field.type,
    editable: field.assetBound ? false : field.editable
  }));
  const details = [...mainDetails, ...PMH_DETAIL_FIELDS.base];
  if (status === "overdue") details.push(...PMH_DETAIL_FIELDS.overdue);
  if (status === "premature") details.push(...PMH_DETAIL_FIELDS.premature);
  details.push(...PMH_DETAIL_FIELDS.progress);

  // Edit/Save buttons untuk inline editing di detail
  const isEditing = detailEditMode === record.rowIndex;
  const editBtnHtml = !currentSheetIsReadOnly()
    ? isEditing
      ? `<button type="button" class="btn btn-primary btn-sm" onclick="saveDetailEdit(${record.rowIndex})">
           <i class="bi bi-check2-circle"></i> Simpan Perubahan
         </button>
         <button type="button" class="btn btn-ghost btn-sm" onclick="cancelDetailEdit()">
           <i class="bi bi-x-circle"></i> Batal
         </button>`
      : `<button type="button" class="btn btn-ghost btn-sm" onclick="startDetailEdit(${record.rowIndex})">
           <i class="bi bi-pencil"></i> Edit
         </button>`
    : "";

  const content = details.map(field => renderDetailField(record, field, isEditing)).join("");
  container.innerHTML = `
    <div class="doc-summary-box">
      <div>
        <div class="backlog-detail-heading">${escapeHtml(equipment)}</div>
        <div class="backlog-card-sub">${escapeHtml(fields.equipmentNo || "-")} · ${escapeHtml(fields.description || "-")}</div>
      </div>
      <div class="backlog-detail-actions no-print">
        ${editBtnHtml}
        ${currentSheetIsReadOnly() ? "" : `<button type="button" class="btn btn-ghost btn-sm backlog-delete" onclick="deleteRecord(${Number(record.rowIndex)})">
          <i class="bi bi-trash3"></i> Hapus
        </button>`}
      </div>
    </div>
    <div class="backlog-detail-grid pmh-detail-grid">${content}</div>`;
}

let detailEditMode = null;

function startDetailEdit(rowIndex) {
  detailEditMode = rowIndex;
  renderDetail();
}

function cancelDetailEdit() {
  detailEditMode = null;
  renderDetail();
}

async function saveDetailEdit(rowIndex) {
  if (currentSheetIsReadOnly()) return showToast("Sheet ini read-only.", "error");

  const record = allRecords.find(item => Number(item.rowIndex) === Number(rowIndex));
  if (!record) return;

  const fields = {};
  const editableFields = [...PMH_MAIN_FIELDS, ...PMH_DETAIL_FIELDS.base, ...PMH_DETAIL_FIELDS.overdue, ...PMH_DETAIL_FIELDS.premature, ...PMH_DETAIL_FIELDS.progress]
    .filter(f => f.editable && !f.assetBound);

  editableFields.forEach(field => {
    const input = document.getElementById(`detail-${rowIndex}-${field.key}`);
    if (!input) return;
    const value = input.value.trim();
    const previousValue = String(record.fields[field.key] == null ? "" : record.fields[field.key]).trim();
    if (value !== previousValue) fields[field.key] = value;
  });

  if (Object.keys(fields).length === 0) {
    detailEditMode = null;
    renderDetail();
    showToast("Tidak ada perubahan untuk disimpan.", "info");
    return;
  }

  showSaveLoading("Menyimpan perubahan");
  try {
    const response = await callGasApi({
      action: "updateFields",
      sheet: currentSheet,
      rowIndex: Number(rowIndex),
      fields
    });
    validatePmhResponse(response, currentSheet);
    if (!Array.isArray(response.records)) throw new Error("Respons server tidak valid.");
    allRecords = response.records;
    dropdownOptions = response.options || dropdownOptions;
dataSourceLabel = "Server";
    saveLocalSnapshot(currentSheet);
    saveToSharedCache();
    Swal.close();
    detailEditMode = null;
    applyFilters();
    renderDetail();
    showToast("Perubahan berhasil disimpan.", "success");
  } catch (error) {
    Swal.close();
    Swal.fire({ icon: "error", title: "Gagal Simpan", text: error.message });
  }
}

function renderDetailField(record, field, isEditing) {
  const fields = record.fields || {};
  const value = fields[field.key] == null ? "" : fields[field.key];
  const label = escapeHtml(field.label);
  // Read-only jika: tidak editable, sheet read-only, atau tidak dalam mode edit
  const readOnly = !field.editable || currentSheetIsReadOnly() || !isEditing || field.assetBound;

  if (readOnly) {
    const display = value === "" ? "-" : `${escapeHtml(value)}${field.suffix || ""}`;
    return `<div class="backlog-detail-field">
      <div class="backlog-detail-label">${label}</div>
      <div class="backlog-detail-value">${display}</div>
    </div>`;
  }

  const control = field.type === "select"
    ? renderDropdown(field, value, `data-row-index="${record.rowIndex}"`, `detail-${record.rowIndex}-${field.key}`)
    : `<input id="detail-${record.rowIndex}-${field.key}" class="pmh-cell-input" type="${field.type}" step="${field.type === "number" ? "any" : ""}"
        data-row-index="${record.rowIndex}" data-field="${field.key}" value="${escapeHtml(value)}"
        aria-label="${label}" />`;
  return `<div class="backlog-detail-field">
    <label class="backlog-detail-label" for="detail-${record.rowIndex}-${field.key}">${label}</label>
    ${control}
  </div>`;
}

function renderHeaders() {
  const head = document.getElementById("pmhTableHead");
  const firstFields = PMH_MAIN_FIELDS.slice(0, 7);
  const spanHeaders = firstFields.map(field =>
    `<th rowspan="2" class="pmh-col-${field.key}">${escapeHtml(field.label)}</th>`
  ).join("");
  head.innerHTML = `
    <tr>
      <th rowspan="2" class="pmh-row-number-head">#</th>
      ${spanHeaders}
      <th colspan="2">Planning</th>
      <th colspan="2">Actual</th>
      <th colspan="2">Execution</th>
      <th rowspan="2" class="pmh-col-downtimeHours">Downtime Hours</th>
      <th rowspan="2" class="pmh-col-status">Status</th>
      <th rowspan="2" class="pmh-actions-head">Action</th>
    </tr>
    <tr>
      ${PMH_MAIN_FIELDS.slice(7, 13).map(field =>
        `<th class="pmh-col-${field.key}">${escapeHtml(field.label)}</th>`
      ).join("")}
    </tr>`;
}

function renderGrid() {
  const body = document.getElementById("pmhTableBody");
  const rows = getVisibleRecords().map(record => renderRecordRow(record)).join("");
  const draftRow = draftRecord ? renderDraftRow() : "";
  body.innerHTML = rows + draftRow || (!draftRow
    ? `<tr><td class="pmh-grid-empty" colspan="17">${escapeHtml(pmhLoadError || "Tidak ada data PM Histories.")}</td></tr>`
    : "");
  updateSummary();
}

function renderRecordRow(record) {
  const fields = record.fields || {};
  const cells = PMH_MAIN_FIELDS.map(field => renderMainCell(field, fields, record.rowIndex, false)).join("");
  const readOnly = currentSheetIsReadOnly();
  const action = readOnly ? "" : `<button type="button" class="pmh-delete-btn" title="Hapus baris" aria-label="Hapus baris"
      onclick="deleteRecord(${record.rowIndex})"><i class="bi bi-trash3"></i></button>`;
  return `<tr class="${Number(selectedRowIndex) === Number(record.rowIndex) ? "selected" : ""}"
      data-record-row="${record.rowIndex}" onclick="selectRow(${Number(record.rowIndex)})">
    <td class="pmh-row-number">${record.rowIndex}</td>${cells}<td class="pmh-row-actions">${action}</td></tr>`;
}

function renderDraftRow() {
  const cells = PMH_MAIN_FIELDS.map(field => renderMainCell(field, draftRecord.fields, "", true)).join("");
  return `<tr class="pmh-draft-row"><td class="pmh-row-number">*</td>${cells}
    <td class="pmh-row-actions pmh-draft-actions">
      <button type="button" class="pmh-save-btn" onclick="saveDraftRow()" title="Simpan baris"><i class="bi bi-check2"></i></button>
      <button type="button" class="pmh-cancel-btn" onclick="cancelDraftRow()" title="Batalkan"><i class="bi bi-x-lg"></i></button>
    </td></tr>`;
}

function renderMainCell(field, fields, rowIndex, isDraft) {
  const value = fields[field.key] == null ? "" : fields[field.key];
  if (field.type === "status") {
    const status = String(value).trim();
    return `<td class="pmh-readonly pmh-col-status">${status
      ? `<span class="pill-badge ${statusBadgeClass(status)}">${escapeHtml(status)}</span>`
      : "-"}</td>`;
  }
  const readOnly = currentSheetIsReadOnly() || !field.editable;
  if (field.type === "asset-name" || field.type === "asset-number") {
    if (currentSheetIsReadOnly()) {
      return `<td class="pmh-readonly pmh-col-${field.key}">${escapeHtml(value)}</td>`;
    }
    return `<td class="pmh-col-${field.key}">${renderAssetSelector(field, fields, rowIndex, isDraft)}</td>`;
  }
  if (field.type === "select") {
    if (readOnly) return `<td class="pmh-readonly pmh-col-${field.key}">${escapeHtml(value)}</td>`;
    return `<td class="pmh-col-${field.key}">${renderDropdown(field, value,
      isDraft ? `data-draft-field="${field.key}"` : `data-row-index="${rowIndex}"`)}</td>`;
  }
  if (readOnly) {
    return `<td class="pmh-readonly pmh-col-${field.key}">${escapeHtml(value)}</td>`;
  }
  const dataAttributes = isDraft
    ? `data-draft-field="${field.key}"`
    : `data-row-index="${rowIndex}" data-field="${field.key}"`;
  return `<td class="pmh-col-${field.key}"><input class="pmh-cell-input" type="${field.type}"
      step="${field.type === "number" ? "any" : ""}" ${dataAttributes}
      value="${escapeHtml(value)}" aria-label="${escapeHtml(field.label)}" /></td>`;
}

function renderAssetSelector(field, fields, rowIndex, isDraft) {
  const currentNo = String(fields.equipmentNo || "");
  const currentValue = String(fields[field.key] || "");
  const hasCurrentAsset = fixedAssetRecords.some(asset => String(asset.equipmentNo || "") === currentNo);
  const legacyLabel = field.key === "equipmentNo"
    ? currentNo
    : `${currentValue || currentNo} (tidak ada di katalog)`;
  const legacyOption = currentNo && !hasCurrentAsset
    ? `<option value="${escapeHtml(currentNo)}" selected>${escapeHtml(legacyLabel)}</option>`
    : "";
  const selectedNo = currentNo;
  const options = fixedAssetRecords.map(asset => {
    const equipmentNo = String(asset.equipmentNo || "");
    const label = field.key === "equipmentName"
      ? String(asset.equipmentName || equipmentNo)
      : equipmentNo;
    return `<option value="${escapeHtml(equipmentNo)}"${equipmentNo === selectedNo ? " selected" : ""}>${escapeHtml(label)}</option>`;
  }).join("");
  const placeholder = `<option value="">${fixedAssetRecords.length ? "-- Pilih aset --" : "Katalog aset tidak tersedia"}</option>`;
  const dataAttributes = isDraft
    ? `data-draft-field="${field.key}"`
    : `data-row-index="${rowIndex}" data-field="${field.key}"`;
  return `<select class="pmh-cell-input pmh-asset-input" data-asset-selector="${field.key}" ${dataAttributes}
      aria-label="${escapeHtml(field.label)}" ${fixedAssetRecords.length ? "" : "disabled"}>
    ${placeholder}${legacyOption}${options}
  </select>`;
}

function renderDropdown(field, value, dataAttributes, id) {
  const options = dropdownOptions[field.optionKey] || [];
  const current = String(value == null ? "" : value);
  const values = options.slice();
  if (current && !values.includes(current)) values.push(current);
  const choices = values.map(option =>
    `<option value="${escapeHtml(option)}"${option === current ? " selected" : ""}>${escapeHtml(option)}</option>`
  ).join("");
  return `<select class="pmh-cell-input pmh-option-input" ${id ? `id="${escapeHtml(id)}"` : ""}
      data-field="${field.key}" ${dataAttributes}
      aria-label="${escapeHtml(field.label)}">
    <option value="">-- Pilih --</option>${choices}
  </select>`;
}

function updateSummary() {
  const count = allRecords.length;
  document.getElementById("pmhSummaryMeta").textContent =
    `• ${count.toLocaleString("id-ID")} records${dataSourceLabel !== "Server" ? ` (${dataSourceLabel})` : ""}`;
}

function addDraftRow() {
  if (!currentSheet || currentSheetIsReadOnly()) {
    showToast("Penambahan baris hanya tersedia pada sheet yang terdaftar dan dapat diedit.", "info");
    return;
  }
  if (draftRecord) {
    showToast("Simpan atau batalkan baris baru yang sedang diedit terlebih dahulu.", "info");
    return;
  }
  if (currentView !== "all") switchView("all");
  const fields = {};
  PMH_MAIN_FIELDS.forEach(field => { fields[field.key] = ""; });
  draftRecord = { fields };
  renderGrid();
  const scroll = document.querySelector(".pmh-grid-scroll");
  if (scroll) scroll.scrollTop = scroll.scrollHeight;
  const firstInput = document.querySelector("[data-draft-field='equipmentName']");
  if (firstInput) firstInput.focus();
}

function cancelDraftRow() {
  draftRecord = null;
  renderGrid();
}

async function saveDraftRow() {
  if (!draftRecord || currentSheetIsReadOnly()) return;
  if (!draftRecord.fields.equipmentName || !draftRecord.fields.equipmentNo) {
    showToast("Pilih Equipment Name dan Equipment No dari Fixed Asset.", "error", "Data Belum Lengkap");
    return;
  }
  const fields = {};
  PMH_MAIN_FIELDS.filter(field => field.editable || field.assetBound).forEach(field => {
    fields[field.key] = draftRecord.fields[field.key] == null ? "" : draftRecord.fields[field.key];
  });

  showSaveLoading("Menambahkan PM History");
  try {
    const response = await callGasApi({
      action: "createRecord",
      sheet: currentSheet,
      record: { fields }
    });
    validatePmhResponse(response, currentSheet);
    if (!Array.isArray(response.records)) throw new Error("Respons server tidak valid.");
    currentSheet = response.sheet || "";
    allRecords = response.records;
    sheetReadOnly = Boolean(response.readOnly);
    dropdownOptions = response.options || dropdownOptions;
    draftRecord = null;
    selectedRowIndex = null;
    dataSourceLabel = "Server";
    saveLocalSnapshot(currentSheet);
    Swal.close();
    applyFilters();
    showToast("Baris PM History berhasil ditambahkan.", "success");
  } catch (error) {
    Swal.fire({ icon: "error", title: "Gagal Tambah", text: error.message });
  }
}

function handleGridChange(event) {
  const input = event.target;
  if (!input.matches(".pmh-cell-input")) return;
  if (input.dataset.assetSelector) {
    handleAssetSelection(input);
  } else if (input.tagName === "SELECT") {
    input.blur();
  }
}

async function handleAssetSelection(input) {
  if (currentSheetIsReadOnly()) return;
  const asset = fixedAssetRecords.find(item => String(item.equipmentNo || "") === input.value);
  if (!asset) return;
  const assetFields = {
    equipmentName: String(asset.equipmentName || ""),
    equipmentNo: String(asset.equipmentNo || ""),
    type: String(asset.type || ""),
    manufacturer: String(asset.manufacturer || "")
  };
  const draftField = input.dataset.draftField;
  if (draftField && draftRecord) {
    Object.assign(draftRecord.fields, assetFields);
    renderGrid();
    return;
  }

  const rowIndex = Number(input.dataset.rowIndex);
  const record = allRecords.find(item => Number(item.rowIndex) === rowIndex);
  if (!record) return;
  if (Object.keys(assetFields).every(key => String(record.fields[key] || "") === assetFields[key])) return;

  input.disabled = true;
  try {
    const response = await callGasApi({
      action: "updateAsset",
      sheet: currentSheet,
      rowIndex,
      fields: assetFields
    });
    validatePmhResponse(response, currentSheet);
    if (!Array.isArray(response.records)) throw new Error("Respons server tidak valid.");
    allRecords = response.records;
    dropdownOptions = response.options || dropdownOptions;
    dataSourceLabel = "Server";
    saveLocalSnapshot(currentSheet);
    saveToSharedCache();
    applyFilters();
  } catch (error) {
    showToast(`Gagal memperbarui data Fixed Asset: ${error.message}`, "error");
    renderGrid();
  }
}

function handleGridBlur(event) {
  const input = event.target;
  if (!input.matches(".pmh-cell-input") || input.dataset.assetSelector) return;
  const draftField = input.dataset.draftField;
  if (draftField && draftRecord) {
    draftRecord.fields[draftField] = input.value;
    return;
  }

  const rowIndex = Number(input.dataset.rowIndex);
  const fieldKey = input.dataset.field;
  const field = PMH_MAIN_FIELDS.find(item => item.key === fieldKey && item.editable) ||
    PMH_DETAIL_FIELDS.progress.find(item => item.key === fieldKey && item.editable) ||
    PMH_DETAIL_FIELDS.overdue.find(item => item.key === fieldKey && item.editable) ||
    PMH_DETAIL_FIELDS.premature.find(item => item.key === fieldKey && item.editable);
  if (!field || currentSheetIsReadOnly()) return;
  saveCellValue(input, rowIndex, fieldKey);
}

async function saveCellValue(input, rowIndex, fieldKey) {
  if (currentSheetIsReadOnly()) return;
  const record = allRecords.find(item => Number(item.rowIndex) === rowIndex);
  if (!record) return;
  const previousValue = String(record.fields[fieldKey] == null ? "" : record.fields[fieldKey]);
  const newValue = input.value;
  if (previousValue === newValue) return;

  input.disabled = true;
  try {
    const response = await callGasApi({
      action: "updateCell",
      sheet: currentSheet,
      rowIndex,
      field: fieldKey,
      value: newValue
    });
    validatePmhResponse(response, currentSheet);
    if (!Array.isArray(response.records)) throw new Error("Respons server tidak valid.");
    allRecords = response.records;
    dropdownOptions = response.options || dropdownOptions;
    dataSourceLabel = "Server";
    saveLocalSnapshot(currentSheet);
    saveToSharedCache();
    applyFilters();
  } catch (error) {
    input.value = previousValue;
    input.disabled = false;
    showToast(`Gagal menyimpan ${fieldKey}: ${error.message}`, "error");
  }
}

async function deleteRecord(rowIndex) {
  if (currentSheetIsReadOnly()) return;
  const record = allRecords.find(item => Number(item.rowIndex) === Number(rowIndex));
  if (!record) return;
  const equipment = record.fields && (record.fields.equipmentName || record.fields.equipmentNo) || `baris ${rowIndex}`;
  const result = await Swal.fire({
    icon: "warning",
    title: "Hapus PM History?",
    text: `Data ${equipment} akan dihapus dari template Input.`,
    showCancelButton: true,
    confirmButtonText: "Ya, Hapus",
    cancelButtonText: "Batal",
    reverseButtons: true
  });
  if (!result.isConfirmed) return;

  showSaveLoading("Menghapus PM History");
  try {
    const response = await callGasApi({ action: "deleteRecord", sheet: currentSheet, rowIndex });
    validatePmhResponse(response, currentSheet);
    if (!Array.isArray(response.records)) throw new Error("Respons hapus tidak valid.");
    allRecords = response.records;
    dataSourceLabel = "Server";
    saveLocalSnapshot(currentSheet);
    saveToSharedCache();
    Swal.close();
    applyFilters();
    showToast("Baris PM History berhasil dihapus.", "success");
  } catch (error) {
    Swal.fire({ icon: "error", title: "Gagal Hapus", text: error.message });
  }
}

function exportToExcel() {
  if (!allRecords.length) return showToast("Tidak ada data untuk diexport.", "info");
  if (!window.XLSX) return showToast("Library export Excel belum termuat.", "error");
  const data = [
    PMH_MAIN_FIELDS.map(field => field.label),
    ...getVisibleRecords().map(record =>
      PMH_MAIN_FIELDS.map(field => record.fields && record.fields[field.key] || "")
    )
  ];
  const workbook = XLSX.utils.book_new();
  const worksheet = XLSX.utils.aoa_to_sheet(data);
  XLSX.utils.book_append_sheet(workbook, worksheet, currentSheet);
  XLSX.writeFile(workbook, `PM_Histories_${currentSheet}_${new Date().toISOString().slice(0, 10)}.xlsx`);
}

async function loadData(forceRefresh = false) {
  const sheetName = currentSheet;
  const requestId = ++pmhLoadRequestId;
  pmhLoadError = "";
  
  if (!window.MTCPmHistoriesCache) {
    console.warn("MTCPmHistoriesCache not available, falling back to localStorage");
    return loadDataLegacy(forceRefresh);
  }

  try {
    // 1. Load from cache (IndexedDB + localStorage fallback) - INSTANT
    const snapshot = await MTCPmHistoriesCache.loadCatalog({
      sheet: sheetName,
      forceRefresh: false,  // Don't force, use cache first
      fallbackRecords: allRecords
    });
    
    if (snapshot && Array.isArray(snapshot.records)) {
      allRecords = snapshot.records;
      dataSourceLabel = snapshot.stale ? "Cache browser (stale)" : "Cache browser";
      applyFilters();
      apiReady = true;
      sheetReadOnly = false;
      updateSheetControls();
      
      // If cache is fresh and not forceRefresh, return early
      if (!snapshot.stale && !forceRefresh) {
        return;
      }
    }
    
    // 2. Background sync (non-blocking) - ALWAYS run if no cache or forceRefresh or stale
    const shouldSync = forceRefresh || !snapshot || snapshot.stale;
    if (shouldSync) {
      syncInBackground(sheetName, requestId);
    }
  } catch (error) {
    console.error("Cache load failed, falling back to legacy:", error);
    return loadDataLegacy(forceRefresh);
  }
}

async function syncInBackground(sheetName, requestId) {
  try {
    const response = await callGasApi({
      action: "getData",
      sheet: sheetName,
      forceRefresh: true
    });
    if (requestId !== pmhLoadRequestId || currentSheet !== sheetName) return;
    validatePmhResponse(response, sheetName);
    if (!Array.isArray(response.records)) throw new Error("Respons server tidak valid.");
    
    allRecords = response.records;
    dropdownOptions = response.options || dropdownOptions;
    sheetReadOnly = Boolean(response.readOnly);
    dataSourceLabel = "Server";
    apiReady = true;
    pmhLoadError = "";
    renderSheetTabs(response.sheets);
    
    // Auto-select first sheet if currentSheet is empty
    if (!currentSheet && response.sheets && response.sheets.length > 0) {
      currentSheet = response.sheets[0];
    }
    
    updateSheetControls();
    
    // Save to shared cache
    if (window.MTCPmHistoriesCache) {
      await MTCPmHistoriesCache.saveCatalog(allRecords);
    }
    
    applyFilters();
    if (requestId === pmhLoadRequestId) {
      showToast(`Data ${currentSheet} berhasil diperbarui.`, "success");
    }
  } catch (error) {
    if (requestId !== pmhLoadRequestId || currentSheet !== sheetName) return;
    console.error("Background sync PMH error:", error);
    pmhLoadError = error.message;
    showToast(`Sinkronisasi gagal: ${error.message}`, "error", "Sinkronisasi Gagal");
  }
}

// Legacy fallback for browsers without IndexedDB or if shared cache fails
function loadDataLegacy(forceRefresh = false) {
  const sheetName = currentSheet;
  const requestId = ++pmhLoadRequestId;
  pmhLoadError = "";
  const hasCache = restoreLocalSnapshot(sheetName);
  if (hasCache) {
    dataSourceLabel = "Cache browser";
    applyFilters();
    if (!forceRefresh) {
      apiReady = true;
      sheetReadOnly = false;
      updateSheetControls();
      return;
    }
  } else {
    allRecords = [];
    dataSourceLabel = "Server";
    applyFilters();
  }

  apiReady = false;
  updateSheetControls();
  if (forceRefresh) showToast(`Memuat data ${sheetName}...`, "info");

  callGasApi({
    action: "getData",
    sheet: sheetName,
    forceRefresh: Boolean(forceRefresh)
  }).then(response => {
    if (requestId !== pmhLoadRequestId || currentSheet !== sheetName) return;
    validatePmhResponse(response, sheetName);
    if (!Array.isArray(response.records)) throw new Error("Respons server tidak valid.");
    allRecords = response.records;
    dropdownOptions = response.options || dropdownOptions;
    sheetReadOnly = Boolean(response.readOnly);
    dataSourceLabel = "Server";
    apiReady = true;
    pmhLoadError = "";
    renderSheetTabs(response.sheets);
    updateSheetControls();
    if (currentSheet) {
      saveLocalSnapshot(currentSheet);
      saveToSharedCache();
    }
    applyFilters();
    if (forceRefresh) showToast(`Data ${currentSheet} berhasil diperbarui.`, "success");
  }).catch(error => {
    if (requestId !== pmhLoadRequestId || currentSheet !== sheetName) return;
    console.error("Load PMH error:", error);
    pmhLoadError = error.message;
    if (!hasCache) {
      apiReady = false;
      updateSheetControls();
      renderGrid();
      showToast(`Gagal memuat data: ${error.message}`, "error");
    } else {
      apiReady = true;
      sheetReadOnly = false;
      updateSheetControls();
      showToast(`Cache ditampilkan, tetapi sinkronisasi gagal: ${error.message}`, "error", "Sinkronisasi Gagal");
    }
  });
}

function restoreLocalSnapshot(sheetName) {
  try {
    const raw = localStorage.getItem(sheetSnapshotKey(sheetName));
    if (!raw) return false;
    const snapshot = JSON.parse(raw);
    if (!snapshot || !Array.isArray(snapshot.records) ||
        !snapshot.records.every(record => record && record.fields &&
          hasExpectedFields(record.fields, getExpectedFieldKeys()))) return false;
    allRecords = snapshot.records;
    return true;
  } catch (error) {
    console.warn("Cache PMH tidak dapat dibaca.", error);
    return false;
  }
}

function saveLocalSnapshot(sheetName) {
  try {
    localStorage.setItem(sheetSnapshotKey(sheetName), JSON.stringify({
      savedAt: Date.now(),
      records: allRecords
    }));
  } catch (error) {
    console.warn("Cache PMH tidak dapat disimpan.", error);
  }
}

// Shared cache helpers (non-blocking)
async function saveToSharedCache() {
  if (!window.MTCPmHistoriesCache || !allRecords.length) return;
  try {
    await MTCPmHistoriesCache.saveCatalog(allRecords);
  } catch (error) {
    console.warn("Gagal simpan ke shared cache PMH:", error);
  }
}

async function clearSharedCache() {
  if (!window.MTCPmHistoriesCache) return;
  try {
    const db = await window.MTCPmHistoriesCache.getSnapshot?.();
    // Could implement clear if needed
  } catch (error) {
    console.warn("Gagal hapus shared cache PMH:", error);
  }
}

function openCalculateScheduleModal(rigSheet) {
  if (!rigSheet) return;
  currentCalcRigSheet = rigSheet;

  document.getElementById("calcSheetName").value = rigSheet;
  document.getElementById("calcMode").value = "initial";
  const startDate = new Date();
  const endDate = new Date(startDate);
  endDate.setDate(endDate.getDate() + 30);
  document.getElementById("calcStartDate").value = toLocalDateInputValue(startDate);
  document.getElementById("calcEndDate").value = toLocalDateInputValue(endDate);
  document.getElementById("calcScheduleModal").classList.add("active");
}

function toLocalDateInputValue(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function closeCalculateScheduleModal() {
  document.getElementById("calcScheduleModal").classList.remove("active");
  currentCalcRigSheet = null;
}

async function submitCalculateSchedule(event) {
  event.preventDefault();
  const rigSheet = currentCalcRigSheet;
  if (!rigSheet) return showToast("Sheet rig tidak ditemukan.", "error");

  const mode = document.getElementById("calcMode").value;
  const startDate = document.getElementById("calcStartDate").value;
  const endDate = document.getElementById("calcEndDate").value;
  if (!startDate || !endDate) {
    return showToast("Start Date dan End Date wajib diisi.", "error");
  }
  if (endDate < startDate) {
    return showToast("End Date tidak boleh lebih awal dari Start Date.", "error");
  }

  closeCalculateScheduleModal();
  showSaveLoading("Menghitung jadwal PM untuk " + rigSheet);

  try {
    const response = await callGasApi({
      action: "calculateSchedule",
      sheet: rigSheet,
      mode: mode,
      useSheetDates: false,
      startDate: startDate,
      endDate: endDate
    });

    Swal.close();

    let msg = response.message || "Calculate Schedule berhasil.";
    if (response.missingEquipments && response.missingEquipments.length > 0) {
      msg += "\n\nPerhatian: Equipment berikut tidak ditemukan di Entry Data:\n- " + response.missingEquipments.join("\n- ");
    }

    Swal.fire({
      icon: "success",
      title: "Berhasil",
      html: msg.replace(/\n/g, "<br>"),
      confirmButtonText: "OK"
    });

    // Refresh data jika perlu
    if (currentSheet === rigSheet) {
      loadData(true);
    }

  } catch (error) {
    Swal.close();
    Swal.fire({ icon: "error", title: "Gagal Calculate", text: error.message });
  }
}

function closeCalculateScheduleModal() {
  document.getElementById("calcScheduleModal").classList.remove("active");
  currentCalcRigSheet = null;
}

// DELETE SCHEDULE FUNCTIONS
let currentDeleteRigSheet = null;

function openDeleteScheduleModal(rigSheet) {
  if (!rigSheet) return;
  if (resolveUserRole().toLowerCase() !== "developer") {
    showToast("Hanya developer yang bisa akses Delete Schedule.", "error");
    return;
  }
  currentDeleteRigSheet = rigSheet;
  
  document.getElementById("delSheetName").value = rigSheet;
  const today = new Date();
  document.getElementById("delStartDate").value = today.toISOString().slice(0, 10);
  document.getElementById("delEndDate").value = today.toISOString().slice(0, 10);
  
  document.getElementById("deleteScheduleModal").classList.add("active");
}

function closeDeleteScheduleModal() {
  document.getElementById("deleteScheduleModal").classList.remove("active");
  currentDeleteRigSheet = null;
}

async function submitDeleteSchedule(event) {
  event.preventDefault();
  const rigSheet = currentDeleteRigSheet;
  if (!rigSheet) return showToast("Sheet rig tidak ditemukan.", "error");
  
  const startDate = document.getElementById("delStartDate").value;
  const endDate = document.getElementById("delEndDate").value;
  if (!startDate || !endDate) {
    return showToast("Start Date dan End Date wajib diisi.", "error");
  }
  if (endDate < startDate) {
    return showToast("End Date tidak boleh lebih awal dari Start Date.", "error");
  }
  
  closeDeleteScheduleModal();
  showSaveLoading("Menghapus jadwal PM untuk " + rigSheet);
  
  try {
    const response = await callGasApi({
      action: "deleteSchedule",
      sheet: rigSheet,
      startDate: startDate,
      endDate: endDate
    });
    
    Swal.close();
    
    let msg = response.message || "Delete Schedule berhasil.";
    if (response.deletedCount !== undefined) {
      msg += ` (${response.deletedCount} baris dihapus)`;
    }
    
    Swal.fire({
      icon: "success",
      title: "Berhasil",
      html: msg.replace(/\n/g, "<br>"),
      confirmButtonText: "OK"
    });
    
    // Refresh data jika perlu
    if (currentSheet === rigSheet) {
      loadData(true);
    }
    
  } catch (error) {
    Swal.close();
    Swal.fire({ icon: "error", title: "Gagal Delete Schedule", text: error.message });
  }
}

async function openMasterEquipmentEditor() {
  const sheetName = currentSheet;
  const requestId = ++masterEquipmentLoadRequestId;
  hideMasterEquipmentSuggestions();
  if (!sheetName) {
    showToast("Pilih tab lokasi sebelum mengedit Master_Equipment.", "error");
    return;
  }
  masterEquipmentHeaders = [];
  masterEquipmentRows = [];
  masterEquipmentColumnTypes = [];
  masterEquipmentEdits = Object.create(null);
  masterEquipmentPage = 0;
  masterEquipmentSearch = "";
  masterEquipmentSheet = sheetName;
  document.getElementById("masterEquipmentSearch").value = "";
  document.getElementById("masterEquipmentHead").innerHTML = "";
  document.getElementById("masterEquipmentBody").innerHTML =
    '<tr><td class="empty-box" colspan="26">Memuat Master_Equipment...</td></tr>';
  document.getElementById("masterEquipmentSheetLabel").textContent = sheetName;
  document.getElementById("masterEquipmentModal").classList.add("active");

  try {
    const [response] = await Promise.all([
      callGasApi({ action: "getMasterEquipment", sheet: sheetName }),
      loadAssetCatalog()
    ]);
    if (requestId !== masterEquipmentLoadRequestId) return;
    if (currentSheet !== sheetName || (response.sheet && response.sheet !== sheetName)) {
      throw new Error("Tab lokasi berubah saat Master_Equipment sedang dimuat. Buka kembali editor.");
    }
    if (!Array.isArray(response.headers) || !Array.isArray(response.rows) ||
        !Array.isArray(response.columnTypes) ||
        response.headers.length !== 25 ||
        response.columnTypes.length !== 25 ||
        !response.rows.every(row => row && Number.isInteger(Number(row.rowIndex)) &&
          Array.isArray(row.values) && row.values.length === 25 &&
          Array.isArray(row.formulas) && row.formulas.length === 25)) {
      throw new Error("Respons Master_Equipment tidak valid.");
    }
    masterEquipmentHeaders = response.headers;
    masterEquipmentRows = response.rows.filter(row =>
      String(row.values[0] == null ? "" : row.values[0]).trim() === sheetName
    );
    masterEquipmentColumnTypes = response.columnTypes;
    renderMasterEquipmentRows();
    document.querySelector(".master-equipment-scroll").scrollLeft = 0;
  } catch (error) {
    if (requestId !== masterEquipmentLoadRequestId) return;
    document.getElementById("masterEquipmentBody").innerHTML =
      `<tr><td class="empty-box" colspan="26">${escapeHtml(error.message)}</td></tr>`;
    document.getElementById("masterEquipmentSummary").textContent = "Gagal memuat data.";
    showToast(`Gagal memuat Master_Equipment: ${error.message}`, "error");
  }
}

async function closeMasterEquipmentEditor() {
  if (Object.keys(masterEquipmentEdits).length) {
    const result = await Swal.fire({
      icon: "warning",
      title: "Perubahan belum disimpan",
      text: "Tutup editor dan buang perubahan yang belum disimpan?",
      showCancelButton: true,
      confirmButtonText: "Buang perubahan",
      cancelButtonText: "Kembali mengedit"
    });
    if (!result.isConfirmed) return;
  }
  document.getElementById("masterEquipmentModal").classList.remove("active");
  hideMasterEquipmentSuggestions();
  masterEquipmentEdits = Object.create(null);
}

function filterMasterEquipmentRows(value) {
  masterEquipmentSearch = String(value || "").trim().toLowerCase();
  masterEquipmentPage = 0;
  renderMasterEquipmentRows();
}

function changeMasterEquipmentPage(offset) {
  masterEquipmentPage += offset;
  renderMasterEquipmentRows();
}

function renderMasterEquipmentRows() {
  hideMasterEquipmentSuggestions();
  const head = document.getElementById("masterEquipmentHead");
  const body = document.getElementById("masterEquipmentBody");
  const matchingRows = masterEquipmentRows.filter(row =>
    !masterEquipmentSearch || row.values.some(value => String(value || "").toLowerCase().includes(masterEquipmentSearch))
  );
  const pageCount = Math.max(1, Math.ceil(matchingRows.length / MASTER_EQUIPMENT_PAGE_SIZE));
  masterEquipmentPage = Math.max(0, Math.min(masterEquipmentPage, pageCount - 1));
  const start = masterEquipmentPage * MASTER_EQUIPMENT_PAGE_SIZE;
  const pageRows = matchingRows.slice(start, start + MASTER_EQUIPMENT_PAGE_SIZE);

  head.innerHTML = `<tr><th>Baris</th>${masterEquipmentHeaders.map((header, index) =>
    `<th>${escapeHtml(header || `Kolom ${index + 1}`)}</th>`
  ).join("")}</tr>`;
  body.innerHTML = pageRows.map(row => `<tr>
    <td>${row.isNew
      ? `Baru <button type="button" class="master-equipment-remove" aria-label="Batalkan baris baru" onclick="removeMasterEquipmentRow(${row.rowIndex})">&times;</button>`
      : row.rowIndex}</td>
    ${row.values.map((originalValue, columnIndex) => {
      const key = `${row.rowIndex}:${columnIndex}`;
      const value = Object.prototype.hasOwnProperty.call(masterEquipmentEdits, key)
        ? masterEquipmentEdits[key]
        : originalValue;
      const isFormula = Boolean(row.formulas[columnIndex]);
      const locationCell = columnIndex === 0;
      const assetField = MASTER_EQUIPMENT_ASSET_FIELDS[columnIndex];
      const isDate = columnIndex === 7;
      const isNumber = columnIndex === 6 || (columnIndex >= 8 && columnIndex <= 23);
      const inputType = isDate ? "date" : isNumber ? "number" : "text";
      const compactNumber = columnIndex >= 8 && columnIndex <= 23;
      const inputClass = `ctrl-input master-equipment-cell${compactNumber ? " master-equipment-number" : ""}`;
      if (assetField) {
        const label = masterEquipmentHeaders[columnIndex] || `Kolom ${columnIndex + 1}`;
        return `<td><input type="text" class="ctrl-input master-equipment-cell master-equipment-asset-search"
          data-row-index="${row.rowIndex}" data-column-index="${columnIndex}" data-asset-field="${assetField}"
          value="${escapeHtml(value)}" aria-label="${escapeHtml(label)}"
          ${isFormula ? 'disabled title="Kolom ini berisi formula."' : ""}
          onfocus="handleMasterEquipmentAssetSearch(event)"
          oninput="handleMasterEquipmentAssetSearch(event)"
          onblur="restoreMasterEquipmentAssetSearch(event)" /></td>`;
      }
      return `<td${compactNumber ? ' class="master-equipment-number-cell"' : ""}><input type="${inputType}" class="${inputClass}"
        data-row-index="${row.rowIndex}" data-column-index="${columnIndex}"
        value="${escapeHtml(value)}" aria-label="${escapeHtml(masterEquipmentHeaders[columnIndex] || `Kolom ${columnIndex + 1}`)}"
        ${isFormula || locationCell ? `disabled title="${isFormula ? "Kolom ini berisi formula." : "Lokasi mengikuti tab yang sedang dibuka."}"` : ""}
        ${isNumber ? 'inputmode="decimal" step="any"' : ""}
        ${isDate ? 'lang="id"' : ""}
        oninput="handleMasterEquipmentInput(event)" /></td>`;
    }).join("")}
  </tr>`).join("") || `<tr><td class="empty-box" colspan="26">Tidak ada baris Master_Equipment untuk lokasi ${escapeHtml(masterEquipmentSheet)}.</td></tr>`;

  const dirtyCount = Object.keys(masterEquipmentEdits).length;
  const newRowCount = masterEquipmentRows.filter(row => row.isNew).length;
  document.getElementById("masterEquipmentSummary").textContent =
    `${matchingRows.filter(row => !row.isNew).length} baris cocok • ${dirtyCount} sel berubah` +
    (newRowCount ? ` • ${newRowCount} baris baru` : "");
  document.getElementById("masterEquipmentPageLabel").textContent =
    `${matchingRows.length ? start + 1 : 0}–${Math.min(start + MASTER_EQUIPMENT_PAGE_SIZE, matchingRows.length)} dari ${matchingRows.length}`;
  document.getElementById("masterEquipmentPrev").disabled = masterEquipmentPage === 0;
  document.getElementById("masterEquipmentNext").disabled = masterEquipmentPage >= pageCount - 1;
  document.getElementById("masterEquipmentSave").disabled = dirtyCount === 0 && newRowCount === 0;
}

function addMasterEquipmentRow() {
  if (!masterEquipmentHeaders.length || !masterEquipmentSheet) {
    showToast("Tunggu sampai data Master_Equipment selesai dimuat.", "error");
    return;
  }
  const row = {
    rowIndex: -(++masterEquipmentDraftCounter),
    values: Array(masterEquipmentHeaders.length).fill(""),
    formulas: Array(masterEquipmentHeaders.length).fill(false),
    isNew: true
  };
  row.values[0] = masterEquipmentSheet;
  masterEquipmentRows.push(row);
  masterEquipmentPage = Math.floor((masterEquipmentRows.length - 1) / MASTER_EQUIPMENT_PAGE_SIZE);
  masterEquipmentSearch = "";
  document.getElementById("masterEquipmentSearch").value = "";
  renderMasterEquipmentRows();
  const assetSelector = document.querySelector(
    `.master-equipment-asset-search[data-row-index="${row.rowIndex}"]`
  );
  if (assetSelector) assetSelector.focus();
}

function removeMasterEquipmentRow(rowIndex) {
  const row = masterEquipmentRows.find(item => item.rowIndex === rowIndex && item.isNew);
  if (!row) return;
  masterEquipmentRows = masterEquipmentRows.filter(item => item !== row);
  Object.keys(masterEquipmentEdits).forEach(key => {
    if (key.indexOf(`${rowIndex}:`) === 0) delete masterEquipmentEdits[key];
  });
  renderMasterEquipmentRows();
}

function setMasterEquipmentEdit(row, columnIndex, value) {
  const key = `${row.rowIndex}:${columnIndex}`;
  const originalValue = String(row.values[columnIndex] == null ? "" : row.values[columnIndex]);
  const nextValue = String(value == null ? "" : value);
  if (nextValue === originalValue) {
    delete masterEquipmentEdits[key];
  } else {
    masterEquipmentEdits[key] = nextValue;
  }
}

function handleMasterEquipmentAssetSearch(event) {
  const input = event.target;
  const field = input.dataset.assetField;
  const query = input.value.trim().toLowerCase();
  const suggestions = document.getElementById("masterEquipmentAssetSuggestions");
  if (!field || !suggestions) return;

  const matches = fixedAssetRecords.filter(asset =>
    String(asset.equipmentNo || "").trim() &&
    String(asset[field] || "").toLowerCase().includes(query)
  ).slice(0, 30);
  suggestions.dataset.rowIndex = input.dataset.rowIndex;
  suggestions.dataset.columnIndex = input.dataset.columnIndex;
  suggestions.innerHTML = matches.map(asset => {
    const equipmentNo = String(asset.equipmentNo || "");
    const equipmentName = String(asset.equipmentName || "");
    const serialNo = String(asset.serialNo || "");
    const type = String(asset.type || "");
    const primaryLabel = [equipmentNo, equipmentName].filter(Boolean).join(" - ");
    const secondaryLabel = [serialNo, type].filter(Boolean).join(" · ");
    return `<button type="button" class="master-equipment-asset-option" role="option"
      data-equipment-no="${escapeHtml(equipmentNo)}"
      onmousedown="event.preventDefault()" onclick="selectMasterEquipmentAssetSuggestion(event)">
      <strong>${escapeHtml(primaryLabel)}</strong>${secondaryLabel ? `<small>${escapeHtml(secondaryLabel)}</small>` : ""}
    </button>`;
  }).join("") || `<div class="master-equipment-asset-empty">Tidak ada hasil di Fixed Asset.</div>`;

  const rect = input.getBoundingClientRect();
  const maxHeight = Math.min(240, Math.max(100, window.innerHeight - 16));
  const below = window.innerHeight - rect.bottom;
  const top = below >= Math.min(maxHeight, 160)
    ? rect.bottom
    : Math.max(8, rect.top - Math.min(maxHeight, rect.top - 8));
  const width = Math.min(Math.max(rect.width, 320), window.innerWidth - 16);
  suggestions.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - width - 8))}px`;
  suggestions.style.top = `${top}px`;
  suggestions.style.width = `${width}px`;
  suggestions.style.maxHeight = `${Math.min(maxHeight, Math.max(100, window.innerHeight - top - 8))}px`;
  suggestions.hidden = false;
}

function restoreMasterEquipmentAssetSearch(event) {
  const input = event.target;
  const row = masterEquipmentRows.find(item => Number(item.rowIndex) === Number(input.dataset.rowIndex));
  const columnIndex = Number(input.dataset.columnIndex);
  window.setTimeout(() => {
    hideMasterEquipmentSuggestions();
    if (!row) return;
    const key = `${row.rowIndex}:${columnIndex}`;
    input.value = Object.prototype.hasOwnProperty.call(masterEquipmentEdits, key)
      ? masterEquipmentEdits[key]
      : String(row.values[columnIndex] == null ? "" : row.values[columnIndex]);
  }, 0);
}

function hideMasterEquipmentSuggestions() {
  const suggestions = document.getElementById("masterEquipmentAssetSuggestions");
  if (suggestions) suggestions.hidden = true;
}

function selectMasterEquipmentAssetSuggestion(event) {
  const suggestions = document.getElementById("masterEquipmentAssetSuggestions");
  const button = event.currentTarget;
  const equipmentNo = button.dataset.equipmentNo;
  const rowIndex = Number(suggestions && suggestions.dataset.rowIndex);
  const row = masterEquipmentRows.find(item => Number(item.rowIndex) === rowIndex);
  const asset = fixedAssetRecords.find(item => String(item.equipmentNo || "") === equipmentNo);
  if (!row || !asset) {
    hideMasterEquipmentSuggestions();
    return;
  }
  if (row.formulas.slice(1, 6).some(Boolean)) {
    showToast("Equipment Name sampai Manufacture mengandung formula dan tidak dapat diganti.", "error");
    hideMasterEquipmentSuggestions();
    return;
  }

  [
    String(asset.equipmentName || ""),
    String(asset.equipmentNo || ""),
    String(asset.serialNo || ""),
    String(asset.type || ""),
    String(asset.manufacturer || "")
  ].forEach((value, index) => setMasterEquipmentEdit(row, index + 1, value));
  hideMasterEquipmentSuggestions();
  renderMasterEquipmentRows();
}

function handleMasterEquipmentInput(event) {
  const input = event.target;
  if (!input.matches(".master-equipment-cell")) return;
  const rowIndex = Number(input.dataset.rowIndex);
  const columnIndex = Number(input.dataset.columnIndex);
  const row = masterEquipmentRows.find(item => Number(item.rowIndex) === rowIndex);
  if (!row) return;

  const key = `${rowIndex}:${columnIndex}`;
  if (input.value === String(row.values[columnIndex] == null ? "" : row.values[columnIndex])) {
    delete masterEquipmentEdits[key];
  } else {
    masterEquipmentEdits[key] = input.value;
  }
  const matchingRows = masterEquipmentRows.filter(item => !masterEquipmentSearch ||
    item.values.some(value => String(value || "").toLowerCase().includes(masterEquipmentSearch))
  );
  const dirtyCount = Object.keys(masterEquipmentEdits).length;
  const newRowCount = masterEquipmentRows.filter(item => item.isNew).length;
  document.getElementById("masterEquipmentSummary").textContent =
    `${matchingRows.filter(item => !item.isNew).length} baris cocok • ${dirtyCount} sel berubah` +
    (newRowCount ? ` • ${newRowCount} baris baru` : "");
  document.getElementById("masterEquipmentSave").disabled = dirtyCount === 0 && newRowCount === 0;
}

async function saveMasterEquipmentEdits() {
  const updates = Object.keys(masterEquipmentEdits).map(key => {
    const [rowIndex, columnIndex] = key.split(":").map(Number);
    if (rowIndex < 0) return null;
    return {
      rowIndex,
      columnIndex,
      valueType: masterEquipmentColumnTypes[columnIndex] || "text",
      value: masterEquipmentEdits[key]
    };
  }).filter(Boolean);
  const newRows = masterEquipmentRows.filter(row => row.isNew).map(row => {
    const values = row.values.slice();
    Object.keys(masterEquipmentEdits).forEach(key => {
      const [rowIndex, columnIndex] = key.split(":").map(Number);
      if (rowIndex === row.rowIndex) values[columnIndex] = masterEquipmentEdits[key];
    });
    return { clientId: row.rowIndex, values };
  });
  if (newRows.some(row => !String(row.values[1] || "").trim() || !String(row.values[2] || "").trim())) {
    showToast("Pilih Equipment dari Fixed Asset untuk setiap baris baru.", "error");
    return;
  }
  if (!updates.length && !newRows.length) return;

  showSaveLoading("Menyimpan Master_Equipment");
  try {
    const response = await callGasApi({
      action: "updateMasterEquipment",
      sheet: masterEquipmentSheet,
      updates,
      newRows
    });
    if (!response || response.success !== true ||
        Number(response.updatedCount) !== updates.length ||
        (newRows.length && (
          Number(response.createdCount) !== newRows.length ||
          !Array.isArray(response.createdRows) ||
          response.createdRows.length !== newRows.length
        ))) {
      throw new Error(response && response.message || "Respons penyimpanan Master_Equipment tidak valid.");
    }
    updates.forEach(update => {
      const row = masterEquipmentRows.find(item => Number(item.rowIndex) === update.rowIndex);
      if (row) row.values[update.columnIndex] = update.value;
    });
    (response.createdRows || []).forEach(created => {
      const row = masterEquipmentRows.find(item => item.isNew && item.rowIndex === created.clientId);
      if (row) {
        row.rowIndex = Number(created.rowIndex);
        row.isNew = false;
        const submittedRow = newRows.find(item => item.clientId === created.clientId);
        row.values = Array.isArray(created.values) && created.values.length === 25
          ? created.values
          : submittedRow.values;
        if (Array.isArray(created.formulas) && created.formulas.length === 25) {
          row.formulas = created.formulas;
        }
      }
    });
    masterEquipmentEdits = Object.create(null);
    renderMasterEquipmentRows();
    Swal.close();
    showToast(
      `${updates.length} sel diperbarui dan ${newRows.length} equipment ditambahkan.`,
      "success"
    );
  } catch (error) {
    Swal.close();
    showToast(`Gagal menyimpan Master_Equipment: ${error.message}`, "error");
  }
}

let currentCalcRigSheet = null;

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

document.addEventListener("DOMContentLoaded", () => {
  applyDeveloperAccess();
  renderHeaders();
  renderSheetTabs(PMH_SHEETS);
  updateSheetControls();
  const gridBody = document.getElementById("pmhTableBody");
  const detailBody = document.getElementById("pmhDetailBody");
  document.querySelector(".master-equipment-scroll").addEventListener("scroll", hideMasterEquipmentSuggestions);
  window.addEventListener("resize", hideMasterEquipmentSuggestions);
  gridBody.addEventListener("focusout", handleGridBlur);
  gridBody.addEventListener("change", handleGridChange);
  gridBody.addEventListener("keydown", event => {
    if (event.key === "Enter" && event.target.matches(".pmh-cell-input") && event.target.tagName !== "SELECT") {
      event.preventDefault();
      event.target.blur();
    }
  });
  detailBody.addEventListener("focusout", handleGridBlur);
  detailBody.addEventListener("change", handleGridChange);
  applyFilters();
  loadData(false);
  loadAssetCatalog().catch(error => console.error("Fixed Asset catalog error:", error));
});
