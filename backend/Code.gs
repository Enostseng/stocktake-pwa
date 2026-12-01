/**
 * 倉儲盤點系統 — Apps Script 後端 v0.1
 *
 * 流程：
 *   1. 你把盤點單 .xlsx 放進「01_待盤點」資料夾
 *   2. 員工打開 PWA → 後端把 xlsx 轉成 Google 試算表「工作副本」（原檔不動）
 *   3. 員工每填一項就即時存進工作副本（手機沒電也不會白做）
 *   4. 員工按「送出」→ 工作副本匯出成新的 .xlsx 放進「02_已完成」
 *      → 原檔移到「03_原檔備份」→ 寄 Email 給你（附 xlsx）
 *
 * 部署：見 README.md。第一次請先執行 setup()。
 */

// ===== 欄位對應（依標題文字自動找欄位；你的盤點單標題不同就在這裡加別名）=====
const COLUMN_ALIASES = {
  sku:     ['商品編號', '品號', '料號', '貨號', 'SKU', '商品代號', '產品編號'],
  name:    ['商品名稱', '品名', '產品名稱', '名稱'],
  spec:    ['樣式', '規格', '規格說明', '包裝'],
  size:    ['尺寸'],
  barcode: ['品項條碼', '條碼', '國際條碼', 'EAN'],
  unit:    ['單位'],
  loc:     ['倉庫儲位', '儲位', '庫位', '櫃位', '架位'],
  wh:      ['倉庫'],
  // 注意：比對時會去掉括號內文字，「實際庫存(可用庫存+配貨)」會被當成「實際庫存」= 系統帳面數
  book:    ['實際庫存', '帳面數量', '帳面庫存', '系統數量', '庫存數量'],
  count:   ['盤點數量', '實盤數量', '實際盤點數量', '盤點數', '實盤數'] // 必要：員工填寫的欄位
};

// 員工畫面是否顯示帳面數量。建議 false（盲盤），避免員工照抄帳面數字。
const SHOW_BOOK_QTY = false;

// 有品項還沒盤時，是否允許強制送出。建議 false：這份盤點單「盤點數量」預設是 0，
// 沒盤的品項送出後會以 0 匯入 ERP，等於把庫存歸零。
const ALLOW_FORCE_SUBMIT = false;

// 要讀的工作表名稱；留空 = 第一個工作表
const SHEET_NAME = '';

// 標題列最多往下找幾列
const HEADER_SCAN_ROWS = 15;

// ===== 一次性設定 =====
/**
 * 第一次部署前在編輯器執行一次：
 * 建立資料夾、紀錄表，並寫入預設設定。執行後到「專案設定 → 指令碼屬性」修改通行碼、員工名單、通知信箱。
 */
function setup() {
  const props = PropertiesService.getScriptProperties();
  const root = getOrCreateFolder_(DriveApp.getRootFolder(), '倉儲盤點系統');
  const set = (k, v) => { if (!props.getProperty(k)) props.setProperty(k, v); };
  set('INBOX_FOLDER_ID', getOrCreateFolder_(root, '01_待盤點').getId());
  set('DONE_FOLDER_ID', getOrCreateFolder_(root, '02_已完成').getId());
  set('ARCHIVE_FOLDER_ID', getOrCreateFolder_(root, '03_原檔備份').getId());
  set('WORK_FOLDER_ID', getOrCreateFolder_(root, '09_系統工作副本_請勿修改').getId());
  if (!props.getProperty('LOG_SHEET_ID')) {
    const log = SpreadsheetApp.create('倉儲盤點系統_操作紀錄');
    log.getSheets()[0].setName('紀錄').appendRow(['時間', '人員', '動作', '盤點單', '列', '商品編號', '商品名稱', '數量']);
    log.insertSheet('進度').appendRow(['檔案ID', '列', '商品編號', '原始值', '盤點數量', '人員', '時間']);
    DriveApp.getFileById(log.getId()).moveTo(root);
    props.setProperty('LOG_SHEET_ID', log.getId());
  }
  // 用雲端硬碟擁有者取得信箱（只需 Drive 權限，不必另外要求讀取 Email 的權限）
  let owner = '';
  try { owner = DriveApp.getRootFolder().getOwner().getEmail(); } catch (e) { /* 取不到就留空，請手動填 */ }
  set('NOTIFY_EMAIL', owner);
  set('ACCESS_PIN', String(Math.floor(1000 + Math.random() * 9000)));
  set('STAFF_NAMES', ''); // 員工第一次使用時自己輸入名字，會自動加進來
  Logger.log('設定完成：\n' + JSON.stringify(props.getProperties(), null, 2));
}

