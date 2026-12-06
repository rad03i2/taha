// المخزن: كل البيانات في الذاكرة + حفظ تلقائي في IndexedDB.
// كل سجل له id فريد وتاريخ تعديل وعلامة حذف ناعم، ليصلح للمزامنة السحابية لاحقًا.
import { leastUsedIcon } from './avatars.js';
import { uid, ymNow, ymIdx, ymRange, ymParse, normDigits, parseNum, fmtNum, shortGen, shortPhase, CUR } from './util.js';

const fmtMoney = (n) => `${fmtNum(n)} ${CUR}`;

const DB_NAME = 'generator-ledger';
const STORE = 'kv';
const KEY = 'db';
const LS_KEY = 'gl.db.v1';

let db = null;
let idx = null;
let saveTimer = null;
const listeners = new Set();

const blank = () => ({
  v: 1,
  deviceId: uid(),
  createdAt: Date.now(),
  settings: { pricePerAmp: 0, theme: 'auto', user: '', onboarded: false, sound: true, haptic: true, watch: true, autoPrint: true, volume: 1, sndVer: 2 },
  generators: [],
  phases: [],
  cabinets: [],
  connections: [],
  subscribers: [],
  records: {},
  debts: [],
  notes: [],
  receipts: [],
  ledger: [],
  parties: [],
  prices: [],
  profiles: [],
  chat: [],
  log: [],
  sync: { cfg: null, pushed: {}, lastPull: '', epoch: 0, ready: false, roster: null },
  settingsAt: 0,
});

/* ───────── التخزين ───────── */
const openIdb = () =>
  new Promise((res, rej) => {
    if (!globalThis.indexedDB) return rej(new Error('no-idb'));
    const r = indexedDB.open(DB_NAME, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });

async function readRaw() {
  try {
    const d = await openIdb();
    const v = await new Promise((res, rej) => {
      const q = d.transaction(STORE).objectStore(STORE).get(KEY);
      q.onsuccess = () => res(q.result);
      q.onerror = () => rej(q.error);
    });
    if (v) return v;
  } catch (e) { /* نكمل على localStorage */ }
  try { return localStorage.getItem(LS_KEY); } catch (e) { return null; }
}

async function writeRaw(json) {
  try {
    const d = await openIdb();
    await new Promise((res, rej) => {
      const t = d.transaction(STORE, 'readwrite');
      t.objectStore(STORE).put(json, KEY);
      t.oncomplete = res;
      t.onerror = () => rej(t.error);
    });
    return;
  } catch (e) { /* نجرب localStorage */ }
  try { localStorage.setItem(LS_KEY, json); } catch (e) { /* لا شيء */ }
}

export async function load() {
  const raw = await readRaw();
  db = blank();
  if (raw) {
    try { db = migrate(JSON.parse(raw)); } catch (e) { db = blank(); }
  }
  idx = null;
  return db;
}

function migrate(d) {
  const b = blank();
  const out = { ...b, ...d, settings: { ...b.settings, ...(d.settings || {}) } };
  delete out.settings.currency; delete out.settings.digits;
  // الأصوات الجديدة (ملفات مسجّلة): نمسح خيارات الأنماط القديمة، ومستوى الصوت الافتراضي القديم 80% يصير 100%
  for (const k of ['sndTouch', 'sndNotify', 'sndDone']) delete out.settings[k];
  if (!d.settings || !d.settings.sndVer) { out.settings.sndVer = 2; if (!d.settings || d.settings.volume === undefined || d.settings.volume === 0.8) out.settings.volume = 1; }
  for (const k of ['generators', 'phases', 'cabinets', 'connections', 'subscribers', 'debts', 'notes', 'log', 'receipts', 'ledger', 'parties', 'prices', 'profiles', 'chat']) {
    if (!Array.isArray(out[k])) out[k] = [];
  }
  if (!out.records || typeof out.records !== 'object') out.records = {};
  if (!out.sync || typeof out.sync !== 'object') out.sync = { cfg: null, pushed: {}, lastPull: '' };
  // نسخ قديمة كانت مسجّلة الدخول قبل ظهور علامة «اكتمل أول سحب»: تُعدّ مكتملة. أما الدخول الجديد فيبدأ بمسح كامل وسحب من السحابة
  if (out.sync.ready === undefined) out.sync.ready = !!out.sync.cfg;
  if (out.sync.roster === undefined) out.sync.roster = null;
  return out;
}

export const flush = () => { clearTimeout(saveTimer); saveTimer = null; if (db) return writeRaw(JSON.stringify(db)); };
const scheduleSave = () => { clearTimeout(saveTimer); saveTimer = setTimeout(flush, 250); };

function changed(src) {
  idx = null;
  scheduleSave();
  listeners.forEach((f) => f(src));
}
export const onChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };

/* ───────── أساسيات ───────── */
const SHARED_SETTINGS = ['pricePerAmp'];
export const SYNC_KINDS = ['generators', 'phases', 'cabinets', 'connections', 'subscribers', 'debts', 'notes', 'records', 'log', 'receipts', 'ledger', 'parties', 'prices', 'profiles', 'chat'];
export const settings = () => db.settings;
export const raw = () => db;
export const live = (k) => db[k].filter((x) => !x.deleted);
// اسم المنفّذ: من جلسة الحساب المسجَّل دخوله (المصدر الموثوق)، وإلا الاسم المحلي. لا يبقى فارغًا حتى لو مُسح الاسم المحلي.
export const actor = () => (db.sync && db.sync.cfg && db.sync.cfg.user && db.sync.cfg.user.display) || db.settings.user || '';
const actorId = () => (db.sync && db.sync.cfg && db.sync.cfg.user && db.sync.cfg.user.id) || db.settings.uid || '';
const stamp = (o) => { o.updatedAt = Date.now(); o.by = actor(); o.byId = actorId(); return o; };
// اسم من نفّذ الحركة، مع احتياطات للسجلات القديمة التي بلا اسم (من الملف الشخصي أو سجل النشاط أو سجل الشهر)
export function byName(x) {
  if (!x) return '';
  if (x.by) return x.by;
  if (x.byId) {
    const pf = db.profiles.find((q) => !q.deleted && q.id === x.byId); if (pf && pf.name) return pf.name;
    const r = db.sync.roster && db.sync.roster.find((u) => u.id === x.byId); if (r && r.display) return r.display;
  }
  if (x.id) { const l = db.log.find((q) => q.ref === x.id && q.by); if (l) return l.by; }
  if (x.items && x.subId) for (const it of x.items) { const r = db.records[`${x.subId}|${it.ym}`]; if (r && r.by) return r.by; }
  return '';
}

export function setSetting(k, v) {
  db.settings[k] = v;
  if (SHARED_SETTINGS.includes(k)) db.settingsAt = Date.now();
  changed();
}
export function add(k, o) {
  const rec = stamp({ id: uid(), createdAt: Date.now(), createdBy: actor(), ...o });
  db[k].push(rec);
  changed();
  return rec;
}
export function upd(k, id, patch) {
  const o = db[k].find((x) => x.id === id);
  if (!o) return null;
  Object.assign(o, patch);
  stamp(o);
  changed();
  return o;
}
export function logAct(text, subId, k, ref) {
  const e = { id: uid(), at: Date.now(), by: actor(), byId: actorId(), text };
  if (subId) e.subId = subId;
  if (k) e.k = k;
  if (ref) e.ref = ref; // معرّف الوصل/القيد المرتبط (لفتح تفاصيله من سجل النشاط)
  e.updatedAt = e.at;
  db.log.unshift(e);
  if (db.log.length > 400) db.log.length = 400;
}

