// ============================================================
//  JAL Aircraft Fleet Database - アプリ本体
//  データの保存先は Supabase Database / Storage です。
//  localStorage には一切保存しません。
//  （Supabase 未設定のときだけ、初期8機を「表示専用」で出します）
// ============================================================

const AIRCRAFT_TYPES = [
  "Airbus A321F", "Airbus A350-900", "Airbus A350-1000", "ATR 42-600", "ATR 72-600",
  "Boeing 737-800", "Boeing 737 MAX 8", "Boeing 767-300ER", "Boeing 767-300BCF",
  "Boeing 777-200", "Boeing 777-200ER", "Boeing 777-300", "Boeing 777-300ER",
  "Boeing 787-8", "Boeing 787-9", "DHC8-400", "Embraer E170", "Embraer E190"
];
const STATUSES = ["運用中", "予約登録", "整備中", "離脱中", "退役", "保管", "その他"];
const PHOTO_BUCKET = "jal-aircraft-photos";
let photoThumbs = {}; // aircraft_id -> 最初の写真の public_url（一覧サムネイル用）

// Supabase 未設定時の表示専用データ（supabase.sql の初期データと同じ8機）
const SEED_AIRCRAFT = [];

// 座席・運用カラムは後から追加されたため、初期データでは未設定（null）にそろえる
SEED_AIRCRAFT.forEach(a => Object.assign(a, {
  seat_count: null, first_class_seats: null, business_class_seats: null,
  premium_economy_seats: null, economy_class_seats: null, operation_type: null,
  retirement_date: null, wifi: null
}));

const OPERATION_TYPES = ["国内線", "国際線", "国内線・国際線", "その他"];
const OPERATORS = ["JAL", "J-Air", "JAC", "HAC", "RAC", "スプリング・ジャパン"];

// ---------------- 機齢計算 ----------------
// 日付は "2006/05" / "2005/3/14" / "1998/6/30" / "2006-05-12" などを許容する
function parseDateText(s) {
  if (!s) return null;
  const m = String(s).trim().match(/^(\d{4})[\/-](\d{1,2})(?:[\/-](\d{1,2}))?/);
  if (!m) return null;
  return { y: +m[1], mo: +m[2], d: m[3] ? +m[3] : null };
}
function ageInfo(a) {
  const baseText = a.first_flight || a.jal_registration_date;
  const p = parseDateText(baseText);
  if (!p) return null;
  const now = new Date();
  let months = (now.getFullYear() - p.y) * 12 + (now.getMonth() + 1 - p.mo);
  if (p.d && now.getDate() < p.d) months -= 1;
  if (months < 0) months = 0;
  const years = Math.floor(months / 12);
  const rem = months % 12;
  return {
    months, years, rem,
    decimal: (months / 12).toFixed(1),
    text: `${years}年${rem}か月`,
    baseLabel: a.first_flight ? "初飛行日" : "JAL登録日"
  };
}
const seatText = v => (v === null || v === undefined || v === "") ? "—" : `${v}席`;

let aircraft = [];
let selectedIds = new Set();
let archiveMode = false; // 退役アーカイブ表示中か
let session = null;
let currentId = null; // 編集中・詳細表示中の機体 id（未設定表示時は registration を使う）
const isAdmin = () => !!session;
const db = () => supabaseClient;

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, m => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]));
}
function showBanner(kind, html) {
  const b = document.getElementById("banner");
  b.className = "banner " + kind;
  b.innerHTML = html;
  b.style.display = "block";
}
function hideBanner() { document.getElementById("banner").style.display = "none"; }

// ---------------- 初期化 ----------------
document.addEventListener("DOMContentLoaded", init);

async function init() {
  buildTypeFilter();
  buildStatusOptions();
  bindEvents();

  if (!SUPABASE_CONFIGURED) {
    showBanner("warn",
      "⚠ <b>Supabase が未設定です。</b> 現在は表示専用モードです（機体データはまだ登録されていません）。<br>" +
      "<code>js/supabase.js</code> の <code>SUPABASE_URL</code> と <code>SUPABASE_ANON_KEY</code> を自分の値に書き換え、" +
      "Supabase の SQL Editor で <code>supabase_jal.sql</code> を実行してください。手順は README.md を参照してください。");
    document.getElementById("loginBtn").style.display = "none";
    aircraft = SEED_AIRCRAFT.slice();
    render();
    return;
  }

  const { data } = await db().auth.getSession();
  session = data.session;
  updateAuthUI();
  db().auth.onAuthStateChange((_event, s) => {
    session = s;
    updateAuthUI();
    render();
  });
  await loadAircraft();
}

// ---------------- データ取得 ----------------
async function loadAircraft() {
  document.getElementById("fleet").innerHTML = '<div class="loading">Supabaseから読み込み中…</div>';
  const { data, error } = await db()
    .from("jal_aircraft")
    .select("*")
    .order("registration", { ascending: true });
  if (error) {
    showBanner("error", "⛔ Supabaseから機体データを取得できませんでした：" + esc(error.message) +
      "<br>テーブル <code>jal_aircraft</code> が作成されているか（SQL実行済みか）と、URL / anon key を確認してください。");
    aircraft = [];
  } else {
    hideBanner();
    aircraft = data || [];
  }
  await loadThumbs();
  buildLiveryFilter();
  render();
}

async function loadPhotos(aircraftId) {
  if (!SUPABASE_CONFIGURED || !aircraftId) return [];
  const { data, error } = await db()
    .from("jal_aircraft_photos")
    .select("*")
    .eq("aircraft_id", aircraftId)
    .order("created_at", { ascending: true });
  if (error) { console.error(error); return []; }
  return data || [];
}

// 一覧サムネイル用：全写真から機体ごとの最初の1枚を取得
async function loadThumbs() {
  photoThumbs = {};
  if (!SUPABASE_CONFIGURED) return;
  const { data, error } = await db()
    .from("jal_aircraft_photos")
    .select("aircraft_id, public_url")
    .order("created_at", { ascending: true });
  if (error) { console.error(error); return; }
  (data || []).forEach(p => {
    if (p.public_url && !(p.aircraft_id in photoThumbs)) photoThumbs[p.aircraft_id] = p.public_url;
  });
}

