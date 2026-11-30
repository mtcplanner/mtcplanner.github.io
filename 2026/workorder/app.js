const API_STORAGE_KEY = "MTC_WORKORDER_GAS_URL";
const SNAPSHOT_STORAGE_KEY = "MTC_WORKORDER_DATA_SNAPSHOT_V1";
const BACKLOG_SNAPSHOT_KEY = "MTC_WORKORDER_BACKLOG_MAP_V1";
const DEFAULT_GAS_URL = "https://script.google.com/macros/s/AKfycby1Gs4UUB2lHwIqDFZ0_ZIHq5bnfyup8DtyQgkTIUBnOTlSclwjsPkM_kQX5snJ57Iaqw/exec";
const BACKLOG_GAS_URL = "https://script.google.com/macros/s/AKfycbyx6AJxSK14IgU0tPyC25--L7QnJmvc-Xvse_waTG7JcmM9Z_o2tIPosHzHGlm_c5SF/exec";
const MATERIAL_REQUEST_GAS_URL = "https://script.google.com/macros/s/AKfycbzXTiknzZQk5KULVx7SQui7ur2QYgIy81pTvmTGtXH_I-pTKb2Vf6TzdrNaYeUElExF/exec";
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
  { key: "Start Plan Date", label: "Start Plan Date", type: "date" },
  { key: "Finish Plan Date", label: "Finish Plan Date", type: "date" },
  { key: "Start Actual Date", label: "Start Actual Date", type: "date" },
  { key: "Finish Actual Date", label: "Finish Actual Date", type: "date" },
  { key: "Planning Hours", label: "Planning Hours", type: "number" },
  { key: "Actual Hours", label: "Actual Hours", type: "number" },
  { key: "Status", label: "Status", type: "select", options: "Status" },
  { key: "Link_Code", label: "Link Code", type: "readonly", wide: true, hidden: true }
];

let allRecords = [];
let filteredRecords = [];
let dropdownLists = {};
let backlogByLinkCode = {};
let backlogDropdownLists = {};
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
    mrNo: String(item.mrNo || "").trim(),
    materialCode: String(item.materialCode || item.code || "").trim(),
    itemName: String(item.itemName || "").trim(),
    qty: item.qty == null ? "" : item.qty,
    unit: String(item.unit || "").trim()
  })).filter(item => item.materialCode || item.itemName || item.mrNo || item.qty !== "");
}

