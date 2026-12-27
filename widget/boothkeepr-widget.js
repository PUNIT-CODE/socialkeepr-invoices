// Boothkeepr widget for Scriptable (iPhone Home Screen and Lock Screen).
// Made by Boothkeepr for your account: the code below is your widget's private key, so don't share this script.
// Sizes: small (next job), medium (next job + your week), large (next jobs list + money),
// Lock Screen: rectangular (next job), inline (one line above the clock), circular (jobs left this week).
const FEED = '%%FEED%%';
const APP = '%%APP%%';

const C = {
  bg: Color.dynamic(new Color('#ffffff'), new Color('#1c1c1e')),
  ink: Color.dynamic(new Color('#1d1b20'), new Color('#f5f3f7')),
  muted: Color.dynamic(new Color('#6b6672'), new Color('#a29ca9')),
  accent: new Color('#b0157a'), glam: new Color('#c2187f'), printsy: new Color('#2563c9'), att: new Color('#7c3aed'), ok: new Color('#16a34a'), warn: new Color('#d97706'),
  soft: Color.dynamic(new Color('#f4eff6'), new Color('#2c2c2e'))
};
let fam = config.widgetFamily;
if (!fam) { // opened inside Scriptable: pick a size to preview
  const a = new Alert(); a.title = 'Boothkeepr widget'; a.message = 'Preview which size?'; ['Small', 'Medium', 'Large'].forEach(x => a.addAction(x)); a.addCancelAction('Cancel');
  const i = await a.presentSheet(); fam = ['small', 'medium', 'large'][i < 0 ? 1 : i]; }
const lock = /^accessory/.test(fam);

// ---- data: the feed, or the last copy saved on this phone when offline ----
const fm = FileManager.local(); const cachePath = fm.joinPath(fm.documentsDirectory(), 'boothkeepr-widget.json');
function decode(v) {
  if (!v || typeof v !== 'object') return v;
  if ('stringValue' in v) return v.stringValue; if ('integerValue' in v) return Number(v.integerValue); if ('doubleValue' in v) return v.doubleValue;
  if ('booleanValue' in v) return v.booleanValue; if ('nullValue' in v) return null; if ('timestampValue' in v) return v.timestampValue;
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(decode);
  if ('mapValue' in v) { const o = {}; const f = v.mapValue.fields || {}; for (const k in f) o[k] = decode(f[k]); return o; }
  return null;
}
async function load() {
  try { const r = new Request(FEED); r.timeoutInterval = 12; const j = await r.loadJSON();
    if (j && j.fields) { const d = decode({ mapValue: { fields: j.fields } }); fm.writeString(cachePath, JSON.stringify(d)); return { d, live: true }; }
    if (r.response && r.response.statusCode === 403) return { gone: true };
  } catch (e) {}
  try { if (fm.fileExists(cachePath)) return { d: JSON.parse(fm.readString(cachePath)), live: false }; } catch (e) {}
  return {};
}

