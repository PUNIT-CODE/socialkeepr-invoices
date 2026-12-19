// Business stats for the app's Business dashboard.
// Reads every month tab of the run sheet (about 2.5 years back and a year ahead), keeps a small record of each job
// (no client names, phone numbers or addresses: only date, hours, booth type, suburb, event type, attendant hours, backdrop)
// and places each suburb on the map once (OpenStreetMap, cached). Saved to users/{uid}/private/bizstats.
import { csvRows, jobsFromGrid, tabNames, boothRange, isAttJob } from './logic.mjs';

const S = (v, n) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, n);

// read one month tab; null = no tab for that month (or Google did not answer)
async function readMonth(id, y, mo, fmt) {
  const key = y + '-' + String(mo + 1).padStart(2, '0'); const names = tabNames(y, mo);
  for (const [i, tab] of names.entries()) { if (fmt != null && i !== fmt) continue;
    let res; try { res = await fetch('https://docs.google.com/spreadsheets/d/' + id + '/gviz/tq?tqx=out:csv&sheet=' + encodeURIComponent(tab)); } catch (e) { return { failed: true }; }
    if (!res.ok) return { failed: true };
    const jobs = jobsFromGrid(csvRows(await res.text())); const inMonth = jobs.filter(j => j.date.slice(0, 7) === key);
    if (inMonth.length && inMonth.length >= jobs.length / 2) return { key, jobs: inMonth, fmt: i };
  }
  return null;
}

function hoursOf(j) { const br = boothRange(j.booth); return br ? Math.round((br.end - br.start) / 15) / 4 : 0; }
function startOf(j) { const br = boothRange(j.booth); return br ? Math.round(br.start) : null; }
function attHours(j) {
  if (!isAttJob(j)) return 0;
  const n = String(j.staffNote || '') + ' ' + [j.event, j.notes].join(' ');
  const m = n.match(/(\d+(?:\.\d+)?)\s*(?:h\b|hr|hrs|hou|hour)/i) || (/^\s*\d+(?:\.\d+)?\s*$/.test(String(j.staffNote || '')) && String(j.staffNote).match(/(\d+(?:\.\d+)?)/));
  return m ? Number(m[1]) : (hoursOf(j) || 1);
}
// suburb for the map: the suburb column, else the last place-like part of the address
export function suburbOf(j) {
  let s = S(j.suburb, 80);
  if (!s || /\d/.test(s.replace(/\b(vic|victoria)\b.*$/i, '').replace(/\b3\d{3}\b/, ''))) {
    const a = S(j.address || j.suburb, 160).replace(/,?\s*(vic(toria)?|australia)\b.*$/i, '').replace(/\b3\d{3}\b/g, '');
    const parts = a.split(',').map(x => x.trim()).filter(Boolean); s = parts.length > 1 ? parts[parts.length - 1] : a.replace(/^.*\d+[a-z]?\s+[\w' ]+?\s(st|street|rd|road|ave|avenue|ct|court|dr|drive|pde|parade|hwy|highway|blvd|boulevard|cres|crescent|pl|place|way|lane|ln|cl|close|tce|terrace|gr|grove)\b\.?\s*/i, '');
  }
  s = s.replace(/\b(vic(toria)?|australia)\b/ig, '').replace(/\b3\d{3}\b/g, '').replace(/[^A-Za-z' -]/g, ' ').replace(/\s+/g, ' ').trim();
  return s.length >= 3 && s.length <= 40 ? s.replace(/\b\w/g, c => c.toUpperCase()).replace(/\B\w+/g, w => w.toLowerCase()) : '';
}

export async function collectBiz({ link, now, geo, maxGeo = 40 }) {
  const m = String(link || '').match(/\/d\/(?:e\/)?([a-zA-Z0-9_-]{20,})/); if (!m) return null; const id = m[1];
  const d0 = new Date(now.iso + 'T00:00:00Z'); const months = [];
  for (const k of [0, -1, 1, -2, 2, -3, 3, ...Array.from({ length: 27 }, (_, i) => -4 - i), ...Array.from({ length: 9 }, (_, i) => 4 + i)]) { const d = new Date(Date.UTC(d0.getUTCFullYear(), d0.getUTCMonth() + k, 1)); months.push([d.getUTCFullYear(), d.getUTCMonth()]); }
  const loaded = [], failed = []; let all = [], fmt = null, misses = 0;
  // once one tab name works (e.g. DEC26), only that naming is tried for the other months: one request a month
  for (const [y, mo] of months) { const r = await readMonth(id, y, mo, fmt); if (r && r.fmt != null) fmt = r.fmt; if (!r) { misses++; continue; } if (r.failed) { failed.push(y + '-' + String(mo + 1).padStart(2, '0')); continue; } loaded.push(r.key); all = all.concat(r.jobs); }
  if (!loaded.length) return null; loaded.sort();
  // one record per job (same day + same client = same job)
  const seen = new Set(); const jobs = [];
  for (const j of all) {
    const k = j.date + '|' + String(j.client || '').toLowerCase().replace(/[^a-z]/g, ''); if (seen.has(k)) continue; seen.add(k);
    jobs.push({ d: j.date, h: hoursOf(j), t: startOf(j), s: S(j.style, 20).toUpperCase(), sub: suburbOf(j), ev: S(j.event, 40), a: attHours(j), bd: S(j.backdrop, 30), g: Number(String(j.guests || '').match(/\d{2,4}/) || 0) || 0 });
  }
  jobs.sort((a, b) => a.d < b.d ? -1 : 1);
  // place each suburb on the map once (polite to OpenStreetMap: one lookup a second, at most maxGeo new ones per run)
  let looked = 0;
  for (const sub of [...new Set(jobs.map(j => j.sub).filter(Boolean))]) {
    const key = sub.toLowerCase(); if (key in geo || looked >= maxGeo) continue; looked++;
    try {
      const r = await fetch('https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=au&q=' + encodeURIComponent(sub + ', Victoria, Australia'), { headers: { 'User-Agent': 'Boothkeepr/1.0 (github.com/PUNIT-CODE/socialkeepr-invoices)', 'Accept-Language': 'en' } });
      const x = r.ok ? await r.json() : null; geo[key] = x && x[0] ? [Math.round(Number(x[0].lat) * 1e4) / 1e4, Math.round(Number(x[0].lon) * 1e4) / 1e4] : 0;
    } catch (e) { /* try again next run */ }
    await new Promise(r => setTimeout(r, 1100));
  }
  return { jobs, loaded, failed, geo, looked };
}