function getRecordItems(record) {
  if (record && Array.isArray(record.items)) return normalizeCatalogItems(record.items);
  const fields = record && record.fields ? record.fields : {};
  const legacyItem = {
    mrNo: fields["MR No"],
    materialCode: fields["Material Code"],
    itemName: fields["Item Name"],
    qty: fields.Qty,
    unit: fields.Unit
  };
  return normalizeCatalogItems([legacyItem]);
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

function formatDate(value) {
  if (!value) return "-";
  const date = String(value).slice(0, 10);
  const parts = date.split("-");
  return parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0]}` : String(value);
}

function normalizeDateInput(value) {
  if (!value) return "";
  const text = String(value);
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) return text.slice(0, 10);
  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) return "";
  const offset = parsed.getTimezoneOffset() * 60000;
  return new Date(parsed.getTime() - offset).toISOString().slice(0, 10);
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
        <span class="mr-sub">${escapeHtml(fields.Event || "Tanpa Event")} • ${formatDate(fields["Tanggal WO"])}</span>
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
      <td>${index + 1}</td><td>${formatDate(fields["Tanggal WO"])}</td>
      <td><strong>${escapeHtml(fields["WO No"] || "-")}</strong></td>
      <td>${escapeHtml(fields["Equipment No"] || "-")}</td>
      <td>${escapeHtml(fields["Equipment Name"] || "-")}</td>
      <td class="wrap-cell">${escapeHtml(fields["Work Order Desciption"] || "-")}</td>
      <td><span class="pill-badge pill-urgent">${escapeHtml(fields.Priorities || "-")}</span></td>
      <td>${escapeHtml(fields.Event || "-")}</td><td>${formatDate(fields["Start Plan Date"])}</td>
      <td>${formatDate(fields["Finish Plan Date"])}</td><td><span class="pill-badge ${statusClass(fields.Status)}">${escapeHtml(fields.Status || "-")}</span></td>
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
  const inputValue = definition.type === "date" ? normalizeDateInput(value) : value;
  const step = definition.type === "number" ? 'min="0" step="any"' : "";
  const assetAttribute = definition.assetField ? `data-asset-field="${definition.assetField}" autocomplete="off"` : "";
  return `<input ${common} class="${controlClass}" type="${definition.type}" value="${escapeHtml(inputValue)}" ${step} ${assetAttribute}>`;
}

function renderMaterialItemRow(item, index, editable) {
  const row = normalizeCatalogItems([item])[0] || { mrNo: "", materialCode: "", itemName: "", qty: "", unit: "" };
  if (!editable) {
    return `<tr class="wo-item-row">
      <td>${escapeHtml(row.mrNo || "-")}</td><td>${escapeHtml(row.materialCode || "-")}</td>
      <td>${escapeHtml(row.itemName || "-")}</td><td>${escapeHtml(row.qty === "" ? "-" : row.qty)}</td>
      <td>${escapeHtml(row.unit || "-")}</td><td></td>
    </tr>`;
  }
  return `<tr class="wo-item-row">
    <td><input class="wo-item-mrno" data-item-field="mrNo" value="${escapeHtml(row.mrNo)}" aria-label="No MR item ${index + 1}"></td>
    <td><input class="wo-item-code" data-item-field="materialCode" value="${escapeHtml(row.materialCode)}" autocomplete="off" aria-label="Material Code item ${index + 1}"></td>
    <td><input class="wo-item-name" data-item-field="itemName" value="${escapeHtml(row.itemName)}" autocomplete="off" aria-label="Nama item ${index + 1}"></td>
    <td><input class="wo-item-qty" data-item-field="qty" type="number" min="0" step="any" value="${escapeHtml(row.qty)}" aria-label="Qty item ${index + 1}"></td>
    <td><input class="wo-item-unit" data-item-field="unit" value="${escapeHtml(row.unit)}" aria-label="Unit item ${index + 1}"></td>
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
      : '<tr><td colspan="6" class="empty-box">Belum ada item material.</td></tr>';
  return `<section class="wo-items-section wo-detail-items">
    <div class="wo-items-heading">
      <div><strong>Material / MR</strong><span>Item terkait Work Order ini.</span></div>
      ${editable ? '<button type="button" class="btn btn-success btn-sm" data-item-action="add"><i class="bi bi-plus-lg"></i> Tambah Baris</button>' : ""}
    </div>
    <div class="wo-items-scroll">
      <table class="mr-table wo-items-table">
        <thead><tr><th>No MR</th><th>Material Code</th><th>Item Name</th><th>Qty</th><th>Unit</th><th></th></tr></thead>
        <tbody id="detailMaterialItemsBody">${body}</tbody>
      </table>
    </div>
  </section>`;
}

function collectMaterialItems(container) {
  return Array.from(container.querySelectorAll(".wo-item-row")).map(row => ({
    mrNo: row.querySelector('[data-item-field="mrNo"]')?.value.trim() || "",
    materialCode: row.querySelector('[data-item-field="materialCode"]')?.value.trim() || "",
    itemName: row.querySelector('[data-item-field="itemName"]')?.value.trim() || "",
    qty: row.querySelector('[data-item-field="qty"]')?.value.trim() || "",
    unit: row.querySelector('[data-item-field="unit"]')?.value.trim() || ""
  })).filter(item => item.materialCode || item.itemName || item.mrNo || item.qty !== "");
}

