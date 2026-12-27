// Boothkeepr notification sender. Runs on GitHub Actions every 10 minutes.
// Needs two repository secrets: FIREBASE_SERVICE_ACCOUNT (JSON) and VAPID_PRIVATE_KEY.
// It never prints personal details (client names, phone numbers) to the log.
import admin from 'firebase-admin';
import webpush from 'web-push';
import fs from 'node:fs';
import { melbNow, due, csvRows, jobsFromGrid, tabNames, addDays, invoiceWeekStart, mergePrefs } from './logic.mjs';
import { syncCalendar } from './calendar.mjs';
import { syncICloud } from './icloud.mjs';
import { sheetExtras } from './sheetnotes.mjs';
import { collectBiz } from './bizstats.mjs';
import { buildWidget } from './widget.mjs';
import crypto from 'node:crypto';

const VAPID_PUBLIC = 'BL4N88QauaPsao5-d21dYEzxsA1ZJ_Tk-8j8R6XrFJeEqLfQb2qHCJWft4BPxa4Mk9KI7GF6rOyYQY7HG8IreJE';
const sa = process.env.FIREBASE_SERVICE_ACCOUNT, vpriv = process.env.VAPID_PRIVATE_KEY;
if (!sa || !vpriv) { console.log('Secrets not set yet (FIREBASE_SERVICE_ACCOUNT, VAPID_PRIVATE_KEY). Nothing sent.'); process.exit(0); }
const SA = JSON.parse(sa);
admin.initializeApp({ credential: admin.credential.cert(SA) });
webpush.setVapidDetails('https://punit-code.github.io/socialkeepr-invoices/', VAPID_PUBLIC, vpriv);
const db = admin.firestore();
const now = melbNow(process.env.FAKE_NOW ? new Date(process.env.FAKE_NOW) : new Date());

const money = n => '$' + (Math.round((Number(n) || 0) * 100) / 100).toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const sheetCache = new Map(); const extrasCache = new Map(); const bizCache = new Map();
async function sheetJobs(link) {
  const m = String(link || '').match(/\/d\/(?:e\/)?([a-zA-Z0-9_-]{20,})/); if (!m) return null; const id = m[1];
  if (sheetCache.has(id)) return sheetCache.get(id);
  const months = []; const d0 = new Date(now.iso + 'T00:00:00Z');
  for (const k of [-1, 0, 1, 2, 3]) { const d = new Date(Date.UTC(d0.getUTCFullYear(), d0.getUTCMonth() + k, 1)); months.push([d.getUTCFullYear(), d.getUTCMonth()]); }
  let all = [], spill = []; const loaded = [];
  for (const [y, mo] of months) {
    const key = y + '-' + String(mo + 1).padStart(2, '0');
    for (const tab of tabNames(y, mo)) {
      try {
        const res = await fetch('https://docs.google.com/spreadsheets/d/' + id + '/gviz/tq?tqx=out:csv&sheet=' + encodeURIComponent(tab));
        if (!res.ok) break; const jobs = jobsFromGrid(csvRows(await res.text())); const inMonth = jobs.filter(j => j.date.slice(0, 7) === key);
        if (inMonth.length && inMonth.length >= jobs.length / 2) { loaded.push(key); all = all.concat(inMonth); spill = spill.concat(jobs.filter(j => j.date.slice(0, 7) !== key)); break; }
      } catch (e) { break; }
    }
  }
  // jobs a tab lists for the neighbouring month (e.g. 1 Dec at the bottom of NOV26), unless that month's own tab has them
  const sk = j => j.date + '|' + String(j.client || '').toLowerCase().replace(/[^a-z]/g, '');
  const have = new Set(all.map(sk)); for (const j of spill) if (!have.has(sk(j))) { have.add(sk(j)); all.push(j); }
  // which months were really read this time: a job is only taken off the calendar (or reported removed) when its month loaded fine,
  // so a hiccup reading one tab never wipes that month's jobs
  Object.defineProperty(all, 'months', { value: loaded, enumerable: false });
  if (!loaded.length) { sheetCache.set(id, null); return null; }
  sheetCache.set(id, all); return all;
}