/**
 * 上線前必做：把「01_待盤點」裡的第一個 xlsx 原封不動轉一圈（xlsx → 試算表 → xlsx），
 * 輸出到「02_已完成」並加上「_格式測試」。請把這個檔案匯入 ERP 測試，確認 ERP 吃得下。
 */
function testRoundTrip() {
  const cfg = getConfig_();
  const it = DriveApp.getFolderById(cfg.INBOX_FOLDER_ID).getFiles();
  while (it.hasNext()) {
    const f = it.next();
    if (!isXlsx_(f)) continue;
    const tmp = Drive.Files.copy({ name: '[格式測試] ' + f.getName(), mimeType: MimeType.GOOGLE_SHEETS,
      parents: [cfg.WORK_FOLDER_ID] }, f.getId());
    const blob = exportXlsx_(tmp.id, baseName_(f.getName()) + '_格式測試.xlsx');
    const out = DriveApp.getFolderById(cfg.DONE_FOLDER_ID).createFile(blob);
    DriveApp.getFileById(tmp.id).setTrashed(true);
    Logger.log('已輸出：' + out.getUrl());
    return;
  }
  Logger.log('01_待盤點 資料夾裡沒有 xlsx');
}

// ===== Web App 入口 =====
function doGet() {
  return json_({ ok: true, service: 'stocktake', version: '0.1' });
}

function doPost(e) {
  try {
    const req = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    const cfg = getConfig_();
    if (req.action === 'login') return json_(login_(req, cfg));
    if (String(req.pin || '') !== String(cfg.ACCESS_PIN)) return json_({ ok: false, error: 'PIN_INVALID' });
    switch (req.action) {
      case 'addStaff':  return json_(addStaff_(req, cfg));
      case 'list':      return json_(listTasks_(cfg));
      case 'items':     return json_(getItems_(req, cfg));
      case 'saveBatch': return json_(saveBatch_(req, cfg));
      case 'submit':    return json_(submit_(req, cfg));
      default:          return json_({ ok: false, error: 'UNKNOWN_ACTION' });
    }
  } catch (err) {
    console.error(err);
    return json_({ ok: false, error: 'SERVER_ERROR', message: String(err && err.message || err) });
  }
}

// ===== 動作 =====
function login_(req, cfg) {
  if (String(req.pin || '') !== String(cfg.ACCESS_PIN)) return { ok: false, error: 'PIN_INVALID' };
  return { ok: true, staff: cfg.STAFF_NAMES.split(/[,，]/).map(s => s.trim()).filter(Boolean) };
}

/** 員工第一次使用時自己輸入名字，存進 STAFF_NAMES，之後就能直接點選 */
function addStaff_(req, cfg) {
  const name = String(req.name || '').replace(/[,，\s]/g, '').slice(0, 10);
  if (!name) return { ok: false, error: 'NAME_EMPTY' };
  return withLock_(() => {
    const props = PropertiesService.getScriptProperties();
    const list = (props.getProperty('STAFF_NAMES') || '').split(/[,，]/).map(s => s.trim()).filter(Boolean);
    if (list.indexOf(name) < 0) {
      if (list.length >= 50) return { ok: false, error: 'TOO_MANY_STAFF' };
      list.push(name);
      props.setProperty('STAFF_NAMES', list.join(','));
    }
    return { ok: true, name: name, staff: list };
  });
}

/** 維護用：清空員工名單（要刪掉個別名字，請到「專案設定 → 指令碼屬性」編輯 STAFF_NAMES） */
function clearStaffNames() {
  PropertiesService.getScriptProperties().setProperty('STAFF_NAMES', '');
}

function listTasks_(cfg) {
  const tasks = [];
  const it = DriveApp.getFolderById(cfg.INBOX_FOLDER_ID).getFiles();
  const progAll = readProgressAll_(cfg);
  while (it.hasNext()) {
    const f = it.next();
    if (!isXlsx_(f)) continue;
    try {
      const data = readSheet_(workCopyId_(f, cfg));
      const prog = progAll[f.getId()] || {};
      const done = data.items.filter(x => isCounted_(prog[x.row])).length;
      tasks.push({ id: f.getId(), name: baseName_(f.getName()), total: data.items.length, done: done,
        uploaded: f.getDateCreated().toISOString() });
    } catch (err) {
      tasks.push({ id: f.getId(), name: baseName_(f.getName()), error: String(err.message || err) });
    }
  }
  tasks.sort((a, b) => a.uploaded < b.uploaded ? -1 : 1);
  return { ok: true, tasks: tasks };
}

