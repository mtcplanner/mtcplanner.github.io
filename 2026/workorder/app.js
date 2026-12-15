const API_STORAGE_KEY = "MTC_WORKORDER_GAS_URL";
const SNAPSHOT_STORAGE_KEY = "MTC_WORKORDER_DATA_SNAPSHOT_V1";
const BACKLOG_SNAPSHOT_KEY = "MTC_WORKORDER_BACKLOG_MAP_V1";
const MR_SNAPSHOT_STORAGE_KEY = "MTC_MR_DATA_SNAPSHOT_V1";
const DEFAULT_COST_CENTERS = ["Maintenance", "Welder"];
const DEFAULT_GAS_URL = "https://script.google.com/macros/s/AKfycby1Gs4UUB2lHwIqDFZ0_ZIHq5bnfyup8DtyQgkTIUBnOTlSclwjsPkM_kQX5snJ57Iaqw/exec";
const BACKLOG_GAS_URL = "https://script.google.com/macros/s/AKfycbyx6AJxSK14IgU0tPyC25--L7QnJmvc-Xvse_waTG7JcmM9Z_o2tIPosHzHGlm_c5SF/exec";
const MATERIAL_REQUEST_GAS_URL = "https://script.google.com/macros/s/AKfycbwttLz6xm9qegbnGOKeB2XDGSZ0bFBYL1nbucy0Q2KtUG_8ldr3Ot7B46VMC3hCBLzN/exec";
const MATERIAL_REQUEST_API_KEY = "MTC_MATERIAL_REQUEST_GAS_URL";
const BACKLOG_API_KEY = "MTC_BACKLOG_GAS_URL";
const FIELD_DEFS = [
  { key: "Tanggal WO", label: "Tanggal WO", type: "date" },
  { key: "WO No", label: "WO No", type: "text", required: true },
  { key: "Equipment No", label: "Equipment No", type: "text", assetField: "equipmentNo" },
  { key: "Serial No", label: "Serial No", type: "text", assetField: "serialNo" },
  { key: "Type", label: "Type", type: "text" },
  { key: "Equipment Name", label: "Equipment Name", type: "text", assetField: "equipmentName" },
  { key: "HM", label: "HM", type: "number" },
  { key: "Priorities", label: "Priorities", type: "select", options: "Priorities" },
  { key: "Work Order Desciption", label: "Work Order Description", type: "textarea", wide: true },
  { key: "Problem", label: "Problem", type: "textarea", wide: true },
  { key: "Detail Activity", label: "Detail Activity", type: "textarea", wide: true },
  { key: "Event", label: "Event", type: "select", options: "Event" },
  { key: "Start Plan Date", label: "Start Plan Date", type: "datetime-local" },
  { key: "Finish Plan Date", label: "Finish Plan Date", type: "datetime-local" },
  { key: "Start Actual Date", label: "Start Actual Date", type: "datetime-local" },
  { key: "Finish Actual Date", label: "Finish Actual Date", type: "datetime-local" },
  { key: "Planning Hours", label: "Planning Hours", type: "number", hideInCreate: true },
  { key: "Actual Hours", label: "Actual Hours", type: "number", hideInCreate: true },
  { key: "Status", label: "Status", type: "select", options: "Status" },
  { key: "Link_Code", label: "Link Code", type: "readonly", wide: true, hidden: true }
];

let allRecords = [];
let filteredRecords = [];
let dropdownLists = {};
let backlogByLinkCode = {};
let backlogDropdownLists = {};
let mrDropdownLists = {};
let activeBacklogModalState = { linkCode: "", record: null, isEditing: false };
let selectedRowNumber = null;
let currentView = "rekap";
let isInlineEditing = false;
let editDraft = null;
let editOriginal = null;
let editOriginalItems = [];
let dataSourceLabel = "Memuat data...";
let materialCatalog = [];
let fixedAssetCatalog = [];
let activeSuggestContext = null;
let isSubmittingMaterialRequest = false;
let existingMrNosCache = new Set();
let mrRecordsCache = [];

function generateNextWorkOrderNo() {
  var now = new Date();
  var year = now.getFullYear();
  var monthRoman = ["I","II","III","IV","V","VI","VII","VIII","IX","X","XI","XII"][now.getMonth()];
  var fmt = (woNumberFormat || "WO{year}-{seq:5}").trim();
  var seqDigits = 5;
  var mSeq = fmt.match(/\{seq:(\d+)\}/);
  if (mSeq) seqDigits = parseInt(mSeq[1], 10);
  var escaped = fmt.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  var regexStr = escaped
    .replace("\\{year\\}", String(year))
    .replace("\\{monthRoman\\}", monthRoman)
    .replace("\\{seq:" + seqDigits + "\\}", "(\\\\d+)");
  var pattern = new RegExp("^" + regexStr + "$", "i");
  var maxSeq = 0;
  for (var i = 0; i < allRecords.length; i++) {
    var woNo = String(getRecordValue(allRecords[i], "WO No") || "").trim();
    var m = woNo.match(pattern);
    if (m) {
      var seq = parseInt(m[1], 10);
      if (Number.isFinite(seq) && seq > maxSeq) maxSeq = seq;
    }
  }
  var seq = maxSeq + 1;
  var candidate = fmt.replace("{year}", String(year)).replace("{monthRoman}", monthRoman).replace(/\{seq:\d+\}/, String(seq).padStart(seqDigits, "0"));
let maxAttempts = 1000;
let attempt = 0;
while (findDuplicateWorkOrderNo(candidate) && attempt < maxAttempts) {
    seq = seq + 1;
    candidate = fmt.replace("{year}", String(year)).replace("{monthRoman}", monthRoman).replace(/\{seq:\d+\}/, String(seq).padStart(seqDigits, "0"));
    attempt++;
}
  return candidate;
}

let woNumberFormat = "WO{year}-{seq:5}";

async function syncWorkOrderData() {
  try {
    const fresh = await callGasApi({ action: "getData", forceRefresh: true });
    if (Array.isArray(fresh.records)) {
      allRecords = fresh.records;
      dropdownLists = fresh.dropdowns || {};
      saveLocalSnapshot();
      const woNoInput = document.querySelector('#createFields [data-edit-field="WO No"]');
      if (woNoInput && document.getElementById("createModal").classList.contains("active")) {
        woNoInput.value = generateNextWorkOrderNo();
      }
    }
  } catch (e) {
    console.warn("Sinkronisasi nomor WO gagal:", e);
  }
}

async function fetchWoNumberFormat() {
  try {
    const res = await callGasApi({ action: "getWoNumberFormat" });
    if (res && res.format) woNumberFormat = res.format;
  } catch (e) {}
}

async function openWoNumberFormatModal() {
  await fetchWoNumberFormat();
  const next = prompt("Format No WO (token: {year}, {seq:5}):", woNumberFormat);
  if (next === null) return;
  try {
    const res = await callGasApi({ action: "setWoNumberFormat", format: next.trim() });
    if (res && res.format) woNumberFormat = res.format;
    showToast("Format No WO disimpan.", "success");
  } catch (e) {
    showToast(e.message || "Gagal menyimpan format.", "error");
  }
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
  const isDev = resolveUserRole().toLowerCase() === "developer";
  const fmtBtn = document.getElementById("woNumberFormatButton");
  if (fmtBtn) fmtBtn.style.display = isDev ? "inline-flex" : "none";
  const apiBtn = document.getElementById("apiConfigButton");
  if (apiBtn) apiBtn.style.display = isDev ? "inline-flex" : "none";
}
function getApiUrl() {
  return (localStorage.getItem(API_STORAGE_KEY) || DEFAULT_GAS_URL).trim();
}

