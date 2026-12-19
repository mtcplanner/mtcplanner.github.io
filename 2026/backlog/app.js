const DEFAULT_GAS_URL = "https://script.google.com/macros/s/AKfycbyx6AJxSK14IgU0tPyC25--L7QnJmvc-Xvse_waTG7JcmM9Z_o2tIPosHzHGlm_c5SF/exec";
const STORAGE_KEY_API = "MTC_BACKLOG_GAS_URL";
const STORAGE_KEY_SNAPSHOT = "MTC_BACKLOG_DATA_SNAPSHOT_V1";
const INITIAL_RENDER_ROW_LIMIT = 250;

// Material Request API (shared with Work Order module)
const MATERIAL_REQUEST_GAS_URL = "https://script.google.com/macros/s/AKfycbwttLz6xm9qegbnGOKeB2XDGSZ0bFBYL1nbucy0Q2KtUG_8ldr3Ot7B46VMC3hCBLzN/exec";
const MATERIAL_REQUEST_API_KEY = "MTC_MATERIAL_REQUEST_GAS_URL";
const MR_DROPDOWN_CACHE_KEY = "MTC_MR_DROPDOWN_CACHE_V1";
let mrDropdownLists = {};

function getMaterialRequestApiUrl() {
  return (localStorage.getItem(MATERIAL_REQUEST_API_KEY) || MATERIAL_REQUEST_GAS_URL).trim();
}

const BACKLOG_FIELDS = [
  "Date Found",
  "Document No",
  "Equipment No",
  "Equipment Name",
  "Type",
  "Event",
  "HM",
  "Critical/Priorities",
  "Execution Plan",
  "Est.Duration (Hours)",
  "Material Status",
  "Status",
  "Anomaly/WO Description",
  "Action Required",
  "Sparepart Need",
  "Remarks",
  "Date Closed",
  "Link_Code",
  "Link_Items"
];
const BACKLOG_EDITABLE_FIELDS = BACKLOG_FIELDS.filter(field => field !== "Link_Code" && field !== "Link_Items");

const BACKLOG_FIELD_KEYS = {
  "Date Found": "dateFound",
  "Equipment No": "equipmentNo",
  "Equipment Name": "equipmentName",
  "Event": "event",
  "Anomaly/WO Description": "anomaly",
  "Critical/Priorities": "criticalPriorities",
  "Action Required": "actionRequired",
  "Execution Plan": "executionPlan",
  "Est.Duration (Hours)": "estimatedDuration",
  "Sparepart Need": "sparepartNeed",
  "Material Status": "materialStatus",
  "Document No": "documentNo",
  "Date Closed": "dateClosed",
  "Link_Code": "linkCode",
  "Link_Items": "linkItems"
};

const FALLBACK_OPTIONS = {
  "Event": ["Repair", "Service", "Overhaul", "Predictive", "Backlog", "Idle Asset"],
  "Critical/Priorities": ["P1-Low", "P2-Medium", "P3-Urgent"],
  "Material Status": ["MR Released", "PR to PO", "PO Release Waiting SCM", "On Stock"],
  "Status": ["Open", "Scheduled", "Finish"]
};

const EVENT_ABBR = {
  "Repair": "RPR",
  "Service": "SVS",
  "Overhaul": "OVH",
  "Predictive": "PRD",
  "Backlog": "BLG",
  "Idle Asset": "IDL"
};

function toRoman(num) {
  const roman = ["", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII"];
  return roman[num] || "";
}

function generateDocumentNo(eventValue, dateValue) {
  const abbr = EVENT_ABBR[eventValue] || String(eventValue).substring(0, 3).toUpperCase();
  const date = new Date(dateValue);
  const year = date.getFullYear();
  const month = toRoman(date.getMonth() + 1);
  const prefix = `BACKLOG/${abbr}/${year}/${month}/`;

  let maxSeq = 0;
  allRecords.forEach(record => {
    const docNo = String(getRecordValue(record, "Document No") || "");
    if (docNo.startsWith(prefix)) {
      const seq = parseInt(docNo.replace(prefix, ""), 10);
      if (!isNaN(seq) && seq > maxSeq) maxSeq = seq;
    }
  });

  return prefix + String(maxSeq + 1).padStart(5, "0");
}

function generateBacklogMRNo(eventValue, dateValue) {
  const abbr = EVENT_ABBR[eventValue] || String(eventValue).substring(0, 3).toUpperCase();
  const date = new Date(dateValue);
  const year = date.getFullYear();
  const month = toRoman(date.getMonth() + 1);
  const prefix = `BACKLOG-MR/${abbr}/${year}/${month}/`;

  let maxSeq = 0;
  allRecords.forEach(record => {
    const mrNo = String(getRecordValue(record, "MR No") || "");
    if (mrNo.startsWith(prefix)) {
      const seq = parseInt(mrNo.replace(prefix, ""), 10);
      if (!isNaN(seq) && seq > maxSeq) maxSeq = seq;
    }
  });

  return prefix + String(maxSeq + 1).padStart(5, "0");
}

let backlogMaterialItems = [];

const STORAGE_KEY_MATERIAL_ITEMS = "MTC_BACKLOG_MATERIAL_ITEMS_V1";

function getBacklogMaterialItemsCache(linkItems) {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_MATERIAL_ITEMS);
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (!data || typeof data !== "object") return null;
    return Array.isArray(data[linkItems]) ? data[linkItems] : null;
  } catch (_) {
    return null;
  }
}

function saveBacklogMaterialItemsCache(linkItems, items) {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_MATERIAL_ITEMS);
    const data = raw ? JSON.parse(raw) : {};
    if (!data || typeof data !== "object") data = {};
    data[linkItems] = items;
    localStorage.setItem(STORAGE_KEY_MATERIAL_ITEMS, JSON.stringify(data));
  } catch (_) { /* ignore */ }
}

let backlogMaterialCatalog = [];
let legacyMaterialCatalogTimestamp = 0;
let activeBacklogMaterialInput = null;

let backlogColumns = BACKLOG_FIELDS.slice();
let allRecords = [];
let filteredRecords = [];
let dropdownLists = {};
let fixedAssetCatalog = [];
let selectedRowIndex = null;
let currentView = "all";
let isInlineEditingBacklog = false;
let activeBacklogAssetInput = null;
let showAllRowsOverride = false;
let printRestoreState = null;
let filterDebounceTimer = null;
let legacyFixedAssetCatalogTimestamp = 0;
let requestedLinkCode = new URLSearchParams(window.location.search).get("linkCode") || "";

function getGasUrl() {
  const saved = (localStorage.getItem(STORAGE_KEY_API) || "").trim();
  if (saved && !saved.includes("GANTI_DENGAN_ID_DEPLOYMENT")) return saved;
  return DEFAULT_GAS_URL;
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

function showToast(message, type = "success", title = "") {
  const container = document.getElementById("toastContainer");
  if (!container) return;
  const toast = document.createElement("div");
  toast.className = `toast-card toast-${type}`;
  const icon = type === "success" ? "✓" : (type === "error" ? "✕" : "i");
  toast.innerHTML = `
    <div class="toast-icon">${icon}</div>
    <div>
      <div class="toast-title">${escapeHtml(title || (type === "success" ? "Berhasil" : type === "error" ? "Gagal" : "Informasi"))}</div>
      <div class="toast-message">${escapeHtml(message)}</div>
    </div>
  `;
  container.appendChild(toast);
  setTimeout(() => toast.classList.add("show"), 10);
  setTimeout(() => {
    toast.classList.remove("show");
    setTimeout(() => toast.remove(), 350);
  }, 3400);
}

function showSaveLoading(title) {
  Swal.fire({
    title,
    html: `
      <div class="mr-save-caption" role="status" aria-live="polite">
        <span class="mr-save-live-dot"></span>
        <span>Mohon tunggu, data sedang diproses</span>
      </div>
    `,
    customClass: {
      popup: "mr-save-popup",
      title: "mr-save-title",
      htmlContainer: "mr-save-html"
    },
    allowOutsideClick: false,
    allowEscapeKey: false,
    showConfirmButton: false,
    didOpen: () => Swal.showLoading()
  });
}

async function callGasApi(payload) {
  const url = getGasUrl();
  if (!url || url.includes("GANTI_DENGAN_ID_DEPLOYMENT")) {
    if (resolveUserRole().toLowerCase() === "developer") openApiConfigModal();
    throw new Error("URL Web App GAS Backlog belum diatur.");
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
    throw new Error("Gagal terhubung ke GAS Backlog. Periksa deployment Web App dan akses Anyone.");
  }

  const text = await response.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch (_) {
    throw new Error("Respons GAS Backlog bukan JSON valid.");
  }
  if (!response.ok) throw new Error(`Permintaan GAS gagal (${response.status}).`);
  if (data.status === "error" || data.success === false) {
    throw new Error(data.message || "GAS Backlog melaporkan kegagalan.");
  }
  return data;
}

async function callExternalApi(url, payload, moduleName) {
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
    throw new Error(`Gagal terhubung ke API ${moduleName}. Periksa deployment dan izin Web App.`);
  }

  const text = await response.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch (error) {
    throw new Error(`Respons API ${moduleName} bukan JSON valid.`);
  }
  if (!response.ok) throw new Error(`Permintaan API ${moduleName} gagal (${response.status}).`);
  if (data.status === "error" || data.success === false) {
    throw new Error(data.message || `API ${moduleName} melaporkan kegagalan.`);
  }
  return data;
}

async function loadFixedAssetCatalog(forceRefresh = false) {
  const snapshot = await MTCFixedAssetCatalogCache.loadCatalog({
    forceRefresh,
    fallbackRecords: fixedAssetCatalog,
    fallbackUpdatedAt: legacyFixedAssetCatalogTimestamp
  });
  fixedAssetCatalog = snapshot.records.map(asset => ({
    equipmentNo: String(asset.equipmentNo || "").trim(),
    equipmentName: String(asset.equipmentName || "").trim(),
    type: String(asset.type || "").trim(),
    serialNo: String(asset.serialNo || "").trim(),
    hm: asset.hm == null ? "" : asset.hm
  })).filter(asset => asset.equipmentNo);
  legacyFixedAssetCatalogTimestamp = 0;
  saveLocalSnapshot();
  if (snapshot.error) throw new Error(snapshot.error);
}

async function loadBacklogMaterialCatalog(forceRefresh = false) {
  const snapshot = await MTCMaterialCatalogCache.loadCatalog({
    forceRefresh,
    fallbackRecords: backlogMaterialCatalog,
    fallbackUpdatedAt: legacyMaterialCatalogTimestamp
  });
  backlogMaterialCatalog = snapshot.records.map(rec => ({
    code: String(rec.code || rec.bmc || "").trim(),
    partNo: String(rec.partNo || "").trim(),
    itemName: String(rec.itemName || "").trim(),
    itemSize: String(rec.itemSize || "").trim(),
    unit: String(rec.unit || "").trim()
  })).filter(rec => rec.code || rec.itemName);
  legacyMaterialCatalogTimestamp = 0;
  if (snapshot.error) throw new Error(snapshot.error);
}

function saveLocalSnapshot() {
  try {
    localStorage.setItem(STORAGE_KEY_SNAPSHOT, JSON.stringify({
      ts: Date.now(),
      columns: backlogColumns,
      records: allRecords,
      dropdowns: dropdownLists
    }));
  } catch (error) {
    console.warn("Gagal menyimpan cache Backlog ke localStorage.", error);
  }
}