/* ───────── الفهرس ───────── */
function build() {
  const I = {
    gen: new Map(), phase: new Map(), cab: new Map(), conn: new Map(), sub: new Map(),
    phasesByGen: new Map(), cabsByPhase: new Map(), connsByCab: new Map(), subsByConn: new Map(),
    debtsBySub: new Map(), crUsed: new Map(), notesOpen: 0, ym: ymNow(), pc: new Map(), dc: new Map(), prices: [],
  };
  const push = (m, k, v) => { if (!m.has(k)) m.set(k, []); m.get(k).push(v); };
  for (const g of live('generators')) I.gen.set(g.id, g);
  for (const p of live('phases')) if (I.gen.has(p.generatorId)) { I.phase.set(p.id, p); push(I.phasesByGen, p.generatorId, p); }
  for (const c of live('cabinets')) if (I.phase.has(c.phaseId)) { I.cab.set(c.id, c); push(I.cabsByPhase, c.phaseId, c); }
  for (const c of live('connections')) if (I.cab.has(c.cabinetId)) { I.conn.set(c.id, c); push(I.connsByCab, c.cabinetId, c); }
  for (const s of live('subscribers')) if (I.conn.has(s.connectionId)) { I.sub.set(s.id, s); push(I.subsByConn, s.connectionId, s); }
  for (const d of live('debts')) push(I.debtsBySub, d.subId, d);
  // «له علينا» المخصوم عند التسديد (يُحمل في الوصل نفسه فيمرّ بصلاحية التسديد): وصل استلام +، ووصل إلغاء −
  for (const r of live('receipts')) if (r.credit) I.crUsed.set(r.subId, (I.crUsed.get(r.subId) || 0) + (r.kind === 'cancel' ? -r.credit : r.credit));
  for (const n of live('notes')) if (!n.done && !n.special) I.notesOpen++;
  I.prices = live('prices').sort((a, b) => (a.ym < b.ym ? -1 : a.ym > b.ym ? 1 : 0));
  I.pmap = new Map(I.prices.map((p) => [p.ym, p]));
  const byOrder = (a, b) => (a.order ?? 0) - (b.order ?? 0) || (a.createdAt - b.createdAt);
  [I.phasesByGen, I.cabsByPhase].forEach((m) => m.forEach((a) => a.sort(byOrder)));
  I.connsByCab.forEach((a) => a.sort((x, y) => (x.no ?? 0) - (y.no ?? 0) || x.createdAt - y.createdAt));
  I.subsByConn.forEach((a) => a.sort((x, y) => x.createdAt - y.createdAt));
  return I;
}
export const ix = () => (idx && idx.ym === ymNow() ? idx : (idx = build()));

export const generators = () => [...ix().gen.values()].sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.createdAt - b.createdAt);
export const phasesOf = (genId) => ix().phasesByGen.get(genId) || [];
export const cabinetsOf = (phaseId) => ix().cabsByPhase.get(phaseId) || [];
export const connsOf = (cabId) => ix().connsByCab.get(cabId) || [];
export const subsOfConn = (connId) => ix().subsByConn.get(connId) || [];
export const allSubs = () => [...ix().sub.values()];
export const subsOfCab = (cabId) => connsOf(cabId).flatMap((c) => subsOfConn(c.id));
export const subsOfPhase = (pid) => cabinetsOf(pid).flatMap((c) => subsOfCab(c.id));
export const subsOfGen = (gid) => phasesOf(gid).flatMap((p) => subsOfPhase(p.id));

export function pathOf(sub) {
  const I = ix();
  const conn = I.conn.get(sub.connectionId);
  const cab = conn && I.cab.get(conn.cabinetId);
  const phase = cab && I.phase.get(cab.phaseId);
  const gen = phase && I.gen.get(phase.generatorId);
  return { conn, cab, phase, gen };
}
export const pathText = (sub) => {
  const { cab, phase, gen } = pathOf(sub);
  const showGen = ix().gen.size > 1;
  return [showGen && gen && shortGen(gen.name), phase && shortPhase(phase.name), cab && cab.name].filter(Boolean).join(' › ');
};

/* ───────── الأسعار والاستحقاق ───────── */
// التسعيرة شهرية ويدوية: لكل شهر سجل prices={ym, price, byGen}. الشهر الذي لم تُحدَّد تسعيرته = غير محدد (0) ولا يرث من غيره.
export function priceFor(ym, genId) {
  const I = ix(); const key = `${ym}|${genId || ''}`;
  let v = I.pc.get(key);
  if (v === undefined) {
    const r = I.pmap.get(ym);
    const own = r && genId && r.byGen && r.byGen[genId] > 0 ? r.byGen[genId] : 0;
    v = own || (r ? r.price || 0 : 0);
    I.pc.set(key, v);
  }
  return v;
}
export const priceOwn = (ym) => ix().pmap.get(ym) || null;
export const priceOfGen = (genId, ym = ymNow()) => priceFor(ym, genId);
export function setPrice(ym, price, byGen = {}, from = '', to = '') {
  const clean = {};
  for (const [g, v] of Object.entries(byGen)) if (v > 0) clean[g] = v;
  const cur = db.prices.find((p) => p.ym === ym);
  const patch = { ym, price, byGen: clean, from: from || '', to: to || '', deleted: false };
  if (cur) { Object.assign(cur, patch); stamp(cur); } else { db.prices.push(stamp({ id: `p-${ym}`, createdAt: Date.now(), createdBy: actor(), ...patch })); }
  logAct(`تسعيرة ${ym}: ${price}`, null, 'price');
  changed();
}
export function clearPrice(ym) {
  const cur = db.prices.find((p) => p.ym === ym && !p.deleted);
  if (!cur) return;
  cur.deleted = true; stamp(cur); logAct(`إلغاء تسعيرة ${ym}`, null, 'price'); changed();
}
// فترة التسعيرة المعروضة في الوصل (من تاريخ إلى تاريخ، صيغة YYYY-MM-DD): المحددة يدويًا أو الشهر كاملًا
export function periodOf(ym) {
  const p = ix().pmap.get(ym); const { y, m } = ymParse(ym); const q = (n) => String(n).padStart(2, '0');
  if (p && p.from && p.to) return { from: p.from, to: p.to, custom: true };
  return { from: `${y}-${q(m)}-01`, to: `${y}-${q(m)}-${q(new Date(y, m, 0).getDate())}`, custom: false };
}
// أمبيرات المشترك في شهر معيّن: المعدَّلة لذلك الشهر وحده (ampsBy) وإلا الأمبيرات الحالية
export const ampsFor = (sub, ym) => { const a = sub.ampsBy && ym ? sub.ampsBy[ym] : 0; return a > 0 ? a : sub.amps || 0; };
/* ── إيقاف المشترك المؤقت (sub.pauses = [{id, from, to}] تواريخ YYYY-MM-DD) ──
   الأيام المطفأة: من تاريخ الإيقاف (يومه مطفأ) إلى ما قبل تاريخ الاستئناف (يوم الاستئناف يعمل)؛ to فارغ = مفتوح حتى الاستئناف.
   اشتراك الشهر = السعر الكامل × الأيام الفعالة ÷ أيام الشهر (يُقرَّب لأقرب 250 د.ع عند وجود إيقاف جزئي). */