async function callGasApi(payload) {
  const url = getApiUrl();
  if (!url || !url.startsWith("https://script.google.com/")) {
    throw new Error("URL Web App GAS Work Order belum diatur. Atur URL melalui tombol API URL.");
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
    throw new Error("Gagal terhubung ke GAS Work Order. Periksa deployment Web App dan aksesnya.");
  }

  const text = await response.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch (error) {
    throw new Error("Respons GAS Work Order bukan JSON valid.");
  }
  if (!response.ok) throw new Error(`Permintaan GAS gagal (${response.status}).`);
  if (data.status === "error" || data.success === false) {
    throw new Error(data.message || "GAS Work Order melaporkan kegagalan.");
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

function normalizeCatalogItems(items) {
  return (Array.isArray(items) ? items : []).map(item => ({
    mrNo: (String(item.mrNo || "").trim() === "-" ? "" : String(item.mrNo || "").trim()),
    materialCode: String(item.materialCode || item.code || "").trim(),
    itemSize: String(item.itemSize || "").trim(),
    itemName: String(item.itemName || "").trim(),
    qty: item.qty == null ? "" : item.qty,
    unit: String(item.unit || "").trim(),
    statusBarang: String(item.statusBarang || item["Status Barang"] || "").trim()
  })).filter(item => item.materialCode || item.itemName || item.mrNo || item.qty !== "");
}

function getRecordItems(record) {
  if (record && Array.isArray(record.items)) return normalizeCatalogItems(record.items);
  const fields = record && record.fields ? record.fields : {};
  const splitLines = raw => String(raw == null ? "" : raw).split(/\r?\n/).map(v => v.trim());
  const mrParts = splitLines(fields["MR No"]);
  const codeParts = splitLines(fields["Material Code"]);
  const sizeParts = splitLines(fields["Item Size"]);
  const nameParts = splitLines(fields["Item Name"]);
  const qtyParts = splitLines(fields.Qty);
  const unitParts = splitLines(fields.Unit);
  const statusParts = splitLines(fields["Status Barang"]);
  const count = Math.max(mrParts.length, codeParts.length, nameParts.length, 1);
  const items = [];
  for (let i = 0; i < count; i++) {
    const cleanVal = v => (v === "-" ? "" : (v || ""));
    const statusVal = statusParts[i] === "Waiting" || statusParts[i] === "-" ? "" : (statusParts[i] || "");
    items.push({
      mrNo: cleanVal(mrParts[i]),
      materialCode: cleanVal(codeParts[i]),
      itemSize: cleanVal(sizeParts[i]),
      itemName: cleanVal(nameParts[i]),
      qty: qtyParts[i] === "-" ? "" : (qtyParts[i] == null ? "" : qtyParts[i]),
      unit: cleanVal(unitParts[i]),
      statusBarang: statusVal
    });
  }
  return normalizeCatalogItems(items);
}

function setCatalogRecords(catalogType, snapshot) {
  const records = Array.isArray(snapshot && snapshot.records) ? snapshot.records : [];
  if (catalogType === "materials") {
    materialCatalog = records.map(item => ({
      code: String(item.code || item.bmc || "").trim(),
      partNo: String(item.partNo || "").trim(),
      itemName: String(item.itemName || "").trim(),
      itemSize: String(item.itemSize || "").trim(),
      unit: String(item.unit || "").trim()
    })).filter(item => item.code || item.itemName);
  } else {
    fixedAssetCatalog = records.map(asset => ({
      equipmentNo: String(asset.equipmentNo || "").trim(),
      equipmentName: String(asset.equipmentName || "").trim(),
      type: String(asset.type || "").trim(),
      serialNo: String(asset.serialNo || "").trim(),
      hm: asset.hm == null ? "" : asset.hm
    })).filter(asset => asset.equipmentNo);
  }
}

function loadSharedCatalogs() {
  MTCFixedAssetCatalogCache.getSnapshot().then(snapshot => {
    if (!fixedAssetCatalog.length && snapshot) setCatalogRecords("assets", snapshot);
  }).catch(error => console.warn("Cache Fixed Asset belum tersedia.", error));
  MTCMaterialCatalogCache.getSnapshot().then(snapshot => {
    if (!materialCatalog.length && snapshot) setCatalogRecords("materials", snapshot);
  }).catch(error => console.warn("Cache Material Code belum tersedia.", error));

  MTCFixedAssetCatalogCache.loadCatalog({}).then(snapshot => {
    setCatalogRecords("assets", snapshot);
    if (snapshot.error) showToast(`Cache Fixed Asset dipakai; sinkronisasi gagal: ${snapshot.error}`, "error");
  }).catch(error => showToast(error.message, "error", "Katalog Fixed Asset"));
  MTCMaterialCatalogCache.loadCatalog({}).then(snapshot => {
    setCatalogRecords("materials", snapshot);
    if (snapshot.error) showToast(`Cache Material Code dipakai; sinkronisasi gagal: ${snapshot.error}`, "error");
  }).catch(error => showToast(error.message, "error", "Katalog Material Code"));
}

function escapeHtml(value) {
  return String(value == null ? "" : value).replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[char]);
}

function showToast(message, type = "success", title = "") {
  const container = document.getElementById("toastContainer");
  const toast = document.createElement("div");
  toast.className = `toast-card toast-${type}`;
  const icon = document.createElement("span");
  icon.className = "toast-icon";
  icon.textContent = type === "success" ? "✓" : type === "error" ? "✕" : "i";
  const content = document.createElement("div");
  const heading = document.createElement("div");
  heading.className = "toast-title";
  heading.textContent = title || (type === "success" ? "Berhasil" : type === "error" ? "Gagal" : "Informasi");
  const text = document.createElement("div");
  text.className = "toast-message";
  text.textContent = message;
  content.append(heading, text);
  toast.append(icon, content);
  container.appendChild(toast);
  setTimeout(() => toast.classList.add("show"), 10);
  setTimeout(() => {
    toast.classList.remove("show");
    setTimeout(() => toast.remove(), 350);
  }, 3600);
}

function confirmAction(title, text, confirmText, tone = "primary") {
  return Swal.fire({
    title,
    text,
    icon: tone === "danger" ? "warning" : "question",
    showCancelButton: true,
    confirmButtonText: confirmText,
    cancelButtonText: "Batal",
    buttonsStyling: false,
    customClass: {
      popup: "mr-confirm-popup",
      title: "mr-confirm-title",
      htmlContainer: "mr-confirm-html",
      actions: "mr-confirm-actions",
      confirmButton: `mr-confirm-button${tone === "danger" ? " wo-confirm-danger" : ""}`,
      cancelButton: "mr-cancel-button"
    }
  });
}

function showSaveLoading(title) {
  Swal.fire({
    title,
    html: '<div class="wo-loading-caption"><span></span>Mohon tunggu, data sedang diproses</div>',
    allowOutsideClick: false,
    allowEscapeKey: false,
    showConfirmButton: false,
    didOpen: () => Swal.showLoading()
  });
}

function getRecordValue(record, key) {
  return record && record.fields && record.fields[key] != null ? record.fields[key] : "";
}

function recordKey(record) {
  return String(record && record.rowNumber != null ? record.rowNumber : "");
}

function formatDate(value, fieldKey) {
  if (!value) return "-";
  const text = String(value).trim();
  if (!text) return "-";
  const datePart = text.slice(0, 10);
  const timePart = text.length > 11 ? text.slice(11, 16) : "";
  const parts = datePart.split("-");
  const dateStr = parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0]}` : datePart;
  if (fieldKey === "Tanggal WO") return dateStr;
  return timePart ? `${dateStr} ${timePart}` : dateStr;
}

function computeHours(startDate, finishDate) {
  if (!startDate || !finishDate) return "";
  const start = String(startDate).match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?$/);
  const finish = String(finishDate).match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?$/);
  if (!start || !finish) return "";
  const startMs = new Date(
    Number(start[1]), Number(start[2]) - 1, Number(start[3]),
    Number(start[4] || 0), Number(start[5] || 0)
  ).getTime();
  const finishMs = new Date(
    Number(finish[1]), Number(finish[2]) - 1, Number(finish[3]),
    Number(finish[4] || 0), Number(finish[5] || 0)
  ).getTime();
  const diffMs = finishMs - startMs;
  if (diffMs < 0) return "";
  const diffHours = diffMs / (1000 * 60 * 60);
  return Number.isFinite(diffHours) ? diffHours.toFixed(2) : "";
}

function findEditInput(fieldKey) {
  const containers = [document.getElementById("createForm"), document.getElementById("workOrderDetail")];
  for (const container of containers) {
    if (!container) continue;
    const inputs = container.querySelectorAll('[data-edit-field="' + fieldKey + '"]');
    if (inputs.length) return inputs[0];
  }
  return null;
}

function normalizeDateInput(value, includeTime = true) {
  if (!value) return "";
  const text = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) {
    if (!includeTime) return text.slice(0, 10);
    const timePart = text.length > 11 ? "T" + text.slice(11, 16) : "";
    return text.slice(0, 10) + timePart;
  }
  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) return "";
  const offset = parsed.getTimezoneOffset() * 60000;
  return new Date(parsed.getTime() - offset).toISOString().slice(0, includeTime ? 16 : 10);
}

function recalcWorkOrderHours() {
  const startPlan = findEditInput("Start Plan Date");
  const finishPlan = findEditInput("Finish Plan Date");
  const startActual = findEditInput("Start Actual Date");
  const finishActual = findEditInput("Finish Actual Date");
  if (startPlan && finishPlan) {
    const hours = computeHours(startPlan.value, finishPlan.value);
    if (hours !== "") {
      const el = findEditInput("Planning Hours");
      if (el && el.type !== "hidden") el.value = hours;
    }
  }
  if (startActual && finishActual) {
    const hours = computeHours(startActual.value, finishActual.value);
    if (hours !== "") {
      const el = findEditInput("Actual Hours");
      if (el && el.type !== "hidden") el.value = hours;
    }
  }
  // Auto-set Status menjadi "Finish" jika Finish Actual Date sudah diisi
  const statusInput = findEditInput("Status");
  if (finishActual && finishActual.value.trim()) {
    if (statusInput && statusInput.value !== "Finish") {
      statusInput.value = "Finish";
    }
  } else if (statusInput && statusInput.value !== "" && statusInput.value !== "Finish") {
    // Jika Finish Actual Date dikosongkan, kembalikan status ke kosong/memilih
    // (tidak di-reset ke default lain, biarkan user memilih)
  }
}

function saveLocalSnapshot() {
  try {
    localStorage.setItem(SNAPSHOT_STORAGE_KEY, JSON.stringify({
      savedAt: Date.now(),
      records: allRecords,
      dropdowns: dropdownLists
    }));
  } catch (error) {
    console.warn("Cache Work Order tidak dapat disimpan.", error);
  }
}

function restoreLocalSnapshot() {
  try {
    const raw = localStorage.getItem(SNAPSHOT_STORAGE_KEY);
    if (!raw) return false;
    const snapshot = JSON.parse(raw);
    if (!snapshot || !Array.isArray(snapshot.records) ||
        !snapshot.dropdowns || typeof snapshot.dropdowns !== "object") return false;
    allRecords = snapshot.records;
    dropdownLists = snapshot.dropdowns;
    dataSourceLabel = "Cache browser";
    renderDashboard();
    return true;
  } catch (error) {
    console.warn("Cache Work Order tidak dapat dibaca.", error);
    return false;
  }
}

function saveBacklogSnapshot() {
  try {
    localStorage.setItem(BACKLOG_SNAPSHOT_KEY, JSON.stringify({
      savedAt: Date.now(),
      byLinkCode: backlogByLinkCode,
      dropdowns: backlogDropdownLists
    }));
  } catch (error) {
    console.warn("Cache Backlog Work Order tidak dapat disimpan.", error);
  }
}

function restoreBacklogSnapshot() {
  try {
    const raw = localStorage.getItem(BACKLOG_SNAPSHOT_KEY);
    if (!raw) return;
    const snapshot = JSON.parse(raw);
    if (snapshot && snapshot.byLinkCode && typeof snapshot.byLinkCode === "object") {
      backlogByLinkCode = snapshot.byLinkCode;
    }
    if (snapshot && snapshot.dropdowns && typeof snapshot.dropdowns === "object") {
      backlogDropdownLists = snapshot.dropdowns;
    }
  } catch (error) {
    console.warn("Cache Backlog Work Order tidak dapat dibaca.", error);
  }
}

function applyBacklogRecords(records, dropdowns) {
  const map = {};
  (Array.isArray(records) ? records : []).forEach(item => {
    const linkCode = String((item && item.fields && item.fields.Link_Code) || "").trim();
    if (linkCode) map[linkCode] = item;
  });
  backlogByLinkCode = map;
  if (dropdowns && typeof dropdowns === "object") {
    backlogDropdownLists = dropdowns;
  }
  saveBacklogSnapshot();
}

function getLinkedBacklog(record) {
  const linkCode = String(getRecordValue(record, "Link_Code") || "").trim();
  return linkCode ? (backlogByLinkCode[linkCode] || null) : null;
}

function hasActiveBacklog(record) {
  const backlog = getLinkedBacklog(record);
  if (!backlog) return false;
  const status = String((backlog.fields || {}).Status || "").trim().toLowerCase();
  return status !== "finish" && status !== "finished";
}

async function loadBacklogStatuses() {
  try {
    const response = await callExternalApi(getBacklogApiUrl(), { action: "getData" }, "Backlog");
    if (Array.isArray(response.records)) {
      applyBacklogRecords(response.records, response.dropdowns);
      renderList();
      renderTable();
      if (!isInlineEditing) renderDetail();
      if (activeBacklogModalState.linkCode) {
        const refreshed = backlogByLinkCode[activeBacklogModalState.linkCode] || null;
        if (refreshed && !activeBacklogModalState.isEditing) {
          activeBacklogModalState.record = refreshed;
          renderBacklogModalContent();
        }
      }
    }
  } catch (error) {
    console.warn("Status Backlog belum dapat disinkronkan.", error);
  }
}

function applyServerData(data) {
  if (!Array.isArray(data.records) || !data.dropdowns || typeof data.dropdowns !== "object") {
    throw new Error("Respons GAS tidak menyertakan daftar Work Order dan pilihan dropdown yang valid.");
  }
  const previousSelected = getSelectedRecord();
  const previousLinkCode = previousSelected ? String(getRecordValue(previousSelected, "Link_Code") || "").trim() : "";

  allRecords = data.records;
  dropdownLists = data.dropdowns;
  dataSourceLabel = "Tersinkron dari server";

  if (previousLinkCode) {
    const matchedByLink = allRecords.find(record => String(getRecordValue(record, "Link_Code") || "").trim() === previousLinkCode);
    if (matchedByLink) {
      selectedRowNumber = recordKey(matchedByLink);
    }
  }
  if (selectedRowNumber && !allRecords.some(record => recordKey(record) === selectedRowNumber)) {
    selectedRowNumber = null;
    isInlineEditing = false;
    editDraft = null;
    editOriginal = null;
    editOriginalItems = [];
  }
  renderDashboard();
}

async function loadData(options = {}) {
  const settings = options || {};
  const button = document.getElementById("refreshButton");
  if (!settings.background) {
    button.disabled = true;
    button.innerHTML = '<i class="bi bi-arrow-repeat"></i> Memuat...';
  } else {
    dataSourceLabel = "Cache browser • menyinkronkan";
    updateMeta();
  }
  loadBacklogStatuses();
  try {
    const data = await callGasApi({ action: "getData", forceRefresh: Boolean(settings.forceRefresh) });
    applyServerData(data);
    saveLocalSnapshot();
    if (settings.showSuccess) showToast("Data Work Order berhasil diperbarui.", "success");
  } catch (error) {
    if (settings.background || allRecords.length) {
      dataSourceLabel = allRecords.length ? "Cache browser • sinkronisasi gagal" : "Sinkronisasi gagal";
      updateMeta();
      showToast(`Cache ditampilkan, tetapi sinkronisasi gagal: ${error.message}`, "error", "Sinkronisasi Gagal");
    } else {
      dataSourceLabel = "Data belum dimuat";
      updateMeta();
      showToast(error.message, "error", "Gagal Memuat Data");
      document.getElementById("workOrderTableBody").innerHTML =
        `<tr><td class="wo-empty wo-error" colspan="11">${escapeHtml(error.message)}</td></tr>`;
      document.getElementById("workOrderList").innerHTML =
        `<div class="wo-empty wo-error">${escapeHtml(error.message)}</div>`;
    }
  } finally {
    if (!settings.background) {
      button.disabled = false;
      button.innerHTML = '<i class="bi bi-arrow-clockwise"></i> Refresh Data';
    }
  }
}

function setFilterOptions(id, label, values) {
  const select = document.getElementById(id);
  const previous = select.value;
  const options = Array.from(new Set((values || []).map(value => String(value || "").trim()).filter(Boolean)));
  select.innerHTML = `<option value="ALL">${escapeHtml(label)}</option>` +
    options.map(value => `<option value="${escapeHtml(value)}">${escapeHtml(value)}</option>`).join("");
  if (options.includes(previous)) select.value = previous;
}

function populateFilters() {
  setFilterOptions("filterEvent", "Semua Event", dropdownLists.Event);
  setFilterOptions("filterPriority", "Semua Priorities", dropdownLists.Priorities);
  setFilterOptions("filterStatus", "Semua Status", dropdownLists.Status);
}

function updateKpis() {
  const openCount = allRecords.filter(record => !String(getRecordValue(record, "Status")).toLowerCase().includes("finish")).length;
  const urgentCount = allRecords.filter(record => {
    const priority = String(getRecordValue(record, "Priorities")).toLowerCase();
    return priority.includes("p3") || priority.includes("urgent");
  }).length;
  const hours = allRecords.reduce((sum, record) => sum + (Number(getRecordValue(record, "Planning Hours")) || 0), 0);
  document.getElementById("kpiTotal").textContent = allRecords.length.toLocaleString("id-ID");
  document.getElementById("kpiOpen").textContent = openCount.toLocaleString("id-ID");
  document.getElementById("kpiUrgent").textContent = urgentCount.toLocaleString("id-ID");
  document.getElementById("kpiHours").textContent = hours.toLocaleString("id-ID", { maximumFractionDigits: 2 });
}

function applyFilters() {
  const event = document.getElementById("filterEvent").value;
  const priority = document.getElementById("filterPriority").value;
  const status = document.getElementById("filterStatus").value;
  const query = document.getElementById("filterSearch").value.trim().toLowerCase();
  filteredRecords = allRecords.filter(record => {
    const fields = record.fields || {};
    return (event === "ALL" || String(fields.Event || "") === event) &&
      (priority === "ALL" || String(fields.Priorities || "") === priority) &&
      (status === "ALL" || String(fields.Status || "") === status) &&
      (!query || Object.values(fields).some(value => String(value == null ? "" : value).toLowerCase().includes(query)));
  });
  renderList();
  renderTable();
  updateKpis();
  renderDetail();
  document.getElementById("workOrderCount").textContent = filteredRecords.length.toLocaleString("id-ID");
}

function renderDashboard() {
  populateFilters();
  applyFilters();
  updateMeta();
}

function updateMeta() {
  document.getElementById("workOrderMeta").textContent =
    `${allRecords.length.toLocaleString("id-ID")} entri • ${dataSourceLabel}`;
}

function statusClass(value) {
  const status = String(value || "").toLowerCase();
  return status.includes("finish") ? "pill-done" :
    status.includes("process") ? "pill-info" :
      status.includes("waiting") ? "pill-pending" : "pill-open";
}

function renderList() {
  const list = document.getElementById("workOrderList");
  if (!filteredRecords.length) {
    list.innerHTML = `<div class="wo-empty">${allRecords.length ? "Tidak ada Work Order yang cocok." : "Belum ada data Work Order."}</div>`;
    return;
  }
  list.innerHTML = filteredRecords.map(record => {
    const fields = record.fields || {};
    const active = recordKey(record) === selectedRowNumber;
    return `
      <button type="button" class="mr-card-item wo-card-item${active ? " active" : ""}" data-select-row="${escapeHtml(recordKey(record))}">
        <span class="mr-card-top"><strong class="mr-no">${escapeHtml(fields["WO No"] || "WO tanpa nomor")}</strong><span class="pill-badge ${statusClass(fields.Status)}">${escapeHtml(fields.Status || "Belum diatur")}</span></span>
        <span class="mr-eq">${escapeHtml(fields["Equipment No"] || "-")} - ${escapeHtml(fields["Equipment Name"] || "Equipment belum diisi")}</span>
        <span class="mr-sub">${escapeHtml(fields.Event || "Tanpa Event")} • ${formatDate(fields["Tanggal WO"], "Tanggal WO")}</span>
      </button>`;
  }).join("");
}

function renderTable() {
  const tbody = document.getElementById("workOrderTableBody");
  if (!filteredRecords.length) {
    tbody.innerHTML = `<tr><td class="empty-box" colspan="11">${allRecords.length ? "Tidak ada data yang cocok dengan filter." : "Belum ada data Work Order."}</td></tr>`;
    return;
  }
  tbody.innerHTML = filteredRecords.map((record, index) => {
    const fields = record.fields || {};
    const selected = recordKey(record) === selectedRowNumber ? " selected" : "";
    const backlogHighlight = hasActiveBacklog(record) ? " wo-row-has-backlog" : "";
    return `<tr class="clickable-row${selected}${backlogHighlight}" data-select-row="${escapeHtml(recordKey(record))}">
      <td>${index + 1}</td><td>${formatDate(fields["Tanggal WO"], "Tanggal WO")}</td>
      <td><strong>${escapeHtml(fields["WO No"] || "-")}</strong></td>
      <td>${escapeHtml(fields["Equipment No"] || "-")}</td>
      <td>${escapeHtml(fields["Equipment Name"] || "-")}</td>
      <td class="wrap-cell">${escapeHtml(fields["Work Order Desciption"] || "-")}</td>
      <td><span class="pill-badge pill-urgent">${escapeHtml(fields.Priorities || "-")}</span></td>
      <td>${escapeHtml(fields.Event || "-")}</td><td>${formatDate(fields["Start Plan Date"], "Start Plan Date")}</td>
      <td>${formatDate(fields["Finish Plan Date"], "Finish Plan Date")}</td><td><span class="pill-badge ${statusClass(fields.Status)}">${escapeHtml(fields.Status || "-")}</span></td>
    </tr>`;
  }).join("");
}

function getSelectedRecord() {
  return allRecords.find(record => recordKey(record) === selectedRowNumber) || null;
}

function renderFieldInput(definition, value, disabled, prefix) {
  const id = `${prefix}_${FIELD_DEFS.indexOf(definition)}`;
  const isEdit = prefix.startsWith("edit");
  const controlClass = isEdit ? "inline-input" : "modal-input";
  const common = `id="${id}" data-edit-field="${escapeHtml(definition.key)}" ${definition.required ? "required" : ""} ${disabled ? "disabled" : ""}`;
  if (definition.type === "readonly") {
    return `<div class="wo-readonly">${escapeHtml(value || "-")}</div>`;
  }
  if (definition.type === "select") {
    const options = Array.isArray(dropdownLists[definition.options]) ? dropdownLists[definition.options] : [];
    const values = Array.from(new Set([...options, ...(value ? [String(value)] : [])]));
    return `<select ${common} class="${isEdit ? "inline-select" : "modal-input"}"><option value="">– Pilih –</option>${values.map(option =>
      `<option value="${escapeHtml(option)}" ${String(option) === String(value) ? "selected" : ""}>${escapeHtml(option)}</option>`
    ).join("")}</select>`;
  }
  if (definition.type === "textarea") {
    return `<textarea ${common} class="${controlClass}" rows="3">${escapeHtml(value)}</textarea>`;
  }
  const inputValue = definition.type === "date" ? normalizeDateInput(value, false) : (definition.type === "datetime-local" ? normalizeDateInput(value, true) : value);
  const step = definition.type === "number" ? 'min="0" step="any"' : "";
  const assetAttribute = definition.assetField ? `data-asset-field="${definition.assetField}" autocomplete="off"` : "";
  return `<input ${common} class="${controlClass}" type="${definition.type}" value="${escapeHtml(inputValue)}" ${step} ${assetAttribute}>`;
}

function renderMaterialItemRow(item, index, editable) {
  const row = normalizeCatalogItems([item])[0] || { mrNo: "", materialCode: "", itemName: "", qty: "", unit: "", statusBarang: "" };
  const isPosted = String(row.statusBarang || "").trim().toLowerCase() === "posted";
  if (!editable) {
    const statusBadge = isPosted
      ? '<span class="pill-badge pill-done">Posted</span>'
      : '<span class="pill-badge pill-pending">Waiting</span>';
    const actionHtml = isPosted
      ? '<span class="wo-posted-done" title="Sudah Posted"><i class="bi bi-check2-circle"></i></span>'
      : `<button class="btn btn-success btn-xs wo-post-btn" type="button" data-item-action="post" data-item-index="${index}" title="Tandai barang Posted">Posted</button>`;
    return `<tr class="wo-item-row">
      <td>${escapeHtml(row.mrNo || "-")}</td><td>${escapeHtml(row.materialCode || "-")}</td>
      <td>${escapeHtml(row.itemName || "-")}</td><td>${escapeHtml(row.itemSize || "-")}</td>
      <td>${escapeHtml(row.qty === "" ? "-" : row.qty)}</td>
      <td>${escapeHtml(row.unit || "-")}</td><td class="text-center">${statusBadge}</td><td class="text-center">${actionHtml}</td>
    </tr>`;
  }
  return `<tr class="wo-item-row">
    <td><input class="wo-item-mrno" data-item-field="mrNo" value="${escapeHtml(row.mrNo)}" aria-label="No MR item ${index + 1}"></td>
    <td><input class="wo-item-code" data-item-field="materialCode" value="${escapeHtml(row.materialCode)}" autocomplete="off" aria-label="Material Code item ${index + 1}"></td>
    <td><input class="wo-item-name" data-item-field="itemName" value="${escapeHtml(row.itemName)}" autocomplete="off" aria-label="Nama item ${index + 1}"></td>
    <td><input class="wo-item-size" data-item-field="itemSize" value="${escapeHtml(row.itemSize)}" autocomplete="off" aria-label="Item Size item ${index + 1}"></td>
    <td><input class="wo-item-qty" data-item-field="qty" type="number" min="0" step="any" value="${escapeHtml(row.qty)}" aria-label="Qty item ${index + 1}"></td>
    <td><input class="wo-item-unit" data-item-field="unit" value="${escapeHtml(row.unit)}" aria-label="Unit item ${index + 1}"></td>
    <td>
      <select class="wo-item-status" data-item-field="statusBarang" aria-label="Status Barang item ${index + 1}">
        <option value="" ${!isPosted ? "selected" : ""}>Waiting</option>
        <option value="Posted" ${isPosted ? "selected" : ""}>Posted</option>
      </select>
    </td>
    <td><button class="btn-icon del" type="button" data-item-action="remove" aria-label="Hapus baris item"><i class="bi bi-x-lg"></i></button></td>
  </tr>`;
}

function renderMaterialRows(tbody, items, editable) {
  if (!tbody) return;
  const rows = normalizeCatalogItems(items);
  tbody.innerHTML = (rows.length ? rows : [{}]).map((item, index) =>
    renderMaterialItemRow(item, index, editable)
  ).join("");
}

function renderDetailMaterialSection(items, editable) {
  const rows = normalizeCatalogItems(items);
  const body = rows.length
    ? rows.map((item, index) => renderMaterialItemRow(item, index, editable)).join("")
    : editable
      ? renderMaterialItemRow({}, 0, true)
      : '<tr><td colspan="7" class="empty-box">Belum ada item material.</td></tr>';
  return `<section class="wo-items-section wo-detail-items">
    <div class="wo-items-heading">
      <div><strong>Material / MR</strong><span>Item terkait Work Order ini.</span></div>
      ${editable ? '<button type="button" class="btn btn-success btn-sm" data-item-action="add"><i class="bi bi-plus-lg"></i> Tambah Baris</button>' : ""}
    </div>
    <div class="wo-items-scroll">
      <table class="mr-table wo-items-table">
        <thead><tr><th>No MR</th><th>Material Code</th><th>Item Name</th><th>Item Size</th><th>Qty</th><th>Unit</th><th>Status Barang</th><th>Aksi</th></tr></thead>
        <tbody id="detailMaterialItemsBody">${body}</tbody>
      </table>
    </div>
  </section>`;
}

function collectMaterialItems(container) {
  return Array.from(container.querySelectorAll(".wo-item-row")).map(row => ({
    mrNo: row.querySelector('[data-item-field="mrNo"]')?.value.trim() || "",
    materialCode: row.querySelector('[data-item-field="materialCode"]')?.value.trim() || "",
    itemSize: row.querySelector('[data-item-field="itemSize"]')?.value.trim() || "",
    itemName: row.querySelector('[data-item-field="itemName"]')?.value.trim() || "",
    qty: row.querySelector('[data-item-field="qty"]')?.value.trim() || "",
    unit: row.querySelector('[data-item-field="unit"]')?.value.trim() || "",
    statusBarang: row.querySelector('[data-item-field="statusBarang"]')?.value.trim() || ""
  })).filter(item => item.materialCode || item.itemName || item.mrNo || item.qty !== "");
}

function setLegacyItemFields(fields, items) {
  const cleanItems = normalizeCatalogItems(items);
  if (!cleanItems.length) {
    fields["MR No"] = "";
    fields["Material Code"] = "";
    fields["Item Name"] = "";
    fields.Qty = "";
    fields.Unit = "";
    fields["Status Barang"] = "";
    return;
  }
  if (cleanItems.length === 1) {
    fields["MR No"] = cleanItems[0].mrNo || "";
    fields["Material Code"] = cleanItems[0].materialCode || "";
    fields["Item Size"] = cleanItems[0].itemSize || "";
    fields["Item Name"] = cleanItems[0].itemName || "";
    fields.Qty = cleanItems[0].qty == null ? "" : cleanItems[0].qty;
    fields.Unit = cleanItems[0].unit || "";
    fields["Status Barang"] = cleanItems[0].statusBarang || "";
    return;
  }
  fields["MR No"] = cleanItems.map(it => it.mrNo || "-").join("\n");
  fields["Material Code"] = cleanItems.map(it => it.materialCode || "-").join("\n");
  fields["Item Size"] = cleanItems.map(it => it.itemSize || "-").join("\n");
  fields["Item Name"] = cleanItems.map(it => it.itemName || "-").join("\n");
  fields.Qty = cleanItems.map(it => (it.qty === "" || it.qty == null ? "-" : String(it.qty))).join("\n");
  fields.Unit = cleanItems.map(it => it.unit || "-").join("\n");
  fields["Status Barang"] = cleanItems.map(it => it.statusBarang || "Waiting").join("\n");
}

function validateMaterialItems(items) {
  for (let index = 0; index < items.length; index++) {
    const item = items[index];
    if (Boolean(item.materialCode) !== Boolean(item.itemName)) {
      showToast(`Baris item ${index + 1}: Material Code dan Item Name harus diisi berpasangan.`, "error", "Validasi Item");
      return false;
    }
    if (item.materialCode && (item.qty === "" || !Number.isFinite(Number(item.qty)) || Number(item.qty) <= 0)) {
      showToast(`Qty item ${index + 1} harus lebih besar dari nol.`, "error", "Validasi Item");
      return false;
    }
    if (item.qty !== "" && (!Number.isFinite(Number(item.qty)) || Number(item.qty) < 0)) {
      showToast(`Qty item ${index + 1} harus berupa angka nol atau lebih.`, "error", "Validasi Item");
      return false;
    }
  }
  return true;
}

function getSuggestPopup(type) {
  return document.getElementById(type === "asset" ? "assetSuggestPopup" : "materialSuggestPopup");
}

function positionSuggestPopup(popup, input) {
  if (!popup || !input || !input.isConnected) return false;
  const rect = input.getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0) return false;
  if (rect.bottom < 0 || rect.top > window.innerHeight) return false;
  const popupHeight = Math.min(popup.offsetHeight || 260, 260);
  const belowTop = rect.bottom + 3;
  const top = belowTop + popupHeight <= window.innerHeight - 8
    ? belowTop
    : Math.max(8, rect.top - popupHeight - 3);
  popup.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - popup.offsetWidth - 8))}px`;
  popup.style.top = `${top}px`;
  return true;
}