function restoreLocalSnapshot() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_SNAPSHOT);
    if (!raw) return false;
    const snapshot = JSON.parse(raw);
    if (!snapshot || !Array.isArray(snapshot.records)) return false;

    backlogColumns = Array.isArray(snapshot.columns) && snapshot.columns.length
      ? snapshot.columns
      : BACKLOG_FIELDS.slice();
    allRecords = snapshot.records;
    dropdownLists = snapshot.dropdowns && typeof snapshot.dropdowns === "object" ? snapshot.dropdowns : {};
    fixedAssetCatalog = Array.isArray(snapshot.assets) ? snapshot.assets : [];
    legacyFixedAssetCatalogTimestamp = Number(snapshot.ts) || 0;
    populateFilterOptions();
    applyFilters();
    return true;
  } catch (error) {
    console.warn("Gagal membaca cache Backlog dari localStorage.", error);
    return false;
  }
}

document.addEventListener("DOMContentLoaded", () => {
  applyDeveloperAccess();
  window.addEventListener("beforeprint", prepareBacklogPrint);
  window.addEventListener("afterprint", restoreBacklogAfterPrint);
  bindBacklogAssetPicker(document.getElementById("backlogForm"));
  document.addEventListener("click", event => {
    const assetPopup = document.getElementById("backlogAssetSuggestPopup");
    if (assetPopup && assetPopup.style.display !== "none" &&
        !assetPopup.contains(event.target) && event.target !== activeBacklogAssetInput) {
      hideBacklogAssetPopup();
    }
    const matPopup = document.getElementById("backlogMaterialSuggestPopup");
    if (matPopup && matPopup.style.display !== "none" &&
        !matPopup.contains(event.target) && event.target !== activeBacklogMaterialInput) {
      hideBacklogMaterialSuggestPopup();
    }
  });
  const hasCachedData = restoreLocalSnapshot();
  loadData(false, hasCachedData);

  const search = document.getElementById("filterSearch");
  search.addEventListener("input", () => {
    clearTimeout(filterDebounceTimer);
    filterDebounceTimer = setTimeout(() => {
      showAllRowsOverride = false;
      applyFilters();
    }, 200);
  });
});

async function loadData(forceRefresh = false, silentBackground = false) {
  // Cache-first: jika sudah ada data di memori dan bukan paksa refresh, render segera dari cache
  if (allRecords.length > 0 && !forceRefresh && !silentBackground) {
    applyFilters();
  }

  // Sinkron di background (tidak men-block tampilan)
  (async () => {
    try {
      const response = await callGasApi({ action: "getData", forceRefresh: Boolean(forceRefresh) });
      applyServerData(response);
      saveLocalSnapshot();
      if (!silentBackground || forceRefresh) showToast("Data Backlog berhasil diperbarui.", "success");
    } catch (error) {
      if (!silentBackground) {
        showToast(error.message, "error", "Koneksi Gagal");
      }
    }
    try {
      await loadFixedAssetCatalog(forceRefresh);
    } catch (_) { /* keep cache */ }
    try {
      await loadBacklogMaterialCatalog(forceRefresh);
    } catch (_) { /* keep cache */ }
  })();
}

function applyServerData(response) {
  if (Array.isArray(response.columns) && response.columns.length) backlogColumns = response.columns;
  allRecords = Array.isArray(response.records)
    ? response.records
    : Array.isArray(response.rows)
      ? response.rows
      : [];
  if (response.dropdowns && typeof response.dropdowns === "object") dropdownLists = response.dropdowns;
  populateFilterOptions();
  applyFilters();
  if (requestedLinkCode) {
    const linkedRecord = allRecords.find(record =>
      String(getRecordValue(record, "Link_Code") || "").trim() === requestedLinkCode.trim()
    );
    requestedLinkCode = "";
    if (linkedRecord) {
      selectedRowIndex = String(getRecordRowIndex(linkedRecord, 0));
      switchView("detail");
    } else {
      showToast("Backlog dengan Link_Code Work Order tersebut tidak ditemukan.", "error", "Backlog Tidak Ditemukan");
    }
  }
}

function getOptionList(key) {
  const options = dropdownLists[key];
  if (Array.isArray(options) && options.length) return options.map(value => String(value)).filter(Boolean);
  return FALLBACK_OPTIONS[key] || [];
}

function populateSelect(select, options, firstLabel, selectedValue = "") {
  if (!select) return;
  const values = [...new Set(options)];
  select.innerHTML = `<option value="">${escapeHtml(firstLabel)}</option>` +
    values.map(value => `<option value="${escapeHtml(value)}">${escapeHtml(value)}</option>`).join("");
  if (values.includes(selectedValue)) select.value = selectedValue;
}

function populateFilterOptions() {
  const definitions = [
    ["filterEvent", "Event", "Semua Event"],
    ["filterPriority", "Critical/Priorities", "Semua Priority"],
    ["filterMaterialStatus", "Material Status", "Semua Material Status"],
    ["filterStatus", "Status", "Semua Status"]
  ];
  definitions.forEach(([elementId, field, label]) => {
    const select = document.getElementById(elementId);
    const previousValue = select.value;
    const options = getOptionList(field);
    select.innerHTML = `<option value="ALL">${escapeHtml(label)}</option>` +
      options.map(value => `<option value="${escapeHtml(value)}">${escapeHtml(value)}</option>`).join("");
    if (options.includes(previousValue)) select.value = previousValue;
  });
  populateSelect(document.getElementById("fieldEvent"), getOptionList("Event"), "Pilih Event");
  populateSelect(document.getElementById("fieldPriority"), getOptionList("Critical/Priorities"), "Pilih Priority");
  populateSelect(document.getElementById("fieldMaterialStatus"), getOptionList("Material Status"), "Pilih Material Status");
  populateSelect(document.getElementById("fieldStatus"), getOptionList("Status"), "Pilih Status");
}

function getRecordValue(record, field) {
  const aliases = [field, BACKLOG_FIELD_KEYS[field]].filter(Boolean);
  for (const source of [record.fields, record]) {
    if (!source) continue;
    for (const key of aliases) {
      if (Object.prototype.hasOwnProperty.call(source, key)) return source[key] ?? "";
    }
  }
  return "";
}

function getRecordRowIndex(record, fallbackIndex) {
  return record.rowIndex ?? record._rowIndex ?? fallbackIndex;
}

function getDateText(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  let match = raw.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})/);
  if (match) return `${String(match[1]).padStart(2, "0")}/${String(match[2]).padStart(2, "0")}/${match[3]}`;
  match = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (match) return `${String(match[3]).padStart(2, "0")}/${String(match[2]).padStart(2, "0")}/${match[1]}`;
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return raw;
  return `${String(date.getDate()).padStart(2, "0")}/${String(date.getMonth() + 1).padStart(2, "0")}/${date.getFullYear()}`;
}

function getDateInputValue(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  let match = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (match) return `${match[1]}-${String(match[2]).padStart(2, "0")}-${String(match[3]).padStart(2, "0")}`;
  match = raw.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})/);
  if (match) return `${match[3]}-${String(match[2]).padStart(2, "0")}-${String(match[1]).padStart(2, "0")}`;
  return "";
}

function applyFilters() {
  const eventValue = document.getElementById("filterEvent").value;
  const priorityValue = document.getElementById("filterPriority").value;
  const materialValue = document.getElementById("filterMaterialStatus").value;
  const statusValue = document.getElementById("filterStatus").value;
  const query = document.getElementById("filterSearch").value.trim().toLowerCase();

  filteredRecords = allRecords.filter(record => {
    if (eventValue !== "ALL" && String(getRecordValue(record, "Event")) !== eventValue) return false;
    if (priorityValue !== "ALL" && String(getRecordValue(record, "Critical/Priorities")) !== priorityValue) return false;
    if (materialValue !== "ALL" && String(getRecordValue(record, "Material Status")) !== materialValue) return false;
    if (statusValue !== "ALL" && String(getRecordValue(record, "Status")) !== statusValue) return false;
    if (query) {
      const allValues = BACKLOG_EDITABLE_FIELDS.map(field => getRecordValue(record, field)).join(" ").toLowerCase();
      if (!allValues.includes(query)) return false;
    }
    return true;
  });

  updateKpis();
  renderBacklogList();
  renderBacklogTable();
  renderBacklogDetail();
}

function updateKpis() {
  let open = 0;
  let scheduled = 0;
  let finish = 0;
  let urgent = 0;
  filteredRecords.forEach(record => {
    const status = String(getRecordValue(record, "Status")).trim().toLowerCase();
    const priority = String(getRecordValue(record, "Critical/Priorities")).toLowerCase();
    if (status === "open") open++;
    if (status === "scheduled") scheduled++;
    if (["finish", "finished"].includes(status)) finish++;
    if (priority.includes("p3") || priority.includes("urgent")) urgent++;
  });
  document.getElementById("kpiTotal").textContent = filteredRecords.length;
  document.getElementById("kpiOpen").textContent = open;
  document.getElementById("kpiScheduled").textContent = scheduled;
  document.getElementById("kpiFinish").textContent = finish;
  document.getElementById("kpiUrgent").textContent = urgent;
  document.getElementById("backlogListCount").textContent = filteredRecords.length;
  document.getElementById("backlogSummaryMeta").textContent = `• ${filteredRecords.length} Backlog`;
}

function statusClass(value) {
  const status = String(value || "").trim().toLowerCase();
  if (["finish", "finished"].includes(status)) return "backlog-pill-finish";
  if (status.includes("schedule")) return "backlog-pill-scheduled";
  return "backlog-pill-open";
}

function statusRowClass(value) {
  const status = String(value || "").trim().toLowerCase();
  if (["finish", "finished"].includes(status)) return "backlog-row-finish";
  if (status === "scheduled" || status === "schedule") return "backlog-row-scheduled";
  return "";
}

function statusChecklistClass(value) {
  const status = String(value || "").trim().toLowerCase();
  if (["finish", "finished"].includes(status)) return "backlog-check-finish";
  if (status === "scheduled" || status === "schedule") return "backlog-check-scheduled";
  return "backlog-check-open";
}

function executionPlanRowClass(value, status) {
  if (["finish", "finished"].includes(String(status || "").trim().toLowerCase())) return "";
  const dateValue = getDateInputValue(value);
  if (!dateValue) return "";

  const parts = dateValue.split("-").map(Number);
  const executionDate = new Date(parts[0], parts[1] - 1, parts[2]);
  if (Number.isNaN(executionDate.getTime()) ||
      executionDate.getFullYear() !== parts[0] ||
      executionDate.getMonth() !== parts[1] - 1 ||
      executionDate.getDate() !== parts[2]) return "";
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const daysUntilExecution = Math.round((executionDate.getTime() - today.getTime()) / 86400000);
  if (daysUntilExecution < 0) return "backlog-row-execution-overdue";
  if (daysUntilExecution <= 3) return "backlog-row-execution-soon";
  return "";
}

function priorityClass(value) {
  const priority = String(value || "").toLowerCase();
  return priority.includes("p3") || priority.includes("urgent") ? "backlog-pill-priority" : "pill-info";
}

