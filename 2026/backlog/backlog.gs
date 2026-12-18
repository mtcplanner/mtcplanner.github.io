/**
 * BACKLOG.GS - Google Apps Script Backend (referensi)
 * Sheet yang terlibat: Backlog (data utama), Backlog Items (item material)
 *
 * Konsep Material Items pada tab Detail Backlog:
 *   1. Setiap record Backlog memiliki field Link_Items (contoh: BLI/REP/2026/XII/00001).
 *   2. Saat membuka tab Detail Backlog, frontend memanggil action "getBacklogItems"
 *      dengan parameter linkItems = nilai Link_Items dari backlog yang dipilih.
 *   3. Backend mencari di Sheet "Backlog Items" semua baris di mana kolom
 *      "Link_Items" sama dengan linkItems tersebut.
 *   4. Jika lebih dari 1 baris cocok, semua dikembalikan dan dirender sebagai
 *      baris terpisah pada tabel Material Items.
 */

const SPREADSHEET_ID = "GANTI_DENGAN_SPREADSHEET_ID_ANDA";
const SHEET_BACKLOG = "Backlog";
const SHEET_BACKLOG_ITEMS = "Backlog Items";

function doPost(e) {
  try {
    const payload = JSON.parse(e.postData.getDataAsString());
    const action = payload.action;

    switch (action) {
      case "getData":
        return handleGetData(payload);
      case "getBacklogItems":
        return handleGetBacklogItems(payload);
      case "postBacklogMaterialItems":
        return handlePostBacklogMaterialItems(payload);
      case "createRecord":
        return handleCreateRecord(payload);
      case "updateRecord":
        return handleUpdateRecord(payload);
      default:
        return { status: "error", message: "Aksi tidak dikenal: " + action };
    }
  } catch (err) {
    return { status: "error", message: err.toString() };
  }
}

/**
 * Ambil item material dari sheet "Backlog Items" berdasarkan Link_Items.
 * Mengembalikan semua baris yang cocok (array), masing-masing dengan field:
 * MR No, Material Code, Item Name, Item Size, Qty, Unit, Status Barang.
 */
function handleGetBacklogItems(payload) {
  const linkItems = String(payload.linkItems || "").trim();
  const sheet = SpreadsheetApp.openById(SPREADSHEET_ID).getSheetByName(SHEET_BACKLOG_ITEMS);
  if (!sheet) {
    return { status: "error", message: "Sheet 'Backlog Items' tidak ditemukan." };
  }
  const data = sheet.getDataRange().getValues();
  if (data.length < 2) {
    return { status: "success", items: [] };
  }
  const headers = data[0].map(String).map(h => h.trim());
  const linkItemsCol = headers.indexOf("Link_Items");
  if (linkItemsCol === -1) {
    return { status: "error", message: "Kolom 'Link_Items' tidak ditemukan pada sheet 'Backlog Items'." };
  }
  const items = [];
  for (let i = 1; i < data.length; i++) {
    const row = data[i];
    const rowLinkItems = String(row[linkItemsCol] || "").trim();
    if (rowLinkItems === linkItems) {
      const item = {};
      headers.forEach((h, idx) => {
        item[h] = row[idx] !== undefined ? row[idx] : "";
      });
      items.push(item);
    }
  }
  return { status: "success", items: items };
}

/**
 * Simpan item material ke sheet "Backlog Items".
 * Payload: { linkItems, items: [...] }
 */
function handlePostBacklogMaterialItems(payload) {
  const linkItems = String(payload.linkItems || "").trim();
  const items = Array.isArray(payload.items) ? payload.items : [];
  if (!linkItems) {
    return { status: "error", message: "Link_Items wajib diisi." };
  }
  const sheet = SpreadsheetApp.openById(SPREADSHEET_ID).getSheetByName(SHEET_BACKLOG_ITEMS);
  if (!sheet) {
    return { status: "error", message: "Sheet 'Backlog Items' tidak ditemukan." };
  }
  const headers = ["MR No", "Material Code", "Item Name", "Item Size", "Qty", "Unit", "Status Barang", "Link_Items"];
  const existing = sheet.getDataRange().getValues();
  let startRow = existing.length + 1;
  // Jika ada header, tulis ulang hanya jika sheet kosong
  if (existing.length === 0) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    startRow = 2;
  }
  const rows = items.map(it => [
    it["MR No"] || "",
    it["Material Code"] || "",
    it["Item Name"] || "",
    it["Item Size"] || "",
    it.Qty || "",
    it.Unit || "PCS",
    it["Status Barang"] || "Waiting",
    linkItems
  ]);
  if (rows.length) {
    sheet.getRange(startRow, 1, rows.length, headers.length).setValues(rows);
  }
  return { status: "success", saved: rows.length };
}

function handleGetData(payload) {
  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  const sheet = ss.getSheetByName(SHEET_BACKLOG);
  if (!sheet) {
    return { status: "error", message: "Sheet 'Backlog' tidak ditemukan." };
  }
  const data = sheet.getDataRange().getValues();
  if (data.length < 2) {
    return { status: "success", records: [], columns: [], dropdowns: {} };
  }
  const headers = data[0].map(String).map(h => h.trim());
  const records = [];
  for (let i = 1; i < data.length; i++) {
    const row = data[i];
    const rec = {};
    headers.forEach((h, idx) => { rec[h] = row[idx] !== undefined ? row[idx] : ""; });
    rec.rowIndex = i;
    records.push(rec);
  }
  return { status: "success", records: records, columns: headers };
}

function handleCreateRecord(payload) {
  return { status: "success", message: "createRecord harus diimplementasikan sesuai kebutuhan." };
}
function handleUpdateRecord(payload) {
  return { status: "success", message: "updateRecord harus diimplementasikan sesuai kebutuhan." };
}