function repositionActiveSuggestPopup() {
  if (!activeSuggestContext) return;
  const popup = getSuggestPopup(activeSuggestContext.type);
  if (!popup || popup.hidden) return;
  if (!positionSuggestPopup(popup, activeSuggestContext.input)) {
    hideSuggestPopups();
  }
}

function showSuggestPopup(type, input) {
  const popup = getSuggestPopup(type);
  if (!popup || !input) return;
  const query = input.value.trim().toLowerCase();
  const source = type === "asset" ? fixedAssetCatalog : materialCatalog;
  const matches = source.filter(record => {
    const values = type === "asset"
      ? [record.equipmentNo, record.equipmentName, record.serialNo, record.type]
      : [record.code, record.partNo, record.itemName, record.itemSize];
    return !query || values.some(value => String(value || "").toLowerCase().includes(query));
  }).slice(0, 50);

  activeSuggestContext = { type, input, matches };
  if (!source.length || !matches.length) {
    popup.innerHTML = `<div class="wo-suggest-empty">${source.length ? "Tidak ada hasil yang cocok." : "Katalog belum tersedia."}</div>`;
  } else {
    popup.innerHTML = matches.map((record, index) => {
      if (type === "asset") {
        return `<button type="button" class="wo-suggest-option" data-suggest-index="${index}">
          <strong>${escapeHtml(record.equipmentNo || "-")} · ${escapeHtml(record.equipmentName || "-")}</strong>
          <span>${escapeHtml(record.serialNo || "-")} · ${escapeHtml(record.type || "-")}</span>
        </button>`;
      }
      return `<button type="button" class="wo-suggest-option" data-suggest-index="${index}">
        <strong>${escapeHtml(record.code || "-")} · ${escapeHtml(record.itemName || "-")}</strong>
        <span>${escapeHtml([record.partNo, record.itemSize, record.unit].filter(Boolean).join(" · ") || "-")}</span>
      </button>`;
    }).join("");
  }

  popup.hidden = false;
  positionSuggestPopup(popup, input);
}

function hideSuggestPopups() {
  document.getElementById("assetSuggestPopup").hidden = true;
  document.getElementById("materialSuggestPopup").hidden = true;
  activeSuggestContext = null;
}

function chooseSuggestion(index) {
  if (!activeSuggestContext) return;
  const { type, input, matches } = activeSuggestContext;
  const record = matches[index];
  if (!record) return;
  if (type === "asset") {
    const container = input.closest("#createForm, #workOrderDetail");
    const values = {
      "Equipment No": record.equipmentNo,
      "Serial No": record.serialNo,
      Type: record.type,
      "Equipment Name": record.equipmentName,
      HM: record.hm
    };
    Object.keys(values).forEach(key => {
      const field = container && container.querySelector(`[data-edit-field="${key}"]`);
      if (field) field.value = values[key] == null ? "" : values[key];
    });
  } else {
    const row = input.closest(".wo-item-row");
    if (row) {
      row.querySelector('[data-item-field="materialCode"]').value = record.code || "";
      row.querySelector('[data-item-field="itemSize"]').value = record.itemSize || "";
      row.querySelector('[data-item-field="itemName"]').value = record.itemName || "";
      row.querySelector('[data-item-field="unit"]').value = record.unit || "";
    }
  }
  hideSuggestPopups();
}