// 特別塗装フィルタ＆入力候補を、登録済みの値から構築
function buildLiveryFilter() {
  const sel = document.getElementById("liveryFilter");
  if (!sel) return;
  const cur = sel.value || "all";
  const values = [...new Set(aircraft.map(a => (a.special_livery || "").trim()).filter(Boolean))].sort();
  sel.innerHTML = '<option value="all">特別塗装：すべて</option>' +
    '<option value="__any__">特別塗装：あり</option>' +
    '<option value="__none__">特別塗装：なし</option>' +
    values.map(v => `<option>${esc(v)}</option>`).join("");
  sel.value = [...sel.options].some(o => o.value === cur) ? cur : "all";
  const dl = document.getElementById("liveryOptions");
  if (dl) dl.innerHTML = values.map(v => `<option value="${esc(v)}">`).join("");
}

// ---------------- 一覧・ダッシュボード描画 ----------------
function render() {
  renderStats();
  const q = document.getElementById("search").value.trim().toLowerCase();
  const g = document.getElementById("typeFilter").value;
  const op = document.getElementById("operationFilter").value;
  const oper = document.getElementById("operatorFilter").value;
  const st = document.getElementById("statusFilter").value;
  const ageF = document.getElementById("ageFilter").value;
  const seatF = document.getElementById("seatFilter").value;
  const livF = document.getElementById("liveryFilter").value;
  const rows = aircraft.filter(a => {
    if (archiveMode && a.status !== "退役") return false;
    if (g !== "all" && a.aircraft_type !== g) return false;
    if (op !== "all" && (a.operation_type || "") !== op) return false;
    if (oper !== "all" && (a.operator || "") !== oper) return false;
    if (!archiveMode && st !== "all" && a.status !== st) return false;
    if (livF === "__any__" && !(a.special_livery || "").trim()) return false;
    if (livF === "__none__" && (a.special_livery || "").trim()) return false;
    if (livF !== "all" && livF !== "__any__" && livF !== "__none__" && (a.special_livery || "") !== livF) return false;
    if (ageF !== "all") {
      const info = ageInfo(a);
      if (!info) { if (ageF !== "unknown") return false; }
      else if (ageF === "lt10" && !(info.months < 120)) return false;
      else if (ageF === "10to20" && !(info.months >= 120 && info.months < 240)) return false;
      else if (ageF === "ge20" && !(info.months >= 240)) return false;
      else if (ageF === "unknown") return false;
    }
    if (seatF !== "all") {
      const s = a.seat_count;
      if (s === null || s === undefined) { if (seatF !== "unknown") return false; }
      else if (seatF === "lt200" && !(s < 200)) return false;
      else if (seatF === "200to299" && !(s >= 200 && s < 300)) return false;
      else if (seatF === "ge300" && !(s >= 300)) return false;
      else if (seatF === "unknown") return false;
    }
    return [a.registration, a.msn, a.aircraft_type, a.variant, a.status, a.line_number, a.engine, a.operation_type, a.special_livery, a.operator]
      .some(v => String(v ?? "").toLowerCase().includes(q));
  });
  // 並び替え
  const sortKey = document.getElementById("sortSelect").value;
  const dateVal = t => { const p = parseDateText(t); return p ? p.y * 10000 + p.mo * 100 + (p.d || 0) : null; };
  if (archiveMode) {
    rows.sort((x, y) => (dateVal(y.retirement_date) ?? -1) - (dateVal(x.retirement_date) ?? -1));
  } else if (sortKey === "ageDesc" || sortKey === "ageAsc") {
    rows.sort((x, y) => {
      const ix = ageInfo(x), iy = ageInfo(y);
      if (!ix && !iy) return 0; if (!ix) return 1; if (!iy) return -1;
      return sortKey === "ageDesc" ? iy.months - ix.months : ix.months - iy.months;
    });
  } else if (sortKey === "seatDesc" || sortKey === "seatAsc") {
    rows.sort((x, y) => {
      const sx = x.seat_count, sy = y.seat_count;
      if (sx == null && sy == null) return 0; if (sx == null) return 1; if (sy == null) return -1;
      return sortKey === "seatDesc" ? sy - sx : sx - sy;
    });
  } else if (sortKey === "regDesc" || sortKey === "regAsc") {
    rows.sort((x, y) => {
      const dx = dateVal(x.jal_registration_date), dy = dateVal(y.jal_registration_date);
      if (dx == null && dy == null) return 0; if (dx == null) return 1; if (dy == null) return -1;
      return sortKey === "regDesc" ? dy - dx : dx - dy;
    });
  }
  const list = document.getElementById("fleet");
  document.getElementById("selectAllBar").style.display = isAdmin() ? "" : "none";
  if (!rows.length) {
    list.innerHTML = archiveMode ? '<div class="empty">退役した機体はまだありません。</div>' : '<div class="empty">該当する機体がありません。</div>';
    updateBulkbar();
    return;
  }
  const rowHtml = a => {
    const info = ageInfo(a);
    const key = esc(a.id ?? a.registration);
    const opPill = a.operation_type ? `<span class="op-pill ${opClass(a.operation_type)}">${esc(opShort(a.operation_type))}</span>` : "";
    const statusPill = a.status && a.status !== "運用中" ? `<span class="op-pill ${a.status === "予約登録" ? "st-res" : a.status === "離脱中" ? "st-out" : "st"}">${esc(a.status)}</span>` : "";
    const wifi = a.wifi === true ? '<span class="fr-wifi">Wi-Fi ○</span>' : a.wifi === false ? '<span class="fr-wifi">Wi-Fi ×</span>' : "";
    const liveryPill = (a.special_livery || "").trim() ? `<span class="op-pill livery">${esc(a.special_livery)}</span>` : "";
    const operPill = a.operator ? `<span class="op-pill oper">${esc(a.operator)}</span>` : "";
    const thumb = a.id && photoThumbs[a.id]
      ? `<img class="fr-thumb" src="${esc(photoThumbs[a.id])}" alt="${esc(a.registration)}の写真" loading="lazy">`
      : '<div class="fr-thumb fr-thumb-empty">✈</div>';
    const seats = seatCompact(a);
    return `
    <div class="fleet-row" data-action="detail" data-key="${key}">
      ${thumb}
      <div class="fr-main">
      <div class="fr-line1">
        ${isAdmin() ? `<input type="checkbox" class="row-check" data-id="${esc(a.id || "")}" ${a.id && selectedIds.has(a.id) ? "checked" : ""} ${a.id ? "" : "disabled"}>` : ""}
        <span class="fr-reg">${esc(a.registration)}</span>
        <span class="fr-type">${esc(shortType(a))}</span>${operPill}
        <span class="fr-right">${wifi}${liveryPill}${opPill}${statusPill}
        ${isAdmin() ? `<button class="btn fr-edit" data-action="edit" data-key="${key}">編集</button>` : ""}</span>
      </div>
      <div class="fr-line2">
        <span>製番 ${esc(a.msn || "—")}</span>
        <span>登録 ${esc(a.jal_registration_date || "—")}</span>
        ${info ? `<span>機齢 ${esc(info.text)}</span>` : ""}
        ${a.status === "退役" && a.retirement_date ? `<span>退役 ${esc(a.retirement_date)}</span>` : ""}
        ${seats ? `<span class="fr-seats">${esc(seats)}</span>` : ""}
      </div>
      </div>
    </div>`;
  };
  if (archiveMode) {
    let lastYear = null;
    list.innerHTML = rows.map(a => {
      const p = parseDateText(a.retirement_date);
      const yr = p ? p.y + "年" : "退役日不明";
      const head = yr !== lastYear ? `<div class="archive-year">${esc(yr)}</div>` : "";
      lastYear = yr;
      return head + rowHtml(a);
    }).join("");
  } else {
    list.innerHTML = rows.map(rowHtml).join("");
  }
  updateBulkbar();
}