function getItems_(req, cfg) {
  const f = DriveApp.getFileById(req.fileId);
  if (!isInFolder_(f, cfg.INBOX_FOLDER_ID)) return { ok: false, error: 'ALREADY_SUBMITTED' };
  const data = readSheet_(workCopyId_(f, cfg));
  const prog = readProgressAll_(cfg)[f.getId()] || {};
  const items = data.items.map(x => {
    const p = prog[x.row];
    const o = { row: x.row, sku: x.sku, name: x.name, spec: x.spec, size: x.size, barcode: x.barcode,
      unit: x.unit, loc: x.loc, wh: x.wh, qty: isCounted_(p) ? Number(p.qty) : null, by: isCounted_(p) ? p.staff : '' };
    if (SHOW_BOOK_QTY) o.book = x.book;
    return o;
  });
  return { ok: true, name: baseName_(f.getName()), items: items };
}

/** req.items = [{row, sku, qty}]；qty = null 代表「清除，改回還沒盤」 */
function saveBatch_(req, cfg) {
  return withLock_(() => {
    const f = DriveApp.getFileById(req.fileId);
    if (!isInFolder_(f, cfg.INBOX_FOLDER_ID)) return { ok: false, error: 'ALREADY_SUBMITTED' };
    const data = readSheet_(ensureWorkCopy_(f, cfg));
    const byRow = {};
    data.items.forEach(x => byRow[x.row] = x);
    const progSh = progressSheet_(cfg);
    const prog = readProgressAll_(cfg, progSh)[f.getId()] || {};
    const saved = [], rejected = [], logs = [], appends = [];
    const now = new Date();
    (req.items || []).forEach(it => {
      const cur = byRow[it.row];
      // 用商品編號再核對一次，避免檔案被改過導致寫錯列
      if (!cur || String(cur.sku) !== String(it.sku == null ? '' : it.sku)) { rejected.push(it.row); return; }
      const clear = (it.qty === null || it.qty === '');
      const q = clear ? '' : Number(it.qty);
      if (!clear && (!isFinite(q) || q < 0 || Math.floor(q) !== q)) { rejected.push(it.row); return; }
      const p = prog[it.row];
      const orig = p ? p.orig : cur.cell; // 第一次填之前的原始值（這份盤點單是 0）
      data.sheet.getRange(it.row, data.cols.count + 1).setValue(clear ? orig : q);
      const rec = [f.getId(), it.row, cur.sku, orig, q, req.staff || '', now];
      if (p) progSh.getRange(p.sheetRow, 1, 1, rec.length).setValues([rec]);
      else appends.push(rec);
      saved.push(it.row);
      logs.push([now, req.staff || '', clear ? '清除' : '填寫', f.getName(), it.row, cur.sku, cur.name, q]);
    });
    if (appends.length) progSh.getRange(progSh.getLastRow() + 1, 1, appends.length, appends[0].length).setValues(appends);
    SpreadsheetApp.flush();
    appendLog_(cfg, logs);
    return { ok: true, saved: saved, rejected: rejected };
  });
}

function submit_(req, cfg) {
  return withLock_(() => {
    const f = DriveApp.getFileById(req.fileId);
    if (!isInFolder_(f, cfg.INBOX_FOLDER_ID)) return { ok: false, error: 'ALREADY_SUBMITTED' };
    const sheetId = ensureWorkCopy_(f, cfg);
    const data = readSheet_(sheetId);
    const prog = readProgressAll_(cfg)[f.getId()] || {};
    data.items.forEach(x => { x.qty = isCounted_(prog[x.row]) ? Number(prog[x.row].qty) : null; });
    const unfilled = data.items.filter(x => x.qty === null);
    // 這份盤點單「盤點數量」預設是 0，沒盤的品項直接送出會被當成 0 匯入 ERP，所以預設擋下
    if (unfilled.length && !(req.force && ALLOW_FORCE_SUBMIT)) {
      return { ok: false, error: 'UNFILLED', unfilled: unfilled.map(x => ({ row: x.row, name: x.name, sku: x.sku })) };
    }

    const ts = Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyyMMdd-HHmm');
    const outName = baseName_(f.getName()) + '_已盤點_' + ts + '.xlsx';
    const out = DriveApp.getFolderById(cfg.DONE_FOLDER_ID).createFile(exportXlsx_(sheetId, outName));

    const archive = DriveApp.getFolderById(cfg.ARCHIVE_FOLDER_ID);
    f.moveTo(archive);
    DriveApp.getFileById(sheetId).moveTo(archive);
    PropertiesService.getScriptProperties().deleteProperty('work_' + f.getId());

    sendMail_(cfg, f, out, data, unfilled, req.staff || '');
    appendLog_(cfg, [[new Date(), req.staff || '', '送出', f.getName(), '', '', '', '未盤 ' + unfilled.length + ' 項']]);
    return { ok: true, file: out.getName() };
  });
}