function handleAutocompleteFocus(event) {
  const input = event.target;
  if (input.matches("[data-asset-field]")) {
    showSuggestPopup("asset", input);
  } else if (input.matches(".wo-item-code, .wo-item-name")) {
    showSuggestPopup("material", input);
  }
}

function handleAutocompleteInput(event) {
  const input = event.target;
  if (input.matches("[data-asset-field]")) {
    showSuggestPopup("asset", input);
  } else if (input.matches(".wo-item-code, .wo-item-name")) {
    const row = input.closest(".wo-item-row");
    if (row && input.matches(".wo-item-code")) {
      row.querySelector(".wo-item-name").value = "";
      row.querySelector(".wo-item-size").value = "";
      row.querySelector(".wo-item-unit").value = "";
    } else if (row) {
      row.querySelector(".wo-item-code").value = "";
      row.querySelector(".wo-item-size").value = "";
      row.querySelector(".wo-item-unit").value = "";
    }
    showSuggestPopup("material", input);
  }
}

function addMaterialItemRow(containerId) {
  const tbody = document.getElementById(containerId);
  if (!tbody) return;
  const rows = collectMaterialItems(tbody);
  rows.push({ mrNo: "", materialCode: "", itemSize: "", itemName: "", qty: 1, unit: "", statusBarang: "" });
  renderMaterialRows(tbody, rows, true);
}

function renderDetail() {
  const detail = document.getElementById("workOrderDetail");
  const record = getSelectedRecord();
  const isDetail = currentView === "detail";
  document.getElementById("tabRekap").classList.toggle("active", !isDetail);
  document.getElementById("tabDetail").classList.toggle("active", isDetail);
  document.getElementById("tabRekap").setAttribute("aria-selected", String(!isDetail));
  document.getElementById("tabDetail").setAttribute("aria-selected", String(isDetail));
  document.getElementById("rekapView").classList.toggle("active", !isDetail);
  document.getElementById("detailView").classList.toggle("active", isDetail);

  if (!record) {
    document.getElementById("activeWorkOrderLabel").textContent = "Pilih Work Order";
    detail.innerHTML = '<div class="wo-empty">Pilih Work Order dari daftar atau rekap untuk melihat detail.</div>';
    return;
  }
  const fields = record.fields || {};
  const displayFields = isInlineEditing && editDraft ? editDraft : fields;
  document.getElementById("activeWorkOrderLabel").textContent = fields["WO No"] || "Detail Work Order";
  const visibleFieldDefs = FIELD_DEFS.filter(definition => !definition.hidden);
  const hasLinkedBacklog = Boolean(getLinkedBacklog(record));
  const backlogActionBtn = hasLinkedBacklog
    ? '<button class="btn btn-ghost btn-sm" type="button" data-detail-action="view-backlog"><i class="bi bi-box-arrow-up-right"></i> Lihat Backlog</button>'
    : '<button class="btn btn-ghost btn-sm" type="button" data-detail-action="add-backlog"><i class="bi bi-kanban"></i> Tambah ke Backlog</button>';
  const woNo = String(getRecordValue(record, "WO No") || "").trim();
  const hasExistingMr = mrRecordsCache.some(r => String(r.sourceWoNo || "").trim() === woNo && woNo.length > 0);
  const existingMrList = hasExistingMr
    ? [...new Set(getRecordItems(record).filter(item => String(item.mrNo || "").trim().length > 0).map(item => String(item.mrNo).trim()))]
    : [];
  const mrActionBtn = hasExistingMr
    ? `<button class="btn btn-ghost btn-sm" type="button" data-detail-action="view-existing-mr"><i class="bi bi-cart-plus"></i> Material Request (sudah ada)</button>`
    : `<button class="btn btn-ghost btn-sm" type="button" data-detail-action="create-mr"><i class="bi bi-cart-plus"></i> Create Material Request</button>`;
  const actions = isInlineEditing
    ? '<button class="btn btn-ghost btn-sm" type="button" data-detail-action="cancel">Batal Edit</button><button class="btn btn-primary btn-sm" type="button" data-detail-action="save"><i class="bi bi-check2"></i> Simpan</button>'
    : `<button class="btn btn-ghost btn-sm" type="button" data-detail-action="edit"><i class="bi bi-pencil-square"></i> Edit</button>${backlogActionBtn}${mrActionBtn}<button class="btn btn-icon del" type="button" data-detail-action="delete" title="Hapus Work Order"><i class="bi bi-trash3"></i> Hapus</button>`;
  detail.innerHTML = `
    <div class="doc-summary-box wo-sticky-summary">
      <div><strong class="wo-detail-title">${escapeHtml(fields["WO No"] || "Work Order tanpa nomor")}</strong>
        <div class="wo-detail-subtitle">${escapeHtml(fields["Equipment No"] || "-")} · ${escapeHtml(fields["Equipment Name"] || "Equipment belum diisi")} · Baris ${escapeHtml(record.rowNumber)}</div></div>
      <div class="wo-detail-actions no-print">${actions}</div>
    </div>
    <div class="doc-meta-grid wo-detail-grid">
      ${visibleFieldDefs.map(definition => `<div class="meta-item wo-detail-field${definition.wide ? " wo-detail-field-wide" : ""}">
        <span>${escapeHtml(definition.label)}${definition.required ? " *" : ""}</span>
        ${isInlineEditing ? renderFieldInput(definition, displayFields[definition.key], false, "edit") :
          `<div class="wo-readonly">${escapeHtml(["date", "datetime-local"].includes(definition.type) ? formatDate(fields[definition.key], definition.key) : fields[definition.key] || "-")}</div>`}
      </div>`).join("")}
    </div>
    ${renderDetailMaterialSection(getRecordItems(record), isInlineEditing)}`;
}

function switchView(view) {
  currentView = view === "detail" ? "detail" : "rekap";
  renderDetail();
}

function chooseRecord(rowNumber) {
  const select = async () => {
    if (isInlineEditing && hasInlineEditChanges()) {
      const confirmation = await confirmAction(
        "Buang Perubahan?",
        "Perubahan Work Order yang belum disimpan akan dibuang.",
        "Ya, Lanjutkan",
        "danger"
      );
      if (!confirmation.isConfirmed) return;
    }
    selectedRowNumber = String(rowNumber);
    isInlineEditing = false;
    editDraft = null;
    editOriginal = null;
    editOriginalItems = [];
    currentView = "detail";
    renderDashboard();
  };
  select();
}

function hasInlineEditChanges() {
  if (!editDraft || !editOriginal) return false;
  const fieldChanged = FIELD_DEFS.some(definition => definition.type !== "readonly" &&
    String(editDraft[definition.key] == null ? "" : editDraft[definition.key]) !==
    String(editOriginal[definition.key] == null ? "" : editOriginal[definition.key]));
  const currentItems = collectMaterialItems(document.getElementById("workOrderDetail"));
  return fieldChanged || JSON.stringify(normalizeCatalogItems(currentItems)) !==
    JSON.stringify(normalizeCatalogItems(editOriginalItems));
}

function setModalOpen(id, open) {
  const modal = document.getElementById(id);
  modal.classList.toggle("active", open);
  modal.setAttribute("aria-hidden", String(!open));
}

function closeCreateModal() {
  const modal = document.getElementById("createModal");
  const card = document.getElementById("createModalCard");
  modal.classList.remove("minimized-backdrop");
  card.classList.remove("minimized", "maximized");
  hideSuggestPopups();
  setModalOpen("createModal", false);
}

function toggleMinimizeCreateModal() {
  const modal = document.getElementById("createModal");
  const card = document.getElementById("createModalCard");
  card.classList.remove("maximized");
  const isMinimized = card.classList.toggle("minimized");
  modal.classList.toggle("minimized-backdrop", isMinimized);
}

function toggleMaximizeCreateModal() {
  const modal = document.getElementById("createModal");
  const card = document.getElementById("createModalCard");
  card.classList.remove("minimized");
  modal.classList.remove("minimized-backdrop");
  card.classList.toggle("maximized");
}

function renderCreateForm() {
  const formFields = FIELD_DEFS.filter(definition => definition.type !== "readonly" && !definition.hideInCreate);
  document.getElementById("createFields").innerHTML = formFields.map((definition, index) => {
    const prefix = `create${index}`;
    const id = `${prefix}_${FIELD_DEFS.indexOf(definition)}`;
    return `
      <div class="form-field wo-form-field${definition.wide ? " wo-form-field-wide" : ""}">
        <label for="${id}">${escapeHtml(definition.label)}${definition.required ? " *" : ""}</label>
        ${renderFieldInput(definition, "", false, prefix)}
      </div>`;
  }).join("");
  const dateField = document.querySelector('#createFields [data-edit-field="Tanggal WO"]');
  if (dateField) dateField.value = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  renderMaterialRows(document.getElementById("createMaterialItemsBody"), [], true);
  const woNoInput = document.querySelector('#createFields [data-edit-field="WO No"]');
  if (woNoInput) {
    woNoInput.value = generateNextWorkOrderNo();
    woNoInput.readOnly = true;
  }
}

function collectFormFields(container) {
  const fields = {};
  container.querySelectorAll("[data-edit-field]").forEach(input => {
    fields[input.dataset.editField] = input.value.trim();
  });
  return fields;
}

function findDuplicateWorkOrderNo(woNo, excludeRecord = null) {
  const target = String(woNo || "").trim().toLowerCase();
  if (!target) return null;
  const excludeLink = excludeRecord ? String(getRecordValue(excludeRecord, "Link_Code") || "").trim() : "";
  const excludeRow = excludeRecord ? recordKey(excludeRecord) : "";
  return allRecords.find(record => {
    const recLink = String(getRecordValue(record, "Link_Code") || "").trim();
    if (excludeLink && recLink && recLink === excludeLink) return false;
    if (excludeRow && recordKey(record) === excludeRow) return false;
    return String(getRecordValue(record, "WO No") || "").trim().toLowerCase() === target;
  }) || null;
}

function validateFields(fields, excludeRecord = null) {
  const requiredFields = [
    "Tanggal WO", "WO No", "Equipment No", "Serial No", "Type", "Equipment Name",
    "HM", "Priorities", "Work Order Desciption", "Problem", "Detail Activity",
    "Event", "Start Plan Date", "Finish Plan Date", "Status"
  ];

  const optionalFields = [];

  for (const key of requiredFields) {
    const value = fields[key];
    if (value == null || String(value).trim() === "") {
      const label = FIELD_DEFS.find(d => d.key === key)?.label || key;
      showToast(`${label} wajib diisi.`, "error", "Validasi Work Order");
      return false;
    }
  }

  for (const key of optionalFields) {
    const value = fields[key];
    if (value !== "" && (!Number.isFinite(Number(value)) || Number(value) < 0)) {
      showToast(`${key} harus berupa angka nol atau lebih.`, "error", "Validasi Work Order");
      return false;
    }
  }
  // Validasi pasangan Actual Date: harus keduanya diisi atau keduanya dikosongkan agar Actual Hours masuk akal.
  const hasStartActual = String(fields["Start Actual Date"] || "").trim() !== "";
  const hasFinishActual = String(fields["Finish Actual Date"] || "").trim() !== "";
  if (hasStartActual !== hasFinishActual) {
    showToast("Start Actual Date dan Finish Actual Date harus diisi bersamaan agar Actual Hours dapat dihitung.", "error", "Validasi Work Order");
    return false;
  }

  // Validasi Equipment No harus ada di Fixed Asset
  const equipmentNo = String(fields["Equipment No"] || "").trim();
  if (equipmentNo && fixedAssetCatalog.length > 0) {
    const asset = fixedAssetCatalog.find(a => a.equipmentNo === equipmentNo);
    if (!asset) {
      showToast(`Equipment No "${equipmentNo}" tidak ditemukan di katalog Fixed Asset.`, "error", "Validasi Equipment");
      return false;
    }
    if (String(fields["Serial No"] || "").trim() && String(fields["Serial No"]).trim() !== String(asset.serialNo || "").trim()) {
      showToast(`Serial No tidak cocok dengan Fixed Asset "${equipmentNo}".`, "error", "Validasi Equipment");
      return false;
    }
    if (String(fields["Equipment Name"] || "").trim() && String(fields["Equipment Name"]).trim() !== String(asset.equipmentName || "").trim()) {
      showToast(`Equipment Name tidak cocok dengan Fixed Asset "${equipmentNo}".`, "error", "Validasi Equipment");
      return false;
    }
  }

  if (findDuplicateWorkOrderNo(fields["WO No"], excludeRecord)) {
    showToast(`WO No "${fields["WO No"]}" sudah ada. Tidak diperbolehkan input nomor WO yang sama.`, "error", "Duplikasi WO No");
    return false;
  }

  for (const key of ["HM"]) {
    const value = fields[key];
    if (value !== "" && (!Number.isFinite(Number(value)) || Number(value) < 0)) {
      showToast(`${key} harus berupa angka nol atau lebih.`, "error", "Validasi Work Order");
      return false;
    }
  }
  return true;
}