// 型式を短く表示（例: Boeing 777-281/ER → B777-281 ER）
function shortType(a) {
  const s = String(a.variant || a.aircraft_type || "—");
  return s.replace(/^Boeing\s+/, "B").replace(/^Airbus\s+(?=A)/, "").replace(/^Airbus\s+/, "A").replace(/\//g, " ");
}
function opShort(op) {
  return { "国内線": "国内", "国際線": "国際", "国内線・国際線": "国内・国際", "その他": "その他" }[op] || op;
}
function opClass(op) {
  return { "国内線": "dom", "国際線": "intl", "国内線・国際線": "both", "その他": "other" }[op] || "other";
}
// 座席構成をコンパクトに（例: P28,Y364 (392)）
function seatCompact(a) {
  const parts = [];
  const add = (label, v) => { if (v !== null && v !== undefined && Number(v) > 0) parts.push(label + v); };
  add("F", a.first_class_seats); add("C", a.business_class_seats);
  add("P", a.premium_economy_seats); add("Y", a.economy_class_seats);
  const total = a.seat_count ?? (parts.length ? [a.first_class_seats, a.business_class_seats, a.premium_economy_seats, a.economy_class_seats].reduce((s, v) => s + (Number(v) || 0), 0) : null);
  if (parts.length && total) return `${parts.join(",")} (${total})`;
  if (parts.length) return parts.join(",");
  if (total) return `${total}席`;
  return "";
}

// ---------------- 一括追加 ----------------
// 最初の番号の数字部分を1ずつ増やした機体番号を生成する（例: JA111A, 3機 → JA112A, JA113A, JA114A）
function genRegistrations(start, count) {
  const m = String(start || "").trim().toUpperCase().match(/^([A-Z]+)(\d+)([A-Z]*)$/);
  if (!m) return null;
  const [, prefix, numStr, suffix] = m;
  const base = parseInt(numStr, 10);
  const regs = [];
  for (let i = 1; i <= count; i++) {
    regs.push(prefix + String(base + i).padStart(numStr.length, "0") + suffix);
  }
  return regs;
}
function openBulkAdd() {
  document.getElementById("bAddStatus").value = "予約登録";
  document.getElementById("bulkAddError").style.display = "none";
  updateBulkAddPreview();
  document.getElementById("bulkAddModal").classList.add("show");
}
function closeBulkAdd() { document.getElementById("bulkAddModal").classList.remove("show"); }
function updateBulkAddPreview() {
  const box = document.getElementById("bulkAddPreview");
  const start = document.getElementById("bAddStart").value;
  const count = Number(document.getElementById("bAddCount").value);
  if (!start.trim() || !count || count < 1) { box.style.display = "none"; return; }
  const regs = genRegistrations(start, count);
  if (!regs) {
    box.style.display = "block";
    box.textContent = "機体番号の形式を確認してください（例: JA111A）。";
    return;
  }
  const existing = new Set(aircraft.map(a => String(a.registration).toUpperCase()));
  box.style.display = "block";
  box.innerHTML = "追加される機体：" + regs.map(r =>
    existing.has(r) ? `<span style="color:#b00020">${esc(r)}（登録済みのため除外）</span>` : esc(r)
  ).join("、");
}
async function bulkAddSave() {
  const errBox = document.getElementById("bulkAddError");
  const showErr = msg => { errBox.textContent = msg; errBox.style.display = "block"; };
  errBox.style.display = "none";
  const start = document.getElementById("bAddStart").value;
  const count = Number(document.getElementById("bAddCount").value);
  const type = document.getElementById("bAddType").value.trim();
  if (!start.trim()) return showErr("最初の機体番号を入力してください。");
  if (!count || count < 1 || count > 50) return showErr("追加する機数は1〜50で入力してください。");
  if (!type) return showErr("機種を入力してください。");
  const regs = genRegistrations(start, count);
  if (!regs) return showErr("機体番号の形式を確認してください（例: JA111A）。");
  const existing = new Set(aircraft.map(a => String(a.registration).toUpperCase()));
  const targets = regs.filter(r => !existing.has(r));
  const skipped = regs.length - targets.length;
  if (!targets.length) return showErr("追加できる機体がありません（すべて登録済みです）。");
  // 座席（編集画面と同じルール：総数が空ならクラス合計を総数にする／不一致は確認）
  const sTotal = numOrNull("bAddSeatTotal");
  const sF = numOrNull("bAddSeatF"), sC = numOrNull("bAddSeatC"),
        sPY = numOrNull("bAddSeatPY"), sY = numOrNull("bAddSeatY");
  const sClasses = [sF, sC, sPY, sY];
  const sSum = sClasses.reduce((s, v) => s + (v || 0), 0);
  let seatTotal = sTotal;
  if (seatTotal === null && sClasses.some(v => v !== null)) seatTotal = sSum;
  if (sTotal !== null && sClasses.some(v => v !== null) && sSum !== sTotal) {
    if (!confirm(`座席数が一致しません。\nF+C+PY+Y = ${sSum}席 / 総座席数 = ${sTotal}席\nこのまま追加しますか？`)) return;
  }
  const status = document.getElementById("bAddStatus").value;
  const rows = targets.map(reg => ({
    registration: reg,
    aircraft_type: type,
    variant: document.getElementById("bAddVariant").value.trim() || null,
    engine: document.getElementById("bAddEngine").value.trim() || null,
    msn: null, line_number: null, first_flight: null, jal_registration_date: null,
    status,
    seat_count: seatTotal,
    first_class_seats: sF, business_class_seats: sC,
    premium_economy_seats: sPY, economy_class_seats: sY,
    operation_type: document.getElementById("bAddOperation").value || null,
    operator: document.getElementById("bAddOperator").value || null,
    special_livery: document.getElementById("bAddLivery").value.trim() || null,
    retirement_date: null,
    wifi: document.getElementById("bAddWifi").value === "yes" ? true
      : document.getElementById("bAddWifi").value === "no" ? false : null,
    notes: null
  }));
  const { error } = await db().from("jal_aircraft").insert(rows);
  if (error) return showErr("追加に失敗しました：" + error.message);
  closeBulkAdd();
  await loadAircraft();
  alert(`${targets.length}機を追加しました。` + (skipped ? `\n（登録済みの ${skipped}機は除外しました）` : ""));
}

// ---------------- 一括編集 ----------------
function updateBulkbar() {
  // 存在しない機体の選択は掃除する
  const valid = new Set(aircraft.map(a => a.id).filter(Boolean));
  selectedIds = new Set([...selectedIds].filter(id => valid.has(id)));
  document.getElementById("bulkCount").textContent = selectedIds.size;
  document.getElementById("bulkbar").classList.toggle("show", isAdmin() && selectedIds.size > 0);
}

async function bulkApply() {
  if (!selectedIds.size) return;
  const op = document.getElementById("bulkOperation").value;
  const st = document.getElementById("bulkStatus").value;
  const patch = {};
  if (op !== "__keep__") patch.operation_type = op === "__null__" ? null : op;
  const bOper = document.getElementById("bulkOperator").value;
  if (bOper !== "__keep__") patch.operator = bOper === "__null__" ? null : bOper;
  const bLivery = document.getElementById("bulkLivery").value.trim();
  if (bLivery) patch.special_livery = bLivery;
  const bw = document.getElementById("bulkWifi").value;
  if (bw !== "__keep__") patch.wifi = bw === "yes" ? true : bw === "no" ? false : null;
  if (st !== "__keep__") {
    patch.status = st;
    patch.retirement_date = st === "退役"
      ? (document.getElementById("bulkRetireDate").value.trim() || null) : null;
  }
  // 座席数（入力した項目だけ変更。総数が空でクラス別があれば合計を総数に設定）
  const bTotal = numOrNull("bulkSeatTotal");
  const bF = numOrNull("bulkSeatF"), bC = numOrNull("bulkSeatC"),
        bPY = numOrNull("bulkSeatPY"), bY = numOrNull("bulkSeatY");
  const bClasses = [bF, bC, bPY, bY];
  const bAnyClass = bClasses.some(v => v !== null);
  if (bF !== null) patch.first_class_seats = bF;
  if (bC !== null) patch.business_class_seats = bC;
  if (bPY !== null) patch.premium_economy_seats = bPY;
  if (bY !== null) patch.economy_class_seats = bY;
  const bSum = bClasses.reduce((s, v) => s + (v || 0), 0);
  if (bTotal !== null) patch.seat_count = bTotal;
  else if (bAnyClass) patch.seat_count = bSum;
  if (bTotal !== null && bAnyClass && bSum !== bTotal) {
    if (!confirm(`座席数が一致しません。\nF+C+PY+Y = ${bSum}席 / 総座席数 = ${bTotal}席\nこのまま適用しますか？`)) return;
  }
  if (!Object.keys(patch).length) { alert("変更する項目（運用区分・状態・Wi-Fi・特別塗装・座席数）を選ぶか入力してください。"); return; }
  const ids = [...selectedIds];
  if (!confirm(`選択した ${ids.length} 件に変更を適用します。よろしいですか？`)) return;
  const { error } = await db().from("jal_aircraft").update(patch).in("id", ids);
  if (error) { alert("一括更新に失敗しました：" + error.message); return; }
  selectedIds.clear();
  await loadAircraft();
}

function renderStats() {
  const byMaker = prefix => aircraft.filter(a => String(a.aircraft_type || "").startsWith(prefix)).length;
  const byStatus = names => aircraft.filter(a => names.includes(a.status)).length;
  const set = (id, v) => { document.getElementById(id).textContent = v; };
  set("statTotal", aircraft.length);
  // A320-200N / A321-200 など型式表記のAirbus機も数える
  const airbusN = aircraft.filter(a => {
    const t = String(a.aircraft_type || "");
    return t.startsWith("Airbus") || /^A3\d\d/.test(t);
  }).length;
  const boeingN = byMaker("Boeing");
  set("statAirbus", airbusN);
  set("statBoeing", boeingN);
  set("statDhc", aircraft.length - airbusN - boeingN);
  set("statActive", byStatus(["運航中", "運用中"]));
  set("statMaintenance", byStatus(["整備中"]));
  set("statRetired", byStatus(["退役"]));
  set("statTypes", new Set(aircraft.map(a => a.aircraft_type).filter(Boolean)).size);

  // 座席数・運用・平均機齢
  const seatTotal = aircraft.reduce((sum, a) => sum + (Number(a.seat_count) || 0), 0);
  set("statSeatsTotal", seatTotal ? seatTotal.toLocaleString() + "席" : "—");
  set("statDomestic", aircraft.filter(a => a.operation_type === "国内線").length);
  set("statInternational", aircraft.filter(a => a.operation_type === "国際線").length);
  set("statBoth", aircraft.filter(a => a.operation_type === "国内線・国際線").length);
  const ages = aircraft.map(ageInfo).filter(Boolean);
  set("statAvgAge", ages.length ? (ages.reduce((s, i) => s + i.months, 0) / ages.length / 12).toFixed(1) + "年" : "—");

  const counts = {};
  const ageSums = {};
  aircraft.forEach(a => {
    if (!a.aircraft_type) return;
    counts[a.aircraft_type] = (counts[a.aircraft_type] || 0) + 1;
    const info = ageInfo(a);
    if (info) {
      ageSums[a.aircraft_type] = ageSums[a.aircraft_type] || { sum: 0, n: 0 };
      ageSums[a.aircraft_type].sum += info.months;
      ageSums[a.aircraft_type].n += 1;
    }
  });
  document.getElementById("typeChips").innerHTML =
    Object.keys(counts).sort().map(t => {
      const ag = ageSums[t];
      const avg = ag ? `・平均機齢 ${(ag.sum / ag.n / 12).toFixed(1)}年` : "";
      return `<span class="chip">${esc(t)} <b>${counts[t]}機</b>${esc(avg)}</span>`;
    }).join("") ||
    '<span class="chip">データなし</span>';

  // 統計グラフ（登録年ごと・状態ごと）
  const barChart = (entries) => {
    const max = Math.max(1, ...entries.map(e => e.n));
    return entries.map(e =>
      `<div class="bar-row"><span class="bar-label">${esc(e.label)}</span>` +
      `<div class="bar-track"><div class="bar-fill" style="width:${Math.round(e.n / max * 100)}%"></div></div>` +
      `<span class="bar-num">${e.n}機</span></div>`).join("");
  };
  const byYear = {};
  aircraft.forEach(a => {
    const p = parseDateText(a.jal_registration_date);
    if (p) byYear[p.y] = (byYear[p.y] || 0) + 1;
  });
  document.getElementById("yearChart").innerHTML =
    barChart(Object.keys(byYear).sort().map(y => ({ label: y + "年", n: byYear[y] }))) ||
    '<div class="bar-empty">データなし</div>';
  const statusCounts = {};
  aircraft.forEach(a => { if (a.status) statusCounts[a.status] = (statusCounts[a.status] || 0) + 1; });
  document.getElementById("statusChart").innerHTML =
    barChart(STATUSES.filter(st => statusCounts[st]).map(st => ({ label: st, n: statusCounts[st] }))) ||
    '<div class="bar-empty">データなし</div>';
}

function findAircraft(key) {
  return aircraft.find(a => String(a.id ?? a.registration) === String(key)) || null;
}

// ---------------- 詳細・写真ギャラリー ----------------
async function openDetail(key) {
  const a = findAircraft(key);
  if (!a) return;
  currentId = a.id ?? a.registration;
  document.getElementById("dReg").textContent = a.registration;
  document.getElementById("dType").textContent = [a.aircraft_type, a.variant].filter(Boolean).join(" / ");
  document.getElementById("dEngine").textContent = a.engine || "—";
  document.getElementById("dMsn").textContent = a.msn || "—";
  document.getElementById("dLine").textContent = a.line_number || "—";
  document.getElementById("dFirstFlight").textContent = a.first_flight || "—";
  document.getElementById("dJalDate").textContent = a.jal_registration_date || "—";
  document.getElementById("dStatus").textContent = a.status || "—";
  document.getElementById("dRetire").textContent = a.retirement_date || "—";
  document.getElementById("dWifi").textContent = a.wifi === true ? "あり" : a.wifi === false ? "なし" : "—";
  document.getElementById("dLivery").textContent = (a.special_livery || "").trim() || "通常塗装";
  document.getElementById("dOperation").textContent = a.operation_type || "—";
  document.getElementById("dOperator").textContent = a.operator || "—";
  const info = ageInfo(a);
  document.getElementById("dAge").textContent = info ? `${info.text}（${info.decimal}年 / ${info.baseLabel}基準）` : "—";
  document.getElementById("dSeatTotal").textContent = seatText(a.seat_count);
  document.getElementById("dSeatF").textContent = seatText(a.first_class_seats);
  document.getElementById("dSeatC").textContent = seatText(a.business_class_seats);
  document.getElementById("dSeatPY").textContent = seatText(a.premium_economy_seats);
  document.getElementById("dSeatY").textContent = seatText(a.economy_class_seats);
  const seatSum = [a.first_class_seats, a.business_class_seats, a.premium_economy_seats, a.economy_class_seats]
    .reduce((s, v) => s + (Number(v) || 0), 0);
  const anySeatClass = [a.first_class_seats, a.business_class_seats, a.premium_economy_seats, a.economy_class_seats]
    .some(v => v !== null && v !== undefined);
  document.getElementById("dSeatCheck").textContent =
    anySeatClass && a.seat_count
      ? (seatSum === Number(a.seat_count) ? `✓ F+C+PY+Y = ${seatSum}席（総座席数と一致）` : `⚠ F+C+PY+Y = ${seatSum}席（総座席数 ${a.seat_count}席と不一致）`)
      : "";
  document.getElementById("dOperation").textContent = a.operation_type || "—";
  document.getElementById("dNote").textContent = a.notes || "—";
  document.getElementById("detailEditBtn").style.display = isAdmin() ? "inline-block" : "none";
  document.getElementById("photoUploadField").style.display = isAdmin() ? "block" : "none";
  document.getElementById("detailModal").classList.add("show");
  await renderGallery(a);
}

async function renderGallery(a) {
  const wrap = document.getElementById("gallery");
  wrap.innerHTML = '<div class="gallery-empty">写真を読み込み中…</div>';
  const photos = await loadPhotos(a.id);
  if (!photos.length) {
    wrap.innerHTML = '<div class="gallery-empty">写真はまだ登録されていません。</div>';
    return;
  }
  wrap.innerHTML = photos.map(p => `
    <figure>
      <img src="${esc(p.public_url)}" alt="${esc(a.registration)}" data-action="zoom" data-url="${esc(p.public_url)}">
      ${isAdmin() ? `<button class="del" data-action="delphoto" data-id="${esc(p.id)}" data-path="${esc(p.file_path)}">削除</button>` : ""}
    </figure>`).join("");
}

async function uploadPhoto(file) {
  const a = findAircraft(currentId);
  if (!a || !a.id) { alert("写真のアップロードには Supabase 接続が必要です。"); return; }
  if (!file) return;
  const safeName = file.name.replace(/[^\w.\-]/g, "_");
  const path = `${a.id}/${Date.now()}_${safeName}`;
  const { error: upErr } = await db().storage.from(PHOTO_BUCKET).upload(path, file, { upsert: false });
  if (upErr) { alert("アップロードに失敗しました：" + upErr.message); return; }
  const { data: pub } = db().storage.from(PHOTO_BUCKET).getPublicUrl(path);
  const { error: insErr } = await db().from("jal_aircraft_photos")
    .insert({ aircraft_id: a.id, file_path: path, public_url: pub.publicUrl });
  if (insErr) {
    await db().storage.from(PHOTO_BUCKET).remove([path]);
    alert("写真情報の保存に失敗しました：" + insErr.message);
    return;
  }
  await renderGallery(a);
}

async function deletePhoto(photoId, filePath) {
  if (!confirm("この写真を削除しますか？")) return;
  const a = findAircraft(currentId);
  await db().storage.from(PHOTO_BUCKET).remove([filePath]);
  const { error } = await db().from("jal_aircraft_photos").delete().eq("id", photoId);
  if (error) { alert("写真の削除に失敗しました：" + error.message); return; }
  if (a) await renderGallery(a);
}

function closeDetail() { document.getElementById("detailModal").classList.remove("show"); }

// ---------------- 追加・編集・削除 ----------------
function openEdit(key) {
  if (!isAdmin()) { alert("編集には管理者ログインが必要です。"); return; }
  const a = key == null ? null : findAircraft(key);
  currentId = a ? (a.id ?? a.registration) : null;
  document.getElementById("editTitle").textContent = a ? "機体を編集" : "機体を追加";
  document.getElementById("deleteBtn").style.display = a ? "inline-block" : "none";
  document.getElementById("fReg").value = a?.registration || "";
  document.getElementById("fType").value = a?.aircraft_type || "";
  document.getElementById("fVariant").value = a?.variant || "";
  document.getElementById("fEngine").value = a?.engine || "";
  document.getElementById("fMsn").value = a?.msn || "";
  document.getElementById("fLine").value = a?.line_number || "";
  document.getElementById("fFirstFlight").value = a?.first_flight || "";
  document.getElementById("fJalDate").value = a?.jal_registration_date || "";
  document.getElementById("fStatus").value = a?.status || "運用中";
  document.getElementById("fRetireDate").value = a?.retirement_date || "";
  toggleRetireField();
  document.getElementById("fSeatTotal").value = a?.seat_count ?? "";
  document.getElementById("fSeatF").value = a?.first_class_seats ?? "";
  document.getElementById("fSeatC").value = a?.business_class_seats ?? "";
  document.getElementById("fSeatPY").value = a?.premium_economy_seats ?? "";
  document.getElementById("fSeatY").value = a?.economy_class_seats ?? "";
  document.getElementById("fOperation").value = a?.operation_type || "";
  document.getElementById("fOperator").value = a?.operator || "";
  document.getElementById("fWifi").value = a?.wifi === true ? "yes" : a?.wifi === false ? "no" : "";
  document.getElementById("fLivery").value = a?.special_livery || "";
  document.getElementById("fNote").value = a?.notes || "";
  updateSeatWarn();
  document.getElementById("editError").style.display = "none";
  document.getElementById("editModal").classList.add("show");
}
function closeEdit() { document.getElementById("editModal").classList.remove("show"); }

function toggleRetireField() {
  document.getElementById("retireField").style.display =
    document.getElementById("fStatus").value === "退役" ? "" : "none";
}
function toggleBulkRetireField() {
  document.getElementById("bulkRetireField").style.display =
    document.getElementById("bulkStatus").value === "退役" ? "" : "none";
}

const numOrNull = id => {
  const v = document.getElementById(id).value.trim();
  if (v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : null;
};
function seatValues() {
  return {
    total: numOrNull("fSeatTotal"),
    f: numOrNull("fSeatF"), c: numOrNull("fSeatC"),
    py: numOrNull("fSeatPY"), y: numOrNull("fSeatY")
  };
}
function updateSeatWarn() {
  const { total, f, c, py, y } = seatValues();
  const warn = document.getElementById("seatWarn");
  const parts = [f, c, py, y];
  const anyClass = parts.some(v => v !== null);
  const sum = parts.reduce((s, v) => s + (v || 0), 0);
  if (!anyClass && total === null) { warn.style.display = "none"; return; }
  warn.style.display = "block";
  if (anyClass && total === null) {
    warn.style.color = "#07538f";
    warn.textContent = `F+C+PY+Y = ${sum}席（保存時に総座席数へ自動設定します）`;
  } else if (anyClass && sum !== total) {
    warn.style.color = "#b00020";
    warn.textContent = `⚠ F+C+PY+Y = ${sum}席 で、総座席数 ${total}席と一致しません`;
  } else {
    warn.style.color = "#14532d";
    warn.textContent = `✓ F+C+PY+Y = ${sum}席（総座席数と一致）`;
  }
}

async function saveAircraft() {
  const seats = seatValues();
  // 総座席数が空でクラス別が入力されていれば、合計を総座席数に自動設定
  if (seats.total === null && [seats.f, seats.c, seats.py, seats.y].some(v => v !== null)) {
    seats.total = [seats.f, seats.c, seats.py, seats.y].reduce((s, v) => s + (v || 0), 0);
  }
  const payload = {
    registration: document.getElementById("fReg").value.trim().toUpperCase(),
    aircraft_type: document.getElementById("fType").value.trim(),
    variant: document.getElementById("fVariant").value.trim() || null,
    engine: document.getElementById("fEngine").value.trim() || null,
    msn: document.getElementById("fMsn").value.trim() || null,
    line_number: document.getElementById("fLine").value.trim() || null,
    first_flight: document.getElementById("fFirstFlight").value.trim() || null,
    jal_registration_date: document.getElementById("fJalDate").value.trim() || null,
    status: document.getElementById("fStatus").value,
    seat_count: seats.total,
    first_class_seats: seats.f,
    business_class_seats: seats.c,
    premium_economy_seats: seats.py,
    economy_class_seats: seats.y,
    operation_type: document.getElementById("fOperation").value || null,
    operator: document.getElementById("fOperator").value || null,
    retirement_date: document.getElementById("fStatus").value === "退役"
      ? (document.getElementById("fRetireDate").value.trim() || null) : null,
    wifi: document.getElementById("fWifi").value === "yes" ? true
      : document.getElementById("fWifi").value === "no" ? false : null,
    special_livery: document.getElementById("fLivery").value.trim() || null,
    notes: document.getElementById("fNote").value.trim() || null
  };
  // 座席の整合性チェック（警告を出して確認する）
  const classSum = [seats.f, seats.c, seats.py, seats.y].reduce((s, v) => s + (v || 0), 0);
  const anyClass = [seats.f, seats.c, seats.py, seats.y].some(v => v !== null);
  if (anyClass && seats.total !== null && classSum !== seats.total) {
    if (!confirm(`座席数が一致しません。\nF+C+PY+Y = ${classSum}席 / 総座席数 = ${seats.total}席\nこのまま保存しますか？`)) return;
  }
  const errBox = document.getElementById("editError");
  if (!payload.registration) { errBox.textContent = "機体番号を入力してください。"; errBox.style.display = "block"; return; }
  if (!payload.aircraft_type) { errBox.textContent = "機種を入力してください。"; errBox.style.display = "block"; return; }

  const existing = currentId ? findAircraft(currentId) : null;
  let error;
  if (existing && existing.id) {
    ({ error } = await db().from("jal_aircraft").update(payload).eq("id", existing.id));
  } else {
    ({ error } = await db().from("jal_aircraft").insert(payload));
  }
  if (error) { errBox.textContent = "保存に失敗しました：" + error.message; errBox.style.display = "block"; return; }
  closeEdit();
  closeDetail();
  await loadAircraft();
}

async function removeAircraft() {
  const a = currentId ? findAircraft(currentId) : null;
  if (!a || !a.id) return;
  if (!confirm(`機体 ${a.registration} を削除しますか？\n写真も一緒に削除されます。`)) return;
  const photos = await loadPhotos(a.id);
  if (photos.length) {
    await db().storage.from(PHOTO_BUCKET).remove(photos.map(p => p.file_path));
  }
  const { error } = await db().from("jal_aircraft").delete().eq("id", a.id);
  if (error) { alert("削除に失敗しました：" + error.message); return; }
  closeEdit();
  closeDetail();
  await loadAircraft();
}

// ---------------- ログイン（Supabase Auth） ----------------
function openLogin() {
  document.getElementById("loginError").style.display = "none";
  document.getElementById("loginModal").classList.add("show");
  document.getElementById("email").focus();
}
function closeLogin() { document.getElementById("loginModal").classList.remove("show"); }

async function login() {
  const email = document.getElementById("email").value.trim();
  const password = document.getElementById("password").value;
  const errBox = document.getElementById("loginError");
  const { error } = await db().auth.signInWithPassword({ email, password });
  if (error) {
    errBox.textContent = "ログインできませんでした：" + error.message;
    errBox.style.display = "block";
    return;
  }
  document.getElementById("password").value = "";
  closeLogin();
  await loadAircraft();
}

async function logout() {
  await db().auth.signOut();
  session = null;
  updateAuthUI();
  render();
}

function updateAuthUI() {
  const admin = isAdmin();
  document.getElementById("loginBtn").style.display = admin ? "none" : "inline-block";
  document.getElementById("logoutBtn").style.display = admin ? "inline-block" : "none";
  document.getElementById("adminbar").classList.toggle("show", admin);
  document.getElementById("adminEmail").textContent = admin ? (session.user.email || "") : "";
}

// ---------------- UI部品・イベント ----------------
function buildTypeFilter() {
  const sel = document.getElementById("typeFilter");
  sel.innerHTML = '<option value="all">すべて表示</option>' +
    AIRCRAFT_TYPES.map(t => `<option>${esc(t)}</option>`).join("");
  document.getElementById("aircraftTypes").innerHTML =
    AIRCRAFT_TYPES.map(t => `<option>${esc(t)}</option>`).join("");
}
function buildStatusOptions() {
  document.getElementById("fStatus").innerHTML =
    STATUSES.map(s => `<option>${esc(s)}</option>`).join("");
  document.getElementById("statusFilter").innerHTML =
    '<option value="all">状態：すべて</option>' + STATUSES.map(s => `<option>${esc(s)}</option>`).join("");
  document.getElementById("operationFilter").innerHTML =
    '<option value="all">運用：すべて</option>' + OPERATION_TYPES.map(s => `<option>${esc(s)}</option>`).join("");
  document.getElementById("fOperation").innerHTML =
    '<option value="">未設定</option>' + OPERATION_TYPES.map(s => `<option>${esc(s)}</option>`).join("");
  document.getElementById("bulkOperation").innerHTML =
    '<option value="__keep__">運用区分：変更しない</option>' +
    OPERATION_TYPES.map(s => `<option>${esc(s)}</option>`).join("") +
    '<option value="__null__">運用区分：未設定に戻す</option>';
  document.getElementById("bulkStatus").innerHTML =
    '<option value="__keep__">状態：変更しない</option>' + STATUSES.map(s => `<option>${esc(s)}</option>`).join("");
  document.getElementById("bulkWifi").innerHTML =
    '<option value="__keep__">Wi-Fi：変更しない</option><option value="yes">Wi-Fi：あり</option><option value="no">Wi-Fi：なし</option><option value="__null__">Wi-Fi：未設定に戻す</option>';
  document.getElementById("bAddStatus").innerHTML =
    STATUSES.map(s => `<option>${esc(s)}</option>`).join("");
  document.getElementById("bAddOperation").innerHTML =
    '<option value="">未設定</option>' + OPERATION_TYPES.map(s => `<option>${esc(s)}</option>`).join("");
  document.getElementById("operatorFilter").innerHTML =
    '<option value="all">運航会社：すべて</option>' + OPERATORS.map(s => `<option>${esc(s)}</option>`).join("");
  document.getElementById("fOperator").innerHTML =
    '<option value="">未設定</option>' + OPERATORS.map(s => `<option>${esc(s)}</option>`).join("");
  document.getElementById("bAddOperator").innerHTML =
    '<option value="">未設定</option>' + OPERATORS.map(s => `<option>${esc(s)}</option>`).join("");
  document.getElementById("bulkOperator").innerHTML =
    '<option value="__keep__">運航会社：変更しない</option>' + OPERATORS.map(s => `<option>${esc(s)}</option>`).join("") +
    '<option value="__null__">運航会社：未設定に戻す</option>';
}

function setArchiveMode(on) {
  archiveMode = on;
  document.getElementById("tabAll").classList.toggle("active", !on);
  document.getElementById("tabArchive").classList.toggle("active", on);
  render();
}

function bindEvents() {
  document.getElementById("tabAll").addEventListener("click", () => setArchiveMode(false));
  document.getElementById("tabArchive").addEventListener("click", () => setArchiveMode(true));
  document.getElementById("sortSelect").addEventListener("change", render);
  document.getElementById("search").addEventListener("input", render);
  document.getElementById("typeFilter").addEventListener("change", render);
  ["operationFilter", "statusFilter", "ageFilter", "seatFilter", "liveryFilter", "operatorFilter"].forEach(id =>
    document.getElementById(id).addEventListener("change", render));
  ["fSeatTotal", "fSeatF", "fSeatC", "fSeatPY", "fSeatY"].forEach(id =>
    document.getElementById(id).addEventListener("input", updateSeatWarn));
  document.getElementById("loginBtn").addEventListener("click", openLogin);
  document.getElementById("logoutBtn").addEventListener("click", logout);
  document.getElementById("addBtn").addEventListener("click", () => openEdit(null));
  document.getElementById("bulkAddBtn").addEventListener("click", openBulkAdd);
  document.getElementById("bulkAddCancel").addEventListener("click", closeBulkAdd);
  document.getElementById("bulkAddSave").addEventListener("click", bulkAddSave);
  ["bAddStart", "bAddCount"].forEach(id =>
    document.getElementById(id).addEventListener("input", updateBulkAddPreview));
  document.getElementById("loginSubmit").addEventListener("click", login);
  document.getElementById("loginCancel").addEventListener("click", closeLogin);
  document.getElementById("password").addEventListener("keydown", e => { if (e.key === "Enter") login(); });
  document.getElementById("saveBtn").addEventListener("click", saveAircraft);
  document.getElementById("editCancel").addEventListener("click", closeEdit);
  document.getElementById("deleteBtn").addEventListener("click", removeAircraft);
  document.getElementById("detailClose").addEventListener("click", closeDetail);
  document.getElementById("detailEditBtn").addEventListener("click", () => openEdit(currentId));
  document.getElementById("photoInput").addEventListener("change", e => {
    uploadPhoto(e.target.files[0]);
    e.target.value = "";
  });
  document.getElementById("lightbox").addEventListener("click", () =>
    document.getElementById("lightbox").classList.remove("show"));

  // 一括編集：チェックボックス
  document.getElementById("fleet").addEventListener("change", e => {
    if (!e.target.classList.contains("row-check")) return;
    const id = e.target.dataset.id;
    if (!id) return;
    if (e.target.checked) selectedIds.add(id); else selectedIds.delete(id);
    updateBulkbar();
  });
  document.getElementById("selectAll").addEventListener("change", e => {
    document.querySelectorAll(".row-check:not(:disabled)").forEach(cb => {
      cb.checked = e.target.checked;
      if (e.target.checked) selectedIds.add(cb.dataset.id); else selectedIds.delete(cb.dataset.id);
    });
    updateBulkbar();
  });
  document.getElementById("bulkApply").addEventListener("click", bulkApply);
  document.getElementById("fStatus").addEventListener("change", toggleRetireField);
  document.getElementById("bulkStatus").addEventListener("change", toggleBulkRetireField);
  document.getElementById("bulkClear").addEventListener("click", () => {
    selectedIds.clear();
    render();
  });

  document.body.addEventListener("click", e => {
    if (e.target.classList && e.target.classList.contains("row-check")) return;
    const el = e.target.closest("[data-action]");
    if (!el) return;
    const action = el.dataset.action;
    if (action === "detail") openDetail(el.dataset.key);
    if (action === "edit") openEdit(el.dataset.key);
    if (action === "zoom") {
      document.getElementById("lightboxImg").src = el.dataset.url;
      document.getElementById("lightbox").classList.add("show");
    }
    if (action === "delphoto") deletePhoto(el.dataset.id, el.dataset.path);
  });
}