function renderBacklogList() {
  const container = document.getElementById("backlogListContainer");
  if (!filteredRecords.length) {
    container.innerHTML = `<div class="empty-box">Tidak ada Backlog ditemukan.</div>`;
    return;
  }
  container.innerHTML = filteredRecords.map((record, index) => {
    const rowIndex = getRecordRowIndex(record, index);
    const equipment = getRecordValue(record, "Equipment Name") || "(Tanpa Equipment Name)";
    const equipmentNo = getRecordValue(record, "Equipment No");
    const priority = getRecordValue(record, "Critical/Priorities");
    const status = getRecordValue(record, "Status");
    const documentNo = getRecordValue(record, "Document No");
    const dateFound = getDateText(getRecordValue(record, "Date Found"));
    const active = String(rowIndex) === String(selectedRowIndex) ? " active" : "";
    return `
      <div class="backlog-card${active}" data-row-index="${escapeHtml(String(rowIndex))}" onclick="selectBacklog(this.dataset.rowIndex)">
        <div class="backlog-card-head">
          <span class="backlog-card-title">${escapeHtml(equipment)}</span>
          <span class="backlog-pill ${statusClass(status)}">${escapeHtml(status || "Open")}</span>
        </div>
        <div class="backlog-card-sub">${escapeHtml(documentNo || "-")}</div>
        <div class="backlog-card-sub">${escapeHtml(equipmentNo || "-")}</div>
        <div class="backlog-card-meta">
          <span>${escapeHtml(dateFound || "-")}</span>
          <span class="backlog-pill ${priorityClass(priority)}">${escapeHtml(priority || "No Priority")}</span>
        </div>
      </div>
    `;
  }).join("");
}

function renderBacklogTable() {
  const tbody = document.getElementById("backlogTableBody");
  const showAllButton = document.getElementById("btnShowAllRows");
  if (!filteredRecords.length) {
    tbody.innerHTML = `<tr><td colspan="18" class="empty-box">Belum ada data Backlog.</td></tr>`;
    if (showAllButton) showAllButton.style.display = "none";
    return;
  }

  const truncated = !showAllRowsOverride && filteredRecords.length > INITIAL_RENDER_ROW_LIMIT;
  const rows = truncated ? filteredRecords.slice(0, INITIAL_RENDER_ROW_LIMIT) : filteredRecords;
  if (showAllButton) showAllButton.style.display = truncated ? "inline-flex" : "none";
  tbody.innerHTML = rows.map((record, index) => {
    const rowIndex = getRecordRowIndex(record, index);
    const values = [
      index + 1,
      getDateText(getRecordValue(record, "Date Found")),
      getRecordValue(record, "Document No"),
      getRecordValue(record, "Equipment No"),
      getRecordValue(record, "Equipment Name"),
      getRecordValue(record, "Type"),
      getRecordValue(record, "Event"),
      getRecordValue(record, "HM"),
      getRecordValue(record, "Critical/Priorities"),
      getRecordValue(record, "Execution Plan"),
      getRecordValue(record, "Est.Duration (Hours)"),
      getRecordValue(record, "Material Status"),
      getRecordValue(record, "Status"),
      getRecordValue(record, "Anomaly/WO Description"),
      getRecordValue(record, "Action Required"),
      getRecordValue(record, "Sparepart Need"),
      getRecordValue(record, "Remarks"),
      getDateText(getRecordValue(record, "Date Closed"))
    ];
    const cells = values.map((value, cellIndex) => {
      const isNarrative = [13, 14, 15].includes(cellIndex);
      const text = cellIndex === 12
        ? `<span class="backlog-pill ${statusClass(value)}">${escapeHtml(value || "Open")}</span>`
        : cellIndex === 8 && value
          ? `<span class="backlog-pill ${priorityClass(value)}">${escapeHtml(value)}</span>`
          : cellIndex === 9 && value
            ? `<span>${escapeHtml(getDateText(value))}</span>`
            : escapeHtml(isNarrative ? formatBacklogNarrative(value) : String(value ?? ""));
      let tdClasses = [];
      if (cellIndex === 13) tdClasses.push("backlog-wrap-cell");
      if (cellIndex === 14) tdClasses.push("backlog-action-cell");
      if (cellIndex === 15) tdClasses.push("backlog-sparepart-cell");
      if ([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 17].includes(cellIndex)) tdClasses.push("text-center");
      const classAttr = tdClasses.length ? ` class="${tdClasses.join(" ")}"` : "";
      return `<td${classAttr}>${text}</td>`;
    }).join("");
    const status = getRecordValue(record, "Status");
    const rowClasses = [
      "clickable-row",
      statusRowClass(status),
      executionPlanRowClass(getRecordValue(record, "Execution Plan"), status)
    ].filter(Boolean).join(" ");
    return `<tr class="${rowClasses}" onclick="selectBacklog('${escapeJs(String(rowIndex))}')">${cells}</tr>`;
  }).join("");
}

function showAllRows() {
  showAllRowsOverride = true;
  renderBacklogTable();
}

function prepareBacklogPrint() {
  if (printRestoreState) return;
  printRestoreState = { showAllRowsOverride: showAllRowsOverride };
  if (currentView === "all") {
    document.body.classList.add("backlog-print-all");
    showAllRowsOverride = true;
    renderBacklogTable();
  } else {
    document.body.classList.add("backlog-print-detail");
  }
}

function restoreBacklogAfterPrint() {
  if (!printRestoreState) return;
  document.body.classList.remove("backlog-print-all", "backlog-print-detail");
  showAllRowsOverride = printRestoreState.showAllRowsOverride;
  printRestoreState = null;
  renderBacklogTable();
}

function selectBacklog(rowIndex) {
  isInlineEditingBacklog = false;
  hideBacklogAssetPopup();
  selectedRowIndex = String(rowIndex);
  switchView("detail");
}

function switchView(mode) {
  currentView = mode;
  if (mode === "all") isInlineEditingBacklog = false;
  document.getElementById("viewAll").classList.toggle("active", mode === "all");
  document.getElementById("viewDetail").classList.toggle("active", mode === "detail");
  document.getElementById("tabBtnAll").classList.toggle("active", mode === "all");
  document.getElementById("tabBtnDetail").classList.toggle("active", mode === "detail");
  if (mode === "all") {
    document.getElementById("activeBacklogInfo").textContent = "Semua Backlog";
  } else if (selectedRowIndex === null && filteredRecords.length) {
    selectedRowIndex = String(getRecordRowIndex(filteredRecords[0], 0));
  }
  renderBacklogList();
  renderBacklogDetail();
}

