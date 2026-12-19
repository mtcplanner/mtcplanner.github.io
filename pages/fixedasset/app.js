const FIXED_ASSET_API_KEY = "MTC_FIXED_ASSET_GAS_URL";
const DEFAULT_FIXED_ASSET_API_URL = "https://script.google.com/macros/s/AKfycbzk8ZKRzFuEPT8Z3q6jev1kEoS2BLVFoOSdKHdEVqzH35V9kYv-lVeke8ZjP15hB9C8aQ/exec";
const FIXED_ASSET_CACHE_KEY = "MTC_FIXED_ASSET_DATA_SNAPSHOT_V1";
const INITIAL_ASSET_RENDER_LIMIT = 250;
const FIXED_ASSET_DOCUMENT_MAX_BYTES = 10 * 1024 * 1024;
const FIXED_ASSET_FIELDS = [
  "equipmentNo",
  "equipmentName",
  "type",
  "serialNo",
  "specification",
  "manufacturer",
  "hm",
  "lastServiceDate",
  "lastOverhaulDate"
];
const FIXED_ASSET_FIELD_HEADERS = {
  equipmentNo: "Equipment No",
  equipmentName: "Equipment Name",
  type: "Type",
  serialNo: "Serial No",
  specification: "Specification",
  manufacturer: "Manufacture",
  hm: "HM",
  lastServiceDate: "Last Service Date",
  lastOverhaulDate: "Last Overhaul Date"
};
const FIXED_ASSET_TEXT_HEADERS = new Set([
  "Equipment No",
  "Equipment Name",
  "Type",
  "Serial No",
  "Specification",
  "Manufacture"
]);
const FIXED_ASSET_EDITABLE_HEADERS = new Set([
  ...Object.values(FIXED_ASSET_FIELD_HEADERS),
  "Date Of Asset Purchase",
  "Lokasi"
]);
const FIXED_ASSET_DETAIL_CATEGORIES = [
  {
    id: "asset",
    title: "Informasi Aset",
    icon: "bi-info-circle",
    headers: [
      "Equipment No", "Equipment Name", "Type", "Serial No", "Specification", "Manufacture",
      "Date Of Asset Purchase", "Lokasi", "HM", "Standby Hrs (SB)", "Calendar Hrs (CT)"
    ]
  },
  {
    id: "preventive",
    title: "Preventive Maintenance",
    icon: "bi-wrench-adjustable-circle",
    headers: [
      "Last Service Date", "Last Overhaul Date", "Last Service Interval",
      "Sched PM Hrs", "Freq PM", "PM Comp (%)", "Planned Ratio (%)", "PM On-Time", "PM Total"
    ]
  },
  {
    id: "breakdown",
    title: "Breakdown",
    icon: "bi-exclamation-triangle",
    headers: [
      "Unsched DT Hrs", "Unsched BD Hrs", "Freq Unsched BD", "Repeat BD (%)", "Repeat BD Count"
    ]
  },
  {
    id: "performance",
    title: "Performance",
    icon: "bi-speedometer2",
    headers: ["PA (%)", "MA (%)", "UoA (%)", "EU (%)", "MTBF (Jam)", "MTTR (Jam)", "MTBS (Jam)"]
  },
  {
    id: "maintenance",
    title: "Maintenance",
    icon: "bi-tools",
    headers: [
      "Sched Comp (%)", "WO Comp (%)", "WO Sched Done", "WO Sched Total", "Parts Fill Rate (%)",
      "Parts Fulfilled", "Parts Requested", "Planned MH", "Unplanned MH"
    ]
  },
  {
    id: "production-cost",
    title: "Production, Cost",
    icon: "bi-currency-dollar",
    headers: [
      "Cost / HM ($)", "Cost / BCM ($)", "Maint Cost (USD)", "Produksi (BCM)"
    ]
  }
];
const EXPECTED_FIXED_ASSET_SHEET_FIELD_COUNT = 40;

let fixedAssetRecords = [];
let filteredAssetRecords = [];
let selectedFixedAssetKey = "";
let currentFixedAssetView = "all";
let editingAssetRowIndex = null;
let showAllAssetRows = false;
let legacyFixedAssetUpdatedAt = 0;
let fixedAssetConfiguredDocumentTypes = new Set();
let fixedAssetSyncInProgress = false;
let fixedAssetSyncProgressInterval = null;
let fixedAssetSyncProgressStartedAt = 0;
let fixedAssetSyncProgressValue = 0;