// ===== 盤點進度（記在「操作紀錄」試算表的「進度」分頁，不寫進 xlsx，避免影響 ERP 匯入）=====
function progressSheet_(cfg) {
  const ss = SpreadsheetApp.openById(cfg.LOG_SHEET_ID);
  let sh = ss.getSheetByName('進度');
  if (!sh) {
    sh = ss.insertSheet('進度');
    sh.appendRow(['檔案ID', '列', '商品編號', '原始值', '盤點數量', '人員', '時間']);
  }
  return sh;
}

/** 回傳 { fileId: { row: {qty, orig, staff, sheetRow} } } */
function readProgressAll_(cfg, sh) {
  sh = sh || progressSheet_(cfg);
  const out = {};
  const last = sh.getLastRow();
  if (last < 2) return out;
  sh.getRange(2, 1, last - 1, 7).getValues().forEach((r, i) => {
    const fid = r[0];
    if (!fid) return;
    (out[fid] = out[fid] || {})[r[1]] = { orig: r[3], qty: r[4], staff: r[5], sheetRow: i + 2 };
  });
  return out;
}

function isCounted_(p) { return !!p && p.qty !== '' && p.qty !== null; }

// ===== 試算表讀取 =====
/** 不上鎖的快速版；工作副本還不存在時才上鎖建立 */
function workCopyId_(file, cfg) {
  const id = PropertiesService.getScriptProperties().getProperty('work_' + file.getId());
  if (id && isAlive_(id)) return id;
  return withLock_(() => ensureWorkCopy_(file, cfg));
}

/** 呼叫前必須已持有 Script Lock */
function ensureWorkCopy_(file, cfg) {
  const props = PropertiesService.getScriptProperties();
  const key = 'work_' + file.getId();
  const id = props.getProperty(key);
  if (id && isAlive_(id)) return id;
  const copy = Drive.Files.copy({ name: '[工作副本] ' + file.getName(), mimeType: MimeType.GOOGLE_SHEETS,
    parents: [cfg.WORK_FOLDER_ID] }, file.getId());
  props.setProperty(key, copy.id);
  return copy.id;
}

function isAlive_(id) {
  try { return !DriveApp.getFileById(id).isTrashed(); } catch (e) { return false; }
}

function readSheet_(sheetId) {
  const ss = SpreadsheetApp.openById(sheetId);
  const sheet = SHEET_NAME ? ss.getSheetByName(SHEET_NAME) : ss.getSheets()[0];
  if (!sheet) throw new Error('找不到工作表：' + SHEET_NAME);
  const range = sheet.getDataRange();
  const values = range.getValues();
  const display = range.getDisplayValues();

  let headerRow = -1, cols = null;
  for (let r = 0; r < Math.min(HEADER_SCAN_ROWS, values.length); r++) {
    const m = matchHeader_(display[r]);
    if (m.count !== undefined && (m.sku !== undefined || m.name !== undefined)) { headerRow = r; cols = m; break; }
  }
  if (headerRow < 0) throw new Error('找不到標題列（需要「盤點數量」欄，以及「商品編號」或「商品名稱」欄）');

  const pick = (r, key) => cols[key] === undefined ? '' : String(display[r][cols[key]]).trim();
  const items = [];
  for (let r = headerRow + 1; r < values.length; r++) {
    const sku = pick(r, 'sku'), name = pick(r, 'name');
    if (!sku && !name) continue;
    items.push({
      row: r + 1, sku: sku, name: name, spec: pick(r, 'spec'), size: pick(r, 'size'), barcode: pick(r, 'barcode'),
      unit: pick(r, 'unit'), loc: pick(r, 'loc'), wh: pick(r, 'wh'),
      book: cols.book === undefined ? null : values[r][cols.book],
      cell: values[r][cols.count]
    });
  }
  return { sheet: sheet, cols: cols, items: items };
}

function matchHeader_(row) {
  const norm = s => String(s).replace(/\s|\(.*?\)|（.*?）/g, '').toUpperCase();
  const m = {};
  row.forEach((cell, i) => {
    const c = norm(cell);
    if (!c) return;
    Object.keys(COLUMN_ALIASES).forEach(k => {
      if (m[k] === undefined && COLUMN_ALIASES[k].some(a => norm(a) === c)) m[k] = i;
    });
  });
  return m;
}

