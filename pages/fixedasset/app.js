const FIXED_ASSET_API_KEY = "MTC_FIXED_ASSET_GAS_URL";
const DEFAULT_FIXED_ASSET_API_URL = "https://script.google.com/macros/s/AKfycbwtezzQFRiqUdN6FrzJ1KF-3uN-AR8kNAG_vl3KnI5zcwm8ZXa7hgtEhEc-sJ8nNsf90w/exec";
const FIXED_ASSET_CACHE_KEY = "MTC_FIXED_ASSET_DATA_SNAPSHOT_V1";
const INITIAL_ASSET_RENDER_LIMIT = 250;
const FIXED_ASSET_FIELDS = [
  "equipmentNo",
  "equipmentName",
  "type",
  "serialNo",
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
  "Manufacture"
]);
const FIXED_ASSET_EDITABLE_HEADERS = new Set([
  ...Object.values(FIXED_ASSET_FIELD_HEADERS),
  "Date Of Asset Purchase"
]);
const FIXED_ASSET_DETAIL_CATEGORIES = [
  {
    id: "asset",
    title: "Informasi Aset",
    icon: "bi-info-circle",
    headers: [
      "Equipment No", "Equipment Name", "Type", "Serial No", "Manufacture", "HM",
      "Last Service Date", "Last Overhaul Date", "Date Of Asset Purchase"
    ]
  },
  {
    id: "hours",
    title: "Jam Operasional",
    icon: "bi-clock-history",
    headers: ["Calendar Hrs (CT)", "Standby Hrs (SB)", "Sched PM Hrs", "Unsched DT Hrs"]
  },
  {
    id: "reliability",
    title: "Availability & Reliability",
    icon: "bi-speedometer2",
    headers: [
      "Freq PM", "Freq Unsched BD", "PA (%)", "MA (%)", "UoA (%)", "EU (%)",
      "MTBF (Jam)", "MTTR (Jam)", "MTBS (Jam)"
    ]
  },
  {
    id: "performance",
    title: "PM, WO & Breakdown Performance",
    icon: "bi-graph-up-arrow",
    headers: [
      "PM Comp (%)", "WO Comp (%)", "Planned Ratio (%)", "Repeat BD (%)",
      "PM On-Time", "PM Total", "WO Sched Done", "WO Sched Total", "Repeat BD Count"
    ]
  },
  {
    id: "resources",
    title: "Maintenance Manpower",
    icon: "bi-people",
    headers: ["Planned MH", "Unplanned MH"]
  },
  {
    id: "cost",
    title: "Cost, Production & Parts",
    icon: "bi-currency-dollar",
    headers: [
      "Cost / HM ($)", "Cost / BCM ($)", "Parts Fill Rate (%)",
      "Maint Cost (USD)", "Produksi (BCM)", "Parts Fulfilled", "Parts Requested"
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

async function loadFixedAssets(forceRefresh = false, silentBackground = false) {
  const body = document.getElementById("fixedAssetTableBody");
  if (!silentBackground && !fixedAssetRecords.length) {
    body.innerHTML = '<tr><td colspan="9" class="fixedasset-loading-cell">Memuat data Fixed Asset...</td></tr>';
  }
  if (silentBackground) setSyncStatus("Menyinkronkan data terbaru...");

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
      showToast(`Cache tetap ditampilkan, tetapi sinkronisasi gagal: ${snapshot.error}`, "error", "Sinkronisasi Gagal");
    } else {
      setSyncStatus(`${fixedAssetRecords.length} aset • data tersinkron`);
      if (!silentBackground || forceRefresh) showToast("Data Fixed Asset berhasil diperbarui.", "success");
    }
  } catch (error) {
    if (silentBackground) {
      setSyncStatus(`${fixedAssetRecords.length} aset • cache lokal`);
      showToast(`Cache tetap ditampilkan, tetapi sinkronisasi gagal: ${error.message}`, "error", "Sinkronisasi Gagal");
    } else {
      const message = escapeHtml(error.message);
      body.innerHTML = `<tr><td colspan="9" class="fixedasset-empty-cell">${message}</td></tr>`;
      renderAssetList();
      updateAssetSummary();
      setSyncStatus("Belum tersambung");
      showToast(error.message, "error", "Koneksi Gagal");
    }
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
    return FIXED_ASSET_FIELDS.some(field =>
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
    return `
      <button type="button" class="mr-card-item fixedasset-asset-card ${active ? "active" : ""}"
        data-asset-key="${escapeHtml(key)}" aria-pressed="${active}"
        onclick="selectFixedAssetByKey(this.dataset.assetKey)">
        <div class="mr-card-top">
          <span class="code-mono">${escapeHtml(record.equipmentNo || "-")}</span>
          ${type ? `<span class="pill-badge pill-info">${escapeHtml(type)}</span>` : ""}
        </div>
        <div class="mr-eq">${escapeHtml(record.equipmentName || "Tanpa Nama")}</div>
        <div class="mr-sub">Serial: ${escapeHtml(record.serialNo || "-")} • HM: ${escapeHtml(hm)}</div>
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
  currentFixedAssetView = showAll ? "all" : "detail";
  document.getElementById("tabBtnAllAssets").classList.toggle("active", showAll);
  document.getElementById("tabBtnAssetDetail").classList.toggle("active", !showAll);
  document.getElementById("tabBtnAllAssets").setAttribute("aria-selected", String(showAll));
  document.getElementById("tabBtnAssetDetail").setAttribute("aria-selected", String(!showAll));
  document.getElementById("viewAllAssets").classList.toggle("active", showAll);
  document.getElementById("viewAssetDetail").classList.toggle("active", !showAll);
  if (showAll) {
    const tableScroll = document.querySelector(".fixedasset-table-scroll");
    if (tableScroll) tableScroll.scrollLeft = 0;
  }
  document.getElementById("activeAssetInfo").textContent = showAll
    ? "Semua Fixed Asset"
    : getSelectedFixedAsset()
      ? `Detail Aset: ${getSelectedFixedAsset().equipmentNo || getSelectedFixedAsset().equipmentName || "-"}`
      : "Detail Fixed Asset";
  if (!showAll) renderFixedAssetDetail();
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
        <button type="button" class="btn btn-danger btn-sm" onclick="deleteSelectedFixedAsset()" ${canEdit ? "" : "disabled"}>
          <i class="bi bi-trash3"></i> Hapus
        </button>
      </div>
    </div>
    ${hasCompleteSheetData && hasCompleteSheetFields ? "" : `<div class="fixedasset-api-warning" role="status">${hasCompleteSheetData ? "API mengirim semua kolom, tetapi belum mengonfirmasi dukungan penyimpanan detail." : "API belum mengirim semua 40 kolom List_Asset."} Deploy ulang GAS Fixed Asset agar edit lengkap aktif.</div>`}
    ${renderFixedAssetDetailCategories(fields, false)}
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
  if (record.sheetFields && typeof record.sheetFields === "object" && Object.keys(record.sheetFields).length) {
    return Object.entries(record.sheetFields).map(([header, value]) => ({
      header,
      value,
      displayValue: record.sheetDisplays && Object.prototype.hasOwnProperty.call(record.sheetDisplays, header)
        ? record.sheetDisplays[header]
        : value,
      type: record.sheetFieldTypes && record.sheetFieldTypes[header]
        ? record.sheetFieldTypes[header]
        : inferFixedAssetFieldType(header, value),
      editable: FIXED_ASSET_EDITABLE_HEADERS.has(header)
    }));
  }
  return FIXED_ASSET_FIELDS.map(field => {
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
    ? '<small class="fixedasset-readonly-note"><i class="bi bi-lock"></i> Rumus Excel · hanya baca</small>'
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
    body.innerHTML = '<tr><td colspan="9" class="fixedasset-empty-cell">Tidak ada data aset yang cocok.</td></tr>';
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
      <td>${escapeHtml(record.manufacturer)}</td>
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
    const originalValue = record.sheetFields[header];
    const original = originalValue == null ? "" : String(originalValue).trim();
    if (original !== String(edited.sheetFields[header]).trim()) {
      changes.sheetFields[header] = edited.sheetFields[header];
    }
  });
  return changes;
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