function escapeHtml(value) {
  return String(value == null ? "" : value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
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

function getFixedAssetApiUrl() {
  return (localStorage.getItem(FIXED_ASSET_API_KEY) || DEFAULT_FIXED_ASSET_API_URL).trim();
}

function showToast(message, type = "success", title = "") {
  const container = document.getElementById("toastContainer");
  if (!container) return;
  const toast = document.createElement("div");
  toast.className = `toast-card toast-${type}`;
  const icon = type === "success" ? "✓" : (type === "error" ? "✕" : "i");
  const defaultTitle = type === "success" ? "Berhasil" : type === "error" ? "Gagal" : "Informasi";
  toast.innerHTML = `
    <div class="toast-icon">${icon}</div>
    <div>
      <div class="toast-title">${escapeHtml(title || defaultTitle)}</div>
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

async function callFixedAssetApi(payload) {
  const url = getFixedAssetApiUrl();
  if (!url) {
    if (resolveUserRole().toLowerCase() === "developer") openApiConfigModal();
    throw new Error("URL Web App GAS Fixed Asset belum diatur.");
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
    throw new Error("Gagal terhubung ke GAS Fixed Asset. Periksa deployment Web App dan aksesnya.");
  }

  const text = await response.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch (error) {
    throw new Error("Respons GAS Fixed Asset bukan JSON valid.");
  }
  if (!response.ok) throw new Error(`Permintaan GAS gagal (${response.status}).`);
  if (data.status === "error" || data.success === false) {
    throw new Error(data.message || "GAS Fixed Asset melaporkan kegagalan.");
  }
  return data;
}

function saveFixedAssetSnapshot() {
  return MTCFixedAssetCatalogCache.saveCatalog(fixedAssetRecords).then(() => {
    try {
      localStorage.removeItem(FIXED_ASSET_CACHE_KEY);
    } catch (error) {
      console.warn("Cache lama Fixed Asset di localStorage tidak dapat dihapus.", error);
    }
  }).catch(error => {
    console.warn("Gagal menyimpan cache Fixed Asset bersama.", error);
    showToast("Data tersimpan, tetapi cache Fixed Asset browser tidak dapat diperbarui.", "info");
  });
}

async function restoreFixedAssetSnapshot() {
  try {
    const snapshot = await MTCFixedAssetCatalogCache.getSnapshot();
    if (snapshot && Array.isArray(snapshot.records)) {
      fixedAssetRecords = snapshot.records;
      try {
        localStorage.removeItem(FIXED_ASSET_CACHE_KEY);
      } catch (error) {
        console.warn("Cache lama Fixed Asset di localStorage tidak dapat dihapus.", error);
      }
      updateTypeFilter();
      applyAssetFilters();
      return true;
    }
  } catch (error) {
    console.warn("Cache bersama Fixed Asset tidak dapat dibaca.", error);
  }

  try {
    const raw = localStorage.getItem(FIXED_ASSET_CACHE_KEY);
    if (!raw) return false;
    const snapshot = JSON.parse(raw);
    if (!snapshot || !Array.isArray(snapshot.records)) return false;
    fixedAssetRecords = snapshot.records;
    legacyFixedAssetUpdatedAt = Number(snapshot.savedAt) || 0;
    updateTypeFilter();
    applyAssetFilters();
    return true;
  } catch (error) {
    console.warn("Gagal membaca cache Fixed Asset dari localStorage.", error);
    return false;
  }
}

function setSyncStatus(text) {
  const meta = document.getElementById("fixedAssetSummaryMeta");
  if (meta) meta.textContent = `• ${text}`;
}

function updateFixedAssetSyncProgress(percent, message) {
  const modal = document.getElementById("fixedAssetSyncProgressModal");
  if (!modal) return;
  fixedAssetSyncProgressValue = Math.max(0, Math.min(100, Math.round(percent)));
  const track = document.getElementById("fixedAssetSyncProgressTrack");
  const bar = document.getElementById("fixedAssetSyncProgressBar");
  const percentLabel = document.getElementById("fixedAssetSyncProgressPercent");
  const messageLabel = document.getElementById("fixedAssetSyncProgressMessage");
  if (track) track.setAttribute("aria-valuenow", String(fixedAssetSyncProgressValue));
  if (bar) bar.style.width = `${fixedAssetSyncProgressValue}%`;
  if (percentLabel) percentLabel.textContent = `${fixedAssetSyncProgressValue}%`;
  if (messageLabel) messageLabel.textContent = message;
}

function showFixedAssetSyncProgress() {
  const modal = document.getElementById("fixedAssetSyncProgressModal");
  if (!modal) return false;
  if (fixedAssetSyncProgressInterval) window.clearInterval(fixedAssetSyncProgressInterval);
  fixedAssetSyncProgressValue = 0;
  fixedAssetSyncProgressStartedAt = Date.now();
  modal.classList.add("show");
  modal.setAttribute("aria-hidden", "false");
  const messageLabel = document.getElementById("fixedAssetSyncProgressMessage");
  if (messageLabel) messageLabel.classList.remove("is-error");
  updateFixedAssetSyncProgress(0, "Menyiapkan proses sinkronisasi...");
  fixedAssetSyncProgressInterval = window.setInterval(() => {
    const elapsed = Date.now() - fixedAssetSyncProgressStartedAt;
    const estimate = Math.min(90, Math.floor(90 * (1 - Math.exp(-elapsed / 12000))));
    const message = estimate >= 85
      ? "Menunggu server menyelesaikan sinkronisasi..."
      : "Mengambil dan memperbarui data sumber...";
    updateFixedAssetSyncProgress(Math.max(fixedAssetSyncProgressValue, estimate), message);
  }, 180);
  return true;
}

async function finishFixedAssetSyncProgress(success) {
  if (fixedAssetSyncProgressInterval) {
    window.clearInterval(fixedAssetSyncProgressInterval);
    fixedAssetSyncProgressInterval = null;
  }
  const modal = document.getElementById("fixedAssetSyncProgressModal");
  if (!modal || !modal.classList.contains("show")) return;
  const messageLabel = document.getElementById("fixedAssetSyncProgressMessage");
  if (success) {
    if (messageLabel) messageLabel.classList.remove("is-error");
    updateFixedAssetSyncProgress(100, "Sinkronisasi berhasil diselesaikan.");
  } else {
    if (messageLabel) messageLabel.classList.add("is-error");
    updateFixedAssetSyncProgress(fixedAssetSyncProgressValue, "Sinkronisasi gagal. Periksa pesan error.");
  }
  await new Promise(resolve => window.setTimeout(resolve, success ? 650 : 450));
  modal.classList.remove("show");
  modal.setAttribute("aria-hidden", "true");
}

async function loadFixedAssets(forceRefresh = false, silentBackground = false) {
  const body = document.getElementById("fixedAssetTableBody");
  if (!silentBackground && !fixedAssetRecords.length) {
    body.innerHTML = '<tr><td colspan="10" class="fixedasset-loading-cell">Memuat data Fixed Asset...</td></tr>';
  }
  if (silentBackground) setSyncStatus("Memuat data Fixed Asset...");

  try {
    const needsDetailRefresh = fixedAssetRecords.some(record =>
      !hasFixedAssetSheetFields(record)
    );
    const snapshot = await MTCFixedAssetCatalogCache.loadCatalog({
      forceRefresh: Boolean(forceRefresh || needsDetailRefresh),
      fallbackRecords: fixedAssetRecords,
      fallbackUpdatedAt: legacyFixedAssetUpdatedAt
    });
    fixedAssetRecords = snapshot.records;
    legacyFixedAssetUpdatedAt = 0;
    updateTypeFilter();
    applyAssetFilters();
    try {
      localStorage.removeItem(FIXED_ASSET_CACHE_KEY);
    } catch (error) {
      console.warn("Cache lama Fixed Asset di localStorage tidak dapat dihapus.", error);
    }
    if (snapshot.error) {
      setSyncStatus(`${fixedAssetRecords.length} aset • cache lokal`);
      showToast(`Cache tetap ditampilkan, tetapi pembaruan data gagal: ${snapshot.error}`, "error", "Pembaruan Gagal");
    } else {
      setSyncStatus(`${fixedAssetRecords.length} aset • data Fixed Asset termuat`);
      if (!silentBackground || forceRefresh) showToast("Data Fixed Asset berhasil diperbarui.", "success");
    }
  } catch (error) {
    if (silentBackground) {
      setSyncStatus(`${fixedAssetRecords.length} aset • cache lokal`);
      showToast(`Cache tetap ditampilkan, tetapi pembaruan data gagal: ${error.message}`, "error", "Pembaruan Gagal");
    } else {
      const message = escapeHtml(error.message);
      body.innerHTML = `<tr><td colspan="10" class="fixedasset-empty-cell">${message}</td></tr>`;
      renderAssetList();
      updateAssetSummary();
      setSyncStatus("Belum tersambung");
      showToast(error.message, "error", "Koneksi Gagal");
    }
  }
}

async function syncFixedAssetData() {
  if (fixedAssetSyncInProgress) return;
  if (editingAssetRowIndex != null) {
    showToast("Simpan atau batalkan edit sebelum menjalankan Sync.", "info");
    return;
  }

  const syncButton = document.getElementById("btnSyncFixedAsset");
  const refreshButton = document.getElementById("btnRefreshFixedAsset");
  const previousSyncLabel = syncButton.innerHTML;
  fixedAssetSyncInProgress = true;
  syncButton.disabled = true;
  refreshButton.disabled = true;
  syncButton.innerHTML = '<i class="bi bi-arrow-repeat"></i> Sync...';
  setSyncStatus("Menarik data dari PM Histories, InputRH, dan Workorder...");
  const progressShown = showFixedAssetSyncProgress();

  try {
    const response = await callFixedAssetApi({ action: "syncPmHistories" });
    if (!Array.isArray(response.records)) {
      throw new Error("GAS tidak mengembalikan data Fixed Asset setelah Sync.");
    }
    if (!response.syncSummary) {
      throw new Error("API belum mendukung aksi Sync. Deploy ulang GAS Fixed Asset.");
    }
    fixedAssetRecords = response.records;
    updateTypeFilter();
    applyAssetFilters();
    await saveFixedAssetSnapshot();
    if (progressShown) await finishFixedAssetSyncProgress(true);

    const summary = response.syncSummary;
    setSyncStatus(`${fixedAssetRecords.length} aset • sinkron dari PM Histories, InputRH, dan Workorder`);
    showToast(
      `Riwayat lokasi terbaru diperbarui ${summary.locationSnapshots || 0}; HM dan metric aset diperbarui ${summary.updatedAssets || 0}; riwayat service baru ${summary.servicesInserted || 0}, status diperbarui ${summary.servicesUpdated || 0}.`,
      "success",
      "Sync Selesai"
    );
  } catch (error) {
    if (progressShown) await finishFixedAssetSyncProgress(false);
    setSyncStatus(`${fixedAssetRecords.length} aset • data terakhir`);
    showToast(error.message, "error", "Sync Gagal");
  } finally {
    if (fixedAssetSyncProgressInterval) {
      window.clearInterval(fixedAssetSyncProgressInterval);
      fixedAssetSyncProgressInterval = null;
    }
    fixedAssetSyncInProgress = false;
    syncButton.disabled = false;
    refreshButton.disabled = false;
    syncButton.innerHTML = previousSyncLabel;
  }
}

function updateTypeFilter() {
  const select = document.getElementById("filterType");
  const previous = select.value;
  const types = [...new Set(fixedAssetRecords.map(record => String(record.type || "").trim()).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, "id"));
  select.innerHTML = '<option value="ALL">Semua Tipe</option>' +
    types.map(type => `<option value="${escapeHtml(type)}">${escapeHtml(type)}</option>`).join("");
  if (types.includes(previous)) select.value = previous;
}

function applyAssetFilters() {
  const query = document.getElementById("filterSearch").value.trim().toLocaleLowerCase("id");
  const type = document.getElementById("filterType").value;
  filteredAssetRecords = fixedAssetRecords.filter(record => {
    if (type !== "ALL" && String(record.type || "") !== type) return false;
    if (!query) return true;
    return String(record.location || "").toLocaleLowerCase("id").includes(query) ||
      FIXED_ASSET_FIELDS.some(field =>
      String(record[field] == null ? "" : record[field]).toLocaleLowerCase("id").includes(query)
    );
  });
  if (!filteredAssetRecords.some(record => getFixedAssetKey(record) === selectedFixedAssetKey)) {
    selectedFixedAssetKey = filteredAssetRecords.length ? getFixedAssetKey(filteredAssetRecords[0]) : "";
  }
  if (!filteredAssetRecords.some(record =>
    getFixedAssetKey(record) === selectedFixedAssetKey && Number(record.rowIndex) === Number(editingAssetRowIndex)
  )) editingAssetRowIndex = null;
  showAllAssetRows = false;
  renderFixedAssetTable();
  renderAssetList();
  updateAssetSummary();
  if (currentFixedAssetView === "detail") renderFixedAssetDetail();
}

function getFixedAssetKey(record) {
  const rowIndex = String(record.rowIndex == null ? "" : record.rowIndex).trim();
  return rowIndex && Number.isFinite(Number(rowIndex))
    ? `row:${rowIndex}`
    : `equipment:${String(record.equipmentNo || "").trim()}`;
}

function renderAssetList() {
  const container = document.getElementById("fixedAssetList");
  if (!container) return;
  document.getElementById("assetSidebarCount").textContent = String(filteredAssetRecords.length);
  if (!filteredAssetRecords.length) {
    container.innerHTML = '<div class="empty-box">Tidak ada equipment yang cocok.</div>';
    return;
  }

  container.innerHTML = filteredAssetRecords.map(record => {
    const key = getFixedAssetKey(record);
    const active = key === selectedFixedAssetKey;
    const type = String(record.type || "").trim();
    const hm = record.hm === "" || record.hm == null ? "-" : String(record.hm);
    const spec = record.specification ? ` • Spec: ${escapeHtml(record.specification)}` : "";
    return `
      <button type="button" class="mr-card-item fixedasset-asset-card ${active ? "active" : ""}"
        data-asset-key="${escapeHtml(key)}" aria-pressed="${active}"
        onclick="selectFixedAssetByKey(this.dataset.assetKey)">
        <div class="mr-card-top">
          <span class="code-mono">${escapeHtml(record.equipmentNo || "-")}</span>
          ${type ? `<span class="pill-badge pill-info">${escapeHtml(type)}</span>` : ""}
        </div>
        <div class="mr-eq">${escapeHtml(record.equipmentName || "Tanpa Nama")}</div>
        <div class="mr-sub">Serial: ${escapeHtml(record.serialNo || "-")}${spec} • HM: ${escapeHtml(hm)}</div>
      </button>
    `;
  }).join("");
}

function selectFixedAssetByKey(key) {
  const record = filteredAssetRecords.find(item => getFixedAssetKey(item) === String(key));
  if (!record) return;
  if (getFixedAssetKey(record) !== selectedFixedAssetKey) editingAssetRowIndex = null;
  selectedFixedAssetKey = getFixedAssetKey(record);
  renderAssetList();
  switchFixedAssetView("detail");
}

function switchFixedAssetView(view) {
  const showAll = view === "all";
  const showParts = view === "parts";
  const showMaintenance = view === "maintenance";
  currentFixedAssetView = showAll ? "all" : (showParts ? "parts" : (showMaintenance ? "maintenance" : "detail"));
  document.getElementById("tabBtnAllAssets").classList.toggle("active", showAll);
  document.getElementById("tabBtnAssetDetail").classList.toggle("active", !showAll && !showParts && !showMaintenance);
  document.getElementById("tabBtnAssetParts").classList.toggle("active", showParts);
  document.getElementById("tabBtnAssetMaintenance").classList.toggle("active", showMaintenance);
  document.getElementById("tabBtnAllAssets").setAttribute("aria-selected", String(showAll));
  document.getElementById("tabBtnAssetDetail").setAttribute("aria-selected", String(!showAll && !showParts && !showMaintenance));
  document.getElementById("tabBtnAssetParts").setAttribute("aria-selected", String(showParts));
  document.getElementById("tabBtnAssetMaintenance").setAttribute("aria-selected", String(showMaintenance));
  document.getElementById("viewAllAssets").classList.toggle("active", showAll);
  document.getElementById("viewAssetDetail").classList.toggle("active", !showAll && !showParts && !showMaintenance);
  document.getElementById("viewAssetParts").classList.toggle("active", showParts);
  document.getElementById("viewAssetMaintenance").classList.toggle("active", showMaintenance);
  if (showAll) {
    const tableScroll = document.querySelector(".fixedasset-table-scroll");
    if (tableScroll) tableScroll.scrollLeft = 0;
  }
  document.getElementById("activeAssetInfo").textContent = showAll
    ? "Semua Fixed Asset"
    : showParts
      ? `Parts History: ${getSelectedFixedAsset()?.equipmentNo || getSelectedFixedAsset()?.equipmentName || "-"}`
      : showMaintenance
        ? `Maintenance Record: ${getSelectedFixedAsset()?.equipmentNo || getSelectedFixedAsset()?.equipmentName || "-"}`
        : getSelectedFixedAsset()
          ? `Detail Aset: ${getSelectedFixedAsset().equipmentNo || getSelectedFixedAsset().equipmentName || "-"}`
          : "Detail Fixed Asset";
  if (showParts) {
    renderFixedAssetParts();
  } else if (showMaintenance) {
    renderFixedAssetMaintenance();
  } else if (!showAll) {
    renderFixedAssetDetail();
  }
}

function getSelectedFixedAsset() {
  return filteredAssetRecords.find(record => getFixedAssetKey(record) === selectedFixedAssetKey) || null;
}

function renderFixedAssetDetail() {
  const container = document.getElementById("fixedAssetDetailBody");
  if (!container) return;
  const record = getSelectedFixedAsset();
  if (!record) {
    document.getElementById("activeAssetInfo").textContent = "Detail Fixed Asset";
    container.innerHTML = '<div class="empty-box">Pilih equipment pada panel kiri untuk melihat detailnya.</div>';
    return;
  }
  document.getElementById("activeAssetInfo").textContent =
    `Detail Aset: ${record.equipmentNo || record.equipmentName || "-"}`;

  const canEdit = Number.isInteger(Number(record.rowIndex)) && Number(record.rowIndex) >= 2;
  const hasCompleteSheetData = hasCompleteFixedAssetSheetData(record);
  const hasCompleteSheetFields = hasFixedAssetSheetFields(record);
  const fields = getFixedAssetDetailFields(record);
  if (Number(record.rowIndex) === Number(editingAssetRowIndex)) {
    container.innerHTML = renderFixedAssetDetailEditor(record, fields);
    return;
  }
  container.innerHTML = `
    <div class="doc-summary-box">
      <div>
        <div class="fixedasset-detail-title">${escapeHtml(record.equipmentName || "Fixed Asset")}</div>
        <div class="fixedasset-detail-subtitle">
          <span class="code-mono">${escapeHtml(record.equipmentNo || "-")}</span>
          ${record.type ? `<span class="pill-badge pill-info">${escapeHtml(record.type)}</span>` : ""}
        </div>
      </div>
      <div class="fixedasset-detail-actions">
        <button type="button" class="btn btn-primary btn-sm" onclick="editSelectedFixedAsset()" ${canEdit && hasCompleteSheetFields ? "" : "disabled"}>
          <i class="bi bi-pencil-square"></i> Edit
        </button>
        <button type="button" class="btn btn-ghost btn-sm" onclick="openUploadDocumentModal()">
          <i class="bi bi-upload"></i> Upload Doc
        </button>
        <button type="button" class="btn btn-danger btn-sm" onclick="deleteSelectedFixedAsset()" ${canEdit ? "" : "disabled"}>
          <i class="bi bi-trash3"></i> Hapus
        </button>
      </div>
    </div>
    ${hasCompleteSheetData && hasCompleteSheetFields ? "" : `<div class="fixedasset-api-warning" role="status">${hasCompleteSheetData ? "API mengirim semua kolom, tetapi belum mengonfirmasi dukungan penyimpanan detail." : "API belum mengirim semua 40 kolom List_Asset."} Deploy ulang GAS Fixed Asset agar edit lengkap aktif.</div>`}
    ${renderFixedAssetDetailCategories(fields, false)}
    ${renderFixedAssetDocuments(record.documents)}
  `;
}

function hasFixedAssetSheetFields(record) {
  return hasCompleteFixedAssetSheetData(record) && record.sheetEditSupported === true;
}

function hasCompleteFixedAssetSheetData(record) {
  return Boolean(record.sheetFields && typeof record.sheetFields === "object" &&
    Object.keys(record.sheetFields).length >= EXPECTED_FIXED_ASSET_SHEET_FIELD_COUNT);
}

function getFixedAssetDetailFields(record) {
  let fields;
  if (record.sheetFields && typeof record.sheetFields === "object" && Object.keys(record.sheetFields).length) {
    fields = Object.entries(record.sheetFields).map(([header, value]) => ({
      header,
      value,
      type: record.sheetFieldTypes && record.sheetFieldTypes[header]
        ? record.sheetFieldTypes[header]
        : inferFixedAssetFieldType(header, value),
      displayValue: record.sheetFieldTypes && record.sheetFieldTypes[header] === "date"
        ? formatDisplayDate(value)
        : record.sheetDisplays && Object.prototype.hasOwnProperty.call(record.sheetDisplays, header)
          ? record.sheetDisplays[header]
          : value,
      editable: FIXED_ASSET_EDITABLE_HEADERS.has(header)
    }));
  } else {
    fields = FIXED_ASSET_FIELDS.map(field => {
      const header = FIXED_ASSET_FIELD_HEADERS[field];
      return {
        header,
        value: record[field],
        displayValue: field === "lastServiceDate" || field === "lastOverhaulDate"
          ? formatDisplayDate(record[field])
          : record[field],
        type: inferFixedAssetFieldType(header, record[field]),
        editable: FIXED_ASSET_EDITABLE_HEADERS.has(header)
      };
    });
  }
  fields.push({
    header: "Lokasi",
    value: record.location || "",
    displayValue: record.location || "",
    type: "text",
    editable: FIXED_ASSET_EDITABLE_HEADERS.has("Lokasi")
  });
  fields.push({
    header: "Last Service Interval",
    value: record.lastServiceInterval == null ? "" : record.lastServiceInterval,
    displayValue: record.lastServiceInterval == null ? "" : record.lastServiceInterval,
    type: inferFixedAssetFieldType("Last Service Interval", record.lastServiceInterval),
    editable: false
  });
  return fields;
}

function inferFixedAssetFieldType(header, value) {
  if (/date/i.test(header)) return "date";
  if (FIXED_ASSET_TEXT_HEADERS.has(header)) return "text";
  if (value !== "" && value != null && Number.isFinite(Number(value))) return "number";
  if (header === "HM") return "number";
  return "text";
}

function renderFixedAssetDetailEditor(record, fields) {
  const canEdit = Number.isInteger(Number(record.rowIndex)) && Number(record.rowIndex) >= 2;
  return `
    <form id="fixedAssetDetailEditForm" onsubmit="saveSelectedAssetEdit(event)">
      <div class="doc-summary-box">
        <div>
          <div class="fixedasset-detail-title">Edit ${escapeHtml(record.equipmentName || "Fixed Asset")}</div>
          <div class="fixedasset-detail-subtitle">
            <span class="code-mono">${escapeHtml(record.equipmentNo || "-")}</span>
            <span class="fixedasset-edit-hint">Data aset dapat diedit · metrik rumus hanya baca</span>
          </div>
        </div>
        <div class="fixedasset-detail-actions">
          <button type="submit" class="btn btn-primary btn-sm" ${canEdit ? "" : "disabled"}>
            <i class="bi bi-check2"></i> Simpan
          </button>
          <button type="button" class="btn btn-ghost btn-sm" onclick="cancelInlineAssetEdit()">Batal</button>
        </div>
      </div>
      ${renderFixedAssetDetailCategories(fields, true)}
    </form>
  `;
}

function renderFixedAssetDetailCategories(fields, editing) {
  const fieldMap = new Map(fields.map(field => [field.header, field]));
  const renderedHeaders = new Set();
  const categories = FIXED_ASSET_DETAIL_CATEGORIES.map(category => ({
    ...category,
    fields: category.headers
      .map(header => fieldMap.get(header))
      .filter(Boolean)
  })).filter(category => category.fields.length);
  categories.forEach(category => category.fields.forEach(field => renderedHeaders.add(field.header)));

  const ungroupedFields = fields.filter(field => !renderedHeaders.has(field.header));
  if (ungroupedFields.length) {
    categories.push({
      id: "other",
      title: "Informasi Lainnya",
      icon: "bi-list-ul",
      fields: ungroupedFields
    });
  }

  return categories.map(category => `
    <section class="fixedasset-category fixedasset-category--${category.id}">
      <header class="fixedasset-category-heading">
        <div class="fixedasset-category-title">
          <i class="bi ${category.icon}"></i>
          <h3>${escapeHtml(category.title)}</h3>
        </div>
        <span>${category.fields.length} field</span>
      </header>
      <div class="doc-meta-grid fixedasset-meta-grid fixedasset-category-grid">
        ${category.fields.map(field => renderFixedAssetDetailField(field, editing)).join("")}
      </div>
    </section>
  `).join("");
}

function renderFixedAssetDocuments(documents) {
  const items = Array.isArray(documents) ? documents : [];
  if (!items.length) {
    return `<section class="fixedasset-category fixedasset-category--documents">
      <header class="fixedasset-category-heading">
        <div class="fixedasset-category-title"><i class="bi bi-file-earmark-text"></i><h3>Dokumen</h3></div>
        <span>0 dokumen</span>
      </header>
      <div class="fixedasset-document-empty">Belum ada dokumen untuk aset ini.</div>
    </section>`;
  }

  const byType = new Map();
  items.forEach(doc => {
    const type = String(doc.documentType || "Lainnya").trim();
    if (!byType.has(type)) byType.set(type, []);
    byType.get(type).push(doc);
  });
  byType.forEach(list => {
    list.sort((a, b) => {
      const ka = Number(a.timestampKey) || parseTimestampMs(a.timestamp);
      const kb = Number(b.timestampKey) || parseTimestampMs(b.timestamp);
      return kb - ka;
    });
  });

  const types = Array.from(byType.keys());
  const maxRows = Math.max(...types.map(t => byType.get(t).length));

  let headerHtml = types.map(t => `<th>${escapeHtml(t)}</th>`).join("");
  let rowsHtml = "";
  for (let i = 0; i < maxRows; i++) {
    let cells = "";
    types.forEach(t => {
      const doc = byType.get(t)[i];
      if (doc) {
        cells += `<td><a class="fixedasset-doc-link" href="${escapeHtml(doc.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(doc.fileName || "-")}<br><small>${escapeHtml(formatDisplayDate(doc.timestamp || ""))}</small></a></td>`;
      } else {
        cells += `<td></td>`;
      }
    });
    rowsHtml += `<tr>${cells}</tr>`;
  }

  return `
    <section class="fixedasset-category fixedasset-category--documents">
      <header class="fixedasset-category-heading">
        <div class="fixedasset-category-title"><i class="bi bi-file-earmark-text"></i><h3>Dokumen</h3></div>
        <span>${items.length} dokumen</span>
      </header>
      <div class="fixedasset-document-table-wrap">
        <table class="fixedasset-document-table">
          <thead><tr>${headerHtml}</tr></thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
    </section>`;
}