const pad2 = (n) => String(n).padStart(2, '0');
export const isoOf = (y, m, d) => `${y}-${pad2(m)}-${pad2(d)}`;
export const todayISO = () => { const d = new Date(); return isoOf(d.getFullYear(), d.getMonth() + 1, d.getDate()); };
export const pausesOf = (sub) => (sub.pauses || []).filter((p) => p && p.from).slice().sort((a, b) => (a.from < b.from ? -1 : 1));
export const daysIn = (ym) => { const { y, m } = ymParse(ym); return new Date(y, m, 0).getDate(); };
const offOn = (ps, iso) => ps.some((p) => p.from <= iso && (!p.to || iso < p.to));
// عدد الأيام المطفأة في الشهر
export function offDaysWith(ps, ym) {
  if (!ps || !ps.length) return 0;
  const { y, m } = ymParse(ym); const n = daysIn(ym); let c = 0;
  for (let d = 1; d <= n; d++) if (offOn(ps, isoOf(y, m, d))) c++;
  return c;
}
export const activeDays = (sub, ym) => daysIn(ym) - offDaysWith(sub.pauses, ym);
export const hasPause = (sub, ym) => !!(sub.pauses && sub.pauses.length) && offDaysWith(sub.pauses, ym) > 0;
export const monthPaused = (sub, ym) => !!(sub.pauses && sub.pauses.length) && offDaysWith(sub.pauses, ym) >= daysIn(ym);
export const pausedNow = (sub) => !!(sub.pauses && sub.pauses.length) && offOn(pausesOf(sub), todayISO());
export function dueWith(sub, ym, ps) {
  const full = ampsFor(sub, ym) * priceFor(ym, pathOf(sub).gen?.id);
  const off = offDaysWith(ps, ym); const n = daysIn(ym);
  if (!off) return Math.round(full);
  if (off >= n) return 0;
  return Math.round((full * (n - off)) / n / 250) * 250;
}
export const dueOf = (sub, ym = ymNow()) => dueWith(sub, ym, sub.pauses);
// تحقق من فترة إيقاف: يعيد نص الخطأ أو ''
export function pauseError(sub, from, to, ignoreId) {
  if (!from) return 'حدد تاريخ الإيقاف';
  if (to && to <= from) return 'تاريخ الاستئناف يجب أن يكون بعد تاريخ الإيقاف';
  for (const p of pausesOf(sub)) {
    if (p.id === ignoreId) continue;
    if (p.from < (to || '9999-99-99') && from < (p.to || '9999-99-99')) return p.to ? 'تتداخل مع فترة إيقاف أخرى لهذا المشترك' : 'يوجد إيقاف مفتوح لم يُستأنف بعد، استأنفه أولًا';
  }
  return '';
}
const fmtD = (iso) => iso.replace(/-/g, '/');
function savePauses(sub, list, text) {
  upd('subscribers', sub.id, { pauses: list });
  logAct(`${text}: ${sub.name}`, sub.id, 'sub');
}
export function addPause(subId, from, to) {
  const sub = ix().sub.get(subId); if (!sub) return 'مشترك غير موجود';
  const err = pauseError(sub, from, to); if (err) return err;
  savePauses(sub, [...(sub.pauses || []), { id: uid(), from, to: to || '' }], to ? `إيقاف من ${fmtD(from)} حتى ${fmtD(to)}` : `إيقاف مؤقت من ${fmtD(from)}`);
  return '';
}
export function editPause(subId, pid, from, to) {
  const sub = ix().sub.get(subId); if (!sub) return 'مشترك غير موجود';
  const err = pauseError(sub, from, to, pid); if (err) return err;
  savePauses(sub, (sub.pauses || []).map((p) => (p.id === pid ? { ...p, from, to: to || '' } : p)), `تعديل إيقاف (${fmtD(from)}${to ? ' ← ' + fmtD(to) : ''})`);
  return '';
}
export function resumePause(subId, pid, date) {
  const sub = ix().sub.get(subId); const p = sub && (sub.pauses || []).find((x) => x.id === pid); if (!p) return 'الإيقاف غير موجود';
  if (date <= p.from) return 'تاريخ الاستئناف يجب أن يكون بعد تاريخ الإيقاف';
  const err = pauseError(sub, p.from, date, pid); if (err) return err;
  savePauses(sub, sub.pauses.map((x) => (x.id === pid ? { ...x, to: date } : x)), `استئناف اشتراك في ${fmtD(date)}`);
  return '';
}
export function removePause(subId, pid) {
  const sub = ix().sub.get(subId); if (!sub) return null;
  const prev = sub.pauses || [];
  savePauses(sub, prev.filter((p) => p.id !== pid), 'حذف إيقاف');
  return prev;
}
export function restorePauses(subId, list) { const sub = ix().sub.get(subId); if (sub) upd('subscribers', subId, { pauses: list }); }
// تعديل أمبيرات شهر واحد فقط (للأشهر غير المسددة أو الناقصة) وإعادة حساب مستحقه
export function setMonthAmps(subId, ym, amps) {
  const sub = ix().sub.get(subId); if (!sub || !(amps > 0) || ampsFor(sub, ym) === amps) return false;
  const k = `${subId}|${ym}`; const r = db.records[k]; const cur = r && !r.deleted ? r : null;
  if (cur && (cur.paid || 0) >= (cur.due || 0)) return false; // الشهر المسدد لا يُعدَّل
  const from = ampsFor(sub, ym);
  upd('subscribers', subId, { ampsBy: { ...(sub.ampsBy || {}), [ym]: amps } });
  if (cur) { cur.due = Math.round(amps * priceFor(ym, pathOf(sub).gen?.id)); cur.updatedAt = Date.now(); }
  logAct(`أمبيرات شهر ${ym} لـ ${sub.name}: من ${fmtNum(from)} إلى ${fmtNum(amps)}`, subId, 'sub');
  changed();
  return true;
}