async function saveNewRecord(event) {
  event.preventDefault();

  // Sinkron data terbaru dari server sebelum generate nomor WO, agar nomor selalu berlanjut
  try {
    const fresh = await callGasApi({ action: "getData", forceRefresh: true });
    if (Array.isArray(fresh.records)) {
      allRecords = fresh.records;
      dropdownLists = fresh.dropdowns || {};
      saveLocalSnapshot();
      const woNoInput = document.querySelector('#createFields [data-edit-field="WO No"]');
      if (woNoInput) {
        woNoInput.value = generateNextWorkOrderNo();
      }
    }
  } catch (e) {
    // Lanjutkan dengan data yang ada jika sinkron gagal
  }

  const form = document.getElementById("createForm");
  const fields = collectFormFields(form);
  const items = collectMaterialItems(form);
  setLegacyItemFields(fields, items);

  // Auto-calculate Planning Hours dan Actual Hours
  fields["Planning Hours"] = computeHours(fields["Start Plan Date"], fields["Finish Plan Date"]) || "";
  fields["Actual Hours"] = computeHours(fields["Start Actual Date"], fields["Finish Actual Date"]) || "";

  // Auto-set Status ke "Finish" jika Finish Actual Date sudah diisi
  if (String(fields["Finish Actual Date"] || "").trim()) {
    fields["Status"] = "Finish";
  }

  if (!validateFields(fields, null)) return;
  if (!validateMaterialItems(items)) return;
  const confirmation = await confirmAction(
    "Simpan Work Order?",
    `Work Order ${fields["WO No"]} akan ditambahkan ke data.`,
    "Ya, Simpan"
  );
  if (!confirmation.isConfirmed) return;

  showSaveLoading("Menyimpan Work Order");
  try {
    const response = await callGasApi({ action: "createRecord", fields, items });
    applyServerData(response);
    saveLocalSnapshot();
    const created = allRecords.slice().reverse().find(record => getRecordValue(record, "WO No") === fields["WO No"]);
    selectedRowNumber = created ? recordKey(created) : null;
    isInlineEditing = false;
    renderDashboard();
    if (selectedRowNumber) currentView = "detail";
    renderDetail();
    closeCreateModal();
    Swal.close();
    showToast(`Work Order ${fields["WO No"]} berhasil disimpan.`, "success");
    setTimeout(() => location.reload(), 800);
  } catch (error) {
    Swal.fire({ icon: "error", title: "Gagal Simpan", text: error.message });
  }
}

async function saveInlineEdit() {
  const record = getSelectedRecord();
  if (!record) return;
  const fullFields = collectFormFields(document.getElementById("workOrderDetail"));
  const items = collectMaterialItems(document.getElementById("workOrderDetail"));
  setLegacyItemFields(fullFields, items);

  // Auto-calculate Planning Hours dan Actual Hours
  fullFields["Planning Hours"] = computeHours(fullFields["Start Plan Date"], fullFields["Finish Plan Date"]) || "";
  fullFields["Actual Hours"] = computeHours(fullFields["Start Actual Date"], fullFields["Finish Actual Date"]) || "";

  // Auto-set Status ke "Finish" jika Finish Actual Date sudah diisi
  if (String(fullFields["Finish Actual Date"] || "").trim()) {
    fullFields["Status"] = "Finish";
  }

  if (!validateFields(fullFields, record)) return;
  if (!validateMaterialItems(items)) return;

  // --- Kirim hanya field yang berubah (optimasi) ---
  const original = editOriginal || record.fields || {};
  const changedFields = {};
  Object.keys(fullFields).forEach(key => {
    const newVal = fullFields[key] == null ? "" : String(fullFields[key]).trim();
    const oldVal = original[key] == null ? "" : String(original[key]).trim();
    if (newVal !== oldVal) changedFields[key] = fullFields[key];
  });
  // Selalu sertakan WO No untuk keperluan pemeriksaan unik di GAS
  if (fullFields["WO No"] && changedFields["WO No"] === undefined) {
    changedFields["WO No"] = fullFields["WO No"];
  }
  // Items selalu dikirim lengkap (struktur baris lebih kompleks)

  const confirmation = await confirmAction(
    "Simpan Perubahan?",
    `Perubahan Work Order ${getRecordValue(record, "WO No")} akan disimpan.`,
    "Ya, Simpan"
  );
  if (!confirmation.isConfirmed) return;

  showSaveLoading("Menyimpan Perubahan");
  try {
    const response = await callGasApi({
      action: "updateRecord",
      rowNumber: record.rowNumber,
      linkCode: getRecordValue(record, "Link_Code"),
      fields: changedFields,
      items,
      expected: editOriginal || record.fields
    });
    applyServerData(response);
    saveLocalSnapshot();
    isInlineEditing = false;
    editDraft = null;
    editOriginal = null;
    editOriginalItems = [];
    renderDashboard();
    Swal.close();
    showToast("Work Order berhasil diperbarui.", "success");
  } catch (error) {
    Swal.fire({ icon: "error", title: "Gagal Simpan", text: error.message });
  }
}

async function postMaterialItem(itemIndex) {
  const record = getSelectedRecord();
  if (!record || isInlineEditing) return;
  const items = getRecordItems(record);
  const targetItem = items[itemIndex];
  if (!targetItem) return;
  if (String(targetItem.statusBarang || "").trim().toLowerCase() === "posted") {
    showToast("Barang pada baris ini sudah berstatus Posted.", "info");
    return;
  }

  const label = [targetItem.materialCode, targetItem.itemName].filter(Boolean).join(" - ") || `Item #${itemIndex + 1}`;
  const confirmation = await confirmAction(
    "Posted Barang?",
    `Status barang "${label}" akan diubah menjadi Posted pada spreadsheet.`,
    "Ya, Posted"
  );
  if (!confirmation.isConfirmed) return;

  showSaveLoading("Memperbarui Status Barang");
  try {
    const response = await callGasApi({
      action: "postMaterialItem",
      rowNumber: record.rowNumber,
      linkCode: getRecordValue(record, "Link_Code"),
      itemIndex,
      items
    });
    applyServerData(response);
    saveLocalSnapshot();
    Swal.close();
    showToast(`Barang "${label}" berhasil berstatus Posted.`, "success");
  } catch (error) {
    Swal.fire({ icon: "error", title: "Gagal Posted", text: error.message });
  }
}

async function deleteLinkedBacklogByLinkCode(linkCode) {
  if (!linkCode) return { deleted: false };
  try {
    const response = await callExternalApi(getBacklogApiUrl(), {
      action: "deleteByLinkCode",
      linkCode
    }, "Backlog");
    if (Array.isArray(response.records)) {
      applyBacklogRecords(response.records, response.dropdowns);
    } else {
      delete backlogByLinkCode[linkCode];
      saveBacklogSnapshot();
    }
    return { deleted: true };
  } catch (error) {
    const msg = String(error && error.message || "");
    if (!msg.toLowerCase().includes("action tidak dikenal")) {
      throw error;
    }
    const existing = await getBacklogByLinkCode(linkCode);
    if (!existing) return { deleted: false };
    const fallbackResponse = await callExternalApi(getBacklogApiUrl(), {
      action: "deleteRecord",
      rowIndex: existing.rowIndex
    }, "Backlog");
    if (Array.isArray(fallbackResponse.records)) {
      applyBacklogRecords(fallbackResponse.records, fallbackResponse.dropdowns);
    } else {
      delete backlogByLinkCode[linkCode];
      saveBacklogSnapshot();
    }
    return { deleted: true };
  }
}

async function deleteSelectedRecord() {
  const record = getSelectedRecord();
  if (!record) return;
  const linkCode = String(getRecordValue(record, "Link_Code") || "").trim();
  const hasLinkedBacklog = Boolean(linkCode && getLinkedBacklog(record));
  const confirmation = await confirmAction(
    "Hapus Work Order?",
    hasLinkedBacklog
      ? `Baris Work Order ${getRecordValue(record, "WO No")} beserta data Backlog yang terhubung akan dihapus permanen.`
      : `Baris Work Order ${getRecordValue(record, "WO No")} akan dihapus permanen.`,
    "Ya, Hapus",
    "danger"
  );
  if (!confirmation.isConfirmed) return;

  showSaveLoading("Menghapus Work Order");
  try {
    const response = await callGasApi({
      action: "deleteRecord",
      rowNumber: record.rowNumber,
      linkCode,
      expected: record.fields
    });
    let backlogError = "";
    let backlogDeleted = false;
    if (linkCode) {
      try {
        const resBacklog = await deleteLinkedBacklogByLinkCode(linkCode);
        backlogDeleted = Boolean(resBacklog && resBacklog.deleted);
      } catch (err) {
        backlogError = err && err.message ? err.message : String(err);
      }
    }
    selectedRowNumber = null;
    isInlineEditing = false;
    editDraft = null;
    editOriginal = null;
    editOriginalItems = [];
    applyServerData(response);
    saveLocalSnapshot();
    currentView = "rekap";
    renderDetail();
    Swal.close();
    if (backlogError) {
      showToast(`Work Order terhapus, namun gagal menghapus Backlog terkait: ${backlogError}`, "error", "Sebagian Berhasil");
    } else {
      showToast(
        backlogDeleted
          ? "Work Order dan Backlog terkait berhasil dihapus."
          : "Work Order berhasil dihapus.",
        "success"
      );
    }
  } catch (error) {
    Swal.fire({ icon: "error", title: "Gagal Hapus", text: error.message });
  }
}

function getBacklogApiUrl() {
  return (localStorage.getItem(BACKLOG_API_KEY) || BACKLOG_GAS_URL).trim();
}

function getMaterialRequestApiUrl() {
  return (localStorage.getItem(MATERIAL_REQUEST_API_KEY) || MATERIAL_REQUEST_GAS_URL).trim();
}

async function ensureWorkOrderLinkCode(record) {
  if (record.fields && String(record.fields.Link_Code || "").trim()) return record;
  const response = await callGasApi({
    action: "ensureLinkCode",
    rowNumber: record.rowNumber,
    linkCode: getRecordValue(record, "Link_Code"),
    expected: { "WO No": getRecordValue(record, "WO No"), Link_Code: getRecordValue(record, "Link_Code") }
  });
  applyServerData(response);
  saveLocalSnapshot();
  return getSelectedRecord() || allRecords.find(item => recordKey(item) === recordKey(record));
}

async function getBacklogByLinkCode(linkCode) {
  const response = await callExternalApi(getBacklogApiUrl(), { action: "getData" }, "Backlog");
  if (!Array.isArray(response.records)) throw new Error("Respons Backlog tidak menyertakan daftar records.");
  applyBacklogRecords(response.records, response.dropdowns);
  renderList();
  renderTable();
  return response.records.find(item =>
    String((item.fields || {})["Link_Code"] || "").trim() === String(linkCode || "").trim()
  ) || null;
}

const BACKLOG_POPUP_FIELDS = [
  "Date Found",
  "Event",
  "Equipment No",
  "Equipment Name",
  "Type",
  "HM",
  "Critical/Priorities",
  "Execution Plan",
  "Est.Duration (Hours)",
  "Material Status",
  "Document No",
  "Status",
  "Date Closed",
  "Anomaly/WO Description",
  "Action Required",
  "Sparepart Need",
  "Remarks"
];

const BACKLOG_POPUP_DROPDOWNS = {
  Event: ["Repair", "Service", "Overhaul", "Predictive", "Backlog", "Idle Asset"],
  "Critical/Priorities": ["P1-Low", "P2-Medium", "P3-Urgent"],
  "Material Status": ["MR Released", "PR to PO", "PO Release Waiting SCM", "On Stock"],
  Status: ["Open", "Scheduled", "Finish"]
};

function backlogStatusPillClass(value) {
  const status = String(value || "").trim().toLowerCase();
  if (status === "finish" || status === "finished") return "pill-done";
  if (status === "scheduled") return "pill-info";
  return "pill-pending";
}

function closeBacklogModal() {
  const modal = document.getElementById("backlogModal");
  const card = document.getElementById("backlogModalCard");
  modal.classList.remove("minimized-backdrop");
  card.classList.remove("minimized", "maximized");
  activeBacklogModalState = { linkCode: "", record: null, isEditing: false };
  setModalOpen("backlogModal", false);
}

function toggleMinimizeBacklogModal() {
  const modal = document.getElementById("backlogModal");
  const card = document.getElementById("backlogModalCard");
  card.classList.remove("maximized");
  const isMinimized = card.classList.toggle("minimized");
  modal.classList.toggle("minimized-backdrop", isMinimized);
}

function toggleMaximizeBacklogModal() {
  const modal = document.getElementById("backlogModal");
  const card = document.getElementById("backlogModalCard");
  card.classList.remove("minimized");
  modal.classList.remove("minimized-backdrop");
  card.classList.toggle("maximized");
}

function renderBacklogPopupInput(field, value) {
  const id = `backlogModalField_${field.replace(/[^a-z0-9]+/gi, "_")}`;
  const common = `id="${id}" data-backlog-field="${escapeHtml(field)}"`;
  if (Object.prototype.hasOwnProperty.call(BACKLOG_POPUP_DROPDOWNS, field)) {
    const serverOpts = Array.isArray(backlogDropdownLists[field]) ? backlogDropdownLists[field] : [];
    const opts = Array.from(new Set([...serverOpts, ...BACKLOG_POPUP_DROPDOWNS[field], ...(value ? [String(value)] : [])].filter(Boolean)));
    return `<select ${common} class="inline-select"><option value="">– Pilih –</option>${opts.map(option =>
      `<option value="${escapeHtml(option)}" ${String(option) === String(value) ? "selected" : ""}>${escapeHtml(option)}</option>`
    ).join("")}</select>`;
  }
  if (["Date Found", "Execution Plan", "Date Closed"].includes(field)) {
    return `<input ${common} class="inline-input" type="date" value="${escapeHtml(normalizeDateInput(value, false))}">`;
  }
  if (["HM", "Est.Duration (Hours)"].includes(field)) {
    return `<input ${common} class="inline-input" type="number" min="0" step="any" value="${escapeHtml(value == null ? "" : value)}">`;
  }
  if (["Anomaly/WO Description", "Action Required", "Sparepart Need", "Remarks"].includes(field)) {
    return `<textarea ${common} class="inline-input" rows="3">${escapeHtml(value == null ? "" : value)}</textarea>`;
  }
  return `<input ${common} class="inline-input" type="text" value="${escapeHtml(value == null ? "" : value)}">`;
}