function renderFixedAssetDetailField(field, editing) {
  const { header, value, displayValue, type } = field;
  if (editing && field.editable) {
    const isPercent = type === "number" && /\(%\)/i.test(header);
    let inputValue = value == null ? "" : String(value);
    if (type === "date") inputValue = toIsoDate(value);
    if (isPercent && inputValue !== "") inputValue = String(Number(inputValue) * 100);
    const inputType = type === "date" ? "date" : type === "number" ? "number" : "text";
    const step = type === "number" ? ' step="any"' : "";
    return `
      <label class="meta-item fixedasset-edit-field">
        <span>${escapeHtml(header)}</span>
        <input class="ctrl-input" type="${inputType}"${step}
          data-sheet-field="${escapeHtml(header)}" data-field-type="${type}"
          ${isPercent ? 'data-scale="percent"' : ""}
          value="${escapeHtml(inputValue)}" aria-label="${escapeHtml(header)}" />
      </label>
    `;
  }

  const text = displayValue === "" || displayValue == null ? "-" : String(displayValue);
  const formatted = header === "Equipment No"
    ? `<span class="code-mono">${escapeHtml(text)}</span>`
    : escapeHtml(text);
  const readOnlyHint = editing && !field.editable
    ? '<small class="fixedasset-readonly-note"><i class="bi bi-lock"></i> Formula</small>'
    : "";
  return `<div class="meta-item fixedasset-metric-card"><span>${escapeHtml(header)}</span><strong>${formatted}</strong>${readOnlyHint}</div>`;
}

