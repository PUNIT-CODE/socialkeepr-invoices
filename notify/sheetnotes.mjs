// Notes and links on the run sheet. The quick way of reading the sheet (gviz) only gives cell text, so cell notes,
// the web addresses behind linked text and Google Drive "chips" are fetched here with the Sheets API, signed in as
// the reminder service, and saved for the app under users/<uid>/private/sheetx. Nothing personal is logged.
import crypto from 'node:crypto';
import { jobsFromGrid, tabNames } from './logic.mjs';

const ROW1 = { '-1': ['staffNote', 'Attendant'], 0: ['date', 'Date'], 1: ['client', 'Name'], 2: ['phone', 'Contact'], 3: ['suburb', 'Suburb'], 4: ['style', 'Style'], 5: ['event', 'Event'], 6: ['arrival', 'Guest arrival'], 7: ['booth', 'Booth time'], 8: ['setup', 'Set up'], 9: ['pickup', 'Pick up'], 10: ['contact2', 'Additional'] };
const ROW2 = { 2: ['venue', 'Venue'], 3: ['address', 'Address'], 4: ['backdrop', 'Backdrop'], 5: ['props', 'Props'], 6: ['floorplan', 'Floor plan'], 7: ['parking', 'Parking'], 8: ['guests', 'Guests'], 9: ['album', 'Album'], 10: ['notes', 'Notes'] };
const S = (v, n) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, n || 500);
export const noteKey = j => j.date + '|' + String(j.client || '').toLowerCase().replace(/[^a-z]/g, '');

let tok = null;
async function token(sa) {
  if (tok && tok.exp > Date.now() + 60000) return tok.t;
  const now = Math.floor(Date.now() / 1000); const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
  const u = b64({ alg: 'RS256', typ: 'JWT' }) + '.' + b64({ iss: sa.client_email, scope: 'https://www.googleapis.com/auth/spreadsheets.readonly', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 });
  const sig = crypto.createSign('RSA-SHA256').update(u).sign(sa.private_key, 'base64url');
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=' + u + '.' + sig });
  const d = await r.json(); if (!r.ok || !d.access_token) throw Object.assign(new Error('sheets sign-in'), { code: 'auth' });
  tok = { t: d.access_token, exp: Date.now() + (d.expires_in || 3600) * 1000 }; return tok.t;
}
async function api(sa, url) {
  const r = await fetch(url, { headers: { Authorization: 'Bearer ' + await token(sa) } }); const d = await r.json().catch(() => ({}));
  if (!r.ok) { const msg = JSON.stringify(d.error || {}); const e = new Error('sheets ' + r.status); e.status = r.status; e.code = /SERVICE_DISABLED|has not been used|accessNotConfigured/i.test(msg) ? 'api-off' : r.status === 403 || r.status === 404 ? 'no-access' : 'failed'; e.bad = r.status === 400; throw e; }
  return d;
}
const URL_RE = /https?:\/\/[^\s<>"')]+/g;
const driveName = u => /drive\.google|docs\.google/.test(u) ? (/\/document\//.test(u) ? 'Google Doc' : /\/spreadsheets\//.test(u) ? 'Google Sheet' : /\/presentation\//.test(u) ? 'Google Slides' : /\/folders\//.test(u) ? 'Drive folder' : 'Google Drive file') : 'Link';

/* months: [[year, monthIndex], …]. Returns { jobs: { key: { notes:[{k,f,t}], links:[{k,f,t,u}] } } } */
export async function sheetExtras({ sa, link, months }) {
  const m = String(link || '').match(/\/d\/(?:e\/)?([a-zA-Z0-9_-]{20,})/); if (!m) return { jobs: {} }; const id = m[1];
  const base = 'https://sheets.googleapis.com/v4/spreadsheets/' + id;
  const meta = await api(sa, base + '?fields=sheets.properties.title');
  const titles = (meta.sheets || []).map(x => x.properties.title);
  const out = {};
  for (const [y, mo] of months) {
    const want = tabNames(y, mo).map(t => t.toLowerCase().trim()); const title = want.map(w => titles.find(t => t.toLowerCase().trim() === w)).find(Boolean); if (!title) continue;
    const fields = 'sheets.data.rowData.values(formattedValue,note,hyperlink,textFormatRuns.format.link.uri,chipRuns.chip.richLinkProperties.uri)';
    let d; try { d = await api(sa, base + '?includeGridData=true&ranges=' + encodeURIComponent("'" + title.replace(/'/g, "''") + "'") + '&fields=' + encodeURIComponent(fields)); }
    catch (e) { if (!e.bad) throw e; d = await api(sa, base + '?includeGridData=true&ranges=' + encodeURIComponent("'" + title.replace(/'/g, "''") + "'") + '&fields=' + encodeURIComponent('sheets.data.rowData.values(formattedValue,note,hyperlink,textFormatRuns.format.link.uri)')); }
    const rows = ((((d.sheets || [])[0] || {}).data || [])[0] || {}).rowData || [];
    const cells = rows.map(r => (r.values || []));
    const grid = cells.map(r => r.map(c => (c && c.formattedValue) || ''));
    for (const j of jobsFromGrid(grid)) {
      const at = j._at; if (!at) continue; const key = noteKey(j); const rec = out[key] || { notes: [], links: [] };
      const scan = (ri, map) => { if (ri == null) return; (cells[ri] || []).forEach((c, ci) => { if (!c) return; const off = ci - at.d; const [k, f] = map[off] || ['', 'Column ' + String.fromCharCode(65 + ci)];
        if (c.note) rec.notes.push({ k, f, t: S(c.note, 600) });
        const urls = new Set(); if (c.hyperlink) urls.add(c.hyperlink);
        (c.textFormatRuns || []).forEach(t => { const u = t.format && t.format.link && t.format.link.uri; if (u) urls.add(u); });
        (c.chipRuns || []).forEach(t => { const u = t.chip && t.chip.richLinkProperties && t.chip.richLinkProperties.uri; if (u) urls.add(u); });
        (String(c.formattedValue || '').match(URL_RE) || []).forEach(u => urls.add(u));
        urls.forEach(u => { if (/^https?:\/\//i.test(u) && rec.links.length < 12) rec.links.push({ k, f, t: S(String(c.formattedValue || '').replace(URL_RE, '').trim(), 80) || driveName(u), u: S(u, 600) }); }); }); };
      scan(at.r, ROW1); scan(at.r2, ROW2);
      if (rec.notes.length || rec.links.length) out[key] = rec;
    }
  }
  return { jobs: out };
}