function renderBacklogModalContent() {
  const body = document.getElementById("backlogModalBody");
  const titleEl = document.getElementById("backlogModalTitle");
  const editBtn = document.getElementById("editBacklogModalButton");
  const saveBtn = document.getElementById("saveBacklogModalButton");
  const cancelBtn = document.getElementById("cancelEditBacklogModalButton");
  const record = activeBacklogModalState.record;

  if (!record) {
    titleEl.innerHTML = '<i class="bi bi-kanban"></i> Detail Backlog';
    body.innerHTML = '<div class="wo-empty">Data Backlog tidak ditemukan.</div>';
    editBtn.hidden = true;
    saveBtn.hidden = true;
    cancelBtn.hidden = true;
    return;
  }

  const fields = record.fields || {};
  const isEditing = activeBacklogModalState.isEditing;
  const equipmentTitle = [fields["Equipment No"], fields["Equipment Name"]].filter(Boolean).join(" · ") || "Backlog";
  titleEl.innerHTML = `<i class="bi bi-kanban"></i> ${isEditing ? "Edit Backlog" : "Detail Backlog"} — ${escapeHtml(equipmentTitle)}`;

  editBtn.hidden = isEditing;
  saveBtn.hidden = !isEditing;
  cancelBtn.hidden = !isEditing;

  const wideFields = new Set(["Anomaly/WO Description", "Action Required", "Sparepart Need", "Remarks"]);
  body.innerHTML = `
    <div class="doc-summary-box wo-backlog-popup-head">
      <div>
        <strong class="wo-detail-title">${escapeHtml(fields["Equipment Name"] || "Equipment belum diisi")}</strong>
        <div class="wo-detail-subtitle">${escapeHtml(fields["Equipment No"] || "-")} · Doc No: ${escapeHtml(fields["Document No"] || "-")} · Baris ${escapeHtml(record.rowIndex || "-")}</div>
      </div>
      <div class="wo-backlog-popup-badges">
        <span class="pill-badge ${backlogStatusPillClass(fields.Status)}">${escapeHtml(fields.Status || "Open")}</span>
        ${fields["Critical/Priorities"] ? `<span class="pill-badge pill-urgent">${escapeHtml(fields["Critical/Priorities"])}</span>` : ""}
      </div>
    </div>
    <div class="doc-meta-grid wo-detail-grid">
      ${BACKLOG_POPUP_FIELDS.map(field => {
        const raw = fields[field];
        const isDate = ["Date Found", "Execution Plan", "Date Closed"].includes(field);
        const displayValue = isDate ? formatDate(raw) : (raw == null || raw === "" ? "-" : String(raw));
        return `<div class="meta-item wo-detail-field${wideFields.has(field) ? " wo-detail-field-wide" : ""}">
          <span>${escapeHtml(field)}</span>
          ${isEditing ? renderBacklogPopupInput(field, raw) : `<div class="wo-readonly">${escapeHtml(displayValue)}</div>`}
        </div>`;
      }).join("")}
    </div>`;
}

function openBacklogPopup(backlogRecord) {
  if (!backlogRecord) return;
  const card = document.getElementById("backlogModalCard");
  const modal = document.getElementById("backlogModal");
  card.classList.remove("minimized", "maximized");
  modal.classList.remove("minimized-backdrop");
  activeBacklogModalState = {
    linkCode: String((backlogRecord.fields || {}).Link_Code || "").trim(),
    record: backlogRecord,
    isEditing: false
  };
  renderBacklogModalContent();
  setModalOpen("backlogModal", true);
}

async function refreshActiveBacklogModal() {
  if (!activeBacklogModalState.linkCode) return;
  const button = document.getElementById("refreshBacklogModalButton");
  button.disabled = true;
  try {
    const refreshed = await getBacklogByLinkCode(activeBacklogModalState.linkCode);
    if (!refreshed) {
      showToast("Backlog ini tidak lagi ditemukan di server.", "info");
      closeBacklogModal();
      return;
    }
    activeBacklogModalState.record = refreshed;
    activeBacklogModalState.isEditing = false;
    renderBacklogModalContent();
    showToast("Data Backlog berhasil diperbarui.", "success");
  } catch (error) {
    showToast(error.message, "error", "Gagal Memuat Backlog");
  } finally {
    button.disabled = false;
  }
}

async function saveActiveBacklogModal() {
  const record = activeBacklogModalState.record;
  if (!record) return;
  const body = document.getElementById("backlogModalBody");
  const updatedFields = Object.assign({}, record.fields || {});
  BACKLOG_POPUP_FIELDS.forEach(field => {
    const input = body.querySelector(`[data-backlog-field="${field}"]`);
    if (input) updatedFields[field] = input.value.trim();
  });

  for (const numField of ["HM", "Est.Duration (Hours)"]) {
    if (updatedFields[numField] !== "" && (!Number.isFinite(Number(updatedFields[numField])) || Number(updatedFields[numField]) < 0)) {
      showToast(`${numField} harus berupa angka nol atau lebih.`, "error", "Validasi Backlog");
      return;
    }
  }
  const statusLower = String(updatedFields.Status || "").trim().toLowerCase();
  if ((statusLower === "finish" || statusLower === "finished") && !String(updatedFields["Date Closed"] || "").trim()) {
    showToast("Date Closed wajib diisi saat Status Finish.", "error", "Validasi Backlog");
    return;
  }
  if (statusLower === "scheduled" && !String(updatedFields["Execution Plan"] || "").trim()) {
    showToast("Execution Plan wajib diisi saat Status Scheduled.", "error", "Validasi Backlog");
    return;
  }

  showSaveLoading("Menyimpan Backlog");
  try {
    const response = await callExternalApi(getBacklogApiUrl(), {
      action: "updateRecord",
      record: { rowIndex: record.rowIndex, fields: updatedFields }
    }, "Backlog");
    if (Array.isArray(response.records)) {
      applyBacklogRecords(response.records, response.dropdowns);
      renderList();
      renderTable();
      const updated = backlogByLinkCode[activeBacklogModalState.linkCode] || response.records.find(item => item.rowIndex === record.rowIndex);
      if (updated) activeBacklogModalState.record = updated;
    }
    activeBacklogModalState.isEditing = false;
    renderBacklogModalContent();
    Swal.close();
    showToast("Backlog berhasil diperbarui.", "success");
  } catch (error) {
    Swal.fire({ icon: "error", title: "Gagal Simpan Backlog", text: error.message });
  }
}

async function addSelectedToBacklog() {
  let record = getSelectedRecord();
  if (!record) return;

  const woStatus = String(getRecordValue(record, "Status") || "").trim().toLowerCase();
  if (woStatus !== "finish" && woStatus !== "finished") {
    Swal.fire({
      icon: "warning",
      title: "Status Work Order Belum Finish",
      text: "Hanya Work Order dengan status Finish yang dapat ditambahkan ke Backlog."
    });
    return;
  }

  try {
    record = await ensureWorkOrderLinkCode(record);
    if (!record || !String(getRecordValue(record, "Link_Code") || "").trim()) {
      throw new Error("Link_Code Work Order belum berhasil dibuat.");
    }
    const existing = await getBacklogByLinkCode(getRecordValue(record, "Link_Code"));
    if (existing) {
      showToast("Backlog dengan Link_Code ini sudah tersedia.", "info", "Backlog Terhubung");
      openBacklogPopup(existing);
      return;
    }
  } catch (error) {
    Swal.fire({ icon: "error", title: "Gagal Memeriksa Backlog", text: error.message });
    return;
  }

  const fields = record.fields || {};
  const unpostedItems = getRecordItems(record)
    .filter(item => (item.materialCode || item.itemName) && String(item.statusBarang || "").trim().toLowerCase() !== "posted");
  const materialNote = unpostedItems.length
    ? `Sparepart Need akan diisi ${unpostedItems.length} item yang belum Posted.`
    : "Semua item material sudah Posted (atau kosong), sehingga Sparepart Need akan kosong.";

  const confirmation = await confirmAction(
    "Tambahkan ke Backlog?",
    `Backlog untuk Work Order ${fields["WO No"] || ""} akan dibuat. ${materialNote}`,
    "Ya, Tambahkan"
  );
  if (!confirmation.isConfirmed) return;

  const materialSummary = unpostedItems
    .map(item => {
      const code = String(item.materialCode || "").trim();
      const name = String(item.itemName || "").trim();
      const qty = item.qty === "" || item.qty == null ? 0 : item.qty;
      const unit = String(item.unit || "").trim();
      const label = [code, name].filter(Boolean).join(" ");
      return `- ${label} (Qty ${qty}${unit})`;
    })
    .join("\n");
  const backlogFields = {
    "Date Found": normalizeDateInput(fields["Tanggal WO"], false),
    Event: fields.Event || "",
    "Equipment No": String(fields["Equipment No"] || ""),
    "Equipment Name": fields["Equipment Name"] || "",
    Type: fields.Type || "",
    HM: fields.HM || "",
    "Anomaly/WO Description": fields.Problem || fields["Work Order Desciption"] || "",
    "Critical/Priorities": fields.Priorities || "",
    "Action Required": fields["Detail Activity"] || "",
    "Execution Plan": normalizeDateInput(fields["Start Plan Date"], false),
    "Est.Duration (Hours)": fields["Planning Hours"] || "",
    "Sparepart Need": materialSummary,
    "Material Status": "",
    Status: "Open",
    "Date Closed": "",
    Remarks: `Dibuat dari Work Order ${fields["WO No"] || ""}.`,
    "Link_Code": fields.Link_Code
  };

  showSaveLoading("Menambahkan Backlog");
  try {
    const response = await callExternalApi(getBacklogApiUrl(), {
      action: "createRecord",
      record: { fields: backlogFields, linkCode: fields.Link_Code }
    }, "Backlog");
    if (!Array.isArray(response.records) || !response.records.some(item =>
      String((item.fields || {})["Link_Code"] || "").trim() === fields.Link_Code
    )) {
      throw new Error("Backlog tersimpan, tetapi respons server tidak mengonfirmasi Link_Code.");
    }
    applyBacklogRecords(response.records, response.dropdowns);
    renderList();
    renderTable();
    renderDetail();
    Swal.close();
    showToast("Backlog berhasil dibuat dan terhubung ke Work Order.", "success");
  } catch (error) {
    Swal.fire({ icon: "error", title: "Gagal Menambahkan Backlog", text: error.message });
  }
}

async function viewSelectedBacklog() {
  let record = getSelectedRecord();
  if (!record) return;
  try {
    record = await ensureWorkOrderLinkCode(record);
    if (!record) throw new Error("Work Order tidak ditemukan setelah sinkronisasi.");
    const linkCode = getRecordValue(record, "Link_Code");
    if (!linkCode) throw new Error("Work Order belum memiliki Link_Code.");
    const backlog = await getBacklogByLinkCode(linkCode);
    if (!backlog) {
      showToast("Backlog dengan Link_Code ini belum ada. Gunakan Tambah ke Backlog terlebih dahulu.", "info");
      return;
    }
    openBacklogPopup(backlog);
  } catch (error) {
    Swal.fire({ icon: "error", title: "Gagal Membuka Backlog", text: error.message });
  }
}

function fillRequestSelect(id, options, selectedValue) {
  const select = document.getElementById(id);
  if (!select) return;
  const values = Array.from(new Set([...(options || []), ...(selectedValue ? [selectedValue] : [])]
    .map(value => String(value || "").trim()).filter(Boolean)));
  select.innerHTML = `<option value="">Pilih</option>` + values.map(value =>
    `<option value="${escapeHtml(value)}">${escapeHtml(value)}</option>`
  ).join("");
  select.value = selectedValue && values.includes(selectedValue) ? selectedValue : "";
}

function getCostCenterOptions() {
  let cachedOptions = [];
  try {
    const snapshot = JSON.parse(localStorage.getItem(MR_SNAPSHOT_STORAGE_KEY) || "null");
    const dropdowns = snapshot && snapshot.dropdowns;
    if (dropdowns) cachedOptions = dropdowns.costCenter || dropdowns["Cost Center"] || [];
  } catch (error) {
    console.warn("Cache Cost Center Material Request tidak dapat dibaca.", error);
  }
  const serverMrOptions = mrDropdownLists.costCenter || mrDropdownLists["Cost Center"] || [];
  const woOptions = dropdownLists["Cost Center"] || dropdownLists.costCenter || [];
  return Array.from(new Set(
    [...serverMrOptions, ...cachedOptions, ...woOptions, ...DEFAULT_COST_CENTERS]
      .map(value => String(value || "").trim())
      .filter(Boolean)
  ));
}

function populateCostCenterSelect(selectedValue = "") {
  const select = document.getElementById("requestCostCenter");
  if (!select) return;
  const currentVal = selectedValue || select.value || "";
  const options = getCostCenterOptions();
  select.innerHTML = `<option value="">– Pilih Cost Center –</option>` + options.map(value =>
    `<option value="${escapeHtml(value)}">${escapeHtml(value)}</option>`
  ).join("");
  if (currentVal && options.includes(currentVal)) select.value = currentVal;
}

async function loadMaterialRequestDropdowns() {
  try {
    const response = await callExternalApi(getMaterialRequestApiUrl(), { action: "getData" }, "Material Request");
    if (response && response.dropdowns && typeof response.dropdowns === "object") {
      mrDropdownLists = response.dropdowns;
      try {
        const existing = JSON.parse(localStorage.getItem(MR_SNAPSHOT_STORAGE_KEY) || "null") || {};
        localStorage.setItem(MR_SNAPSHOT_STORAGE_KEY, JSON.stringify(Object.assign({}, existing, {
          ts: existing.ts || Date.now(),
          dropdowns: Object.assign({}, existing.dropdowns || {}, response.dropdowns)
        })));
      } catch (e) {
        console.warn("Cache dropdown MR tidak dapat disimpan.", e);
      }
      populateCostCenterSelect();
    }
  } catch (error) {
    console.warn("Dropdown Cost Center dari Material Request belum dapat dimuat.", error);
  }
}

async function fetchExistingMrNumbers() {
  try {
    const response = await callExternalApi(getMaterialRequestApiUrl(), { action: "getData" }, "Material Request");
    const records = Array.isArray(response && response.records) ? response.records : [];
    const freshSet = new Set(records.map(r => String(r.noMr || "").trim()).filter(Boolean));
    existingMrNosCache = freshSet;
    mrRecordsCache = records;
    return freshSet;
  } catch (error) {
    console.warn("Gagal mengambil daftar No MR yang sudah ada.", error);
    return existingMrNosCache;
  }
}

function buildMrGroups(sourceItems) {
  const groups = [];
  const byMr = new Map();
  sourceItems.forEach((item, idx) => {
    const mrNo = String(item.mrNo || "").trim();
    const key = mrNo.toLowerCase();
    if (!byMr.has(key)) {
      const group = { mrNo, items: [], itemIndices: [] };
      byMr.set(key, group);
      groups.push(group);
    }
    const target = byMr.get(key);
    target.items.push(item);
    target.itemIndices.push(idx);
  });
  return groups;
}