function editSelectedFixedAsset() {
  const record = getSelectedFixedAsset();
  if (!record) return;
  if (!hasFixedAssetSheetFields(record)) {
    const message = hasCompleteFixedAssetSheetData(record)
      ? "GAS Fixed Asset belum mendukung penyimpanan semua kolom detail."
      : "Deployment GAS Fixed Asset belum mengirim semua kolom List_Asset.";
    showToast(message, "error", "Perbarui GAS");
    return;
  }
  if (!Number.isInteger(Number(record.rowIndex)) || Number(record.rowIndex) < 2) {
    showToast("Data cache belum memiliki nomor baris untuk diedit.", "error", "Data Aset Belum Lengkap");
    return;
  }
  editingAssetRowIndex = Number(record.rowIndex);
  renderFixedAssetDetail();
}

function deleteSelectedFixedAsset() {
  const record = getSelectedFixedAsset();
  if (record) deleteFixedAsset(Number(record.rowIndex));
}

function updateAssetSummary() {
  const types = new Set(fixedAssetRecords.map(record => String(record.type || "").trim()).filter(Boolean));
  const missingSerial = fixedAssetRecords.filter(record => !String(record.serialNo || "").trim()).length;
  document.getElementById("assetCount").textContent = String(fixedAssetRecords.length);
  document.getElementById("assetTypeCount").textContent = String(types.size);
  document.getElementById("assetMissingSerialCount").textContent = String(missingSerial);
}