let sentCount = 0, people = 0, calCount = 0; const robotDue = [];
const users = await db.collection('users').get();
for (const u of users.docs) {
  const uid = u.id; const ref = db.collection('users').doc(uid);
  try {
    const [settingsSnap, invSnap, pushSnap, stateSnap] = await Promise.all([ref.collection('private').doc('settings').get(), ref.collection('invoices').select('weekStart').get(), ref.collection('push').get(), ref.collection('server').doc('state').get()]);
    const settings = settingsSnap.exists ? settingsSnap.data() : {};
    const jobs = await sheetJobs(settings.sheetLink); if (!jobs) continue; people++;
    // cell notes and links on the run sheet, for the app (once per sheet each run; saved only when they change)
    try {
      let ex = extrasCache.get(settings.sheetLink);
      if (!ex) { const d0 = new Date(now.iso + 'T00:00:00Z'); const months = [-1, 0, 1].map(k => { const d = new Date(Date.UTC(d0.getUTCFullYear(), d0.getUTCMonth() + k, 1)); return [d.getUTCFullYear(), d.getUTCMonth()]; });
        try { ex = await sheetExtras({ sa: SA, link: settings.sheetLink, months }); } catch (e) { ex = { error: e.code || 'failed', jobs: {} }; } extrasCache.set(settings.sheetLink, ex); }
      const h = crypto.createHash('sha1').update(JSON.stringify(ex)).digest('hex').slice(0, 16);
      const xr = ref.collection('private').doc('sheetx'); const cur = await xr.get();
      if (!cur.exists || cur.data().h !== h) await xr.set({ h, at: Date.now(), error: ex.error || '', jobs: ex.jobs || {} });
      if (ex.error) console.log('sheet notes:', ex.error); else { const v = Object.values(ex.jobs || {}); console.log('sheet notes: ' + v.length + ' job(s) with ' + v.reduce((n, x) => n + x.notes.length, 0) + ' note(s) and ' + v.reduce((n, x) => n + x.links.length, 0) + ' link(s)'); }
    } catch (e) { console.log('sheet notes: could not save'); }
    // iPhone widget feed: w/{secret}, rewritten when what it shows changes (and at least every 3 hours)
    try {
      const tok = /^[A-Za-z0-9_-]{32,64}$/.test(String(settings.widget || '')) ? settings.widget : '';
      const wr = ref.collection('private').doc('widget'); const ws = await wr.get(); const wd = ws.exists ? ws.data() : {}; const old = wd.tok || '';
      if (old && old !== tok) { await db.collection('w').doc(old).delete().catch(() => {}); await wr.set({ tok: '', h: '', at: Date.now() }); }
      if (tok) {
        const invs = (await ref.collection('invoices').get()).docs.map(d => d.data()); const W = buildWidget({ jobs, invoices: invs, now });
        const h = crypto.createHash('sha1').update(JSON.stringify(W)).digest('hex').slice(0, 16);
        if (old !== tok || wd.h !== h || Date.now() - (wd.at || 0) > 3 * 3600e3) { await db.collection('w').doc(tok).set(Object.assign({ at: Date.now() }, W)); await wr.set({ tok, h, at: Date.now() }); console.log('widget: updated (' + W.jobs.length + ' upcoming job(s))'); }
      }
    } catch (e) { console.log('widget: could not update (' + String(e.code || e.message || 'error').slice(0, 60) + ')'); }
    // business dashboard numbers: the whole run sheet history, every 6 hours (or sooner when asked from the app)
    try {
      const br = ref.collection('private').doc('bizstats'); const bs = await br.get(); const prev = bs.exists ? bs.data() : {};
      const ask = Number(settings.bizAsk) || 0;
      if (!prev.at || Date.now() - prev.at > 6 * 3600e3 || ask > prev.at || (prev.unmapped !== 0 && Date.now() - prev.at > 20 * 60e3)) {
        let r = bizCache.get(settings.sheetLink);
        if (!r) { r = await collectBiz({ link: settings.sheetLink, now, geo: Object.assign({}, prev.geo || {}) }); bizCache.set(settings.sheetLink, r); }
        if (r) { const unmapped = [...new Set(r.jobs.map(j => j.sub).filter(Boolean))].filter(x => !(x.toLowerCase() in r.geo)).length;
          await br.set({ at: Date.now(), json: JSON.stringify(r.jobs), loaded: r.loaded, failed: r.failed, geo: r.geo, unmapped }); console.log('business stats: ' + r.jobs.length + ' jobs over ' + r.loaded.length + ' months' + (r.failed.length ? ', ' + r.failed.length + ' month(s) not read' : '') + ', ' + r.looked + ' new place(s) mapped, ' + unmapped + ' still to map'); }
      }
    } catch (e) { console.log('business stats: could not update (' + (e.code || e.message || 'error').toString().slice(0, 60) + ')'); }
    const plans = {};
    for (const d of [now.iso, addDays(now.iso, -1)]) { const p = await ref.collection('private').doc('plan-' + d).get(); if (p.exists) { try { plans[d] = JSON.parse(p.data().json || 'null'); } catch (e) {} } }
    const st = stateSnap.exists ? stateSnap.data() : {};
    const out = due({ now, jobs, prefs: settings.notify, invoices: invSnap.docs.map(d => d.data()), plans, route: settings.route, state: { sent: st.sent || {}, jobs: st.jobs ? JSON.parse(st.jobs) : null } });
    // invoice autopilot: on the invoice day (or when asked from the app) the robot makes the invoice instead of a reminder
    const ap = settings.autopilot && settings.autopilot.on === true ? settings.autopilot : null;
    if (ap) {
      out.notes = out.notes.filter(n => n.kind !== 'invoice');
      const rs = await ref.collection('server').doc('robot').get(); const rb = rs.exists ? rs.data() : {};
      const pr = mergePrefs(settings.notify); const ws = invoiceWeekStart(now.iso);
      const invDay = addDays(ws, 7 + ((pr.invoice.day + 6) % 7));
      const timeCome = now.iso > invDay || (now.iso === invDay && now.mins >= pr.invoice.at);
      const made = invSnap.docs.some(d => d.data().weekStart === ws);
      if ((timeCome && rb.ws !== ws && !made) || (typeof ap.runAt === 'number' && ap.runAt > (rb.runAt || 0))) robotDue.push(uid);
      // once the Shortcut (or the app) has sent it, say so
      if (rb.ws && rb.out && !rb.sentTold) { const o = await db.collection('outbox').doc(rb.out).get(); const od = o.exists ? o.data() : null;
        if (od && od.sentAt && od.ws === rb.ws) { out.notes.push({ key: 'apsent-' + rb.ws, kind: 'autopilot', view: 'autopilot', title: 'Invoice ' + od.no + ' sent', body: 'Your boss has invoice ' + od.no + ' (' + money(od.total) + ')' + (od.sentVia === 'app' ? '.' : ' on WhatsApp.') }); await rs.ref.set({ sentTold: true }, { merge: true }); } }
    }
    // "Send me a test reminder" from the Notifications page (requested in the last 2 hours, not yet sent)
    const testAt = settings.notify && typeof settings.notify.testAt === 'number' ? settings.notify.testAt : 0;
    let testDone = st.testDone || 0;
    if (testAt > testDone && Date.now() - testAt < 2 * 3600e3) {
      const tmr = addDays(now.iso, 1); const nTmr = jobs.filter(j => j.date === tmr).length; const nToday = jobs.filter(j => j.date === now.iso).length;
      out.notes.unshift({ key: 'test-' + testAt, kind: 'test', view: 'notify', title: 'Boothkeepr test reminder',
        body: 'Reminders reach this device. Run sheet: ' + nToday + ' job' + (nToday === 1 ? '' : 's') + ' today, ' + nTmr + ' tomorrow.' });
      testDone = testAt;
    }
    for (const n of out.notes) {
      const doc = { title: n.title, body: n.body, kind: n.kind, view: n.view || '', at: Date.now(), read: false };
      await ref.collection('notifications').doc(n.key.replace(/[^A-Za-z0-9_.-]/g, '_').slice(0, 140)).set(doc);
      for (const sub of pushSnap.docs) {
        try { await webpush.sendNotification({ endpoint: sub.data().endpoint, keys: sub.data().keys }, JSON.stringify({ title: n.title, body: n.body, view: n.view || '', tag: n.kind, kind: n.kind }), { TTL: n.kind === 'event' ? 1800 : 6 * 3600, urgency: n.kind === 'event' || n.kind === 'test' ? 'high' : 'normal' }); sentCount++; }
        catch (e) { if (e.statusCode === 404 || e.statusCode === 410) await sub.ref.delete(); else console.log('push failed', e.statusCode || e.message); }
      }
    }
    await ref.collection('server').doc('state').set({ sent: out.state.sent, jobs: JSON.stringify(out.state.jobs || {}), testDone, at: Date.now() });
    // jobs in the person's Google Calendar (when they turned it on in the app)
    const cal = settings.calendar;
    if (cal && typeof cal === 'object') {
      const calRef = ref.collection('private').doc('calendar'); const cs = await calRef.get(); const cd = cs.exists ? cs.data() : null;
      const force = typeof cal.syncAt === 'number' && cal.syncAt > ((cd && cd.at) || 0);
      const credRef = ref.collection('private').doc('icloud'); const cr = await credRef.get();
      if (cal.kind === 'icloud' || (cd && cd.kind === 'icloud') || cr.exists) {
        // Apple Calendar (iCloud); if a Google calendar was made before, take it away first
        if (cd && cd.id && cd.kind !== 'icloud') await syncCalendar({ sa: SA, cfg: { on: false }, doc: cd, jobs, today: now.iso });
        const r = await syncICloud({ cfg: cal, creds: cr.exists ? cr.data() : null, doc: cd, jobs, today: now.iso, force });
        if (r) { await calRef.set(r.result); calCount++; if (r.wipe && cr.exists) await credRef.delete(); if (r.result.error) console.log('calendar:', r.result.error); }
      } else if (cal.on || (cd && cd.id)) { const r = await syncCalendar({ sa: SA, cfg: cal, doc: cd, jobs, today: now.iso, force });
        if (r) { await calRef.set(Object.assign({ kind: 'google' }, r)); calCount++; if (r.error) console.log('calendar:', r.error); } }
    }
    // tidy: keep in-app notifications for 30 days
    const old = await ref.collection('notifications').where('at', '<', Date.now() - 30 * 864e5).limit(50).get(); for (const d of old.docs) await d.ref.delete();
  } catch (e) { console.log('person skipped:', e.message); }
}
if (robotDue.length) { fs.writeFileSync('robot-due.json', JSON.stringify(robotDue)); if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, 'robot=true\n'); console.log(robotDue.length + ' invoice(s) for the autopilot to make.'); }
console.log(`Checked ${people} account(s) at ${now.iso} ${Math.floor(now.mins / 60)}:${String(now.mins % 60).padStart(2, '0')} Melbourne; ${sentCount} push message(s) sent; ${calCount} calendar(s) updated.`);
process.exit(0);