function renderMrModalPreview() {
  const record = getSelectedRecord();
  const preview = document.getElementById("requestMrPreview");
  const modeWrap = document.getElementById("requestMrModeWrap");
  const singleWrap = document.getElementById("requestSingleMrWrap");
  const mrNoLabel = document.getElementById("requestMrNoLabel");
  if (!record || !preview) {
    console.warn("[MR Modal] Missing record or preview element");
    return;
  }
  if (!modeWrap || !singleWrap || !mrNoLabel) {
    console.warn("[MR Modal] Missing form elements");
    return;
  }

  const sourceItems = getRecordItems(record).filter(item => item.materialCode || item.itemName);
  const groups = buildMrGroups(sourceItems);
  const nonEmptyGroups = groups.filter(g => g.mrNo !== "");
  const hasMultipleDistinctMr = nonEmptyGroups.length > 1 || (nonEmptyGroups.length >= 1 && groups.some(g => g.mrNo === ""));
  modeWrap.hidden = !hasMultipleDistinctMr;

  const modeSelect = document.getElementById("requestMrMode");
  const mode = hasMultipleDistinctMr && modeSelect ? modeSelect.value : "merge";
  const hasBlankGroup = groups.some(g => g.mrNo === "");
  if (mode === "split") {
    singleWrap.hidden = !hasBlankGroup;
    mrNoLabel.textContent = "No MR Default (untuk item tanpa No MR) *";
  } else {
    singleWrap.hidden = false;
    mrNoLabel.textContent = "No Material Request *";
  }

  if (mode === "split") {
    preview.innerHTML = `
      <div class="wo-mr-groups-info">
        <i class="bi bi-diagram-3"></i>
        <span>Ditemukan ${groups.length} kelompok No MR. Setiap grup akan dibuat sebagai dokumen terpisah di modul Material Request.</span>
      </div>
      <div class="wo-mr-groups-list">
        ${groups.map((group, idx) => `
          <div class="wo-mr-group-card">
            <div class="wo-mr-group-head">
              <label for="woMrGroupInput_${idx}">No MR Grup ${idx + 1} (${group.items.length} item)</label>
              <input id="woMrGroupInput_${idx}" class="inline-input wo-mr-group-input" data-mr-group-idx="${idx}" value="${escapeHtml(group.mrNo)}" placeholder="Isi No MR atau pakai No MR Default">
            </div>
            <ul class="wo-mr-group-items">
              ${group.items.map(it => `<li><strong>${escapeHtml(it.materialCode || "-")}</strong> · ${escapeHtml(it.itemSize || "-")} · ${escapeHtml(it.itemName || "-")} (${escapeHtml(it.qty)} ${escapeHtml(it.unit || "")})</li>`).join("")}
            </ul>
          </div>
        `).join("")}
      </div>`;
  } else {
    preview.innerHTML = `
      <div class="wo-mr-groups-info">
        <i class="bi bi-box-seam"></i>
        <span>${sourceItems.length} item akan dikirim ke satu dokumen Material Request.</span>
      </div>
      ${sourceItems.length > 0 ? `
        <div class="wo-mr-groups-list" style="margin-top:8px;">
          <div class="wo-mr-group-card">
            <div class="wo-mr-group-head"><label>Daftar Item (Merge Mode)</label></div>
            <ul class="wo-mr-group-items">
              ${sourceItems.map(it => `<li><strong>${escapeHtml(it.materialCode || "-")}</strong> · ${escapeHtml(it.itemSize || "-")} · ${escapeHtml(it.itemName || "-")} (${escapeHtml(it.qty)} ${escapeHtml(it.unit || "")})</li>`).join("")}
            </ul>
          </div>
        </div>
      ` : ""}`;
  }
}

function openMaterialRequestModal() {
  const record = getSelectedRecord();
  if (!record) {
    showToast("Pilih Work Order terlebih dahulu.", "error");
    return;
  }
  if (existingMrNosCache.size === 0) {
    fetchExistingMrNumbers().catch(() => {});
  }
  const fields = record.fields || {};
  const items = getRecordItems(record).filter(item => item.materialCode || item.itemName);
  if (!items.length) {
    showToast("Tambahkan minimal satu item Material Code sebelum membuat Material Request.", "error");
    return;
  }
  const woNo = String(getRecordValue(record, "WO No") || "").trim();
  const allHaveMr = mrRecordsCache.some(r => String(r.sourceWoNo || "").trim() === woNo && woNo.length > 0);
  if (allHaveMr) {
    const uniqueMrs = [...new Set(items.map(item => String(item.mrNo).trim()))];
    showToast(`Material Request sudah ada: ${uniqueMrs.join(", ")}`, "info");
    return;
  }
  const groups = buildMrGroups(items);
  const nonEmptyGroups = groups.filter(g => g.mrNo !== "");
  const hasMultipleDistinctMr = nonEmptyGroups.length > 1 || (nonEmptyGroups.length >= 1 && groups.some(g => g.mrNo === ""));
  const modeSelect = document.getElementById("requestMrMode");
  if (modeSelect) modeSelect.value = hasMultipleDistinctMr ? "split" : "merge";

  const previousMrNo = items.find(item => item.mrNo)?.mrNo || "";
  const mrNoInput = document.getElementById("requestMrNo");
  if (mrNoInput) {
    mrNoInput.disabled = false;
    mrNoInput.readOnly = false;
    if (previousMrNo) {
      mrNoInput.value = previousMrNo;
      mrNoInput.placeholder = "No MR sudah terisi dari item";
    } else {
      mrNoInput.value = "";
      mrNoInput.placeholder = "Akan diisi otomatis dari modul Material Request (bisa diedit manual)";
      callExternalApi(getMaterialRequestApiUrl(), { action: "getNextMrNo" }, "Material Request")
        .then(res => { if (res && res.noMr && !mrNoInput.value) mrNoInput.value = res.noMr; })
        .catch(() => {});
    }
  }
  const picInput = document.getElementById("requestPic");
  if (picInput) picInput.value = "";

  const priorityOptions = Array.isArray(mrDropdownLists.priorities) && mrDropdownLists.priorities.length
    ? mrDropdownLists.priorities
    : (Array.isArray(dropdownLists.Priorities) && dropdownLists.Priorities.length ? dropdownLists.Priorities : ["P1-Low", "P2-Medium", "P3-Urgent"]);
  const eventOptions = Array.isArray(mrDropdownLists.event) && mrDropdownLists.event.length
    ? mrDropdownLists.event
    : (Array.isArray(dropdownLists.Event) && dropdownLists.Event.length ? dropdownLists.Event : ["Repair", "Service", "Overhaul", "Predictive", "Backlog", "Idle Asset"]);
  fillRequestSelect("requestPriority", priorityOptions, fields.Priorities || "");
  fillRequestSelect("requestEvent", eventOptions, fields.Event || "");
  populateCostCenterSelect("");
  if (!Object.keys(mrDropdownLists).length) {
    loadMaterialRequestDropdowns();
  }
  renderMrModalPreview();
  setModalOpen("materialRequestModal", true);
  fetchExistingMrNumbers().catch(() => {});
}

function toMaterialRequestDate(value) {
  return normalizeDateInput(value) || new Date().toISOString().slice(0, 10);
}

async function submitMaterialRequest(event) {
  event.preventDefault();
  if (isSubmittingMaterialRequest) return;
  const record = getSelectedRecord();
  if (!record) return;
  const defaultNoMr = document.getElementById("requestMrNo").value.trim();
  const picRequest = document.getElementById("requestPic").value.trim();
  const costCenter = document.getElementById("requestCostCenter").value.trim();
  const priorities = document.getElementById("requestPriority").value;
  const eventName = document.getElementById("requestEvent").value;
  const modeWrap = document.getElementById("requestMrModeWrap");
  const mode = !modeWrap.hidden && document.getElementById("requestMrMode").value === "split" ? "split" : "merge";

  if (!picRequest || !costCenter || !priorities || !eventName) {
    showToast("PIC Request, Cost Center, Priorities, dan Event wajib diisi.", "error");
    return;
  }

  const allItems = getRecordItems(record);
  const sourceEntries = [];
  allItems.forEach((item, rawIdx) => {
    if (item.materialCode || item.itemName) {
      sourceEntries.push({ item, rawIdx });
    }
  });
  if (!sourceEntries.length) {
    showToast("Belum ada item Material Code pada Work Order ini.", "info");
    return;
  }

  const validatedEntries = [];
  for (let index = 0; index < sourceEntries.length; index++) {
    const { item, rawIdx } = sourceEntries[index];
    const catalogItem = materialCatalog.find(material =>
      material.code.toLowerCase() === item.materialCode.toLowerCase() &&
      material.itemName.toLowerCase() === item.itemName.toLowerCase()
    );
    if (!catalogItem) {
      showToast(`Item #${index + 1} tidak ditemukan pada cache katalog Material Code. Pilih ulang item dari saran katalog.`, "error");
      return;
    }
    const qty = Number(item.qty);
    if (!Number.isFinite(qty) || qty <= 0) {
      showToast(`Qty item #${index + 1} harus lebih besar dari nol.`, "error");
      return;
    }
    validatedEntries.push({
      rawIdx,
      sourceItem: item,
      mrPayloadItem: {
        materialNo: catalogItem.code,
        itemName: catalogItem.itemName,
        itemSize: catalogItem.itemSize || "",
        qty,
        unit: catalogItem.unit || item.unit || "",
        materialCondition: (item.statusBarang || "").toLowerCase() === "posted" ? "On Stock" : "Need Order",
        noPr: "",
        qtyReceived: (item.statusBarang || "").toLowerCase() === "posted" ? qty : 0,
        remainingQty: (item.statusBarang || "").toLowerCase() === "posted" ? 0 : qty,
        status: (item.statusBarang || "").toLowerCase() === "posted" ? "Close" : "Open",
        remarks: `Work Order ${getRecordValue(record, "WO No") || ""}`
      }
    });
  }

  let submissions = [];
  if (mode === "split") {
    const groups = buildMrGroups(sourceEntries.map(e => e.item));
    const mergedByTargetNo = new Map();
    for (let gIdx = 0; gIdx < groups.length; gIdx++) {
      const groupInput = document.querySelector(`.wo-mr-group-input[data-mr-group-idx="${gIdx}"]`);
      const targetMrNo = (groupInput ? groupInput.value.trim() : groups[gIdx].mrNo) || defaultNoMr;
      if (!targetMrNo) {
        showToast(`No MR untuk grup ${gIdx + 1} belum diisi. Isi No MR pada grup tersebut atau pada No MR Default.`, "error");
        return;
      }
      if (!mergedByTargetNo.has(targetMrNo.toLowerCase())) {
        const sub = { noMr: targetMrNo, items: [], rawIndices: [] };
        mergedByTargetNo.set(targetMrNo.toLowerCase(), sub);
        submissions.push(sub);
      }
      const targetSub = mergedByTargetNo.get(targetMrNo.toLowerCase());
      groups[gIdx].itemIndices.forEach(entryIdx => {
        const entry = validatedEntries[entryIdx];
        targetSub.items.push(entry.mrPayloadItem);
        targetSub.rawIndices.push(entry.rawIdx);
      });
    }
  } else {
    if (!defaultNoMr) {
      showToast("No Material Request wajib diisi.", "error");
      return;
    }
    submissions = [{
      noMr: defaultNoMr,
      items: validatedEntries.map(e => e.mrPayloadItem),
      rawIndices: validatedEntries.map(e => e.rawIdx)
    }];
  }

  if (existingMrNosCache.size === 0) {
    fetchExistingMrNumbers().catch(() => {});
  }
  const duplicateMrs = submissions.map(s => s.noMr).filter(n => existingMrNosCache.has(String(n).trim()));
  if (duplicateMrs.length) {
    showToast(`No MR berikut sudah ada di modul Material Request: ${Array.from(new Set(duplicateMrs)).join(", ")}. Gunakan No MR lain atau hapus MR duplikat terlebih dahulu.`, "error");
    return;
  }

  const totalItemCount = validatedEntries.length;
  const confirmText = submissions.length > 1
    ? `${submissions.length} dokumen Material Request (${submissions.map(s => s.noMr).join(", ")}) dengan total ${totalItemCount} item akan disimpan.`
    : `Material Request ${submissions[0].noMr} dengan ${totalItemCount} item akan disimpan.`;

  const confirmation = await confirmAction("Buat Material Request?", confirmText, "Ya, Buat");
  if (!confirmation.isConfirmed) return;

  isSubmittingMaterialRequest = true;
  const submitBtn = document.getElementById("materialRequestSubmitBtn");
  if (submitBtn) submitBtn.disabled = true;
  showSaveLoading("Membuat Material Request");
  const createdMrs = [];
  const linkedItems = allItems.map(item => Object.assign({}, item));
  try {
    for (const sub of submissions) {
      await callExternalApi(getMaterialRequestApiUrl(), {
        action: "createMR",
        mr: {
          date: toMaterialRequestDate(getRecordValue(record, "Tanggal WO")),
          description: getRecordValue(record, "Work Order Desciption") || getRecordValue(record, "Problem"),
          equipmentNo: getRecordValue(record, "Equipment No"),
          equipmentName: getRecordValue(record, "Equipment Name"),
          picRequest,
          costCenter,
          noMr: sub.noMr,
          priorities,
          event: eventName,
          status: "Open",
          sourceWoNo: getRecordValue(record, "WO No") || "",
          items: sub.items
        }
      }, "Material Request");
      createdMrs.push(sub.noMr);
      sub.rawIndices.forEach(rawIdx => {
        if (linkedItems[rawIdx]) linkedItems[rawIdx].mrNo = sub.noMr;
      });
    }

    const updatedFields = Object.assign({}, record.fields);
    setLegacyItemFields(updatedFields, linkedItems);
    const response = await callGasApi({
      action: "updateRecord",
      rowNumber: record.rowNumber,
      linkCode: getRecordValue(record, "Link_Code"),
      fields: updatedFields,
      items: linkedItems,
      expected: record.fields
    });
    isInlineEditing = false;
    editDraft = null;
    editOriginal = null;
    editOriginalItems = [];
    applyServerData(response);
    saveLocalSnapshot();
    setModalOpen("materialRequestModal", false);
    Swal.close();
    showToast(`Material Request (${createdMrs.join(", ")}) berhasil dibuat dan ditautkan ke Work Order.`, "success");
    createdMrs.forEach(mr => existingMrNosCache.add(String(mr).trim()));
    fetchExistingMrNumbers().then(() => { renderDetail(); }).catch(() => { renderDetail(); });
  } catch (error) {
    if (createdMrs.length) {
      try {
        const partialFields = Object.assign({}, record.fields);
        setLegacyItemFields(partialFields, linkedItems);
        const partialResp = await callGasApi({
          action: "updateRecord",
          rowNumber: record.rowNumber,
          linkCode: getRecordValue(record, "Link_Code"),
          fields: partialFields,
          items: linkedItems,
          expected: record.fields
        });
        applyServerData(partialResp);
        saveLocalSnapshot();
      } catch (_) {}
    }
    const message = createdMrs.length
      ? `Material Request ${createdMrs.join(", ")} sudah dibuat, tetapi proses belum selesai sepenuhnya: ${error.message}`
      : error.message;
    Swal.fire({ icon: "error", title: createdMrs.length ? "Sebagian MR Dibuat" : "Gagal Membuat MR", text: message });
  } finally {
    isSubmittingMaterialRequest = false;
    const submitBtn = document.getElementById("materialRequestSubmitBtn");
    if (submitBtn) submitBtn.disabled = false;
    Swal.close();
  }
}