// ---- helpers ----
const pad = n => String(n).padStart(2, '0');
const todayISO = () => { const d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
const dateOf = (iso, mins) => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d, 0, mins || 0); };
const money = n => '$' + Math.round(Number(n) || 0).toLocaleString('en-AU');
function dayWord(j) { const t = todayISO(); if (j.d === t) return 'Today'; const tm = new Date(); tm.setDate(tm.getDate() + 1); if (j.d === tm.getFullYear() + '-' + pad(tm.getMonth() + 1) + '-' + pad(tm.getDate())) return 'Tomorrow'; const [, m, d] = j.d.split('-').map(Number); return j.w + ' ' + d + ' ' + ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m - 1]; }
const styleColor = st => /GLAM/.test(st) ? C.glam : /PRINT/.test(st) ? C.printsy : C.accent;
function text(stack, s, size, color, weight) { const t = stack.addText(String(s)); t.font = weight === 'bold' ? Font.boldSystemFont(size) : weight === 'semibold' ? Font.semiboldSystemFont(size) : weight === 'rounded' ? Font.boldRoundedSystemFont(size) : Font.systemFont(size); t.textColor = color || C.ink; t.lineLimit = 1; t.minimumScaleFactor = 0.7; return t; }
function chip(stack, label, color) { const c = stack.addStack(); c.backgroundColor = color; c.cornerRadius = 5; c.setPadding(1, 5, 1, 5); const t = c.addText(label); t.font = Font.boldSystemFont(9); t.textColor = Color.white(); t.lineLimit = 1; stack.addSpacer(4); return c; }
function chips(stack, j) { const row = stack.addStack(); row.centerAlignContent(); if (j.st) chip(row, j.st, styleColor(j.st)); if (j.a) chip(row, 'ATT ' + j.a + 'h', C.att); row.addSpacer(); return row; }
// "in 2 hr 10 min" that counts down by itself, or "on now"
function countdown(stack, j, size) {
  const start = dateOf(j.d, j.s), end = dateOf(j.d, j.e); const now = new Date();
  if (j.s != null && now >= start && now < end) { text(stack, 'On now · till ' + j.t.split('–')[1], size, C.ok, 'semibold'); return; }
  if (j.s != null && start - now < 36 * 3600e3 && start > now) { const row = stack.addStack(); text(row, 'Starts in', size, C.accent, 'semibold'); row.addSpacer(4); const d = row.addDate(start); d.applyRelativeStyle(); d.font = Font.semiboldSystemFont(size); d.textColor = C.accent; d.lineLimit = 1; return; }
  text(stack, dayWord(j), size, C.accent, 'semibold');
}
function header(w, d, live) {
  const h = w.addStack(); h.centerAlignContent(); text(h, 'BOOTHKEEPR', 10, C.accent, 'bold'); h.addSpacer();
  if (d && d.at) { const mins = Math.round((Date.now() - d.at) / 60000); if (!live || mins > 120) text(h, (live ? '' : 'offline · ') + (mins < 60 ? mins + 'm' : Math.round(mins / 60) + 'h') + ' ago', 9, C.muted); }
}
function nextJob(w, j, big) {
  if (!j) { text(w, 'No jobs coming up', big ? 17 : 14, C.ink, 'bold'); text(w, 'Enjoy the break', 12, C.muted); return; }
  countdown(w, j, big ? 13 : 12); w.addSpacer(2);
  const name = text(w, j.c, big ? 20 : 17, C.ink, 'bold'); name.minimumScaleFactor = 0.6;
  text(w, (j.d === todayISO() || dayWord(j) === 'Tomorrow' ? dayWord(j) + ' ' : '') + j.t, 12, C.ink, 'semibold');
  if (j.sub) text(w, j.sub + (j.set ? ' · set up ' + j.set : ''), 11, C.muted);
  w.addSpacer(4); chips(w, j);
}
function stat(stack, label, value, sub, color) { const s = stack.addStack(); s.layoutVertically(); text(s, label.toUpperCase(), 8, C.muted, 'bold'); text(s, value, 15, color || C.ink, 'rounded'); if (sub) text(s, sub, 9, C.muted); return s; }
function invLine(d) { const i = d.inv || {}; const due = i.next ? dateOf(i.next) : null; const t = todayISO();
  if (i.next === t && !i.lastWeekDone) return ['Invoice day', 'Send last week’s invoice', C.warn];
  if (i.unpaidN) return ['Waiting to be paid', money(i.unpaid), C.ink, i.unpaidN + ' invoice' + (i.unpaidN > 1 ? 's' : '')];
  return ['Next invoice', due ? ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][due.getDay()] + ' ' + due.getDate() : '–', C.ok]; }