// ===== 輸出與通知 =====
function exportXlsx_(sheetId, name) {
  SpreadsheetApp.flush();
  const url = 'https://docs.google.com/spreadsheets/d/' + sheetId + '/export?format=xlsx';
  const res = UrlFetchApp.fetch(url, { headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
    muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) throw new Error('匯出 xlsx 失敗：HTTP ' + res.getResponseCode());
  return res.getBlob().setName(name);
}

function sendMail_(cfg, src, out, data, unfilled, staff) {
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const total = data.items.length;
  let diffHtml = '';
  if (data.cols.book !== undefined) {
    const diffs = data.items.filter(x => x.qty !== null && Number(x.book) !== x.qty);
    diffHtml = '<p><b>盤點數量與系統「實際庫存」不同：' + diffs.length + ' 項</b></p>';
    if (diffs.length) {
      diffHtml += '<table border="1" cellpadding="4" style="border-collapse:collapse;font-size:13px">' +
        '<tr><th>列</th><th>商品編號</th><th>商品名稱</th><th>系統實際庫存</th><th>盤點數量</th><th>差異</th></tr>' +
        diffs.slice(0, 100).map(x => '<tr><td>' + x.row + '</td><td>' + esc(x.sku) + '</td><td>' + esc(x.name) +
          '</td><td>' + esc(x.book) + '</td><td>' + x.qty + '</td><td>' + (x.qty - Number(x.book)) + '</td></tr>').join('') +
        '</table>' + (diffs.length > 100 ? '<p>（只列前 100 項，完整請看附件）</p>' : '');
    }
  }
  const unfilledHtml = unfilled.length
    ? '<p style="color:#c00"><b>⚠ 有 ' + unfilled.length + ' 項未盤就送出（這些品項的盤點數量仍是原始值）：</b><br>' +
      unfilled.slice(0, 50).map(x => '第 ' + x.row + ' 列 ' + esc(x.sku) + ' ' + esc(x.name)).join('<br>') + '</p>'
    : '';
  MailApp.sendEmail({
    to: cfg.NOTIFY_EMAIL,
    subject: '【盤點完成】' + baseName_(src.getName()) + '（' + staff + '）',
    htmlBody: '<p>盤點單：<b>' + esc(src.getName()) + '</b><br>送出人員：' + esc(staff) + '<br>時間：' +
      Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy/MM/dd HH:mm') + '<br>共 ' + total + ' 項，已盤 ' +
      (total - unfilled.length) + ' 項</p>' + unfilledHtml + diffHtml +
      '<p>完成檔：<a href="' + out.getUrl() + '">' + esc(out.getName()) + '</a>（也在附件）</p>',
    attachments: [out.getBlob()]
  });
}

// ===== 工具 =====
function getConfig_() {
  const p = PropertiesService.getScriptProperties().getProperties();
  ['INBOX_FOLDER_ID', 'DONE_FOLDER_ID', 'ARCHIVE_FOLDER_ID', 'WORK_FOLDER_ID', 'LOG_SHEET_ID', 'NOTIFY_EMAIL', 'ACCESS_PIN']
    .forEach(k => { if (!p[k]) throw new Error('缺少設定 ' + k + '，請先執行 setup()'); });
  p.STAFF_NAMES = p.STAFF_NAMES || '';
  return p;
}

function withLock_(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try { return fn(); } finally { lock.releaseLock(); }
}

function appendLog_(cfg, rows) {
  if (!cfg.LOG_SHEET_ID || !rows.length) return;
  try {
    const sh = SpreadsheetApp.openById(cfg.LOG_SHEET_ID).getSheets()[0];
    sh.getRange(sh.getLastRow() + 1, 1, rows.length, rows[0].length).setValues(rows);
  } catch (e) { console.error('寫紀錄失敗', e); }
}

function getOrCreateFolder_(parent, name) {
  const it = parent.getFoldersByName(name);
  return it.hasNext() ? it.next() : parent.createFolder(name);
}

function isXlsx_(f) {
  return f.getMimeType() === MimeType.MICROSOFT_EXCEL || /\.xlsx$/i.test(f.getName());
}

function isInFolder_(f, folderId) {
  const it = f.getParents();
  while (it.hasNext()) if (it.next().getId() === folderId) return true;
  return false;
}

function baseName_(n) { return String(n).replace(/\.xlsx$/i, ''); }

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