function exportToExcel() {
  if (!filteredRecords.length) {
    showToast("Tidak ada data Work Order untuk diexport.", "info");
    return;
  }
  if (!window.XLSX) {
    showToast("Library export Excel belum termuat.", "error");
    return;
  }
  const textColumns = new Set(["WO No", "Equipment No", "Serial No", "MR No", "Material Code", "Link_Code", "Status Barang"]);
  const columns = Array.from(new Set([
    ...FIELD_DEFS.map(definition => definition.key),
    "MR No", "Material Code", "Item Name", "Qty", "Unit", "Status Barang"
  ]));
  const rows = [
    columns,
    ...filteredRecords.map(record => columns.map(column => {
      const value = getRecordValue(record, column);
      return textColumns.has(column) && value !== "" ? String(value) : value;
    }))
  ];
  const workbook = XLSX.utils.book_new();
  const worksheet = XLSX.utils.aoa_to_sheet(rows);
  XLSX.utils.book_append_sheet(workbook, worksheet, "Entry");
  const itemRows = [["Link_Code", "WO No", "MR No", "Material Code", "Item Name", "Qty", "Unit", "Status Barang"]];
  filteredRecords.forEach(record => getRecordItems(record).forEach(item => {
    itemRows.push([
      String(getRecordValue(record, "Link_Code") || ""),
      String(getRecordValue(record, "WO No") || ""),
      String(item.mrNo || ""),
      String(item.materialCode || ""),
      String(item.itemName || ""),
      item.qty,
      String(item.unit || ""),
      String(item.statusBarang || "")
    ]);
  }));
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(itemRows), "Work Order Items");
  XLSX.writeFile(workbook, `Work_Order_${new Date().toISOString().slice(0, 10)}.xlsx`);
}

function formatPrintTimestamp() {
  return new Date().toLocaleString("id-ID", {
    day: "2-digit", month: "short", year: "numeric",
    hour: "2-digit", minute: "2-digit"
  });
}

function prepareWorkOrderPrint() {
  const stamp = `Dicetak: ${formatPrintTimestamp()}`;
  document.getElementById("rekapPrintDate").textContent = stamp;
  document.getElementById("detailPrintDate").textContent = stamp;

  if (currentView === "detail") {
    const record = getSelectedRecord();
    const fields = record ? (record.fields || {}) : {};
    document.getElementById("detailPrintMeta").textContent = record
      ? `WO No: ${fields["WO No"] || "-"} • Equipment: ${[fields["Equipment No"], fields["Equipment Name"]].filter(Boolean).join(" - ") || "-"} • Status: ${fields.Status || "-"}`
      : "MTC Planner • Dokumen Detail Work Order";
    document.body.classList.remove("wo-print-rekap");
    document.body.classList.add("wo-print-detail");
  } else {
    const filterParts = [];
    const ev = document.getElementById("filterEvent").value;
    const pr = document.getElementById("filterPriority").value;
    const st = document.getElementById("filterStatus").value;
    const q = document.getElementById("filterSearch").value.trim();
    if (ev !== "ALL") filterParts.push(`Event: ${ev}`);
    if (pr !== "ALL") filterParts.push(`Priority: ${pr}`);
    if (st !== "ALL") filterParts.push(`Status: ${st}`);
    if (q) filterParts.push(`Cari: "${q}"`);
    const filterInfo = filterParts.length ? ` • Filter (${filterParts.join(", ")})` : "";
    document.getElementById("rekapPrintMeta").textContent =
      `MTC Planner • ${filteredRecords.length.toLocaleString("id-ID")} Work Order${filterInfo}`;
    document.body.classList.remove("wo-print-detail");
    document.body.classList.add("wo-print-rekap");
  }
}

function restoreWorkOrderAfterPrint() {
  document.body.classList.remove("wo-print-rekap", "wo-print-detail");
}

function handlePrintClick() {
  if (currentView === "detail" && !getSelectedRecord()) {
    showToast("Pilih Work Order terlebih dahulu untuk mencetak Rincian Work Order.", "info");
    return;
  }
  prepareWorkOrderPrint();
  window.print();
}

function openApiModal() {
  document.getElementById("gasApiUrlInput").value = localStorage.getItem(API_STORAGE_KEY) || "";
  setModalOpen("apiModal", true);
}

function saveApiUrl(event) {
  event.preventDefault();
  const value = document.getElementById("gasApiUrlInput").value.trim();
  if (!value.startsWith("https://script.google.com/")) {
    showToast("URL harus diawali https://script.google.com/", "error", "URL Tidak Valid");
    return;
  }
  localStorage.setItem(API_STORAGE_KEY, value);
  setModalOpen("apiModal", false);
  loadData({ showSuccess: true, forceRefresh: true });
}

document.getElementById("refreshButton").addEventListener("click", () => loadData({ showSuccess: true, forceRefresh: true }));
document.getElementById("apiConfigButton").addEventListener("click", openApiModal);
document.getElementById("woNumberFormatButton").addEventListener("click", openWoNumberFormatModal);
applyDeveloperAccess();
document.getElementById("exportButton").addEventListener("click", exportToExcel);
document.getElementById("printButton").addEventListener("click", handlePrintClick);
window.addEventListener("beforeprint", prepareWorkOrderPrint);
window.addEventListener("afterprint", restoreWorkOrderAfterPrint);
document.getElementById("filterEvent").addEventListener("change", applyFilters);
document.getElementById("filterPriority").addEventListener("change", applyFilters);
document.getElementById("filterStatus").addEventListener("change", applyFilters);
document.getElementById("filterSearch").addEventListener("input", applyFilters);
document.getElementById("tabRekap").addEventListener("click", () => switchView("rekap"));
document.getElementById("tabDetail").addEventListener("click", () => switchView("detail"));
document.getElementById("workOrderList").addEventListener("click", event => {
  const button = event.target.closest("[data-select-row]");
  if (button) chooseRecord(button.dataset.selectRow);
});
document.getElementById("workOrderTableBody").addEventListener("click", event => {
  const row = event.target.closest("[data-select-row]");
  if (row) chooseRecord(row.dataset.selectRow);
});
document.getElementById("workOrderDetail").addEventListener("click", event => {
  const button = event.target.closest("[data-detail-action]");
  const itemButton = event.target.closest("[data-item-action]");
  if (itemButton) {
    if (itemButton.dataset.itemAction === "add") {
      addMaterialItemRow("detailMaterialItemsBody");
    } else if (itemButton.dataset.itemAction === "remove") {
      itemButton.closest(".wo-item-row")?.remove();
    } else if (itemButton.dataset.itemAction === "post") {
      postMaterialItem(Number(itemButton.dataset.itemIndex));
    }
    return;
  }
  if (!button) return;
  const action = button.dataset.detailAction;
  if (action === "edit") {
    isInlineEditing = true;
    const record = getSelectedRecord();
    editOriginal = record ? Object.assign({}, record.fields) : null;
    editDraft = record ? Object.assign({}, record.fields) : null;
    editOriginalItems = record ? getRecordItems(record) : [];
    renderDetail();
  } else if (action === "cancel") {
    isInlineEditing = false;
    editDraft = null;
    editOriginal = null;
    editOriginalItems = [];
    renderDetail();
  } else if (action === "save") {
    saveInlineEdit();
  } else if (action === "delete") {
    deleteSelectedRecord();
  } else if (action === "add-backlog") {
    addSelectedToBacklog();
  } else if (action === "view-backlog") {
    viewSelectedBacklog();
  } else if (action === "create-mr") {
    openMaterialRequestModal();
  } else if (action === "view-existing-mr") {
    const record = getSelectedRecord();
    if (record) {
      const woNo = String(getRecordValue(record, "WO No") || "").trim();
      const existingMrs = [...new Set(mrRecordsCache.filter(r => String(r.sourceWoNo || "").trim() === woNo).map(r => String(r.noMr || "").trim()).filter(Boolean))];
      if (existingMrs.length) {
        Swal.fire({
          icon: "info",
          title: "Material Request Sudah Ada",
          html: `<div style="text-align:left;">Material Request dari WO ini sudah di-generate:<br><ul style="margin:0.5rem 0 0 1.2rem;">${existingMrs.map(mr => `<li>${escapeHtml(mr)}</li>`).join("")}</ul></div>`,
          confirmButtonText: "OK"
        });
      } else {
        showToast("Tidak ada Material Request pada Work Order ini.", "info");
      }
    }
  }
});
["input", "change"].forEach(eventName => {
  document.getElementById("workOrderDetail").addEventListener(eventName, event => {
    const field = event.target.dataset.editField;
    if (isInlineEditing && field && editDraft) editDraft[field] = event.target.value;
    if (["Start Plan Date", "Finish Plan Date", "Start Actual Date", "Finish Actual Date"].includes(field)) {
      recalcWorkOrderHours();
    }
  });
});
document.getElementById("addRecordButton").addEventListener("click", () => {
  if (isInlineEditing) {
    showToast("Simpan atau batalkan edit yang sedang berlangsung sebelum membuat Work Order baru.", "info");
    return;
  }
  renderCreateForm();
  const card = document.getElementById("createModalCard");
  card.classList.remove("minimized", "maximized");
  document.getElementById("createModal").classList.remove("minimized-backdrop");
  setModalOpen("createModal", true);

  // Hitung ulang nomor WO dari server di belakang layar setiap kali form dibuka
  syncWorkOrderData();
});
document.getElementById("createForm").addEventListener("submit", saveNewRecord);
document.getElementById("addCreateItemButton").addEventListener("click", () => addMaterialItemRow("createMaterialItemsBody"));
document.getElementById("createMaterialItemsBody").addEventListener("click", event => {
  const button = event.target.closest('[data-item-action="remove"]');
  if (button) button.closest(".wo-item-row")?.remove();
});
document.getElementById("closeCreateButton").addEventListener("click", closeCreateModal);
document.getElementById("cancelCreateButton").addEventListener("click", closeCreateModal);
document.getElementById("minimizeCreateButton").addEventListener("click", toggleMinimizeCreateModal);
document.getElementById("maximizeCreateButton").addEventListener("click", toggleMaximizeCreateModal);
document.getElementById("closeApiButton").addEventListener("click", () => setModalOpen("apiModal", false));
document.getElementById("cancelApiButton").addEventListener("click", () => setModalOpen("apiModal", false));
document.getElementById("apiForm").addEventListener("submit", saveApiUrl);
document.getElementById("closeMaterialRequestButton").addEventListener("click", () => setModalOpen("materialRequestModal", false));
document.getElementById("cancelMaterialRequestButton").addEventListener("click", () => setModalOpen("materialRequestModal", false));
document.getElementById("requestMrMode").addEventListener("change", renderMrModalPreview);
document.getElementById("materialRequestForm").addEventListener("submit", submitMaterialRequest);
document.getElementById("closeBacklogButton").addEventListener("click", closeBacklogModal);
document.getElementById("closeBacklogFooterButton").addEventListener("click", closeBacklogModal);
document.getElementById("minimizeBacklogButton").addEventListener("click", toggleMinimizeBacklogModal);
document.getElementById("maximizeBacklogButton").addEventListener("click", toggleMaximizeBacklogModal);
document.getElementById("refreshBacklogModalButton").addEventListener("click", refreshActiveBacklogModal);
document.getElementById("editBacklogModalButton").addEventListener("click", () => {
  if (!activeBacklogModalState.record) return;
  activeBacklogModalState.isEditing = true;
  renderBacklogModalContent();
});
document.getElementById("cancelEditBacklogModalButton").addEventListener("click", () => {
  activeBacklogModalState.isEditing = false;
  renderBacklogModalContent();
});
document.getElementById("saveBacklogModalButton").addEventListener("click", saveActiveBacklogModal);

let suppressNextPopupOutsideClick = false;
document.addEventListener("pointerdown", event => {
  suppressNextPopupOutsideClick = Boolean(event.target instanceof Element && event.target.closest(".wo-suggest-popup"));
});
document.body.addEventListener("focusin", handleAutocompleteFocus);
document.body.addEventListener("input", handleAutocompleteInput);
document.addEventListener("change", event => {
  const target = event.target;
  if (target && target.matches('[data-edit-field="Start Plan Date"], [data-edit-field="Finish Plan Date"], [data-edit-field="Start Actual Date"], [data-edit-field="Finish Actual Date"]')) {
    recalcWorkOrderHours();
  }
});
document.addEventListener("click", event => {
  const wasPopupDrag = suppressNextPopupOutsideClick;
  suppressNextPopupOutsideClick = false;
  const popup = event.target.closest(".wo-suggest-popup");
  if (popup) {
    const option = event.target.closest("[data-suggest-index]");
    if (option) chooseSuggestion(Number(option.dataset.suggestIndex));
    return;
  }
  if (wasPopupDrag) return;
  if (!event.target.matches("[data-asset-field], .wo-item-code, .wo-item-name")) hideSuggestPopups();
});
window.addEventListener("resize", repositionActiveSuggestPopup);
document.addEventListener("scroll", event => {
  if (!activeSuggestContext) return;
  if (event.target instanceof Element && event.target.closest(".wo-suggest-popup")) return;
  repositionActiveSuggestPopup();
}, true);

restoreBacklogSnapshot();
const hasCachedData = restoreLocalSnapshot();
loadSharedCatalogs();
loadMaterialRequestDropdowns();
fetchExistingMrNumbers().catch(() => {});
fetchWoNumberFormat().catch(() => {});
loadData({ background: hasCachedData });