function setLegacyItemFields(fields, items) {
  const firstItem = normalizeCatalogItems(items)[0] || {};
  fields["MR No"] = firstItem.mrNo || "";
  fields["Material Code"] = firstItem.materialCode || "";
  fields["Item Name"] = firstItem.itemName || "";
  fields.Qty = firstItem.qty == null ? "" : firstItem.qty;
  fields.Unit = firstItem.unit || "";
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
  }).slice(0, 30);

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
  const rect = input.getBoundingClientRect();
  const popupHeight = Math.min(popup.offsetHeight, 260);
  const belowTop = rect.bottom + 3;
  const top = belowTop + popupHeight <= window.innerHeight - 8
    ? belowTop
    : Math.max(8, rect.top - popupHeight - 3);
  popup.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - popup.offsetWidth - 8))}px`;
  popup.style.top = `${top}px`;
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
      row.querySelector(".wo-item-unit").value = "";
    } else if (row) {
      row.querySelector(".wo-item-code").value = "";
      row.querySelector(".wo-item-unit").value = "";
    }
    showSuggestPopup("material", input);
  }
}

function addMaterialItemRow(containerId) {
  const tbody = document.getElementById(containerId);
  if (!tbody) return;
  const rows = collectMaterialItems(tbody);
  rows.push({ mrNo: "", materialCode: "", itemName: "", qty: 1, unit: "" });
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
  const actions = isInlineEditing
    ? '<button class="btn btn-ghost btn-sm" type="button" data-detail-action="cancel">Batal Edit</button><button class="btn btn-primary btn-sm" type="button" data-detail-action="save"><i class="bi bi-check2"></i> Simpan</button>'
    : '<button class="btn btn-ghost btn-sm" type="button" data-detail-action="edit"><i class="bi bi-pencil-square"></i> Edit</button><button class="btn btn-ghost btn-sm" type="button" data-detail-action="add-backlog"><i class="bi bi-kanban"></i> Tambah ke Backlog</button><button class="btn btn-ghost btn-sm" type="button" data-detail-action="view-backlog"><i class="bi bi-box-arrow-up-right"></i> Lihat Backlog</button><button class="btn btn-ghost btn-sm" type="button" data-detail-action="create-mr"><i class="bi bi-cart-plus"></i> Create Material Request</button><button class="btn btn-icon del" type="button" data-detail-action="delete" title="Hapus Work Order"><i class="bi bi-trash3"></i> Hapus</button>';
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
          `<div class="wo-readonly">${escapeHtml(definition.type === "date" ? formatDate(fields[definition.key]) : fields[definition.key] || "-")}</div>`}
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
  const formFields = FIELD_DEFS.filter(definition => definition.type !== "readonly");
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
}

function collectFormFields(container) {
  const fields = {};
  container.querySelectorAll("[data-edit-field]").forEach(input => {
    fields[input.dataset.editField] = input.value.trim();
  });
  return fields;
}

function validateFields(fields) {
  if (!String(fields["WO No"] || "").trim()) {
    showToast("WO No wajib diisi.", "error", "Validasi Work Order");
    return false;
  }
  for (const key of ["HM", "Planning Hours", "Actual Hours"]) {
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
  const form = document.getElementById("createForm");
  const fields = collectFormFields(form);
  const items = collectMaterialItems(form);
  setLegacyItemFields(fields, items);
  if (!validateFields(fields)) return;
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
  } catch (error) {
    Swal.fire({ icon: "error", title: "Gagal Simpan", text: error.message });
  }
}

async function saveInlineEdit() {
  const record = getSelectedRecord();
  if (!record) return;
  const fields = collectFormFields(document.getElementById("workOrderDetail"));
  const items = collectMaterialItems(document.getElementById("workOrderDetail"));
  setLegacyItemFields(fields, items);
  if (!validateFields(fields)) return;
  if (!validateMaterialItems(items)) return;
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
      fields,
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

async function deleteSelectedRecord() {
  const record = getSelectedRecord();
  if (!record) return;
  const confirmation = await confirmAction(
    "Hapus Work Order?",
    `Baris Work Order ${getRecordValue(record, "WO No")} akan dihapus permanen.`,
    "Ya, Hapus",
    "danger"
  );
  if (!confirmation.isConfirmed) return;

  showSaveLoading("Menghapus Work Order");
  try {
    const response = await callGasApi({
      action: "deleteRecord",
      rowNumber: record.rowNumber,
      linkCode: getRecordValue(record, "Link_Code"),
      expected: record.fields
    });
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
    showToast("Work Order berhasil dihapus.", "success");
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
    return `<input ${common} class="inline-input" type="date" value="${escapeHtml(normalizeDateInput(value))}">`;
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
  const confirmation = await confirmAction(
    "Tambahkan ke Backlog?",
    `Backlog untuk Work Order ${fields["WO No"] || ""} akan dibuat dengan Link_Code yang sama.`,
    "Ya, Tambahkan"
  );
  if (!confirmation.isConfirmed) return;

  const materialSummary = getRecordItems(record)
    .filter(item => item.materialCode || item.itemName)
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
    "Date Found": normalizeDateInput(fields["Tanggal WO"]),
    Event: fields.Event || "",
    "Equipment No": String(fields["Equipment No"] || ""),
    "Equipment Name": fields["Equipment Name"] || "",
    Type: fields.Type || "",
    HM: fields.HM || "",
    "Anomaly/WO Description": fields.Problem || fields["Work Order Desciption"] || "",
    "Critical/Priorities": fields.Priorities || "",
    "Action Required": fields["Detail Activity"] || "",
    "Execution Plan": normalizeDateInput(fields["Start Plan Date"]),
    "Est.Duration (Hours)": fields["Planning Hours"] || "",
    "Sparepart Need": materialSummary,
    "Material Status": "",
    "Document No": String(fields["WO No"] || ""),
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
  const values = Array.from(new Set([...(options || []), ...(selectedValue ? [selectedValue] : [])]
    .map(value => String(value || "").trim()).filter(Boolean)));
  select.innerHTML = `<option value="">Pilih</option>` + values.map(value =>
    `<option value="${escapeHtml(value)}">${escapeHtml(value)}</option>`
  ).join("");
  select.value = selectedValue && values.includes(selectedValue) ? selectedValue : "";
}

function populateCostCenterDatalist() {
  const datalist = document.getElementById("requestCostCenters");
  let options = [];
  try {
    const snapshot = JSON.parse(localStorage.getItem("MTC_MR_DATA_SNAPSHOT_V1") || "null");
    const dropdowns = snapshot && snapshot.dropdowns;
    if (dropdowns) options = dropdowns.costCenter || dropdowns["Cost Center"] || [];
  } catch (error) {
    console.warn("Cache Cost Center Material Request tidak dapat dibaca.", error);
  }
  datalist.innerHTML = Array.from(new Set(options.map(value => String(value || "").trim()).filter(Boolean)))
    .map(value => `<option value="${escapeHtml(value)}"></option>`).join("");
}

function openMaterialRequestModal() {
  const record = getSelectedRecord();
  if (!record) return;
  const fields = record.fields || {};
  const items = getRecordItems(record).filter(item => item.materialCode || item.itemName);
  if (!items.length) {
    showToast("Tambahkan minimal satu item Material Code sebelum membuat Material Request.", "error");
    return;
  }
  const previousMrNo = items.find(item => item.mrNo)?.mrNo || fields["MR No"] || "";
  document.getElementById("requestMrNo").value = previousMrNo;
  document.getElementById("requestPic").value = "";
  document.getElementById("requestCostCenter").value = "";
  const priorityOptions = Array.isArray(dropdownLists.Priorities) && dropdownLists.Priorities.length
    ? dropdownLists.Priorities : ["P1-Low", "P2-Medium", "P3-Urgent"];
  const eventOptions = Array.isArray(dropdownLists.Event) && dropdownLists.Event.length
    ? dropdownLists.Event : ["Repair", "Service", "Overhaul", "Predictive", "Backlog", "Idle Asset"];
  fillRequestSelect("requestPriority", priorityOptions, fields.Priorities || "");
  fillRequestSelect("requestEvent", eventOptions, fields.Event || "");
  populateCostCenterDatalist();
  setModalOpen("materialRequestModal", true);
}

function toMaterialRequestDate(value) {
  const iso = normalizeDateInput(value) || new Date().toISOString().slice(0, 10);
  const parts = iso.split("-");
  return parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0]}` : iso;
}