function renderFixedAssetTable() {
  const body = document.getElementById("fixedAssetTableBody");
  const limit = showAllAssetRows ? filteredAssetRecords.length : INITIAL_ASSET_RENDER_LIMIT;
  const records = filteredAssetRecords.slice(0, limit);
  document.getElementById("btnShowAllAssets").hidden = filteredAssetRecords.length <= limit;

  if (!records.length) {
    body.innerHTML = '<tr><td colspan="10" class="fixedasset-empty-cell">Tidak ada data aset yang cocok.</td></tr>';
    return;
  }
  body.innerHTML = records.map(renderAssetRow).join("");
}

function renderAssetRow(record, index) {
  const assetKey = getFixedAssetKey(record);
  return `
    <tr data-asset-key="${escapeHtml(assetKey)}" class="clickable-row ${assetKey === selectedFixedAssetKey ? "fixedasset-selected-row" : ""}">
      <td>${index + 1}</td>
      <td><span class="code-mono">${escapeHtml(record.equipmentNo)}</span></td>
      <td><strong>${escapeHtml(record.equipmentName)}</strong></td>
      <td><span class="pill-badge pill-info">${escapeHtml(record.type || "-")}</span></td>
      <td>${escapeHtml(record.serialNo)}</td>
      <td>${escapeHtml(record.specification || "-")}</td>
      <td>${escapeHtml(record.manufacturer)}</td>
      <td>${escapeHtml(record.location || "-")}</td>
      <td class="fixedasset-number-cell">${escapeHtml(record.hm)}</td>
      <td>${escapeHtml(formatDisplayDate(record.lastServiceDate))}</td>
      <td>${escapeHtml(formatDisplayDate(record.lastOverhaulDate))}</td>
    </tr>`;
}

function showAllAssets() {
  showAllAssetRows = true;
  renderFixedAssetTable();
}

function cancelInlineAssetEdit() {
  editingAssetRowIndex = null;
  renderFixedAssetDetail();
}

function validateAssetFields(fields) {
  if (!fields.equipmentNo) throw new Error("Equipment No wajib diisi.");
  if (!fields.equipmentName) throw new Error("Equipment Name wajib diisi.");
  if (fields.hm !== "" && (!Number.isFinite(Number(fields.hm)) || Number(fields.hm) < 0)) {
    throw new Error("HM harus berupa angka nol atau lebih.");
  }
  ["lastServiceDate", "lastOverhaulDate"].forEach(field => {
    if (fields[field] && !isValidIsoDate(fields[field])) {
      throw new Error("Tanggal aset tidak valid.");
    }
  });
}

function collectFixedAssetDetailEdit() {
  const form = document.getElementById("fixedAssetDetailEditForm");
  if (!form) throw new Error("Form edit detail Fixed Asset tidak ditemukan.");
  const fields = {};
  const sheetFields = {};
  form.querySelectorAll("[data-sheet-field]").forEach(input => {
    const header = input.dataset.sheetField;
    const type = input.dataset.fieldType;
    let value = input.value.trim();
    if (value !== "" && type === "number") {
      value = Number(value);
      if (!Number.isFinite(value)) throw new Error(`${header} harus berupa angka.`);
      if (input.dataset.scale === "percent") value /= 100;
    }
    const field = Object.keys(FIXED_ASSET_FIELD_HEADERS)
      .find(key => FIXED_ASSET_FIELD_HEADERS[key] === header);
    if (field) fields[field] = String(value);
    else sheetFields[header] = value;
  });
  return { fields, sheetFields };
}

function getChangedFixedAssetFields(record, edited) {
  const changes = { fields: {}, sheetFields: {} };
  Object.keys(edited.fields).forEach(field => {
    const original = record[field] == null ? "" : String(record[field]).trim();
    if (original !== String(edited.fields[field]).trim()) changes.fields[field] = edited.fields[field];
  });
  Object.keys(edited.sheetFields).forEach(header => {
    const originalValue = header === "Lokasi"
      ? record.location
      : record.sheetFields[header];
    const original = originalValue == null ? "" : String(originalValue).trim();
    if (original !== String(edited.sheetFields[header]).trim()) {
      changes.sheetFields[header] = edited.sheetFields[header];
    }
  });
  return changes;
}

async function openUploadDocumentModal() {
  const record = getSelectedFixedAsset();
  if (!record) {
    showToast("Pilih aset terlebih dahulu.", "error");
    return;
  }
  const modal = document.getElementById("uploadDocumentModal");
  const typeSelect = document.getElementById("uploadDocumentType");
  const status = document.getElementById("uploadDocumentStatus");
  const submitButton = document.getElementById("btnSubmitDocumentUpload");
  document.getElementById("uploadDocumentEquipmentNo").textContent = record.equipmentNo || "-";
  document.getElementById("uploadDocumentForm").reset();
  typeSelect.innerHTML = '<option value="">Memuat jenis dokumen...</option>';
  typeSelect.disabled = true;
  submitButton.disabled = true;
  status.textContent = "Memuat konfigurasi upload...";
  status.className = "fixedasset-upload-status";
  modal.classList.add("show");

  try {
    const response = await callFixedAssetApi({ action: "getUploadOptions" });
    const types = Array.isArray(response.documentTypes) ? response.documentTypes : [];
    fixedAssetConfiguredDocumentTypes = new Set(
      Array.isArray(response.configuredTypes) ? response.configuredTypes : []
    );
    typeSelect.innerHTML = '<option value="">Pilih jenis dokumen</option>' +
      types.map(type => `<option value="${escapeHtml(type)}">${escapeHtml(type)}</option>`).join("");
    typeSelect.disabled = !types.length;
    if (!types.length) {
      status.textContent = 'Jenis dokumen belum diatur pada sheet "Data" kolom "Jenis Dokumen".';
      status.classList.add("is-error");
    } else if (!fixedAssetConfiguredDocumentTypes.size) {
      status.textContent = 'URL folder Drive belum diisi di kolom C pada sheet "Link".';
      status.classList.add("is-error");
    } else {
      status.textContent = "Pilih jenis dokumen. Ukuran maksimum file 10 MB.";
      status.classList.add("is-ready");
    }
  } catch (error) {
    status.textContent = error.message;
    status.classList.add("is-error");
  }
}

function updateDocumentUploadAvailability() {
  const type = document.getElementById("uploadDocumentType").value;
  const submitButton = document.getElementById("btnSubmitDocumentUpload");
  const status = document.getElementById("uploadDocumentStatus");
  const ready = Boolean(type && fixedAssetConfiguredDocumentTypes.has(type));
  submitButton.disabled = !ready;
  status.textContent = ready
    ? "Ukuran maksimum file 10 MB."
    : type
      ? 'URL folder untuk jenis dokumen ini belum diisi di kolom C sheet "Link".'
      : "Pilih jenis dokumen. Ukuran maksimum file 10 MB.";
  status.className = `fixedasset-upload-status ${ready ? "is-ready" : type ? "is-error" : ""}`;
}

function closeUploadDocumentModal() {
  document.getElementById("uploadDocumentModal").classList.remove("show");
}

async function submitFixedAssetDocument(event) {
  event.preventDefault();
  const record = getSelectedFixedAsset();
  const form = document.getElementById("uploadDocumentForm");
  const fileInput = document.getElementById("uploadDocumentFile");
  const file = fileInput.files && fileInput.files[0];
  const documentName = document.getElementById("uploadDocumentName").value.trim();
  if (!record || !file || !documentName) {
    showToast("Pilih jenis dokumen, isi Nama Dokumen, dan pilih file terlebih dahulu.", "error");
    return;
  }
  if (file.size > FIXED_ASSET_DOCUMENT_MAX_BYTES) {
    showToast("Ukuran file melebihi batas 10 MB.", "error", "File Terlalu Besar");
    return;
  }

  const submitButton = document.getElementById("btnSubmitDocumentUpload");
  const status = document.getElementById("uploadDocumentStatus");
  submitButton.disabled = true;
  status.textContent = "Mengunggah dokumen...";
  status.className = "fixedasset-upload-status is-ready";
  try {
    const fileDataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(new Error("File tidak dapat dibaca oleh browser."));
      reader.readAsDataURL(file);
    });
    const fileBase64 = fileDataUrl.split(",")[1];
    if (!fileBase64) throw new Error("Isi file tidak dapat dikodekan untuk upload.");
    const response = await callFixedAssetApi({
      action: "uploadDocument",
      equipmentNo: record.equipmentNo,
      documentType: document.getElementById("uploadDocumentType").value,
      namaDocument: documentName,
      fileName: file.name,
      mimeType: file.type || "application/octet-stream",
      fileBase64
    });
    if (!Array.isArray(response.records)) throw new Error("GAS tidak mengembalikan data aset terbaru.");
    fixedAssetRecords = response.records;
    updateTypeFilter();
    applyAssetFilters();
    await saveFixedAssetSnapshot();
    closeUploadDocumentModal();
    setSyncStatus(`${fixedAssetRecords.length} aset • data tersinkron`);
    showToast("Dokumen berhasil diunggah dan dicatat.", "success");
  } catch (error) {
    status.textContent = error.message;
    status.className = "fixedasset-upload-status is-error";
    submitButton.disabled = false;
    showToast(error.message, "error", "Upload Gagal");
  }
}

