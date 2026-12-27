// The small feed the iPhone widget reads (Scriptable). Saved at w/{secret} where the secret is a long random code
// only Punit's phone knows. Holds just what a widget shows: the next few jobs, this week, money waiting to be paid.
import { boothRange, isAttJob } from './logic.mjs';

const S = (v, n) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, n);
const N = v => { const x = Number(String(v == null ? '' : v).replace(/[^0-9.-]/g, '')); return isFinite(x) ? x : 0; };
const r2 = n => Math.round((n + Number.EPSILON) * 100) / 100;
const amountOf = r => r.fixedAmount != null ? r2(N(r.fixedAmount)) : r2(N(r.qty) * N(r.rate));
export function invTotal(inv) { const calc = r2((inv.rows || []).reduce((s, r) => s + amountOf(r), 0)); const sub = inv.totalOverride != null ? r2(N(inv.totalOverride)) : calc; return r2(sub + (inv.gst ? r2(sub * 0.1) : 0)); }
const addDays = (iso, n) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const dow = iso => new Date(iso + 'T12:00:00Z').getUTCDay();
const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const hm = m => { m = ((m % 1440) + 1440) % 1440; const h = Math.floor(m / 60), mm = m % 60; return (h % 12 || 12) + (mm ? ':' + String(mm).padStart(2, '0') : '') + (h < 12 ? 'am' : 'pm'); };
const attHours = j => { if (!isAttJob(j)) return 0; const m = (String(j.staffNote || '') + ' ' + j.event + ' ' + j.notes).match(/(\d+(?:\.\d+)?)\s*(?:h\b|hr|hrs|hou|hour)/i); const br = boothRange(j.booth); return m ? Number(m[1]) : br ? Math.round((br.end - br.start) / 15) / 4 : 1; };
const shortName = c => S(c, 60).split(/\s*[&+,/]\s*|\s+and\s+/i)[0].split(' ').slice(0, 2).join(' ');

export function buildWidget({ jobs, invoices, now }) {
  const today = now.iso, mins = now.mins;
  const up = jobs.filter(j => { if (j.date > today) return true; if (j.date < today) return false; const br = boothRange(j.booth); return !br || br.end > mins; })
    .sort((a, b) => a.date === b.date ? ((boothRange(a.booth) || { start: 0 }).start - (boothRange(b.booth) || { start: 0 }).start) : a.date < b.date ? -1 : 1);
  const list = up.slice(0, 6).map(j => { const br = boothRange(j.booth); const set = boothRange(String(j.setup || '') + ' - 11:59 PM');
    return { d: j.date, w: WD[dow(j.date)], s: br ? br.start : null, e: br ? br.end : null, t: br ? hm(br.start) + '–' + hm(br.end) : S(j.booth, 20), c: shortName(j.client) || 'Client', sub: S(j.suburb, 30), st: S(j.style, 12).toUpperCase(), a: attHours(j), bd: S(j.backdrop, 24), set: set ? hm(set.start) : '' }; });
  // this week: Monday to Sunday
  const mon = addDays(today, -((dow(today) + 6) % 7)), sun = addDays(mon, 6);
  const wk = jobs.filter(j => j.date >= mon && j.date <= sun);
  const done = wk.filter(j => j.date < today || (j.date === today && (boothRange(j.booth) || { end: 0 }).end <= mins)).length;
  // invoices: unpaid ones, and when the next one is due (Thursday, for the week before)
  const unpaid = invoices.filter(i => !i.paid); const unpaidSum = r2(unpaid.reduce((s, i) => s + invTotal(i), 0));
  let thu = addDays(today, (4 - dow(today) + 7) % 7); const lastWeekStart = addDays(mon, -7);
  const haveLastWeek = invoices.some(i => String(i.weekStart || '') === lastWeekStart);
  const month = today.slice(0, 7); const monthPay = r2(invoices.filter(i => String(i.weekStart || i.date || '').slice(0, 7) === month).reduce((s, i) => s + invTotal(i), 0));
  return { v: 1, today, jobs: list, week: { n: wk.length, done, left: wk.length - done, att: wk.filter(j => isAttJob(j)).length, glam: wk.filter(j => /glam/i.test(j.style)).length },
    inv: { unpaidN: unpaid.length, unpaid: unpaidSum, next: thu, lastWeekDone: haveLastWeek, lastNo: invoices.reduce((m, i) => Math.max(m, N(i.no)), 0) }, month: { pay: monthPay } };
}