async function submitMaterialRequest(event) {
  event.preventDefault();
  const record = getSelectedRecord();
  if (!record) return;
  const noMr = document.getElementById("requestMrNo").value.trim();
  const picRequest = document.getElementById("requestPic").value.trim();
  const costCenter = document.getElementById("requestCostCenter").value.trim();
  const priorities = document.getElementById("requestPriority").value;
  const eventName = document.getElementById("requestEvent").value;
  if (!noMr || !picRequest || !costCenter || !priorities || !eventName) {
    showToast("No MR, PIC Request, Cost Center, Priorities, dan Event wajib diisi.", "error");
    return;
  }

  const sourceItems = getRecordItems(record).filter(item => item.materialCode || item.itemName);
  if (!sourceItems.length) {
    showToast("Work Order ini belum memiliki item material.", "error");
    return;
  }
  const items = [];
  for (let index = 0; index < sourceItems.length; index++) {
    const item = sourceItems[index];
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
    items.push({
      materialNo: catalogItem.code,
      itemName: catalogItem.itemName,
      itemSize: catalogItem.itemSize || "",
      qty,
      unit: catalogItem.unit || item.unit || "",
      materialCondition: "Need Order",
      noPr: "",
      qtyReceived: 0,
      remainingQty: qty,
      status: "Open",
      remarks: `Work Order ${getRecordValue(record, "WO No") || ""}`
    });
  }

  const confirmation = await confirmAction(
    "Buat Material Request?",
    `Material Request ${noMr} dengan ${items.length} item akan disimpan.`,
    "Ya, Buat"
  );
  if (!confirmation.isConfirmed) return;

  showSaveLoading("Membuat Material Request");
  let requestCreated = false;
  try {
    await callExternalApi(getMaterialRequestApiUrl(), {
      action: "createMR",
      mr: {
        date: toMaterialRequestDate(getRecordValue(record, "Tanggal WO")),
        description: getRecordValue(record, "Work Order Desciption") || getRecordValue(record, "Problem"),
        equipmentNo: getRecordValue(record, "Equipment No"),
        equipmentName: getRecordValue(record, "Equipment Name"),
        picRequest,
        costCenter,
        noMr,
        priorities,
        event: eventName,
        status: "Open",
        items
      }
    }, "Material Request");
    requestCreated = true;

    const linkedItems = getRecordItems(record).map(item => Object.assign({}, item, { mrNo: noMr }));
    const updatedFields = Object.assign({}, record.fields, { "MR No": noMr });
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
    showToast(`Material Request ${noMr} berhasil dibuat dan ditautkan ke Work Order.`, "success");
  } catch (error) {
    const message = requestCreated
      ? `Material Request ${noMr} sudah dibuat, tetapi gagal ditautkan ke Work Order. ${error.message}`
      : error.message;
    Swal.fire({ icon: "error", title: requestCreated ? "MR Dibuat, Tautan Gagal" : "Gagal Membuat MR", text: message });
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
  const textColumns = new Set(["WO No", "Equipment No", "Serial No", "MR No", "Material Code", "Link_Code"]);
  const columns = FIELD_DEFS.map(definition => definition.key);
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
  const itemRows = [["Link_Code", "WO No", "MR No", "Material Code", "Item Name", "Qty", "Unit"]];
  filteredRecords.forEach(record => getRecordItems(record).forEach(item => {
    itemRows.push([
      String(getRecordValue(record, "Link_Code") || ""),
      String(getRecordValue(record, "WO No") || ""),
      String(item.mrNo || ""),
      String(item.materialCode || ""),
      String(item.itemName || ""),
      item.qty,
      String(item.unit || "")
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
  }
});
["input", "change"].forEach(eventName => {
  document.getElementById("workOrderDetail").addEventListener(eventName, event => {
    const field = event.target.dataset.editField;
    if (isInlineEditing && field && editDraft) editDraft[field] = event.target.value;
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

document.body.addEventListener("focusin", handleAutocompleteFocus);
document.body.addEventListener("input", handleAutocompleteInput);
document.addEventListener("click", event => {
  const popup = event.target.closest(".wo-suggest-popup");
  if (popup) {
    const option = event.target.closest("[data-suggest-index]");
    if (option) chooseSuggestion(Number(option.dataset.suggestIndex));
    return;
  }
  if (!event.target.matches("[data-asset-field], .wo-item-code, .wo-item-name")) hideSuggestPopups();
});
window.addEventListener("resize", hideSuggestPopups);
document.addEventListener("scroll", hideSuggestPopups, true);

restoreBacklogSnapshot();
const hasCachedData = restoreLocalSnapshot();
loadSharedCatalogs();
loadData({ background: hasCachedData });