async function saveSelectedAssetEdit(event) {
  event.preventDefault();
  const rowIndex = Number(editingAssetRowIndex);
  if (!Number.isInteger(rowIndex) || rowIndex < 2) {
    showToast("Baris aset yang akan diedit tidak valid.", "error");
    return;
  }
  let edited;
  try {
    const record = fixedAssetRecords.find(item => Number(item.rowIndex) === rowIndex);
    if (!record) throw new Error("Data aset yang sedang diedit tidak ditemukan.");
    edited = collectFixedAssetDetailEdit();
    validateAssetFields(edited.fields);
    const changes = getChangedFixedAssetFields(record, edited);
    if (!Object.keys(changes.fields).length && !Object.keys(changes.sheetFields).length) {
      editingAssetRowIndex = null;
      renderFixedAssetDetail();
      showToast("Tidak ada perubahan untuk disimpan.", "info");
      return;
    }
    const response = await callFixedAssetApi({
      action: "updateRecord",
      rowIndex,
      fields: changes.fields,
      sheetFields: changes.sheetFields
    });
    if (!Array.isArray(response.records)) throw new Error("GAS tidak mengembalikan data aset terbaru.");
    const updatedRecord = response.records.find(record => Number(record.rowIndex) === rowIndex);
    if (!updatedRecord || !hasFixedAssetSheetFields(updatedRecord)) {
      throw new Error("Deployment GAS belum mendukung penyimpanan semua kolom detail. Deploy ulang GAS Fixed Asset.");
    }
    fixedAssetRecords = response.records;
    editingAssetRowIndex = null;
    updateTypeFilter();
    applyAssetFilters();
    await saveFixedAssetSnapshot();
    setSyncStatus(`${fixedAssetRecords.length} aset • data tersinkron`);
    showToast("Perubahan aset berhasil disimpan.", "success");
  } catch (error) {
    showToast(error.message, "error", "Gagal Menyimpan");
  }
}

function toggleCreateAssetForm(forceOpen) {
  const panel = document.getElementById("createAssetPanel");
  const shouldOpen = typeof forceOpen === "boolean" ? forceOpen : panel.hidden;
  if (shouldOpen && currentFixedAssetView !== "all") switchFixedAssetView("all");
  panel.hidden = !shouldOpen;
  if (shouldOpen) document.getElementById("newEquipmentNo").focus();
}

function collectCreateFields() {
  const form = document.getElementById("createAssetForm");
  const fields = {};
  FIXED_ASSET_FIELDS.forEach(field => {
    const input = form.elements.namedItem(field);
    fields[field] = input ? input.value.trim() : "";
  });
  return fields;
}

async function submitCreateAsset(event) {
  event.preventDefault();
  const fields = collectCreateFields();
  try {
    validateAssetFields(fields);
    const response = await callFixedAssetApi({ action: "createRecord", fields });
    if (!Array.isArray(response.records)) throw new Error("GAS tidak mengembalikan data aset terbaru.");
    fixedAssetRecords = response.records;
    document.getElementById("createAssetForm").reset();
    toggleCreateAssetForm(false);
    document.getElementById("filterType").value = "ALL";
    document.getElementById("filterSearch").value = "";
    updateTypeFilter();
    applyAssetFilters();
    await saveFixedAssetSnapshot();
    setSyncStatus(`${fixedAssetRecords.length} aset • data tersinkron`);
    showToast("Fixed Asset baru berhasil ditambahkan.", "success");
  } catch (error) {
    showToast(error.message, "error", "Gagal Menambahkan");
  }
}

async function deleteFixedAsset(rowIndex) {
  const record = fixedAssetRecords.find(item => Number(item.rowIndex) === Number(rowIndex));
  if (!record) {
    showToast("Aset yang akan dihapus tidak ditemukan.", "error");
    return;
  }
  const result = await Swal.fire({
    title: "Hapus Fixed Asset?",
    html: `Equipment No <strong>${escapeHtml(record.equipmentNo)}</strong> akan dihapus.`,
    icon: "warning",
    showCancelButton: true,
    confirmButtonText: "Ya, hapus",
    cancelButtonText: "Batal",
    confirmButtonColor: "#dc2626"
  });
  if (!result.isConfirmed) return;

  try {
    const response = await callFixedAssetApi({ action: "deleteRecord", rowIndex: Number(rowIndex) });
    if (!Array.isArray(response.records)) throw new Error("GAS tidak mengembalikan data aset terbaru.");
    fixedAssetRecords = response.records;
    editingAssetRowIndex = null;
    updateTypeFilter();
    applyAssetFilters();
    await saveFixedAssetSnapshot();
    setSyncStatus(`${fixedAssetRecords.length} aset • data tersinkron`);
    showToast("Fixed Asset berhasil dihapus.", "success");
  } catch (error) {
    showToast(error.message, "error", "Gagal Menghapus");
  }
}

function formatDisplayDate(value) {
  const iso = toIsoDate(value);
  if (!iso) return String(value || "");
  const [year, month, day] = iso.split("-");
  return `${day}/${month}/${year}`;
}

function toIsoDate(value) {
  const text = String(value == null ? "" : value).trim();
  if (!text) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return isValidIsoDate(text) ? text : "";
  const dmy = text.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/);
  if (dmy) {
    const iso = `${dmy[3]}-${dmy[2].padStart(2, "0")}-${dmy[1].padStart(2, "0")}`;
    return isValidIsoDate(iso) ? iso : "";
  }
  return "";
}

function isValidIsoDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function parseTimestampMs(value) {
  const text = String(value == null ? "" : value).trim();
  if (!text) return 0;
  const m = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (!m) return 0;
  const day = Number(m[1]);
  const month = Number(m[2]);
  const year = Number(m[3]);
  const hour = Number(m[4]);
  const minute = Number(m[5]);
  const second = Number(m[6] || 0);
  const date = new Date(year, month - 1, day, hour, minute, second);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return 0;
  return date.getTime();
}

function exportFixedAssets() {
  if (!fixedAssetRecords.length) {
    showToast("Tidak ada data Fixed Asset untuk diekspor.", "info");
    return;
  }
  if (!window.XLSX) {
    showToast("Library export Excel tidak tersedia.", "error");
    return;
  }
  const rows = filteredAssetRecords.map(record => ({
    "Equipment No": String(record.equipmentNo || ""),
    "Equipment Name": String(record.equipmentName || ""),
    "Type": String(record.type || ""),
    "Serial No": String(record.serialNo || ""),
    "Manufacture": String(record.manufacturer || ""),
    "HM": record.hm,
    "Last Service Date": formatDisplayDate(record.lastServiceDate),
    "Last Overhaul Date": formatDisplayDate(record.lastOverhaulDate)
  }));
  const sheet = XLSX.utils.json_to_sheet(rows, { cellDates: false });
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, sheet, "List_Asset");
  XLSX.writeFile(workbook, "Fixed_Asset.xlsx");
}

function openApiConfigModal() {
  document.getElementById("gasApiUrlInput").value = getFixedAssetApiUrl();
  document.getElementById("apiConfigModal").classList.add("active", "show");
}

function closeApiConfigModal() {
  document.getElementById("apiConfigModal").classList.remove("active", "show");
}

function saveApiConfig() {
  const value = document.getElementById("gasApiUrlInput").value.trim();
  if (!value.startsWith("https://script.google.com/")) {
    showToast("URL harus diawali https://script.google.com/", "error");
    return;
  }
  localStorage.setItem(FIXED_ASSET_API_KEY, value);
  closeApiConfigModal();
  loadFixedAssets(true);
}

document.addEventListener("DOMContentLoaded", async () => {
  applyDeveloperAccess();
  document.getElementById("filterType").addEventListener("change", applyAssetFilters);
  document.getElementById("filterSearch").addEventListener("input", applyAssetFilters);
  document.getElementById("fixedAssetTableBody").addEventListener("click", event => {
    if (event.target.closest("button, input")) return;
    const row = event.target.closest("tr[data-asset-key]");
    if (row) selectFixedAssetByKey(row.dataset.assetKey);
  });
  document.querySelector(".fixedasset-table-scroll").scrollLeft = 0;
  const hasCache = await restoreFixedAssetSnapshot();
  loadFixedAssets(false, hasCache);
});