export function rec(subId, ym) {
  const r = db.records[`${subId}|${ym}`];
  return r && !r.deleted ? r : null;
}
// السجل حتى لو أُلغي (لعرض من ألغى ومتى)
export const recAny = (subId, ym) => db.records[`${subId}|${ym}`] || null;
export const paidOf = (subId, ym) => (rec(subId, ym) ? rec(subId, ym).paid || 0 : 0);
export function monthDue(sub, ym) { const r = rec(sub.id, ym); return r ? r.due || 0 : dueOf(sub, ym); }
export const remainOf = (sub, ym) => Math.max(0, monthDue(sub, ym) - paidOf(sub.id, ym));
// حسابات بلا احتساب: «بدون أمبيرية» أو «أمبيرية مجانية» (sub.ampMode = none | free، وamps = 0): تُنشأ كحسابات فقط
export const billable = (sub) => !sub.ampMode;
export const ampLabel = (sub) => (sub.ampMode === 'free' ? 'أمبيرية مجانية' : sub.ampMode === 'none' ? 'بدون أمبيرية' : `${fmtNum(sub.amps)} أمبير`);
export function monthState(sub, ym) {
  if (sub.ampMode) return 'off';
  const r = rec(sub.id, ym);
  if (r) return (r.paid || 0) >= (r.due || 0) ? 'paid' : 'partial';
  if (ymIdx(ym) < ymIdx(sub.startYM || ymNow())) return 'before';
  if (monthPaused(sub, ym)) return 'paused';
  if (ymIdx(ym) > ymIdx(ymNow())) return 'future';
  return 'unpaid';
}
export function unpaidMonths(sub) {
  if (sub.ampMode) return [];
  const now = ymNow();
  const start = sub.startYM || now;
  if (ymIdx(start) > ymIdx(now)) return [];
  return ymRange(start, now).filter((m) => { const k = monthState(sub, m); return k === 'unpaid' || k === 'partial'; });
}
// رصيد القيود اليدوية: موجب = على المشترك، سالب = للمشترك علينا.
// debt: دين عليه (+) · payment: سدّد من دينه (−) · credit: طلب المشترك، له علينا (−) · refund: سدّدنا له (+)
// ويُضاف ما خُصم من «له علينا» عند تسديد الأشهر (receipts[].credit) فيقلّ الرصيد له
export function manualBalance(subId) {
  return (ix().debtsBySub.get(subId) || []).reduce((t, d) => t + (d.kind === 'payment' || d.kind === 'credit' ? -d.amount : d.amount), 0) + (ix().crUsed.get(subId) || 0);
}
// مخزَّنة لكل نسخة من الفهرس (تُمسح تلقائيًا عند أي تغيير) لأن الشاشات تستدعيها آلاف المرات
export function debtOf(sub) {
  const I = ix(); let v = I.dc.get(sub.id);
  if (v) return v;
  const all = sub.active === false ? [] : unpaidMonths(sub);
  // الأشهر بلا تسعيرة لا تُحسب مبالغ ولا تُسدَّد (التسعير يدوي لكل شهر)
  const months = all.filter((m) => monthDue(sub, m) > 0);
  const noPrice = all.filter((m) => monthDue(sub, m) <= 0);
  const monthsAmount = months.reduce((t, m) => t + remainOf(sub, m), 0);
  const bal = manualBalance(sub.id);
  const manual = Math.max(0, bal);
  const unpaidN = months.filter((m) => monthState(sub, m) === 'unpaid').length;
  v = { months, noPrice, monthsAmount, manual, credit: Math.max(0, -bal), unpaidN, total: monthsAmount + manual };
  I.dc.set(sub.id, v);
  return v;
}
// حالة عامة للعرض في القوائم
export function statusOf(sub) {
  if (sub.active === false) return { k: 'off', text: 'موقوف' };
  if (sub.ampMode) return { k: 'free', text: sub.ampMode === 'free' ? 'مجانية' : 'بدون أمبيرية' };
  const d = debtOf(sub);
  const n = d.months.length;
  if (n === 0 && d.manual === 0 && pausedNow(sub)) return { k: 'off', text: 'موقوف مؤقتًا', n };
  if (n === 0 && d.manual === 0 && d.noPrice.length) return { k: 'nopr', text: 'بلا تسعيرة', n };
  if (n === 0 && d.manual === 0) return { k: 'paid', text: 'مسدد', n };
  if (n === 0) return { k: 'debt', text: 'دين مسجّل', n };
  if (n === 1 && d.months[0] === ymNow()) return { k: 'due', text: 'مستحق', n };
  return { k: 'debt', text: n === 2 ? 'متأخر شهران' : `متأخر ${n} ${n > 10 ? 'شهرًا' : n > 2 ? 'أشهر' : 'شهر'}`, n };
}

// لون المشترك في القوائم (نفس ألوان مربعات الأشهر): أصفر متأخر أكثر من شهر · أحمر عليه شهر · أزرق ناقص · أخضر مسدد؛ بلا لون: موقوف/مجاني/بلا تسعيرة
export function subTone(sub) {
  if (sub.active === false || sub.ampMode) return '';
  const d = debtOf(sub);
  if (!d.months.length && !d.manual && pausedNow(sub)) return '';
  if (d.unpaidN > 1) return 'yellow';
  if (d.unpaidN === 1 || (!d.months.length && d.manual > 0)) return 'red';
  if (d.months.length) return 'blue';
  return d.noPrice.length ? '' : 'green';
}

// لون مربع الشهر: أخضر مسدد · أزرق ناقص · أحمر مستحق شهر واحد · أصفر مستحق أكثر من شهر
export function monthTone(sub, ym) {
  const k = monthState(sub, ym);
  if (k === 'paid') return 'green';
  if (k === 'partial') return 'blue';
  if (k === 'unpaid') return monthDue(sub, ym) <= 0 ? 'nopr' : debtOf(sub).unpaidN > 1 ? 'yellow' : 'red';
  return k; // before | future
}

export function stats(subs, ym = ymNow()) {
  const s = { count: subs.length, amps: 0, expected: 0, collected: 0, paidCount: 0, dueCount: 0, debt: 0, debtMonths: 0, manual: 0, debtors: 0 };
  for (const sub of subs) {
    if (sub.active === false) continue;
    if (!pausedNow(sub)) s.amps += sub.amps || 0;
    if (sub.ampMode) continue; // لا تُحتسب على اشتراكات ولا ديون
    const st = monthState(sub, ym);
    if (st !== 'before') { s.expected += dueOf(sub, ym); if (st !== 'paused') s.dueCount++; }
    if (st === 'paid' || st === 'partial') s.collected += rec(sub.id, ym).paid || 0;
    if (st === 'paid') s.paidCount++;
    const d = debtOf(sub);
    s.debt += d.total; s.debtMonths += d.months.length; s.manual += d.manual;
    if (d.total > 0) s.debtors++;
  }
  return s;
}

/* ───────── العمليات ───────── */
export function nextNo(phaseId) {
  let max = 0;
  for (const cab of cabinetsOf(phaseId)) for (const c of connsOf(cab.id)) max = Math.max(max, c.no || 0);
  return max + 1;
}

export function addGenerator({ name, price }) {
  const g = add('generators', { name, price: price || null, order: ix().gen.size });
  ['فيز 1', 'فيز 2', 'فيز 3'].forEach((n, i) => add('phases', { generatorId: g.id, name: n, order: i }));
  logAct(`إضافة مولدة: ${name}`);
  return g;
}
export function addCabinet({ phaseId, name }) {
  const c = add('cabinets', { phaseId, name, order: cabinetsOf(phaseId).length });
  logAct(`إضافة كابينة: ${name}`);
  return c;
}
// كابينة «خارج الكابينات» لكل فيز: يُضاف إليها من لا ينتمي لكابينة معيّنة (معرّفها ثابت لتتطابق بين الأجهزة)
export function looseCabinet(phaseId) {
  const id = `loose-${phaseId}`;
  const ex = db.cabinets.find((x) => x.id === id);
  if (ex) { if (ex.deleted) upd('cabinets', id, { deleted: false }); return ex; }
  return add('cabinets', { id, phaseId, name: 'خارج الكابينات', order: 9999, loose: true });
}
// تغيير أمبيرات مشترك مع حفظه تلقائيًا في «ملاحظات خاصة» (تعلية/توطية)
export function setAmps(subId, amps, note = '') {
  const sub = ix().sub.get(subId); if (!sub || !(amps > 0) || sub.amps === amps) return false;
  const from = sub.amps || 0;
  upd('subscribers', subId, { amps, ampMode: '' });
  addAmpsNote({ subId, from, to: amps, text: note, auto: true });
  return true;
}
export function addAmpsNote({ subId, from, to, text = '', auto = false }) {
  const dir = to > from ? 'up' : 'down';
  const name = ix().sub.get(subId)?.name || '';
  const n = add('notes', { special: true, kind: 'amps', dir, from, to, text, subId, auto, done: false });
  logAct(`${dir === 'up' ? 'تعلية' : 'توطية'} إنذارات ${name}: ${from} ← ${to}`, subId, 'note');
  return n;
}

export function addSubscriber({ name, amps, phone, startYM, startDay, cabinetId, connectionId, no, note, ampType, ampMode }) {
  let conn = connectionId ? ix().conn.get(connectionId) : null;
  if (!conn) {
    const phaseId = ix().cab.get(cabinetId)?.phaseId;
    conn = add('connections', { cabinetId, no: no || nextNo(phaseId), state: 'ok' });
  }
  const sub = add('subscribers', { connectionId: conn.id, name, amps: amps || 0, phone: phone || '', startYM: startYM || ymNow(), startDay: startDay || 1, active: true, note: note || '', ampType: ampType || '', ampMode: ampMode || '' });
  logAct(connectionId ? `إضافة شريك على الجوزة ${conn.no}: ${name}` : `إضافة مشترك: ${name} (جوزة ${conn.no})`, sub.id, 'sub');
  return sub;
}