async function renderBacklogDetail() {
  const container = document.getElementById("backlogDetailBody");
  if (!selectedRowIndex) {
    container.innerHTML = `<div class="empty-box">Pilih Backlog di panel kiri untuk melihat detail.</div>`;
    return;
  }
  const record = allRecords.find((item, index) => String(getRecordRowIndex(item, index)) === String(selectedRowIndex));
  if (!record) {
    container.innerHTML = `<div class="empty-box">Backlog tidak ditemukan.</div>`;
    return;
  }

  const equipment = getRecordValue(record, "Equipment Name") || "(Tanpa Equipment Name)";
  if (isInlineEditingBacklog) {
    const linkItems = getRecordValue(record, "Link_Items");
    const documentNo = getRecordValue(record, "Document No");
    const editableMrNo = !!String(getRecordValue(record, "Link_Code") || "").trim();

    // Cache-first: coba ambil dari localStorage cache berdasarkan Link_Items
    let cachedItems = null;
    if (linkItems) {
      cachedItems = getBacklogMaterialItemsCache(linkItems);
    }
    if (cachedItems && cachedItems.length > 0) {
      backlogMaterialItems = cachedItems;
    } else if (!backlogMaterialItems || backlogMaterialItems.length === 0) {
      backlogMaterialItems = [{ "MR No": "", "Material Code": "", "Item Name": "", "Item Size": "", Qty: "", Unit: "PCS", "Status Barang": "Waiting" }];
    }
    container.innerHTML = renderBacklogInlineEdit(record, backlogMaterialItems);
    bindBacklogAssetPicker(document.getElementById("backlogInlineForm"));
    bindBacklogStatusAutoFields(document.getElementById("backlogInlineForm"));
    bindDocumentNoAuto(document.getElementById("backlogInlineForm"), true);
    document.getElementById("activeBacklogInfo").textContent = `Edit Backlog: ${equipment}`;
    bindBacklogMaterialAutocomplete("blInlineMaterialItemsBody");

    // Sinkron di background dari server (tidak blocking tampilan)
    if (linkItems) {
      callGasApi({ action: "getBacklogItems", linkItems: linkItems, documentNo: documentNo })
        .then(response => {
          const items = Array.isArray(response.items) ? response.items : [];
          if (items.length > 0) {
            backlogMaterialItems = items;
            saveBacklogMaterialItemsCache(linkItems, items);
            const tbody = document.getElementById("blInlineMaterialItemsBody");
            if (tbody) {
              tbody.innerHTML = renderInlineMaterialRows(backlogMaterialItems, "blInlineMaterialItemsBody", editableMrNo);
              bindBacklogMaterialAutocomplete("blInlineMaterialItemsBody");
            }
          }
        })
        .catch(() => {
          // Biarkan data cache tetap ditampilkan
        });
    }
    return;
  }

  const compactFieldNames = new Set(["HM", "Critical/Priorities", "Execution Plan", "Est.Duration (Hours)"]);
  const detailCards = BACKLOG_EDITABLE_FIELDS
    .filter(field => field !== "Sparepart Need")
    .map(field => {
    const raw = getRecordValue(record, field);
    const value = field.includes("Date") || field === "Execution Plan" ? getDateText(raw) : String(raw ?? "");
    const isWide = ["Anomaly/WO Description", "Action Required", "Sparepart Need", "Remarks"].includes(field);
    const isNarrative = ["Anomaly/WO Description", "Action Required", "Sparepart Need"].includes(field);
    const displayValue = field === "Status"
      ? `${escapeHtml(value || "-")} <i class="bi bi-list-check backlog-status-check ${statusChecklistClass(value)}" aria-label="${escapeHtml(value || "Open")}"></i>`
      : escapeHtml(isNarrative ? formatBacklogNarrative(value) || "-" : value || "-");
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
  const fields = detailCards.filter(item => !compactFieldNames.has(item.field)).map(item => item.html).join("");

  const linkCode = getRecordValue(record, "Link_Code");
  const linkItems = getRecordValue(record, "Link_Items");
  const documentNo = getRecordValue(record, "Document No");
  let mrBtnHtml = `<button type="button" class="btn btn-primary btn-sm" onclick="openCreateMrFromBacklog('${escapeJs(String(selectedRowIndex))}')"><i class="bi bi-cart-plus"></i> Create Material Request</button>`;
  
  if (linkCode) {
    mrBtnHtml = `<button type="button" class="btn btn-ghost btn-sm" disabled title="Backlog dari Work Order. Gunakan Create MR dari Work Order."><i class="bi bi-cart-plus"></i> Create MR (dari WO)</button>`;
  }

  const blItemsHtml = `<section class="bl-detail-items-section">
      <div class="bl-detail-items-heading">
        <strong>Material Items</strong>
        <span>Item material terkait backlog ini.</span>
      </div>
      <div class="bl-detail-items-table-wrap">
        <table class="mr-table bl-detail-items-table">
          <thead><tr><th>No MR</th><th>Material Code</th><th>Item Name</th><th>Item Size</th><th>Qty</th><th>Unit</th><th>Status Barang</th></tr></thead>
          <tbody id="blDetailMaterialItemsBody">${renderBacklogDetailMaterialItems(linkItems)}</tbody>
        </table>
      </div>
    </section>`;

  container.innerHTML = `
    <div class="doc-summary-box">
      <div>
        <div class="backlog-detail-heading">${escapeHtml(equipment)}</div>
        <div class="backlog-card-sub">${escapeHtml(getRecordValue(record, "Equipment No") || "-")} · ${escapeHtml(getRecordValue(record, "Event") || "-")}</div>
      </div>
      <div class="backlog-detail-actions no-print">
        <button type="button" class="btn btn-ghost btn-sm" onclick="startInlineEditBacklog()"><i class="bi bi-pencil"></i> Edit</button>
        ${mrBtnHtml}
        <button type="button" class="btn btn-ghost btn-sm backlog-delete" onclick="confirmDeleteBacklog('${escapeJs(String(selectedRowIndex))}')"><i class="bi bi-trash3"></i> Hapus</button>
      </div>
    </div>
    <div class="backlog-detail-grid backlog-hm-summary-grid">${compactCards}</div>
    <div class="backlog-detail-grid">${fields}</div>
    ${blItemsHtml}
  `;
  document.getElementById("activeBacklogInfo").textContent = `Backlog: ${equipment}`;

  // Cache-first untuk tabel material items di view mode
  const detailTbody = document.getElementById("blDetailMaterialItemsBody");
  if (linkItems) {
    const cachedDetailItems = getBacklogMaterialItemsCache(linkItems);
    if (cachedDetailItems && cachedDetailItems.length > 0) {
      detailTbody.innerHTML = cachedDetailItems.map((item, index) => `
        <tr>
          <td>${escapeHtml(String(item["MR No"] || ""))}</td>
          <td>${escapeHtml(String(item["Material Code"] || ""))}</td>
          <td>${escapeHtml(String(item["Item Name"] || ""))}</td>
          <td>${escapeHtml(String(item["Item Size"] || ""))}</td>
          <td>${escapeHtml(String(item.Qty || ""))}</td>
          <td>${escapeHtml(String(item.Unit || ""))}</td>
          <td><span class="backlog-pill">${escapeHtml(String(item["Status Barang"] || ""))}</span></td>
        </tr>
      `).join("");
    }
  }

  // Sinkron di background dari server (tidak blocking tampilan)
  if (linkItems) {
    callGasApi({ action: "getBacklogItems", linkItems: linkItems, documentNo: documentNo })
      .then(response => {
        const items = Array.isArray(response.items) ? response.items : [];
        if (items.length > 0) {
          saveBacklogMaterialItemsCache(linkItems, items);
          const tbody = document.getElementById("blDetailMaterialItemsBody");
          if (tbody) {
            tbody.innerHTML = items.map((item, index) => `
              <tr>
                <td>${escapeHtml(String(item["MR No"] || ""))}</td>
                <td>${escapeHtml(String(item["Material Code"] || ""))}</td>
                <td>${escapeHtml(String(item["Item Name"] || ""))}</td>
                <td>${escapeHtml(String(item["Item Size"] || ""))}</td>
                <td>${escapeHtml(String(item.Qty || ""))}</td>
                <td>${escapeHtml(String(item.Unit || ""))}</td>
                <td><span class="backlog-pill">${escapeHtml(String(item["Status Barang"] || ""))}</span></td>
              </tr>
            `).join("");
          }
        }
      })
      .catch(() => {
        // Biarkan data cache tetap ditampilkan
      });
  } else if (detailTbody) {
    detailTbody.innerHTML = `<tr><td colspan="7" class="empty-box">Belum ada item material.</td></tr>`;
  }
}

function formatBacklogNarrative(value) {
  let text = String(value ?? "").replace(/\r\n?/g, "\n").replace(/[ \t]*\n[ \t]*/g, "\n");
  text = text.replace(/[ \t]+-[ \t]+/g, "\n- ");
  text = text.replace(/(^|[ \t]+)(\d{1,2}[.)])(?!\d)([ \t]*)/g, (match, separator, marker, spacing, offset) =>
    `${offset === 0 ? "" : "\n"}${marker}${spacing || " "}`
  );

  const hasBareNumberedList = /(?:^|[ \t])1[ \t]+\S[\s\S]*[ \t]2[ \t]+\S/.test(text);
  if (hasBareNumberedList) {
    text = text.replace(/(^|[ \t]+)(\d{1,2})([ \t]+)/g, (match, separator, marker, spacing, offset) =>
      `${offset === 0 ? "" : "\n"}${marker} `
    );
  }
  return text;
}

function renderBacklogInlineEdit(record, items = []) {
  const bottomDateFields = ["Execution Plan", "Date Closed"];
  const linkCode = String(getRecordValue(record, "Link_Code") || "").trim();
  const editableMrNo = !!linkCode;
  const fields = BACKLOG_EDITABLE_FIELDS.filter(field => field !== "Sparepart Need" && !bottomDateFields.includes(field)).map(field =>
    renderBacklogFormField(field, getRecordValue(record, field), "backlog-inline")
  ).join("");
  const dates = bottomDateFields.map(field =>
    renderBacklogFormField(field, getRecordValue(record, field), "backlog-inline")
  ).join("");
  return `
    <form id="backlogInlineForm" class="backlog-inline-form" onsubmit="submitBacklog(event)">
      <input type="hidden" name="rowIndex" value="${escapeHtml(String(selectedRowIndex))}" />
      <div class="doc-summary-box">
        <div>
          <div class="backlog-detail-heading">Mode Edit — ${escapeHtml(getRecordValue(record, "Equipment Name") || "Backlog")}</div>
          <div class="backlog-card-sub">Ubah field langsung di tab Detail Backlog.</div>
        </div>
        <div class="backlog-detail-actions no-print">
          <button type="button" class="btn btn-ghost btn-sm" onclick="cancelInlineEditBacklog()">Batal</button>
          <button type="submit" class="btn btn-primary btn-sm"><i class="bi bi-check2-circle"></i> Simpan Perubahan</button>
        </div>
      </div>
      <div class="backlog-inline-grid">${fields}</div>
      <div class="backlog-inline-date-grid">${dates}</div>
      ${renderInlineBacklogMaterialItems(items, editableMrNo)}
    </form>
  `;
}

function renderInlineMaterialRows(items, containerId, editableMrNo = false) {
  const rows = (Array.isArray(items) && items.length > 0 ? items : []).map((item, index) => `
    <tr class="bl-item-row" data-item-index="${index}">
      <td><input type="text" data-item-field="mrNo" value="${escapeHtml(String(item["MR No"] || item.mrNo || ""))}" ${editableMrNo ? "" : "readonly"} style="width:100%;font-size:12px;padding:4px 6px;${editableMrNo ? "border:1px solid #cbd5e1;border-radius:4px;background:#fff;" : "background:#f8fafc;border:1px solid #cbd5e1;border-radius:4px;"}" /></td>
      <td><input type="text" data-item-field="materialCode" value="${escapeHtml(String(item["Material Code"] || item.materialCode || ""))}" placeholder="Kode Material" style="width:100%;font-size:12px;padding:4px 6px;border:1px solid #cbd5e1;border-radius:4px;" /></td>
      <td><input type="text" data-item-field="itemName" value="${escapeHtml(String(item["Item Name"] || item.itemName || ""))}" placeholder="Nama Item" style="width:100%;font-size:12px;padding:4px 6px;border:1px solid #cbd5e1;border-radius:4px;" /></td>
      <td><input type="text" data-item-field="itemSize" value="${escapeHtml(String(item["Item Size"] || item.itemSize || ""))}" placeholder="Ukuran" style="width:100%;font-size:12px;padding:4px 6px;border:1px solid #cbd5e1;border-radius:4px;" /></td>
      <td><input type="number" data-item-field="qty" value="${escapeHtml(String(item.Qty || item.qty || ""))}" min="0" step="any" style="width:100%;font-size:12px;padding:4px 6px;border:1px solid #cbd5e1;border-radius:4px;" /></td>
      <td><input type="text" data-item-field="unit" value="${escapeHtml(String(item.Unit || item.unit || "PCS"))}" placeholder="PCS" style="width:100%;font-size:12px;padding:4px 6px;border:1px solid #cbd5e1;border-radius:4px;" /></td>
      <td><select data-item-field="statusBarang" style="width:100%;font-size:12px;padding:4px 6px;border:1px solid #cbd5e1;border-radius:4px;">
        <option value="Waiting" ${(item["Status Barang"] || item.statusBarang || "Waiting") === "Waiting" ? "selected" : ""}>Waiting</option>
        <option value="On Stock" ${(item["Status Barang"] || item.statusBarang || "Waiting") === "On Stock" ? "selected" : ""}>On Stock</option>
        <option value="Need Order" ${(item["Status Barang"] || item.statusBarang || "Waiting") === "Need Order" ? "selected" : ""}>Need Order</option>
        <option value="Ex-Used" ${(item["Status Barang"] || item.statusBarang || "Waiting") === "Ex-Used" ? "selected" : ""}>Ex-Used</option>
      </select></td>
      <td><button type="button" class="bl-btn-remove-item" onclick="removeBacklogMaterialItem(${index}, '${containerId}');return false" style="background:#dc2626;color:#fff;border:none;padding:4px 8px;font-size:11px;border-radius:4px;cursor:pointer;">×</button></td>
    </tr>
  `).join("");
  return rows;
}

function renderInlineBacklogMaterialItems(items, editableMrNo = false) {
  const rows = renderInlineMaterialRows(items, "blInlineMaterialItemsBody", editableMrNo);
  return `<section class="bl-detail-items-section">
    <div class="bl-detail-items-heading"><strong>Material Items</strong><span>Item material terkait backlog ini.</span></div>
    <div class="bl-detail-items-table-wrap">
      <table class="mr-table bl-detail-items-table">
        <thead><tr><th>No MR</th><th>Material Code</th><th>Item Name</th><th>Item Size</th><th>Qty</th><th>Unit</th><th>Status Barang</th><th>Aksi</th></tr></thead>
        <tbody id="blInlineMaterialItemsBody">${rows}</tbody>
      </table>
    </div>
    <div style="margin-top:8px; display:flex; gap:8px;">
      <button type="button" class="btn btn-success btn-sm" onclick="addBacklogMaterialItem('blInlineMaterialItemsBody')"><i class="bi bi-plus-lg"></i> Tambah Baris</button>
    </div>
  </section>`;
}

function renderBacklogFormField(field, value, prefix) {
  const id = `${prefix}-${field.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
  const label = field === "Critical/Priorities" ? "Critical / Priorities" : field;
  const common = `id="${id}" name="${escapeHtml(field)}" class="backlog-inline-input"`;
  let control;

  if (["Event", "Critical/Priorities", "Material Status", "Status"].includes(field)) {
    const options = [...new Set([...getOptionList(field), String(value || "")].filter(Boolean))];
    control = `<select ${common}><option value="">Pilih ${escapeHtml(label)}</option>${options.map(option =>
      `<option value="${escapeHtml(option)}" ${String(option) === String(value) ? "selected" : ""}>${escapeHtml(option)}</option>`
    ).join("")}</select>`;
  } else if (["Date Found", "Date Closed", "Execution Plan"].includes(field)) {
    control = `<input ${common} type="date" value="${escapeHtml(getDateInputValue(value))}" />`;
  } else if (field === "HM" || field === "Est.Duration (Hours)") {
    control = `<input ${common} type="number" min="0" step="any" value="${escapeHtml(String(value ?? ""))}" />`;
  } else if (["Anomaly/WO Description", "Action Required", "Sparepart Need", "Remarks"].includes(field)) {
    control = `<textarea ${common} rows="3">${escapeHtml(String(value ?? ""))}</textarea>`;
  } else {
    const isReadOnly = field === "Type";
    const placeholder = field === "Equipment No"
      ? 'placeholder="Ketik atau pilih dari Fixed Asset..." autocomplete="off"'
      : field === "Equipment Name"
        ? 'placeholder="Ketik atau pilih dari Fixed Asset..." autocomplete="off"'
        : "";
    control = `<input ${common} type="text" value="${escapeHtml(String(value ?? ""))}" ${isReadOnly ? "readonly" : ""} ${placeholder} />`;
  }

  return `<div class="backlog-inline-field"><label for="${id}">${escapeHtml(label)}</label>${control}</div>`;
}

function bindBacklogAssetPicker(form) {
  if (!form || form.dataset.assetPickerBound === "1") return;
  const equipmentNoInput = form.elements.namedItem("Equipment No");
  const equipmentNameInput = form.elements.namedItem("Equipment Name");
  const typeInput = form.elements.namedItem("Type");
  if (!equipmentNoInput || !equipmentNameInput || !typeInput) return;

  form.dataset.assetPickerBound = "1";
  const applyAsset = asset => {
    equipmentNoInput.value = asset.equipmentNo;
    equipmentNameInput.value = asset.equipmentName;
    typeInput.value = asset.type;
  };
  [
    { input: equipmentNoInput, key: "equipmentNo" },
    { input: equipmentNameInput, key: "equipmentName" }
  ].forEach(({ input, key }) => {
    input.addEventListener("focus", () => showBacklogAssetPopup(input));
    input.addEventListener("input", () => {
      const query = input.value.trim().toLowerCase();
      const exactMatches = query
        ? fixedAssetCatalog.filter(asset => String(asset[key] || "").trim().toLowerCase() === query)
        : [];
      if (exactMatches.length === 1) {
        applyAsset(exactMatches[0]);
        hideBacklogAssetPopup();
        return;
      }

      if (input === equipmentNoInput) {
        equipmentNameInput.value = "";
      } else {
        equipmentNoInput.value = "";
      }
      typeInput.value = "";
      showBacklogAssetPopup(input);
    });
  });
  form._applyBacklogAsset = applyAsset;
}

function showBacklogAssetPopup(input) {
  let popup = document.getElementById("backlogAssetSuggestPopup");
  if (!popup) {
    popup = document.createElement("div");
    popup.id = "backlogAssetSuggestPopup";
    popup.className = "backlog-asset-suggest";
    document.body.appendChild(popup);
  }
  activeBacklogAssetInput = input;

  const query = input.value.trim().toLowerCase();
  const matches = fixedAssetCatalog.filter(asset =>
    [asset.equipmentNo, asset.equipmentName, asset.type, asset.serialNo]
      .some(value => String(value || "").toLowerCase().includes(query))
  ).slice(0, 40);
  popup._matches = matches;

  if (!fixedAssetCatalog.length) {
    popup.innerHTML = `<div class="backlog-asset-empty">Katalog Fixed Asset belum tersedia.</div>`;
  } else if (!matches.length) {
    popup.innerHTML = `<div class="backlog-asset-empty">Fixed Asset tidak ditemukan.</div>`;
  } else {
    popup.innerHTML = matches.map((asset, index) => `
      <button type="button" class="backlog-asset-option" onmousedown="selectBacklogAssetFromPopup(${index});return false">
        <strong>${escapeHtml(asset.equipmentNo)}</strong>
        <span>${escapeHtml(asset.equipmentName || "-")}</span>
        <small>${escapeHtml([asset.type, asset.serialNo].filter(Boolean).join(" • ") || "-")}</small>
      </button>
    `).join("");
  }

  const rect = input.getBoundingClientRect();
  popup.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - 360))}px`;
  popup.style.top = `${Math.min(rect.bottom + 3, window.innerHeight - 260)}px`;
  popup.style.display = "block";
}

function selectBacklogAssetFromPopup(index) {
  const popup = document.getElementById("backlogAssetSuggestPopup");
  const input = activeBacklogAssetInput;
  const asset = popup && popup._matches ? popup._matches[index] : null;
  const form = input && input.closest("form");
  if (!asset || !form || typeof form._applyBacklogAsset !== "function") return;
  form._applyBacklogAsset(asset);
  hideBacklogAssetPopup();
}

function hideBacklogAssetPopup() {
  const popup = document.getElementById("backlogAssetSuggestPopup");
  if (popup) popup.style.display = "none";
  activeBacklogAssetInput = null;
}

function searchBacklogMaterialCatalog(query) {
  const q = String(query || "").trim().toLowerCase();
  if (!q) return backlogMaterialCatalog.slice(0, 40);
  const out = [];
  for (let i = 0; i < backlogMaterialCatalog.length; i++) {
    const m = backlogMaterialCatalog[i];
    if (
      String(m.code || "").toLowerCase().includes(q) ||
      String(m.itemName || "").toLowerCase().includes(q) ||
      String(m.itemSize || "").toLowerCase().includes(q)
    ) {
      out.push(m);
      if (out.length >= 40) break;
    }
  }
  return out;
}

function showBacklogMaterialSuggestPopup(input) {
  const popup = document.getElementById("backlogMaterialSuggestPopup");
  if (!popup) return;
  hideBacklogAssetPopup();
  activeBacklogMaterialInput = input;

  const query = input.value.trim().toLowerCase();
  const matches = searchBacklogMaterialCatalog(query);
  popup._matches = matches;

  if (!backlogMaterialCatalog.length) {
    popup.innerHTML = `<div class="backlog-material-empty">Katalog Material Code belum tersedia.</div>`;
  } else if (!matches.length) {
    popup.innerHTML = `<div class="backlog-material-empty">Material Code tidak ditemukan.</div>`;
  } else {
    popup.innerHTML = matches.map((mat, index) => `
      <button type="button" class="backlog-material-option" onmousedown="selectBacklogMaterialFromPopup(${index});return false">
        <strong>${escapeHtml(mat.code)}</strong>
        <span>${escapeHtml(mat.itemName || "-")}</span>
        <small>${escapeHtml([mat.partNo, mat.itemSize, mat.unit].filter(Boolean).join(" • ") || "-")}</small>
      </button>
    `).join("");
  }

  const rect = input.getBoundingClientRect();
  popup.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - 380))}px`;
  popup.style.top = `${Math.min(rect.bottom + 3, window.innerHeight - 270)}px`;
  popup.style.display = "block";
}

function selectBacklogMaterialFromPopup(index) {
  const popup = document.getElementById("backlogMaterialSuggestPopup");
  const input = activeBacklogMaterialInput;
  const mat = popup && popup._matches ? popup._matches[index] : null;
  if (!mat || !input) return;
  const row = input.closest("tr");
  if (!row) return;
  row.querySelector('[data-item-field="materialCode"]').value = mat.code;
  row.querySelector('[data-item-field="itemName"]').value = mat.itemName;
  row.querySelector('[data-item-field="itemSize"]').value = mat.itemSize || "";
  row.querySelector('[data-item-field="unit"]').value = mat.unit || "PCS";
  hideBacklogMaterialSuggestPopup();
}

function hideBacklogMaterialSuggestPopup() {
  const popup = document.getElementById("backlogMaterialSuggestPopup");
  if (popup) popup.style.display = "none";
  activeBacklogMaterialInput = null;
}

function bindBacklogMaterialAutocomplete(containerId) {
  const tbody = document.getElementById(containerId);
  if (!tbody) return;
  const bindInput = input => {
    if (input.dataset.backlogMaterialBound === "1") return;
    input.dataset.backlogMaterialBound = "1";

    const row = input.closest("tr");
    const applyExact = () => {
      const value = String(input.value || "").trim();
      if (!value) return;
      const field = input.getAttribute("data-item-field");
      let found = null;
      if (field === "materialCode") {
        found = backlogMaterialCatalog.find(m => String(m.code || "").toLowerCase() === value.toLowerCase());
      } else if (field === "itemName") {
        found = backlogMaterialCatalog.find(m => String(m.itemName || "").toLowerCase() === value.toLowerCase());
      }
      if (found && row) {
        row.querySelector('[data-item-field="materialCode"]').value = found.code;
        row.querySelector('[data-item-field="itemName"]').value = found.itemName;
        row.querySelector('[data-item-field="itemSize"]').value = found.itemSize || "";
        row.querySelector('[data-item-field="unit"]').value = found.unit || "PCS";
      }
    };

    input.addEventListener("focus", () => showBacklogMaterialSuggestPopup(input));
    input.addEventListener("input", () => {
      applyExact();
      showBacklogMaterialSuggestPopup(input);
    });
    input.addEventListener("blur", () => {
      setTimeout(hideBacklogMaterialSuggestPopup, 150);
    });
  };
  tbody.querySelectorAll('[data-item-field="materialCode"], [data-item-field="itemName"]').forEach(bindInput);
}

function startInlineEditBacklog() {
  isInlineEditingBacklog = true;
  switchView("detail");
}

function cancelInlineEditBacklog() {
  isInlineEditingBacklog = false;
  hideBacklogAssetPopup();
  renderBacklogDetail();
}

function openBacklogModal() {
  const form = document.getElementById("backlogForm");
  form.reset();
  populateFilterOptions();
  form.elements.namedItem("rowIndex").value = "";
  form.elements.namedItem("Date Found").value = new Date().toISOString().slice(0, 10);
  form.elements.namedItem("Status").value = "Open";

  bindBacklogStatusAutoFields(form);
  bindDocumentNoAuto(form, false);

  backlogMaterialItems = [{
    "MR No": "",
    "Material Code": "",
    "Item Name": "",
    "Item Size": "",
    Qty: "",
    Unit: "PCS",
    "Status Barang": "Waiting"
  }];
  renderBacklogMaterialItems("blMaterialItemsBody", backlogMaterialItems);

  const addBtn = document.getElementById("blAddItemButton");
  if (addBtn) {
    addBtn.onclick = () => addBacklogMaterialItem();
  }

  isInlineEditingBacklog = false;
  document.getElementById("backlogModal").classList.add("active");
}

function bindBacklogStatusAutoFields(form) {
  const dateClosed = form.elements.namedItem("Date Closed");
  const executionPlan = form.elements.namedItem("Execution Plan");
  const statusSelect = form.elements.namedItem("Status");
  if (!dateClosed || !executionPlan || !statusSelect) return;

  function updateStatus() {
    if (dateClosed.value.trim()) {
      statusSelect.value = "Finish";
    } else if (executionPlan.value.trim()) {
      statusSelect.value = "Scheduled";
    } else {
      statusSelect.value = "";
    }
  }

  dateClosed.addEventListener("change", updateStatus);
  executionPlan.addEventListener("change", updateStatus);

  updateStatus();
}

function bindDocumentNoAuto(form, isEdit) {
  const eventSelect = form.elements.namedItem("Event");
  const dateFound = form.elements.namedItem("Date Found");
  const docNoInput = form.elements.namedItem("Document No");
  if (!eventSelect || !dateFound || !docNoInput) return;

  function regenerate() {
    if (!isEdit && (!docNoInput.value || docNoInput.value.startsWith("BACKLOG/"))) {
      docNoInput.value = generateDocumentNo(eventSelect.value, dateFound.value || new Date().toISOString().slice(0, 10));
    }
  }

  eventSelect.addEventListener("change", regenerate);
  dateFound.addEventListener("change", regenerate);

  if (!isEdit) {
    docNoInput.value = generateDocumentNo(eventSelect.value, dateFound.value || new Date().toISOString().slice(0, 10));
  }
}

function bindBacklogMRNoAuto(form, isEdit) {
  const eventSelect = form.elements.namedItem("Event");
  const dateFound = form.elements.namedItem("Date Found");
  const mrNoInput = form.elements.namedItem("MR No");
  if (!eventSelect || !dateFound || !mrNoInput) return;

  function regenerate() {
    if (!isEdit && (!mrNoInput.value || mrNoInput.value.startsWith("BACKLOG-MR/"))) {
      mrNoInput.value = generateBacklogMRNo(eventSelect.value, dateFound.value || new Date().toISOString().slice(0, 10));
    }
  }

  eventSelect.addEventListener("change", regenerate);
  dateFound.addEventListener("change", regenerate);

  if (!isEdit) {
    mrNoInput.value = generateBacklogMRNo(eventSelect.value, dateFound.value || new Date().toISOString().slice(0, 10));
  }
}

function renderBacklogMaterialItems(containerId, items) {
  const tbody = document.getElementById(containerId);
  if (!tbody) return;
  const rows = (Array.isArray(items) && items.length > 0 ? items : items == null ? [{}] : []).map((item, index) => `
    <tr class="bl-item-row" data-item-index="${index}">
      <td><input type="text" data-item-field="mrNo" value="${escapeHtml(String(item["MR No"] || item.mrNo || ""))}" readonly style="width:100%;font-size:12px;padding:4px 6px;background:#f8fafc;border:1px solid #cbd5e1;border-radius:4px;" /></td>
      <td><input type="text" data-item-field="materialCode" value="${escapeHtml(String(item["Material Code"] || item.materialCode || ""))}" placeholder="Kode Material" style="width:100%;font-size:12px;padding:4px 6px;border:1px solid #cbd5e1;border-radius:4px;" /></td>
      <td><input type="text" data-item-field="itemName" value="${escapeHtml(String(item["Item Name"] || item.itemName || ""))}" placeholder="Nama Item" style="width:100%;font-size:12px;padding:4px 6px;border:1px solid #cbd5e1;border-radius:4px;" /></td>
      <td><input type="text" data-item-field="itemSize" value="${escapeHtml(String(item["Item Size"] || item.itemSize || ""))}" placeholder="Ukuran" style="width:100%;font-size:12px;padding:4px 6px;border:1px solid #cbd5e1;border-radius:4px;" /></td>
      <td><input type="number" data-item-field="qty" value="${escapeHtml(String(item.Qty || item.qty || ""))}" min="0" step="any" style="width:100%;font-size:12px;padding:4px 6px;border:1px solid #cbd5e1;border-radius:4px;" /></td>
      <td><input type="text" data-item-field="unit" value="${escapeHtml(String(item.Unit || item.unit || "PCS"))}" placeholder="PCS" style="width:100%;font-size:12px;padding:4px 6px;border:1px solid #cbd5e1;border-radius:4px;" /></td>
      <td><select data-item-field="statusBarang" style="width:100%;font-size:12px;padding:4px 6px;border:1px solid #cbd5e1;border-radius:4px;">
        <option value="Waiting" ${(item["Status Barang"] || item.statusBarang || "Waiting") === "Waiting" ? "selected" : ""}>Waiting</option>
        <option value="On Stock" ${(item["Status Barang"] || item.statusBarang || "Waiting") === "On Stock" ? "selected" : ""}>On Stock</option>
        <option value="Need Order" ${(item["Status Barang"] || item.statusBarang || "Waiting") === "Need Order" ? "selected" : ""}>Need Order</option>
        <option value="Ex-Used" ${(item["Status Barang"] || item.statusBarang || "Waiting") === "Ex-Used" ? "selected" : ""}>Ex-Used</option>
      </select></td>
      <td><button type="button" class="bl-btn-remove-item" onclick="removeBacklogMaterialItem(${index});return false" style="background:#dc2626;color:#fff;border:none;padding:4px 8px;font-size:11px;border-radius:4px;cursor:pointer;">×</button></td>
    </tr>
  `).join("");
  tbody.innerHTML = rows;
  bindBacklogMaterialAutocomplete(containerId);
}

function addBacklogMaterialItem(containerId = "blMaterialItemsBody") {
  const tbody = document.getElementById(containerId);
  if (tbody) {
    const rows = Array.from(tbody.querySelectorAll(".bl-item-row"));
    rows.forEach((row, i) => {
      const getVal = field => {
        const el = row.querySelector(`[data-item-field="${field}"]`);
        return el ? el.value.trim() : "";
      };
      if (backlogMaterialItems[i]) {
        backlogMaterialItems[i] = {
          "MR No": getVal("mrNo"),
          "Material Code": getVal("materialCode"),
          "Item Name": getVal("itemName"),
          "Item Size": getVal("itemSize"),
          Qty: getVal("qty"),
          Unit: getVal("unit"),
          "Status Barang": getVal("statusBarang")
        };
      }
    });
  }
  backlogMaterialItems.push({
    "MR No": "",
    "Material Code": "",
    "Item Name": "",
    "Item Size": "",
    Qty: "",
    Unit: "PCS",
    "Status Barang": "Waiting"
  });
  renderBacklogMaterialItems(containerId, backlogMaterialItems);
}

function removeBacklogMaterialItem(index, containerId = "blMaterialItemsBody") {
  const tbody = document.getElementById(containerId);
  if (tbody) {
    const rows = Array.from(tbody.querySelectorAll(".bl-item-row"));
    rows.forEach((row, i) => {
      const getVal = field => {
        const el = row.querySelector(`[data-item-field="${field}"]`);
        return el ? el.value.trim() : "";
      };
      if (backlogMaterialItems[i]) {
        backlogMaterialItems[i] = {
          "MR No": getVal("mrNo"),
          "Material Code": getVal("materialCode"),
          "Item Name": getVal("itemName"),
          "Item Size": getVal("itemSize"),
          Qty: getVal("qty"),
          Unit: getVal("unit"),
          "Status Barang": getVal("statusBarang")
        };
      }
    });
  }
  backlogMaterialItems.splice(index, 1);
  renderBacklogMaterialItems(containerId, backlogMaterialItems);
}

function padMaterialCode(code) {
  const text = String(code || "").trim();
  if (!text) return "";
  if (/^\d+$/.test(text)) return text.padStart(5, "0");
  return text;
}

function collectBacklogMaterialItems(containerId = "blMaterialItemsBody") {
  const tbody = document.getElementById(containerId);
  if (!tbody) return [];
  const rowElements = Array.from(tbody.querySelectorAll(".bl-item-row"));
  const items = rowElements.map(row => {
    const getVal = field => {
      const el = row.querySelector(`[data-item-field="${field}"]`);
      return el ? el.value.trim() : "";
    };
    return {
      "MR No": getVal("mrNo"),
      "Material Code": padMaterialCode(getVal("materialCode")),
      "Item Name": getVal("itemName"),
      "Item Size": getVal("itemSize"),
      Qty: getVal("qty"),
      Unit: getVal("unit"),
      "Status Barang": getVal("statusBarang")
    };
  }).filter(item => item["Material Code"] || item["Item Name"] || item.Qty || item["MR No"]);

  return items;
}

function formatSparepartNeed(items) {
  if (!items || !items.length) return "";
  return items.map(item => {
    const mrNo = String(item["MR No"] || item.mrNo || "").trim();
    const materialCode = String(item["Material Code"] || item.materialCode || "").trim();
    const itemName = String(item["Item Name"] || item.itemName || "").trim();
    const itemSize = String(item["Item Size"] || item.itemSize || "").trim();
    const qty = String(item.Qty || item.qty || "").trim();
    const unit = String(item.Unit || item.unit || "PCS").trim();
    return `-${mrNo},${materialCode},${itemName},${itemSize} (${qty} ${unit})`;
  }).join("\n");
}

function renderBacklogDetailMaterialItems(linkItems) {
  return `<tr><td colspan="7" class="empty-box">Memuat item material...</td></tr>`;
}

async function loadBacklogDetailItems(linkItems, documentNo = "", tbodyId = "blDetailMaterialItemsBody") {
  const tbody = document.getElementById(tbodyId);
  if (!tbody) return;
  linkItems = String(linkItems || "").trim();
  documentNo = String(documentNo || "").trim();

  if (!linkItems) {
    tbody.innerHTML = `<tr><td colspan="7" class="empty-box">Belum ada item material.</td></tr>`;
    return;
  }

  try {
    const response = await callGasApi({
      action: "getBacklogItems",
      linkItems: linkItems,
      documentNo: documentNo
    });
    if (!response) {
      tbody.innerHTML = `<tr><td colspan="7" class="empty-box backlog-error">Gagal memuat item material dari server.</td></tr>`;
      return;
    }
    const items = Array.isArray(response.items)
      ? response.items
      : Array.isArray(response.records)
        ? response.records
        : Array.isArray(response.data)
          ? response.data
          : Array.isArray(response.result)
            ? response.result
            : Array.isArray(response.backlogItems)
              ? response.backlogItems
              : Array.isArray(response.materialItems)
                ? response.materialItems
                : Array.isArray(response.rows)
                  ? response.rows
                  : [];
    if (!items.length && response && typeof response === "object") {
      const skipKeys = ["status", "success", "message", "dropdowns", "columns"];
      for (const key of Object.keys(response)) {
        if (skipKeys.includes(key)) continue;
        if (Array.isArray(response[key]) && response[key].length > 0) {
          items.push(...response[key]);
          break;
        }
      }
    }
    if (!items.length) {
      tbody.innerHTML = `<tr><td colspan="7" class="empty-box">Belum ada item material.</td></tr>`;
      return;
    }
    tbody.innerHTML = items.map((item, index) => `
      <tr>
        <td>${escapeHtml(String(item["MR No"] || ""))}</td>
        <td>${escapeHtml(String(item["Material Code"] || ""))}</td>
        <td>${escapeHtml(String(item["Item Name"] || ""))}</td>
        <td>${escapeHtml(String(item["Item Size"] || ""))}</td>
        <td>${escapeHtml(String(item.Qty || ""))}</td>
        <td>${escapeHtml(String(item.Unit || ""))}</td>
        <td><span class="backlog-pill">${escapeHtml(String(item["Status Barang"] || ""))}</span></td>
      </tr>
    `).join("");
  } catch (error) {
    tbody.innerHTML = `<tr><td colspan="7" class="empty-box backlog-error">${escapeHtml(error.message)}</td></tr>`;
  }
}

function closeBacklogModal() {
  document.getElementById("backlogModal").classList.remove("active");
}

async function submitBacklog(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const rowIndex = form.elements.namedItem("rowIndex").value;
  const fields = {};
  BACKLOG_EDITABLE_FIELDS.forEach(field => {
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

  // Isi Sparepart Need secara otomatis dari tabel Material Items sebelum validasi
  const materialContainerId = isInlineEditingBacklog ? "blInlineMaterialItemsBody" : "blMaterialItemsBody";

  const materialItemsForSparepart = collectBacklogMaterialItems(materialContainerId);
  if (materialItemsForSparepart !== null) {
    fields["Sparepart Need"] = formatSparepartNeed(materialItemsForSparepart);
  }

  // Validasi semua field wajib diisi, kecuali Date Closed dan Sparepart Need (diisi otomatis dari tabel Material Items)
  const requiredFields = BACKLOG_EDITABLE_FIELDS.filter(field => field !== "Date Closed" && field !== "Sparepart Need");
  for (const field of requiredFields) {
    if (!fields[field]) {
      return showToast(`Field "${field}" wajib diisi sebelum menyimpan.`, "error", "Data Tidak Lengkap");
    }
  }

  // Auto-set Status berdasarkan pengisian tanggal
  if (fields["Date Closed"]) {
    fields.Status = "Finish";
    const statusInput = form.elements.namedItem("Status");
    if (statusInput) statusInput.value = "Finish";
  } else if (fields["Execution Plan"]) {
    fields.Status = "Scheduled";
    const statusInput = form.elements.namedItem("Status");
    if (statusInput) statusInput.value = "Scheduled";
  }

  const assetHm = String(selectedAsset.hm ?? "").trim();
  if (fields.HM !== "" && assetHm !== "" &&
      Number.isFinite(Number(assetHm)) && Number(fields.HM) < Number(assetHm)) {
    return showToast(
      `HM Backlog (${fields.HM}) tidak boleh lebih kecil dari HM Fixed Asset (${assetHm}).`,
      "error",
      "HM Tidak Valid"
    );
  }

  for (const field of ["HM", "Est.Duration (Hours)"]) {
    if (fields[field] !== "" && (!Number.isFinite(Number(fields[field])) || Number(fields[field]) < 0)) {
      return showToast(`${field} harus berupa angka nol atau lebih.`, "error", "Nilai Tidak Valid");
    }
  }

  const status = fields.Status.trim().toLowerCase();
  if (["finish", "finished"].includes(status) && !fields["Date Closed"]) {
    return showToast("Date Closed wajib diisi saat Status Finish.", "error", "Tanggal Penutupan Wajib");
  }
  if (status === "scheduled" && !fields["Execution Plan"]) {
    return showToast("Execution Plan wajib diisi saat Status Scheduled.", "error", "Execution Plan Wajib");
  }

  const materialItems = collectBacklogMaterialItems(materialContainerId);
  if (materialItems === null) return;

  // Generate Link_Items saat backlog baru memiliki item, atau saat edit menambahkan item
  // ke backlog lama yang belum memiliki Link_Items.
  const existingRecord = rowIndex
    ? allRecords.find(record => String(getRecordRowIndex(record, 0)) === String(rowIndex))
    : null;
  const existingLinkItems = existingRecord ? String(getRecordValue(existingRecord, "Link_Items") || "").trim() : "";
  if (materialItems.length && (!rowIndex || !existingLinkItems)) {
    const abbr = EVENT_ABBR[fields.Event] || String(fields.Event).substring(0, 3).toUpperCase();
    const date = new Date(fields["Date Found"] || new Date().toISOString().slice(0, 10));
    const year = date.getFullYear();
    const month = toRoman(date.getMonth() + 1);
    let maxSeq = 0;
    allRecords.forEach(rec => {
      const li = String(getRecordValue(rec, "Link_Items") || "");
      const prefix = `BLI/${abbr}/${year}/${month}/`;
      if (li.startsWith(prefix)) {
        const seq = parseInt(li.replace(prefix, ""), 10);
        if (!isNaN(seq) && seq > maxSeq) maxSeq = seq;
      }
    });
    fields["Link_Items"] = `BLI/${abbr}/${year}/${month}/` + String(maxSeq + 1).padStart(5, "0");
  }

  if (form.id === "backlogForm") closeBacklogModal();
  hideBacklogAssetPopup();

  showSaveLoading(rowIndex ? "Memperbarui Backlog" : "Menyimpan Backlog");
  try {
    const response = await callGasApi({
      action: rowIndex ? "updateRecord" : "createRecord",
      record: { rowIndex: rowIndex || undefined, fields }
    });
    if (response.dropdowns && typeof response.dropdowns === "object") dropdownLists = response.dropdowns;
    saveLocalSnapshot();
    Swal.close();
    isInlineEditingBacklog = false;

    // response.records sudah segar dari server dan mencakup record yang baru tersimpan (termasuk Link_Items)
    let savedRecord = null;
    if (rowIndex) {
      savedRecord = response.records.find(rec => String(getRecordRowIndex(rec, 0)) === String(rowIndex));
    } else {
      savedRecord = response.records.find(rec => String(getRecordValue(rec, "Document No") || "") === String(fields["Document No"]));
    }

    // Muat ulang data untuk tampilan tabel (background, tidak men-block pengiriman item material)
    await loadData(false);
    selectedRowIndex = savedRecord ? String(getRecordRowIndex(savedRecord, 0)) : String(getRecordRowIndex(allRecords[allRecords.length - 1] || {}, allRecords.length - 1));
    applyFilters();
    switchView("detail");
    showToast(rowIndex ? "Backlog berhasil diperbarui." : "Backlog berhasil ditambahkan.", "success");

    if (materialItems.length) {
      const linkItems = savedRecord ? String(getRecordValue(savedRecord, "Link_Items") || "") : "";
      if (linkItems) {
        try {
          await callGasApi({
            action: "postBacklogMaterialItems",
            linkItems: linkItems,
            items: materialItems
          });
          saveBacklogMaterialItemsCache(linkItems, materialItems);
          const savedDocumentNo = savedRecord ? String(getRecordValue(savedRecord, "Document No") || "") : "";
          loadBacklogDetailItems(linkItems, savedDocumentNo);
        } catch (itemError) {
          Swal.fire({
            icon: "error",
            title: "Item Material Gagal Tersimpan",
            html: `<div style="text-align:left;">
              Backlog tersimpan, tetapi item material gagal dikirim ke Sheet Backlog Items.<br>
              <strong>${escapeHtml(itemError.message)}</strong><br><br>
              Buka kembali tab Detail Backlog untuk memuat ulang item material.
            </div>`,
            confirmButtonText: "Mengerti",
            buttonsStyling: false,
            customClass: { popup: "mr-confirm-popup", confirmButton: "mr-confirm-button" }
          });
        }
      } else {
        Swal.fire({
          icon: "warning",
          title: "Link_Items Tidak Tersedia",
          html: `<div style="text-align:left;">
            Backlog tersimpan, tetapi Link_Items tidak ditemukan pada record yang baru disimpan.<br>
            Item material tidak dapat dikirim tanpa Link_Items.
          </div>`,
          confirmButtonText: "Mengerti",
          buttonsStyling: false,
          customClass: { popup: "mr-confirm-popup", confirmButton: "mr-confirm-button" }
        });
      }
    }
  } catch (error) {
    Swal.fire({ icon: "error", title: "Gagal Simpan", text: error.message });
  }
}

function confirmDeleteBacklog(rowIndex) {
  const record = allRecords.find((item, index) => String(getRecordRowIndex(item, index)) === String(rowIndex));
  const equipment = record ? getRecordValue(record, "Equipment Name") : "";
  Swal.fire({
    title: "Hapus Backlog?",
    text: `Data ${equipment || "Backlog ini"} akan dihapus dari server.`,
    icon: "warning",
    showCancelButton: true,
    confirmButtonText: "Ya, Hapus",
    cancelButtonText: "Batal",
    buttonsStyling: false,
    customClass: {
      popup: "mr-confirm-popup",
      title: "mr-confirm-title",
      htmlContainer: "mr-confirm-html",
      actions: "mr-confirm-actions",
      confirmButton: "mr-confirm-button",
      cancelButton: "mr-cancel-button"
    }
  }).then(async result => {
    if (!result.isConfirmed) return;
    showSaveLoading("Menghapus Backlog");
    try {
      const response = await callGasApi({ action: "deleteRecord", rowIndex });
      if (!Array.isArray(response.records)) throw new Error("Respons hapus harus berisi daftar records terbaru.");
      allRecords = response.records;
      saveLocalSnapshot();
      selectedRowIndex = null;
      Swal.close();
      applyFilters();
      switchView("all");
      showToast("Backlog berhasil dihapus.", "success");
    } catch (error) {
      Swal.fire({ icon: "error", title: "Gagal Hapus", text: error.message });
    }
  });
}

function exportToExcel() {
  if (!filteredRecords.length) return showToast("Tidak ada data untuk diexport.", "info");
  if (!window.XLSX) return showToast("Library export Excel belum termuat.", "error");
  const data = [
    BACKLOG_EDITABLE_FIELDS,
    ...filteredRecords.map(record => BACKLOG_EDITABLE_FIELDS.map(field => getRecordValue(record, field)))
  ];
  const workbook = XLSX.utils.book_new();
  const worksheet = XLSX.utils.aoa_to_sheet(data);
  XLSX.utils.book_append_sheet(workbook, worksheet, "Backlog");
  XLSX.writeFile(workbook, `Backlog_${new Date().toISOString().slice(0, 10)}.xlsx`);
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
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/'/g, "&#39;");
}

function escapeJs(value) {
  return String(value).replace(/\\/g, "\\\\").replace(/'/g, "\\'").replace(/[\r\n]/g, " ");
}

async function openCreateMrFromBacklog(rowIndex) {
  const record = allRecords.find((item, index) => String(getRecordRowIndex(item, index)) === String(rowIndex));
  if (!record) return showToast("Backlog tidak ditemukan.", "error");

  const modal = document.getElementById("createMrFromBacklogModal");
  if (modal.classList.contains("active")) return;

  const documentNo = getRecordValue(record, "Document No") || "";
  const equipmentNo = getRecordValue(record, "Equipment No") || "";
  const equipmentName = getRecordValue(record, "Equipment Name") || "";
  const anomaly = getRecordValue(record, "Anomaly/WO Description") || "";
  const priorityValue = getRecordValue(record, "Critical/Priorities") || "";
  const eventValue = getRecordValue(record, "Event") || "";

  document.getElementById("createMrFromBacklogRowIndex").value = rowIndex;
  document.getElementById("blMrNo").value = "";
  document.getElementById("blMrDate").value = new Date().toISOString().slice(0, 10);
  document.getElementById("blMrPic").value = "";

  // Buka modal segera agar tidak terasa lag saat klik
  modal.classList.add("active");

  await populateMrDropdowns();

  // Isi otomatis Priority dan Event dari data backlog setelah dropdown terpopulasi
  const prioritySelect = document.getElementById("blMrPriority");
  const eventSelect = document.getElementById("blMrEvent");
  if (priorityValue && Array.from(prioritySelect.options).some(o => o.value === priorityValue)) prioritySelect.value = priorityValue;
  if (eventValue && Array.from(eventSelect.options).some(o => o.value === eventValue)) eventSelect.value = eventValue;

  // Ambil nomor MR dan item di latar belakang (non-blocking)
  const mrNoEl = document.getElementById("blMrNo");
  callExternalApi(getMaterialRequestApiUrl(), { action: "getNextMrNo" }, "Material Request")
    .then(res => { if (res && res.noMr && !mrNoEl.value) mrNoEl.value = res.noMr; })
    .catch(_ => {});

  const linkItems = getRecordValue(record, "Link_Items") || "";
  if (linkItems) {
    callGasApi({ action: "getBacklogItems", linkItems: linkItems, documentNo: documentNo })
      .then(response => {
        const items = Array.isArray(response.items) ? response.items : [];
        renderBlMrItems(items, equipmentNo, equipmentName, anomaly, documentNo);
      })
      .catch(_ => { renderBlMrItems([], equipmentNo, equipmentName, anomaly, documentNo); });
  } else {
    renderBlMrItems([], equipmentNo, equipmentName, anomaly, documentNo);
  }
}

function closeCreateMrFromBacklogModal() {
  document.getElementById("createMrFromBacklogModal").classList.remove("active");
}

async function populateMrDropdowns() {
  const merge = (server, cached) => Array.from(new Set(
    [...(server || []), ...(cached || [])]
      .map(value => String(value || "").trim())
      .filter(Boolean)
  ));

  const apply = () => {
    const cc = merge(mrDropdownLists.costCenter, null);
    const pr = merge(mrDropdownLists.priorities, null);
    const ev = merge(mrDropdownLists.event, null);
    fillSelectOptions("blMrCostCenter", cc, "Pilih Cost Center");
    fillSelectOptions("blMrPriority", pr, "Pilih Priority");
    fillSelectOptions("blMrEvent", ev, "Pilih Event");
  };

  // Sinkronisasi dari snapshot Material Request jika ada (data awal tanpa menunggu API)
  try {
    const snapshot = JSON.parse(localStorage.getItem("MTC_MATERIAL_REQUEST_DATA_SNAPSHOT_V1") || "null");
    const dropdowns = snapshot && snapshot.dropdowns;
    if (dropdowns) {
      mrDropdownLists = Object.assign({}, mrDropdownLists, dropdowns);
      apply();
    }
  } catch (_) {}

  // Ambil data terbaru langsung dari module Material Request (sheet Data kolom Cost Center dll)
  try {
    const response = await callExternalApi(getMaterialRequestApiUrl(), { action: "getData" }, "Material Request");
    if (response && response.dropdowns && typeof response.dropdowns === "object") {
      mrDropdownLists = Object.assign({}, mrDropdownLists, response.dropdowns);
      try {
        localStorage.setItem(MR_DROPDOWN_CACHE_KEY, JSON.stringify(mrDropdownLists));
      } catch (_) {}
      apply();
    }
  } catch (_) {
    // Gagal ambil dari API, tampilkan apa yang sudah ada dari cache/snapshot (kosong jika belum ada sama sekali)
  }
}

function fillSelectOptions(selectId, options, placeholder) {
  const select = document.getElementById(selectId);
  if (!select) return;
  const currentValue = select.value;
  select.innerHTML = `<option value="">${placeholder}</option>` + options.map(opt => `<option value="${escapeHtml(opt)}">${escapeHtml(opt)}</option>`).join("");
  if (options.includes(currentValue)) select.value = currentValue;
}

function parseSparepartNeed(text) {
  if (!text) return [];
  const lines = text.split("\n").map(l => l.trim()).filter(Boolean);
  const items = [];
  lines.forEach(line => {
    const match = line.match(/^[-•]?\s*([^\s]+(?:\s+[^\s]+)*)\s*\(Qty\s*([\d.]+)([^)]*)\)$/i);
    if (match) {
      items.push({
        materialCode: match[1].split(" ")[0],
        itemName: match[1].substring(match[1].indexOf(" ") + 1) || match[1],
        qty: parseFloat(match[2]) || 1,
        unit: match[3].trim() || "PCS"
      });
    } else {
      const parts = line.split(/\s+/);
      if (parts.length >= 2) {
        items.push({
          materialCode: parts[0],
          itemName: parts.slice(1).join(" "),
          qty: 1,
          unit: "PCS"
        });
      }
    }
  });
  return items;
}

function renderBlMrItems(items, equipmentNo, equipmentName, anomaly, documentNo) {
  const tbody = document.getElementById("blMrItemsBody");
  if (!items.length) {
    tbody.innerHTML = `<tr><td colspan="12" class="empty-box">Tidak ada item di Sparepart Need. Isi di Backlog terlebih dahulu.</td></tr>`;
    return;
  }

  const conditions = ["On Stock", "Need Order", "Ex-Used"];
  const statuses = ["Open", "Pending", "Done", "Close"];

  tbody.innerHTML = items.map((item, idx) => {
    const condition = String(item["Condition"] || item.condition || item.materialCondition || (parseFloat(item["Qty"] || 0) > 0 ? "Need Order" : "On Stock")).trim();
    const status = String(item["Status Barang"] || item.Status || item.status || (condition === "On Stock" ? "Close" : "Open")).trim();
    const qtyReceived = parseFloat(item.QtyReceived || item.qtyReceived || (condition === "On Stock" ? parseFloat(item["Qty"] || 0) : 0)) || 0;
    const remainingQty = Math.max(parseFloat(item["Qty"] || 0) - qtyReceived, 0);

    return `
      <tr data-idx="${idx}">
        <td class="text-center">${idx + 1}</td>
        <td><input type="text" class="inline-input" name="materialNo" value="${escapeHtml(String(item["Material Code"] || item.materialCode || item.materialNo || ""))}" required /></td>
        <td><input type="text" class="inline-input" name="itemName" value="${escapeHtml(String(item["Item Name"] || item.itemName || ""))}" required /></td>
        <td><input type="text" class="inline-input" name="itemSize" value="${escapeHtml(String(item["Item Size"] || item.itemSize || ""))}" /></td>
        <td><input type="number" class="inline-input text-center" name="qty" value="${parseFloat(item["Qty"] || item.qty || 0)}" min="0.01" step="any" required /></td>
        <td><input type="text" class="inline-input" name="unit" value="${escapeHtml(String(item["Unit"] || item.unit || "PCS"))}" /></td>
        <td>
          <select class="inline-select" name="materialCondition">
            ${conditions.map(c => `<option value="${c}" ${c === condition ? "selected" : ""}>${c}</option>`).join("")}
          </select>
        </td>
        <td><input type="text" class="inline-input" name="noPr" value="${escapeHtml(String(item["No PR"] || item.noPr || item.NoPR || ""))}" /></td>
        <td><input type="number" class="inline-input text-center" name="qtyReceived" value="${qtyReceived}" min="0" step="any" /></td>
        <td class="text-center fw-bold">${remainingQty}</td>
        <td>
          <select class="inline-select" name="status">
            ${statuses.map(s => `<option value="${s}" ${s === status ? "selected" : ""}>${s}</option>`).join("")}
          </select>
        </td>
        <td><input type="text" class="inline-input" name="remarks" value="${escapeHtml(String(item.Remarks || item.remarks || item["Remarks"] || `Backlog: ${documentNo} | ${equipmentNo} - ${equipmentName} | ${anomaly}`.substring(0, 200)))}" /></td>
      </tr>
    `;
  }).join("");

  attachBlMrItemListeners();
}

function attachBlMrItemListeners() {
  const tbody = document.getElementById("blMrItemsBody");
  tbody.querySelectorAll("tr[data-idx]").forEach(tr => {
    const condSelect = tr.querySelector("[name=materialCondition]");
    const qtyInput = tr.querySelector("[name=qty]");
    const qtyRecInput = tr.querySelector("[name=qtyReceived]");
    const statusSelect = tr.querySelector("[name=status]");
    const remCell = tr.querySelector("td:nth-child(10)");

    function recalc() {
      const qty = parseFloat(qtyInput.value) || 0;
      const condition = condSelect.value;
      let qtyRec = parseFloat(qtyRecInput.value) || 0;
      qtyRec = Math.min(Math.max(qtyRec, 0), qty);
      qtyRecInput.value = qtyRec;

      let status = statusSelect.value;
      if (condition === "On Stock") {
        qtyRecInput.value = qty;
        status = "Close";
      } else if (qtyRec >= qty && qty > 0) {
        status = "Close";
      } else if (qtyRec > 0) {
        status = "Pending";
      } else {
        status = "Open";
      }
      statusSelect.value = status;
      remCell.textContent = Math.max(qty - qtyRec, 0);
    }

    condSelect.addEventListener("change", recalc);
    qtyInput.addEventListener("input", recalc);
    qtyRecInput.addEventListener("input", recalc);
  });
}

async function submitCreateMrFromBacklog(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const rowIndex = form.elements.namedItem("rowIndex").value;
  const record = allRecords.find((item, index) => String(getRecordRowIndex(item, index)) === String(rowIndex));
  const documentNo = record ? getRecordValue(record, "Document No") : "";
  const equipmentNo = record ? getRecordValue(record, "Equipment No") || "" : "";
  const equipmentName = record ? getRecordValue(record, "Equipment Name") || "" : "";
  const noMr = form.elements.namedItem("noMr").value.trim();
  const date = form.elements.namedItem("date").value;
  const picRequest = form.elements.namedItem("picRequest").value.trim();
  const costCenter = form.elements.namedItem("costCenter").value.trim();
  const priorities = form.elements.namedItem("priorities").value;
  const eventName = form.elements.namedItem("event").value;

  if (!noMr || !date || !picRequest || !costCenter || !priorities || !eventName) {
    return showToast("No MR, Date, PIC, Cost Center, Priority, Event wajib diisi.", "error");
  }

  const tbody = document.getElementById("blMrItemsBody");
  const rows = tbody.querySelectorAll("tr[data-idx]");
  const items = [];
  rows.forEach(tr => {
    const qty = parseFloat(tr.querySelector("[name=qty]").value) || 0;
    if (qty <= 0) return;
    items.push({
      materialNo: tr.querySelector("[name=materialNo]").value.trim(),
      itemName: tr.querySelector("[name=itemName]").value.trim(),
      itemSize: tr.querySelector("[name=itemSize]").value.trim(),
      qty,
      unit: tr.querySelector("[name=unit]").value.trim(),
      materialCondition: tr.querySelector("[name=materialCondition]").value,
      noPr: tr.querySelector("[name=noPr]").value.trim(),
      qtyReceived: parseFloat(tr.querySelector("[name=qtyReceived]").value) || 0,
      remainingQty: Math.max(qty - (parseFloat(tr.querySelector("[name=qtyReceived]").value) || 0), 0),
      status: tr.querySelector("[name=status]").value,
      remarks: tr.querySelector("[name=remarks]").value.trim()
    });
  });

  if (!items.length) return showToast("Minimal 1 item dengan Qty > 0.", "error");

  showSaveLoading("Membuat Material Request");
  try {
    await callExternalApi(getMaterialRequestApiUrl(), {
      action: "createMR",
      mr: {
        date,
        description: anomaly,
        equipmentNo,
        equipmentName,
        picRequest,
        costCenter,
        noMr,
        priorities,
        event: eventName,
        status: "Open",
        items
      }
    }, "Material Request");

    closeCreateMrFromBacklogModal();
    Swal.close();
    showToast(`Material Request ${noMr} (${items.length} item) berhasil dibuat.`, "success");
  } catch (error) {
    Swal.close();
    Swal.fire({ icon: "error", title: "Gagal Buat MR", text: error.message });
  }
}