// ============================================================
// PARTS TAB - History Parts dari Material Request
// ============================================================
const MR_API_KEY = "MTC_MATERIAL_REQUEST_GAS_URL";
const DEFAULT_MR_API_URL = "https://script.google.com/macros/s/AKfycbzXTiknzZQk5KULVx7SQui7ur2QYgIy81pTvmTGtXH_I-pTKb2Vf6TzdrNaYeUElExF/exec";

let mrPartsCache = null;
let mrPartsCacheTime = 0;
const MR_CACHE_TTL = 5 * 60 * 1000; // 5 minutes

function getMrApiUrl() {
  const saved = (localStorage.getItem(MR_API_KEY) || "").trim();
  if (saved && !saved.includes("GANTI_DENGAN_ID_DEPLOYMENT")) return saved;
  return DEFAULT_MR_API_URL;
}

async function callMrApi(payload) {
  const url = getMrApiUrl();
  if (!url || url.includes("GANTI_DENGAN_ID_DEPLOYMENT")) {
    throw new Error("Material Request API URL belum dikonfigurasi.");
  }

  const response = await fetch(url, {
    method: "POST",
    mode: "cors",
    redirect: "follow",
    credentials: "omit",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify(payload)
  });

  const text = await response.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch (_) {
    throw new Error("Respons Material Request API bukan JSON valid.");
  }
  if (!response.ok) throw new Error(`Permintaan MR gagal (${response.status}).`);
  if (data.status === "error" || data.success === false) {
    throw new Error(data.message || "Material Request API melaporkan kegagalan.");
  }
  return data;
}

async function loadMrPartsData(forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && mrPartsCache && (now - mrPartsCacheTime < MR_CACHE_TTL)) {
    return mrPartsCache;
  }

  try {
    const response = await callMrApi({ action: "getData", forceRefresh: Boolean(forceRefresh) });
    if (!Array.isArray(response.records)) throw new Error("Respons Material Request tidak valid.");
    mrPartsCache = response.records;
    mrPartsCacheTime = Date.now();
    return mrPartsCache;
  } catch (error) {
    console.error("Failed to load MR parts data:", error);
    if (mrPartsCache) return mrPartsCache;
    throw error;
  }
}

function filterPartsByEquipment(equipmentNo, equipmentName) {
  if (!mrPartsCache) return [];
  const equipNo = String(equipmentNo || "").trim().toLowerCase();
  const equipName = String(equipmentName || "").trim().toLowerCase();
  
  return mrPartsCache.filter(item => {
    const itemEquipNo = String(item.equipmentNo || "").trim().toLowerCase();
    const itemEquipName = String(item.equipmentName || "").trim().toLowerCase();
    const status = String(item.status || "").trim().toLowerCase();
    const materialCondition = String(item.materialCondition || "").trim().toLowerCase();
    
    // Filter: status Close ATAU materialCondition On Stock (sudah terpakai)
    const isUsed = status === "close" || materialCondition === "on stock";
    
    return isUsed && (itemEquipNo === equipNo || itemEquipName === equipName);
  });
}

function renderFixedAssetParts() {
  const container = document.getElementById("fixedAssetPartsBody");
  if (!container) return;
  
  const record = getSelectedFixedAsset();
  if (!record) {
    container.innerHTML = '<div class="empty-box">Pilih equipment pada panel kiri untuk melihat history parts.</div>';
    return;
  }

  // Show loading
  container.innerHTML = '<div class="empty-box">Memuat history parts...</div>';

  loadMrPartsData(false).then(parts => {
    const filteredParts = filterPartsByEquipment(record.equipmentNo, record.equipmentName);
    
    if (!filteredParts.length) {
      container.innerHTML = `
        <div class="empty-box">
          <i class="bi bi-box-seam" style="font-size: 2rem; color: var(--text-muted); display: block; margin-bottom: 8px;"></i>
          Tidak ada history parts untuk equipment ini.<br>
          <small>Parts akan muncul ketika Material Request dengan status Close atau materialCondition On Stock tercatat untuk equipment ini.</small>
        </div>
      `;
      return;
    }

    // Sort parts by date ascending (oldest first)
    filteredParts.sort((a, b) => {
      const dateA = a.date ? new Date(a.date) : new Date(0);
      const dateB = b.date ? new Date(b.date) : new Date(0);
      return dateA - dateB;
    });

    // Group by No MR
    const grouped = {};
    filteredParts.forEach(part => {
      const noMr = part.noMr || "-";
      if (!grouped[noMr]) grouped[noMr] = [];
      grouped[noMr].push(part);
    });

    const noMrList = Object.keys(grouped).sort((a, b) => {
      const firstA = grouped[a][0]?.date || "";
      const firstB = grouped[b][0]?.date || "";
      return String(firstA).localeCompare(String(firstB));
    });

    let html = `
      <div class="fixedasset-parts-table-container">
        <table class="mr-table fixedasset-parts-table">
          <thead>
            <tr>
              <th>No</th>
              <th>No MR</th>
              <th>Tanggal</th>
              <th>Material Code</th>
              <th>Item Name</th>
              <th>Size</th>
              <th>Qty</th>
              <th>Unit</th>
              <th>Condition</th>
              <th class="text-center">Status</th>
              <th class="text-center">Qty Received</th>
              <th class="text-center">Remaining</th>
              <th>No PR</th>
              <th>Remarks</th>
            </tr>
          </thead>
          <tbody>
    `;

    let rowNum = 1;
    noMrList.forEach(noMr => {
      const parts = grouped[noMr];
      // Sort parts within each MR by date ascending
      parts.sort((a, b) => {
        const dateA = a.date ? new Date(a.date) : new Date(0);
        const dateB = b.date ? new Date(b.date) : new Date(0);
        return dateA - dateB;
      });
      parts.forEach((part, idx) => {
        const date = part.date ? String(part.date).slice(0, 10) : "-";
        const condition = String(part.materialCondition || "-").trim();
        const status = String(part.status || "-").trim();
        const normalizedStatus = status.toLowerCase();
        const normalizedCondition = condition.toLowerCase();
        const statusClass = normalizedStatus === "close" ? "status-close" :
                           normalizedStatus === "open" ? "status-open" : "status-other";
        const conditionClass = normalizedCondition === "on stock" ? "condition-onstock" : "";
        
        html += `
          <tr>
            <td>${rowNum++}</td>
            <td><strong>${escapeHtml(noMr)}</strong></td>
            <td>${escapeHtml(date)}</td>
            <td>${escapeHtml(part.materialNo || "-")}</td>
            <td>${escapeHtml(part.itemName || "-")}</td>
            <td>${escapeHtml(part.itemSize || "-")}</td>
            <td class="text-center">${escapeHtml(part.qty || 0)}</td>
            <td>${escapeHtml(part.unit || "-")}</td>
            <td class="text-center">
              ${conditionClass
                ? `<span class="${conditionClass}">${escapeHtml(condition)}</span>`
                : escapeHtml(condition)}
            </td>
            <td class="text-center">
              <span class="${statusClass}">${escapeHtml(status)}</span>
            </td>
            <td class="text-center">${escapeHtml(part.qtyReceived || 0)}</td>
            <td class="text-center">${escapeHtml(part.remainingQty || 0)}</td>
            <td>${escapeHtml(part.noPr || "-")}</td>
            <td>${escapeHtml(part.remarks || "-")}</td>
          </tr>
        `;
      });
    });

    html += `
          </tbody>
        </table>
      </div>
    `;

    container.innerHTML = html;
  }).catch(error => {
    console.error("Error rendering parts:", error);
    container.innerHTML = `<div class="empty-box error">Gagal memuat data parts: ${escapeHtml(error.message)}</div>`;
  });
}

// ============================================================
// MAINTENANCE RECORD TAB - History dari Work Order
// ============================================================
const WO_API_KEY = "MTC_WORKORDER_GAS_URL";
const DEFAULT_WO_API_URL = "https://script.google.com/macros/s/AKfycby1Gs4UUB2lHwIqDFZ0_ZIHq5bnfyup8DtyQgkTIUBnOTlSclwjsPkM_kQX5snJ57Iaqw/exec";

let woMaintenanceCache = null;
let woMaintenanceCacheTime = 0;
const WO_CACHE_TTL = 5 * 60 * 1000; // 5 minutes

function getWoApiUrl() {
  const saved = (localStorage.getItem(WO_API_KEY) || "").trim();
  if (saved && !saved.includes("GANTI_DENGAN_ID_DEPLOYMENT")) return saved;
  return DEFAULT_WO_API_URL;
}

async function callWoApi(payload) {
  const url = getWoApiUrl();
  if (!url || url.includes("GANTI_DENGAN_ID_DEPLOYMENT")) {
    throw new Error("Work Order API URL belum dikonfigurasi.");
  }

  const response = await fetch(url, {
    method: "POST",
    mode: "cors",
    redirect: "follow",
    credentials: "omit",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify(payload)
  });

  const text = await response.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch (_) {
    throw new Error("Respons Work Order API bukan JSON valid.");
  }
  if (!response.ok) throw new Error(`Permintaan WO gagal (${response.status}).`);
  if (data.status === "error" || data.success === false) {
    throw new Error(data.message || "Work Order API melaporkan kegagalan.");
  }
  return data;
}