export function totalRemain(subId, yms) {
  const sub = ix().sub.get(subId);
  return sub ? yms.reduce((t, m) => t + remainOf(sub, m), 0) : 0;
}
// رصيد «له علينا» المتاح للمشترك (طلب مسجّل لم يُسدَّد له)
export const creditOf = (subId) => Math.max(0, -manualBalance(subId));
// تسديد مبلغ (كامل أو ناقص) يُوزَّع على الأشهر بالترتيب، ويُسجَّل إيصال بالمستلم والوقت.
// useCredit: يُكمَّل نقص المبلغ من رصيد «له علينا» (المستلم 31 + له علينا 5 = شهر 36) ويُحمل خصمه في الوصل نفسه (credit) فيقلّ رصيد له علينا.
export function payAmount(subId, yms, amount, useCredit = false, discount = 0) {
  const sub = ix().sub.get(subId);
  if (!sub) return null;
  const list = [...new Set(yms)].sort();
  const cash = Math.max(0, Math.round(amount));
  const needOf = (ym) => { const cur = rec(subId, ym); const due = cur ? cur.due || 0 : dueOf(sub, ym); return { cur, due, need: Math.max(0, due - (cur ? cur.paid || 0 : 0)) }; };
  const needTotal = list.reduce((t, ym) => { const n = needOf(ym); return n.due > 0 ? t + n.need : t; }, 0);
  const disc = Math.min(Math.max(0, Math.round(discount)), Math.max(0, needTotal - cash)); // الخصم مسامحة: يُغلق الشهر ولا يُسجَّل دينًا
  const crUse = useCredit ? Math.min(creditOf(subId), Math.max(0, needTotal - cash - disc)) : 0;
  let left = cash + crUse + disc; let crLeft = crUse; let dcLeft = disc;
  const prev = {}; const items = []; const t = Date.now(); const by = actor();
  for (const ym of list) {
    const k = `${subId}|${ym}`;
    const { cur, due, need } = needOf(ym);
    const already = cur ? cur.paid || 0 : 0;
    if (due <= 0 || left <= 0 || need <= 0) continue; // شهر بلا تسعيرة (أو مسدد) لا يُسدَّد
    const take = Math.min(left, need);
    const cr = Math.min(crLeft, take); const dc = Math.min(dcLeft, take - cr);
    prev[k] = db.records[k] ? { ...db.records[k] } : null;
    db.records[k] = { id: k, subId, ym, due, paid: already + take, at: t, by, updatedAt: t, deleted: false, ...(cur && cur.cr || cr ? { cr: (cur ? cur.cr || 0 : 0) + cr } : {}), ...(cur && cur.dc || dc ? { dc: (cur ? cur.dc || 0 : 0) + dc } : {}) };
    items.push({ ym, amount: take, ...(cr ? { cr } : {}), ...(dc ? { dc } : {}) });
    left -= take; crLeft -= cr; dcLeft -= dc;
  }
  if (!items.length) return null;
  const taken = items.reduce((a, b) => a + b.amount, 0);
  const crUsed = items.reduce((a, b) => a + (b.cr || 0), 0);
  const dcUsed = items.reduce((a, b) => a + (b.dc || 0), 0);
  const total = taken - crUsed - dcUsed; // المبلغ المستلم نقدًا فقط
  const r = add('receipts', { subId, kind: 'pay', amount: total, items, at: t, ...(crUsed ? { credit: crUsed } : {}), ...(dcUsed ? { disc: dcUsed } : {}) });
  prev.__receipt = r.id;
  const short = Math.max(0, remainOfList(sub, list));
  logAct(`${total > 0 ? `استلام ${fmtMoney(total)} من ${sub.name}` : `تسديد من رصيد «له علينا» — ${sub.name}`}${crUsed ? `${total > 0 ? ' + ' : ' '}خصم له علينا ${fmtMoney(crUsed)}` : ''}${dcUsed ? ` (خصم مسامحة ${fmtMoney(dcUsed)})` : ''}${short ? ` (يتبقى ${fmtMoney(short)})` : ''}`, subId, 'pay', r.id);
  changed();
  return { prev, receipt: r, total, credit: crUsed, disc: dcUsed, short };
}
const remainOfList = (sub, list) => list.reduce((t, m) => t + remainOf(sub, m), 0);
// تسديد كامل المتبقي للأشهر: إن كان للمشترك «له علينا» يُخصم منه تلقائيًا فيُستلم الباقي فقط
export function payMonths(subId, yms) {
  const res = payAmount(subId, yms, Math.max(0, totalRemain(subId, yms) - creditOf(subId)), true);
  return res ? res.prev : null;
}
// ملخّص ما جرى في تسديد (لنص التوست): المستلم نقدًا والمخصوم من «له علينا»
export function payInfo(prev) {
  const rc = prev && db.receipts.find((x) => x.id === prev.__receipt);
  return rc ? { cash: rc.amount, credit: rc.credit || 0, disc: rc.disc || 0 } : { cash: 0, credit: 0, disc: 0 };
}
export function unpayMonth(subId, ym) {
  const k = `${subId}|${ym}`;
  const r = db.records[k];
  if (!r || r.deleted) return null;
  const prev = { [k]: { ...r } };
  r.deleted = true; r.updatedAt = Date.now(); r.cx = { by: actor(), at: r.updatedAt };
  const cr = Math.min(r.cr || 0, r.paid || 0); // ما سُدِّد من «له علينا» يعود إلى رصيد المشترك
  const dc = Math.min(r.dc || 0, (r.paid || 0) - cr); // الخصم يُلغى مع الشهر
  const rc = add('receipts', { subId, kind: 'cancel', amount: -((r.paid || 0) - cr - dc), items: [{ ym, amount: -(r.paid || 0) }], at: Date.now(), ...(cr ? { credit: cr } : {}), ...(dc ? { disc: dc } : {}) });
  prev.__receipt = rc.id;
  logAct(`إلغاء تسديد شهر ${ym} — ${ix().sub.get(subId)?.name || ''}${cr ? ` (يعود له علينا ${fmtMoney(cr)})` : ''}`, subId, 'cancel', rc.id);
  changed();
  return prev;
}
export function restoreRecords(prev) {
  for (const [k, v] of Object.entries(prev || {})) {
    if (k === '__receipt') {
      const rc = db.receipts.find((x) => x.id === v);
      if (rc) { rc.deleted = true; rc.updatedAt = Date.now(); }
    } else if (k === '__void') {
      const rc = db.receipts.find((x) => x.id === v);
      if (rc) { rc.voided = false; rc.updatedAt = Date.now(); }
    } else if (v) db.records[k] = { ...v, updatedAt: Date.now() };
    else if (db.records[k]) { db.records[k].deleted = true; db.records[k].updatedAt = Date.now(); }
  }
  changed();
}
export const logOf = (subId) => db.log.filter((l) => l.subId === subId);
export const receiptsOf = (subId) => live('receipts').filter((r) => r.subId === subId).sort((a, b) => b.at - a.at);