// ---- build ----
const { d, live, gone } = await load();
const w = new ListWidget(); w.url = APP + '?go=runsheet';
if (!lock) { w.backgroundColor = C.bg; w.setPadding(14, 14, 14, 14); }
const jobs = (d && d.jobs || []).filter(j => j.d > todayISO() || (j.d === todayISO() && (j.e == null || dateOf(j.d, j.e) > new Date())));
const j0 = jobs[0]; const wk = d && d.week || {};
if (!d || gone) {
  if (lock) text(w, gone ? 'Boothkeepr: widget off' : 'Boothkeepr: no data yet', 12, C.ink);
  else { header(w, null, true); w.addSpacer(); text(w, gone ? 'Widget turned off' : 'Waiting for data', 15, C.ink, 'bold'); text(w, gone ? 'Turn it on again in Boothkeepr › Account, then copy the new script.' : 'Open Boothkeepr once, then check back in 10 minutes.', 11, C.muted).lineLimit = 3; w.addSpacer(); }
} else if (fam === 'accessoryInline') {
  text(w, j0 ? (dayWord(j0) === 'Today' ? '' : dayWord(j0) + ' ') + j0.t.split('–')[0] + ' · ' + j0.c + (j0.sub ? ' · ' + j0.sub : '') : 'No jobs coming up', 12, C.ink);
} else if (fam === 'accessoryCircular') {
  w.addAccessoryWidgetBackground = true; const s = w.addStack(); s.layoutVertically(); s.centerAlignContent();
  const a = s.addStack(); a.addSpacer(); text(a, String(wk.left || 0), 22, Color.white(), 'rounded'); a.addSpacer();
  const b = s.addStack(); b.addSpacer(); text(b, (wk.left === 1 ? 'job' : 'jobs') + ' left', 8, Color.white(), 'semibold'); b.addSpacer();
} else if (fam === 'accessoryRectangular') {
  if (!j0) { text(w, 'No jobs coming up', 13, Color.white(), 'bold'); text(w, wk.n ? wk.done + ' of ' + wk.n + ' done this week' : 'Nothing this week', 11, Color.white()); }
  else { countdown(w, j0, 12); text(w, j0.c + (j0.sub ? ' · ' + j0.sub : ''), 13, Color.white(), 'bold'); text(w, j0.t + ' · ' + (j0.st || '') + (j0.a ? ' · ATTENDANT' : ''), 11, Color.white()); }
} else if (fam === 'small') {
  header(w, d, live); w.addSpacer(6); nextJob(w, j0, false); w.addSpacer();
} else if (fam === 'medium') {
  header(w, d, live); w.addSpacer(6);
  const row = w.addStack(); row.topAlignContent();
  const left = row.addStack(); left.layoutVertically(); nextJob(left, j0, false); left.addSpacer();
  row.addSpacer(10);
  const right = row.addStack(); right.layoutVertically(); right.backgroundColor = C.soft; right.cornerRadius = 12; right.setPadding(8, 10, 8, 10); right.size = new Size(118, 0);
  stat(right, 'This week', (wk.n || 0) + ' job' + (wk.n === 1 ? '' : 's'), (wk.done || 0) + ' done · ' + (wk.left || 0) + ' left'); right.addSpacer(6);
  const [il, iv, ic, isub] = invLine(d); stat(right, il, iv, isub || '', ic); right.addSpacer();
  w.addSpacer();
} else { // large and extra large
  header(w, d, live); w.addSpacer(6);
  const hero = w.addStack(); hero.layoutVertically(); hero.backgroundColor = C.soft; hero.cornerRadius = 14; hero.setPadding(10, 12, 10, 12); nextJob(hero, j0, true);
  const hr = hero.addStack(); hr.addSpacer();
  w.addSpacer(10); text(w, 'COMING UP', 9, C.muted, 'bold'); w.addSpacer(4);
  const rest = jobs.slice(1, 5);
  if (!rest.length) text(w, 'Nothing else booked yet', 12, C.muted);
  rest.forEach(j => { const r = w.addStack(); r.centerAlignContent();
    const bar = r.addStack(); bar.backgroundColor = j.a ? C.att : styleColor(j.st); bar.size = new Size(4, 30); bar.cornerRadius = 2; r.addSpacer(8);
    const col = r.addStack(); col.layoutVertically(); text(col, j.c, 13, C.ink, 'semibold'); text(col, dayWord(j) + ' · ' + j.t + (j.sub ? ' · ' + j.sub : ''), 10, C.muted);
    r.addSpacer(6); const tags = r.addStack(); if (j.st) chip(tags, j.st.slice(0, 7), styleColor(j.st)); if (j.a) chip(tags, 'ATT', C.att); r.addSpacer(); w.addSpacer(5); });
  w.addSpacer();
  const foot = w.addStack(); foot.backgroundColor = C.soft; foot.cornerRadius = 12; foot.setPadding(8, 10, 8, 10);
  stat(foot, 'This week', (wk.done || 0) + '/' + (wk.n || 0) + ' done', (wk.glam ? wk.glam + ' GLAM · ' : '') + (wk.att ? wk.att + ' attendant' : '')); foot.addSpacer();
  const [il, iv, ic, isub] = invLine(d); stat(foot, il, iv, isub || '', ic); foot.addSpacer();
  stat(foot, 'This month', money(d.month && d.month.pay), 'invoiced');
}
// refresh again soon (iOS decides the exact time; usually every 15–30 minutes)
w.refreshAfterDate = new Date(Date.now() + 15 * 60000);
if (config.runsInWidget || config.runsInAccessoryWidget) Script.setWidget(w);
else if (fam === 'small') await w.presentSmall(); else if (fam === 'large') await w.presentLarge(); else await w.presentMedium();
Script.complete();