async function loadWoMaintenanceData(forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && woMaintenanceCache && (now - woMaintenanceCacheTime < WO_CACHE_TTL)) {
    return woMaintenanceCache;
  }

  try {
    const response = await callWoApi({ action: "getData", forceRefresh: Boolean(forceRefresh) });
    if (!Array.isArray(response.records)) throw new Error("Respons Work Order tidak valid.");
    if (response.records.length && !response.records.some(item =>
      item && item.fields && (Object.prototype.hasOwnProperty.call(item.fields, "WO No") ||
        Object.prototype.hasOwnProperty.call(item.fields, "Equipment No"))
    )) {
      throw new Error("URL yang digunakan bukan API Work Order. Periksa konfigurasi URL Work Order.");
    }
    woMaintenanceCache = response.records;
    woMaintenanceCacheTime = Date.now();
    return woMaintenanceCache;
  } catch (error) {
    console.error("Failed to load WO maintenance data:", error);
    if (woMaintenanceCache) return woMaintenanceCache;
    throw error;
  }
}

function filterMaintenanceByEquipment(equipmentNo) {
  if (!woMaintenanceCache) return [];
  const equipNo = String(equipmentNo || "").trim().toLowerCase();
  if (!equipNo) return [];

  return woMaintenanceCache.filter(item =>
    String(getMaintenanceField(item, "Equipment No", ["equipmentNo"]) || "").trim().toLowerCase() === equipNo
  );
}

function getMaintenanceField(record, fieldName, aliases = []) {
  const fields = record && record.fields && typeof record.fields === "object"
    ? record.fields
    : record || {};
  for (const name of [fieldName, ...aliases]) {
    if (Object.prototype.hasOwnProperty.call(fields, name) && fields[name] != null && fields[name] !== "") {
      return fields[name];
    }
  }
  return "";
}

function renderMaintenanceValue(value) {
  return escapeHtml(value == null || value === "" ? "-" : value);
}

function renderMaintenanceDate(value) {
  const match = String(value == null ? "" : value).match(/^(\d{4})-(\d{2})-(\d{2})/);
  return match ? `${match[3]}/${match[2]}/${match[1]}` : renderMaintenanceValue(value);
}

function printFixedAssetMaintenance() {
  window.print();
}

function renderFixedAssetMaintenance() {
  const container = document.getElementById("fixedAssetMaintenanceBody");
  if (!container) return;

  const record = getSelectedFixedAsset();
  if (!record) {
    container.innerHTML = '<div class="empty-box">Pilih equipment pada panel kiri untuk melihat maintenance record.</div>';
    return;
  }

  container.innerHTML = '<div class="empty-box">Memuat maintenance record...</div>';
  const selectedKey = getFixedAssetKey(record);

  loadWoMaintenanceData(false).then(records => {
    if (selectedKey !== selectedFixedAssetKey) return;
    const filteredRecords = filterMaintenanceByEquipment(record.equipmentNo);

    if (!filteredRecords.length) {
      container.innerHTML = `
        <div class="empty-box">
          <i class="bi bi-tools" style="font-size: 2rem; color: var(--text-muted); display: block; margin-bottom: 8px;"></i>
          Tidak ada maintenance record untuk equipment ini.<br>
          <small>Record akan muncul ketika Work Order tercatat untuk equipment ini.</small>
        </div>
      `;
      return;
    }

    filteredRecords.sort((a, b) => {
      const dateA = getMaintenanceField(a, "Tanggal WO");
      const dateB = getMaintenanceField(b, "Tanggal WO");
      return String(dateB).localeCompare(String(dateA));
    });

    let html = `
      <header class="fixedasset-maintenance-heading">
        <div>
          <h2>Maintenance History</h2>
          <p>Equipment No: <strong>${escapeHtml(record.equipmentNo || "-")}</strong> · ${escapeHtml(record.equipmentName || "-")}</p>
          <p>${filteredRecords.length} Work Order</p>
        </div>
        <button type="button" class="btn btn-primary no-print" onclick="printFixedAssetMaintenance()">
          <i class="bi bi-printer"></i> Cetak History
        </button>
      </header>
      <div class="fixedasset-maintenance-records">
    `;

    filteredRecords.forEach((wo, idx) => {
      const woNo = getMaintenanceField(wo, "WO No");
      const status = getMaintenanceField(wo, "Status");
      const statusClass = String(status).toLowerCase() === "finish" ? "status-finish"
        : String(status).toLowerCase().indexOf("process") >= 0 ? "status-ongoing"
          : String(status).toLowerCase() === "open" ? "status-open" : "";
      const items = Array.isArray(wo.items) ? wo.items : [];
      const partsRows = items.length
        ? items.map((part, partIndex) => `
            <tr>
              <td>${partIndex + 1}</td>
              <td>${renderMaintenanceValue(part.mrNo || part["MR No"])}</td>
              <td>${renderMaintenanceValue(part.materialCode || part["Material Code"])}</td>
              <td>${renderMaintenanceValue(part.itemName || part["Item Name"])}</td>
              <td>${renderMaintenanceValue(part.qty)}</td>
              <td>${renderMaintenanceValue(part.unit)}</td>
              <td>${renderMaintenanceValue(part.statusBarang || part["Status Barang"])}</td>
            </tr>
          `).join("")
        : '<tr><td colspan="7" class="fixedasset-maintenance-no-parts">Tidak ada parts tercatat untuk Work Order ini.</td></tr>';

      html += `
        <article class="fixedasset-maintenance-record">
          <div class="fixedasset-maintenance-record-title">
            <h3>${idx + 1}. ${renderMaintenanceValue(woNo)}</h3>
            <span class="${statusClass}">${renderMaintenanceValue(status)}</span>
          </div>
          <dl class="fixedasset-maintenance-meta">
            <div><dt>Tanggal WO</dt><dd>${renderMaintenanceDate(getMaintenanceField(wo, "Tanggal WO"))}</dd></div>
            <div><dt>Event</dt><dd>${renderMaintenanceValue(getMaintenanceField(wo, "Event"))}</dd></div>
            <div><dt>Priorities</dt><dd>${renderMaintenanceValue(getMaintenanceField(wo, "Priorities"))}</dd></div>
            <div><dt>HM</dt><dd>${renderMaintenanceValue(getMaintenanceField(wo, "HM"))}</dd></div>
            <div><dt>Start Plan</dt><dd>${renderMaintenanceDate(getMaintenanceField(wo, "Start Plan Date"))}</dd></div>
            <div><dt>Finish Plan</dt><dd>${renderMaintenanceDate(getMaintenanceField(wo, "Finish Plan Date"))}</dd></div>
            <div><dt>Start Actual</dt><dd>${renderMaintenanceDate(getMaintenanceField(wo, "Start Actual Date"))}</dd></div>
            <div><dt>Finish Actual</dt><dd>${renderMaintenanceDate(getMaintenanceField(wo, "Finish Actual Date"))}</dd></div>
            <div><dt>Planning Hours</dt><dd>${renderMaintenanceValue(getMaintenanceField(wo, "Planning Hours"))}</dd></div>
            <div><dt>Actual Hours</dt><dd>${renderMaintenanceValue(getMaintenanceField(wo, "Actual Hours"))}</dd></div>
          </dl>
          <div class="fixedasset-maintenance-description">
            <div><h4>Work Order Description</h4><p>${renderMaintenanceValue(getMaintenanceField(wo, "Work Order Desciption", ["Work Order Description"]))}</p></div>
            <div><h4>Problem</h4><p>${renderMaintenanceValue(getMaintenanceField(wo, "Problem"))}</p></div>
            <div><h4>Detail Activity</h4><p>${renderMaintenanceValue(getMaintenanceField(wo, "Detail Activity"))}</p></div>
          </div>
          <h4 class="fixedasset-maintenance-parts-title">Parts</h4>
          <div class="fixedasset-maintenance-parts-wrap">
            <table class="fixedasset-maintenance-parts">
              <thead><tr><th>No</th><th>MR No</th><th>Material Code</th><th>Item Name</th><th>Qty</th><th>Unit</th><th>Status Barang</th></tr></thead>
              <tbody>${partsRows}</tbody>
            </table>
          </div>
        </article>
      `;
    });

    html += "</div>";

    container.innerHTML = html;
  }).catch(error => {
    console.error("Error rendering maintenance:", error);
    container.innerHTML = `<div class="empty-box error">Gagal memuat maintenance record: ${escapeHtml(error.message)}</div>`;
  });
}