/* ───────── الواردات والصادرات ───────── */
// ledger: kind = in (وارد) | out (صادر/مصروف) | owe (مبلغ يطلبه الطرف مني، لا حركة نقد)
export function addLedger({ kind, amount, cat, partyId, note, at }) {
  const e = add('ledger', { kind, amount, cat: cat || '', partyId: partyId || null, note: note || '', at: at || Date.now() });
  const txt = { in: 'وارد', out: 'مصروف', owe: 'مطلوب لجهة' }[kind];
  logAct(`${txt} ${fmtMoney(amount)}${cat ? ' — ' + cat : ''}`, null, 'ledger');
  return e;
}
export function addParty(name) { const p = add('parties', { name }); logAct(`قائمة جديدة: ${name}`); return p; }
export const parties = () => live('parties').sort((a, b) => a.createdAt - b.createdAt);
export const ledgerOf = (partyId) => live('ledger').filter((e) => e.partyId === partyId).sort((a, b) => b.at - a.at);
export const partyBalance = (partyId) => ledgerOf(partyId).reduce((t, e) => t + (e.kind === 'owe' ? e.amount : e.kind === 'out' ? -e.amount : 0), 0);
// مجموع الخصومات (مسامحات التسديد): الإجمالي والشهر المحدد
export function discountReport(ym = ymNow()) {
  let total = 0; let month = 0;
  for (const r of live('receipts')) { const d = r.disc || 0; if (!d) continue; const v = r.kind === 'cancel' ? -d : d; total += v; if (ymFromTs(r.at) === ym) month += v; }
  return { total, month };
}
const ymFromTs = (ts) => { const d = new Date(ts); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
export function monthReport(ym) {
  const receipts = live('receipts').filter((r) => ymFromTs(r.at) === ym);
  const subsIncome = receipts.reduce((t, r) => t + r.amount, 0);
  const byReceiver = {};
  receipts.forEach((r) => { const n = byName(r) || 'غير معروف'; byReceiver[n] = (byReceiver[n] || 0) + r.amount; });
  const led = live('ledger').filter((e) => ymFromTs(e.at) === ym);
  const otherIn = led.filter((e) => e.kind === 'in').reduce((t, e) => t + e.amount, 0);
  const outs = led.filter((e) => e.kind === 'out');
  const out = outs.reduce((t, e) => t + e.amount, 0);
  const outByCat = {};
  outs.forEach((e) => { const c = e.cat || (e.partyId ? parties().find((p) => p.id === e.partyId)?.name : '') || 'أخرى'; outByCat[c] = (outByCat[c] || 0) + e.amount; });
  return { subsIncome, otherIn, income: subsIncome + otherIn, out, net: subsIncome + otherIn - out, byReceiver, outByCat, entries: led.sort((a, b) => b.at - a.at), receipts };
}

export function addDebtEntry({ subId, kind, amount, note }) {
  const d = add('debts', { subId, kind, amount, note: note || '', at: Date.now() });
  const name = ix().sub.get(subId)?.name || '';
  const T = { debt: `تسجيل دين ${fmtMoney(amount)} على ${name}`, payment: `تسديد من الدين ${fmtMoney(amount)} — ${name}`, credit: `طلب المشترك ${name}: له علينا ${fmtMoney(amount)}`, refund: `تسديد للمشترك ${name}: ${fmtMoney(amount)}` };
  logAct(T[kind] || T.debt, subId, 'debt', d.id);
  return d;
}

// إلغاء وصل استلام كامل (بالخطأ): يخصم مبالغه من أشهره ويُنشئ وصل إلغاء، ويمكن التراجع عنه
export function voidReceipt(id) {
  const rc = db.receipts.find((r) => r.id === id && !r.deleted);
  if (!rc || rc.kind !== 'pay' || rc.voided) return null;
  const t = Date.now(); const prev = {}; const items = [];
  for (const it of rc.items || []) {
    const k = `${rc.subId}|${it.ym}`; const cur = rec(rc.subId, it.ym); if (!cur || !(it.amount > 0)) continue;
    prev[k] = { ...db.records[k] };
    const paid = Math.max(0, (cur.paid || 0) - it.amount);
    if (paid <= 0) { cur.paid = 0; cur.deleted = true; cur.cx = { by: actor(), at: t }; } else cur.paid = paid;
    if (it.cr) cur.cr = Math.max(0, (cur.cr || 0) - it.cr);
    if (it.dc) cur.dc = Math.max(0, (cur.dc || 0) - it.dc);
    cur.updatedAt = t; items.push({ ym: it.ym, amount: -it.amount });
  }
  rc.voided = true; rc.updatedAt = t;
  const c = add('receipts', { subId: rc.subId, kind: 'cancel', amount: -rc.amount, items, at: t, ref: rc.id, ...(rc.credit ? { credit: rc.credit } : {}), ...(rc.disc ? { disc: rc.disc } : {}) });
  prev.__receipt = c.id; prev.__void = rc.id;
  logAct(`إلغاء وصل استلام ${fmtMoney(rc.amount)} — ${ix().sub.get(rc.subId)?.name || ''}`, rc.subId, 'cancel', c.id);
  changed();
  return prev;
}

// الأنواع الجاهزة للأمبير + كل ما كُتب عند المشتركين (قائمة مفتوحة تتسع تلقائيًا)
export const AMP_TYPES = ['ذهبي', 'عادي', 'مقطوع'];
export function ampTypes() {
  const set = new Set(AMP_TYPES);
  for (const s of ix().sub.values()) if (s.ampType) set.add(s.ampType);
  return [...set];
}

export function removeEntity(kind, id) {
  const stamp2 = (k, pred) => db[k].forEach((x) => { if (!x.deleted && pred(x)) { x.deleted = true; x.updatedAt = Date.now(); } });
  const I = ix();
  if (kind === 'generators') {
    const phases = new Set((I.phasesByGen.get(id) || []).map((p) => p.id));
    const cabs = new Set([...phases].flatMap((p) => (I.cabsByPhase.get(p) || []).map((c) => c.id)));
    const conns = new Set([...cabs].flatMap((c) => (I.connsByCab.get(c) || []).map((x) => x.id)));
    stamp2('subscribers', (s) => conns.has(s.connectionId));
    stamp2('connections', (c) => cabs.has(c.cabinetId));
    stamp2('cabinets', (c) => phases.has(c.phaseId));
    stamp2('phases', (p) => p.generatorId === id);
  } else if (kind === 'cabinets') {
    const conns = new Set((I.connsByCab.get(id) || []).map((x) => x.id));
    stamp2('subscribers', (s) => conns.has(s.connectionId));
    stamp2('connections', (c) => c.cabinetId === id);
  } else if (kind === 'connections') {
    stamp2('subscribers', (s) => s.connectionId === id);
  }
  stamp2(kind, (x) => x.id === id);
  changed();
}
// نقل مشترك إلى كابينة/جوزة أخرى (أو خارج الكابينات). إن وُجدت جوزة بنفس الرقم في الكابينة الجديدة صار شريكًا عليها، وإلا تُنشأ جوزة جديدة.
export function moveSubscriber(subId, cabinetId, no) {
  const I = ix(); const sub = I.sub.get(subId); const cab = I.cab.get(cabinetId); if (!sub || !cab) return null;
  const oldConn = I.conn.get(sub.connectionId); const rest = subsOfConn(sub.connectionId).filter((x) => x.id !== subId);
  const target = no ? connsOf(cabinetId).find((c) => c.no === no) : null;
  if (target && target.id === sub.connectionId) return target;
  let conn = target;
  if (!conn && oldConn && oldConn.cabinetId === cabinetId && !rest.length) { upd('connections', oldConn.id, { no }); conn = oldConn; } // تغيير رقم الجوزة فقط
  else if (!conn) conn = add('connections', { cabinetId, no: no || nextNo(cab.phaseId), state: 'ok' });
  if (conn.id !== sub.connectionId) {
    upd('subscribers', subId, { connectionId: conn.id });
    if (oldConn && !rest.length) upd('connections', oldConn.id, { deleted: true }); // الجوزة القديمة صارت فارغة
  }
  logAct(`نقل مشترك: ${sub.name} إلى ${pathText(ix().sub.get(subId))} (جوزة ${conn.no})`, subId, 'sub');
  return conn;
}

export function removeSubscriber(id) {
  const s = ix().sub.get(id);
  if (!s) return;
  const siblings = subsOfConn(s.connectionId).filter((x) => x.id !== id);
  upd('subscribers', id, { deleted: true });
  if (!siblings.length) upd('connections', s.connectionId, { deleted: true });
  logAct(`حذف مشترك: ${s.name}`, id, 'sub');
}

/* ───────── النسخ الاحتياطي ───────── */
export const exportJSON = () => JSON.stringify({ ...db, sync: undefined, exportedAt: Date.now() }, null, 1);
export function importJSON(text) {
  const d = JSON.parse(text);
  if (!d || typeof d !== 'object' || !Array.isArray(d.generators) || !Array.isArray(d.subscribers)) throw new Error('ملف غير صالح');
  const keep = db.sync;
  db = migrate(d);
  db.sync = { cfg: keep.cfg, pushed: {}, lastPull: keep.lastPull };
  db.settingsAt = Date.now();
  db.settings.onboarded = true;
  logAct('استيراد نسخة احتياطية');
  changed();
}
/* ───────── استيراد نصي سريع ───────── */
// سطر مثل:  26 محمود الكعبي 6
export function parseQuick(text) {
  const rows = [];
  const bad = [];
  for (const line0 of String(text || '').split(/\r?\n/)) {
    const line = normDigits(line0).replace(/[|\t;,]+/g, ' ').trim();
    if (!line) continue;
    const m = line.match(/^(\d+)\s+(.+?)\s+(\d+(?:\.\d+)?)\s*(?:A|a|أمبير|امبير)?$/);
    if (m && m[2].replace(/[\d\s]/g, '').length >= 2) rows.push({ no: parseInt(m[1], 10), name: m[2].trim(), amps: parseFloat(m[3]) });
    else bad.push(line0.trim());
  }
  return { rows, bad };
}
export function importRows(cabinetId, rows, startYM) {
  const byNo = new Map(connsOf(cabinetId).map((c) => [c.no, c]));
  let n = 0;
  for (const r of rows) {
    const conn = byNo.get(r.no);
    const sub = addSubscriber({ name: r.name, amps: r.amps, cabinetId, connectionId: conn?.id, no: r.no, startYM });
    if (!conn) { const c = ix().conn.get(sub.connectionId); byNo.set(r.no, c); }
    n++;
  }
  logAct(`استيراد سريع: ${n} مشترك`);
  return n;
}

/* ───────── بيانات تجريبية ───────── */
export function seedDemo() {
  const now = ymNow();
  const { y, m } = { y: +now.slice(0, 4), m: +now.slice(5) };
  const ago = (k) => { const i = y * 12 + m - 1 - k; return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`; };
  db.settings.onboarded = true;
  for (let k = 0; k <= 6; k++) setPrice(ago(k), 7000);
  const g1 = addGenerator({ name: 'المولدة القديمة', price: 0 });
  const g2 = addGenerator({ name: 'المولدة الجديدة', price: 0 });
  const p = phasesOf(g1.id);
  const cabA = addCabinet({ phaseId: p[0].id, name: 'كابينة الشهاب (1)' });
  const cabB = addCabinet({ phaseId: p[0].id, name: 'كابينة الشهاب (2)' });
  const cabC = addCabinet({ phaseId: p[1].id, name: 'كابينة السوق' });
  addCabinet({ phaseId: phasesOf(g2.id)[0].id, name: 'كابينة المدرسة' });
  const people = [
    ['أحمد صالح العبيدي', 6], ['إبراهيم خالد طه', 4], ['محمد علي الحمداني', 4], ['محمود جاسم الزبيدي', 3], ['سعد كريم الجبوري', 5],
    ['يوسف حسن الدليمي', 2], ['علي حمزة الساعدي', 3], ['حيدر عباس الربيعي', 2], ['كاظم نعيم المالكي', 1], ['مصطفى رعد التميمي', 3],
    ['عمر فارس العزاوي', 4], ['حسين ماجد الخفاجي', 2],
  ];
  const mk = (cab, list, startNo) => list.map(([name, amps], i) => addSubscriber({ name, amps, cabinetId: cab.id, no: startNo + i, startYM: ago(5) }));
  const sa = mk(cabA, people.slice(0, 6), 26);
  const sb = mk(cabB, people.slice(6, 9), 40);
  const sc = mk(cabC, people.slice(9), 60);
  // شريك على نفس الجوزة
  addSubscriber({ name: 'رياض نوري السامرائي', amps: 2, cabinetId: cabA.id, connectionId: sa[3].connectionId, startYM: ago(3) });
  addSubscriber({ name: 'ليث أمجد الشمري', amps: 1, cabinetId: cabA.id, connectionId: sa[3].connectionId, startYM: ago(1) });
  // محاكاة تسديد
  const all = [...sa, ...sb, ...sc];
  all.forEach((s, i) => {
    const list = [];
    const lag = i % 5; // عدد الأشهر المتأخرة
    for (let k = 5; k >= lag; k--) list.push(ago(k));
    if (i % 7 === 0) list.pop();
    if (list.length) payMonths(s.id, list.filter((a) => ymIdx(a) >= ymIdx(s.startYM)));
  });
  addDebtEntry({ subId: sa[1].id, kind: 'debt', amount: 50000, note: 'سلفة صيانة' });
  addDebtEntry({ subId: sb[0].id, kind: 'debt', amount: 120000, note: 'رصيد قديم' });
  addDebtEntry({ subId: sb[0].id, kind: 'payment', amount: 20000, note: 'دفعة' });
  add('notes', { type: 'broken', text: 'واير مقطوع قرب العمود الثاني', connId: sa[2].connectionId, done: false });
  add('notes', { type: 'float', text: 'الجوزة طافية — يحتاج فحص', connId: sb[1].connectionId, done: false });
  add('notes', { type: 'visit', text: 'يريد إضافة شريك الأسبوع القادم', subId: sc[0].id, done: false });
  logAct('تحميل بيانات تجريبية');
  changed();
}

// نسخة احتياطية للطوارئ فقط (تُصدَّر ولا تُستعاد من التطبيق أبدًا): بيانات الحساب دون الدردشة والملفات الشخصية ودون أي مفاتيح جلسة
export function backupData() {
  const out = { app: 'hesabat-almolada', format: 1, exportedAt: new Date().toISOString(), by: actor(), data: {} };
  for (const k of ['generators', 'phases', 'cabinets', 'connections', 'subscribers', 'debts', 'notes', 'receipts', 'ledger', 'parties', 'prices', 'log']) out.data[k] = db[k];
  out.data.records = db.records;
  out.data.settings = { pricePerAmp: db.settings.pricePerAmp };
  return out;
}

export { parseNum };


/* ───────── خطّاف المزامنة ───────── */
export const syncState = () => db.sync;
const tsOf = (x) => x.updatedAt ?? x.at ?? 0;
export function dirtyItems(limit = 400) {
  const out = []; const P = db.sync.pushed;
  const consider = (kind, x) => {
    const key = `${kind}|${x.id}`; const ts = tsOf(x);
    if (!(key in P) || ts > P[key]) out.push({ kind, id: x.id, ts, data: x, key });
  };
  for (const k of SYNC_KINDS) {
    if (k === 'records') Object.values(db.records).forEach((x) => consider(k, x));
    else db[k].forEach((x) => consider(k, x));
    if (out.length >= limit) break;
  }
  if (db.settingsAt) {
    const x = { id: 'shared', pricePerAmp: db.settings.pricePerAmp, updatedAt: db.settingsAt };
    consider('settings', x);
  }
  return out.slice(0, limit);
}
export function markPushed(items) { items.forEach((i) => { db.sync.pushed[i.key] = i.ts; }); scheduleSave(); }
export function setSyncCfg(cfg) { db.sync.cfg = cfg; if (cfg && cfg.user && cfg.user.display) db.settings.user = cfg.user.display; if (!cfg) { db.sync.pushed = {}; db.sync.lastPull = ''; } changed(); }
// ───── جيل البيانات ─────
export const epochOf = () => db.sync.epoch || 0;
export function setEpoch(e) { db.sync.epoch = e; scheduleSave(); }
// «اكتمل أول سحب من السحابة بعد الدخول»: قبلها لا يُعرض شيء ولا يُرفع شيء
export const syncReady = () => !!db.sync.ready;
export function setSyncReady(v) { if (!!db.sync.ready === !!v) return; db.sync.ready = !!v; changed(); }
// مسح كل بيانات الحساب من هذا الجهاز (تبقى إعدادات الجهاز فقط: المظهر والصوت...). لا استرداد محلي أبدًا:
// ما يعود إلا بالسحب من السحابة، وبهذا لا تعود بيانات قديمة ولا تُرفع إلى الخادم.
export function wipeAll() {
  for (const k of SYNC_KINDS) { if (k === 'records') db.records = {}; else db[k] = []; }
  db.unread = 0; db.settingsAt = 0; db.settings.pricePerAmp = 0;
  db.sync = { cfg: db.sync.cfg, pushed: {}, lastPull: '', epoch: 0, ready: false, roster: null };
  changed();
}
// أعضاء الفريق من الخادم (المصدر الموثوق لمن يظهر في «المزيد» والدردشة)
export const roster = () => db.sync.roster || null;
export function setRoster(list) {
  const next = list ? list.map((u) => ({ id: u.id, display: u.display, role: u.role, active: u.active !== false })) : null;
  if (JSON.stringify(next) === JSON.stringify(db.sync.roster || null)) return false;
  db.sync.roster = next; changed('remote'); return true;
}
// عدد التغييرات التي لم تُرفع بعد (لإظهار حالة «بانتظار الرفع» دون اتصال)
export const pendingCount = () => (db && db.sync && db.sync.ready ? dirtyItems(100000).length : 0);

/* ───── الملفات الشخصية والدردشة ───── */
export const myId = () => db.settings.uid || '';
export const profiles = () => live('profiles');
// أيقونة ثابتة لمشرف جديد: الأقل استعمالًا بين أيقونات الفريق (تُحفظ في ملفه الشخصي فتتطابق على كل الأجهزة)
export function assignIcon(id, name, accounts = []) {
  const cur = db.profiles.find((p) => p.id === id);
  if (cur && Number.isInteger(cur.icon)) return cur.icon;
  const seen = new Map(); for (const a of [...accounts, ...db.profiles.filter((p) => !p.deleted)]) if (a.id !== id) seen.set(a.id, { ...(seen.get(a.id) || {}), ...a }); // الملف الشخصي (بأيقونته المحفوظة) يغلب بيانات القائمة
  const icon = leastUsedIcon([...seen.values()]);
  if (cur) { Object.assign(cur, { icon, deleted: false }); stamp(cur); changed(); } else add('profiles', { id, name, role: 'supervisor', avatar: '', icon });
  return icon;
}
export function upsertProfile({ id, name, role, avatar }) {
  const cur = db.profiles.find((p) => p.id === id);
  const patch = { name, role, deleted: false }; if (avatar !== undefined) patch.avatar = avatar;
  if (cur) {
    if (cur.name === name && cur.role === role && (avatar === undefined || cur.avatar === avatar) && !cur.deleted) return cur;
    Object.assign(cur, patch); stamp(cur); changed(); return cur;
  }
  const p = add('profiles', { id, avatar: avatar || '', ...patch });
  return p;
}
const readKey = 'gl.chatRead';
const readMap = () => { try { return JSON.parse(localStorage.getItem(readKey) || '{}'); } catch (e) { return {}; } };
export function chatWith(otherId) {
  const me = myId();
  return live('chat').filter((m) => (m.from === me && m.to === otherId) || (m.from === otherId && m.to === me)).sort((a, b) => a.at - b.at);
}
export const chatUnreadFrom = (otherId) => { const r = readMap()[otherId] || 0; return live('chat').filter((m) => m.from === otherId && m.to === myId() && m.at > r).length; };
export const chatUnread = () => { const me = myId(); const r = readMap(); return live('chat').filter((m) => m.to === me && m.at > (r[m.from] || 0)).length; };
export function chatMarkRead(otherId) { const r = readMap(); r[otherId] = Date.now() + 1; try { localStorage.setItem(readKey, JSON.stringify(r)); } catch (e) { /* لا شيء */ } }
export function sendChat(toId, body, req) {
  const rec = { from: myId(), fromName: actor(), to: toId, body: String(body).slice(0, 2000), at: Date.now() };
  if (req) rec.req = req; // رسالة «طلب» خاصة: { type: 'delsub', subId, subName, status: 'pending' | 'done' | 'rejected' }
  return add('chat', rec);
}
export const managerProfile = () => profiles().find((p) => p.role === 'manager');
export const chatMsg = (id) => live('chat').find((m) => m.id === id);
// طلبات حذف المشتركين (يرسلها المشرف للمدير عبر الدردشة)
export const pendingDelReq = (subId) => live('chat').find((m) => m.req && m.req.type === 'delsub' && m.req.subId === subId && m.req.status === 'pending');
export function setReq(id, patch) {
  const m = chatMsg(id); if (!m || !m.req) return null;
  return upd('chat', id, { req: { ...m.req, ...patch, at: Date.now(), by: actor() } });
}

export function setLastPull(c) { db.sync.lastPull = c; scheduleSave(); }
export const unread = () => db.unread || 0;
export function addUnread(k) { db.unread = (db.unread || 0) + k; scheduleSave(); listeners.forEach((f) => f('remote')); }
export function clearUnread() { if (db.unread) { db.unread = 0; scheduleSave(); } }
export function applyRemote(items, { notify = false } = {}) {
  let n = 0; const fresh = []; const chat = [];
  const me = actor(); const myId = db.settings.uid || '';
  for (const { kind, data } of items) {
    if (!data || !data.id) continue;
    const ts = tsOf(data);
    db.sync.pushed[`${kind}|${data.id}`] = ts;
    if (kind === 'settings') {
      if (ts > (db.settingsAt || 0)) { db.settings.pricePerAmp = data.pricePerAmp; db.settingsAt = ts; n++; }
    } else if (kind === 'records') {
      const cur = db.records[data.id];
      if (!cur || ts > tsOf(cur)) { db.records[data.id] = data; n++; }
    } else if (SYNC_KINDS.includes(kind)) {
      const arr = db[kind]; const i = arr.findIndex((x) => x.id === data.id);
      if (i < 0) { arr.push(data); n++; if (notify && kind === 'log' && data.by && data.by !== me) fresh.push(data); if (notify && kind === 'chat' && myId && data.to === myId && data.from !== myId) chat.push(data); } else if (ts > tsOf(arr[i])) { arr[i] = data; n++; }
    }
  }
  if (n) {
    db.log.sort((a, b) => b.at - a.at);
    if (db.log.length > 400) db.log.length = 400;
    changed('remote');
  } else scheduleSave();
  return { n, fresh, chat };
}
