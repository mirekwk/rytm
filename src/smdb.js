// Odczyt bazy SuperMemo UX (Repetitions.dat): postępy i notatki wg kursu (guid).
import { openSqlite } from './sqlite.js';

export const todayNum = (d = new Date()) => Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 864e5);
export const dayDate = n => new Date(n * 864e5).toLocaleDateString('pl-PL', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

/** Notatka RTF -> zwykły tekst (akapity zachowane). */
export function rtfText(rtf) {
  if (!rtf || !rtf.startsWith('{\\rtf')) return rtf || '';
  const bytes = []; let out = '', depth = 0, skip = -1, uc = 1;
  const flush = () => { if (bytes.length) { out += new TextDecoder('windows-1250').decode(new Uint8Array(bytes)); bytes.length = 0; } };
  for (let i = 0; i < rtf.length; i++) {
    const c = rtf[i];
    if (c === '{') { depth++; continue; }
    if (c === '}') { if (depth === skip) skip = -1; depth--; continue; }
    if (c === '\\') {
      const n = rtf[i + 1];
      if (n === "'") { if (skip < 0) bytes.push(parseInt(rtf.substr(i + 2, 2), 16)); i += 3; continue; }
      if (n === '\\' || n === '{' || n === '}') { if (skip < 0) { flush(); out += n; } i++; continue; }
      const m = /^([a-z]+)(-?\d+)? ?/.exec(rtf.slice(i + 1, i + 40)) || ['', '', ''];
      if (!m[0]) { i++; continue; }
      const w = m[1]; i += m[0].length;
      if (/^(fonttbl|colortbl|stylesheet|info|pict|object|\*)$/.test(w)) skip = depth;
      if (skip < 0) { flush(); if (w === 'par' || w === 'line') out += '\n'; else if (w === 'tab') out += '\t'; else if (w === 'u') { out += String.fromCharCode((+m[2] + 65536) % 65536); i += uc; } }
      if (w === 'uc') uc = +m[2];
      continue;
    }
    if (c === '\r' || c === '\n') continue;
    if (skip < 0) { flush(); out += c; }
  }
  flush();
  return out.replace(/\n+$/, '').trim();
}

// oceny SuperMemo (0/3/5 w półbajtach, najnowsza najniżej) -> napis 1/2/3 od najstarszej
function smGrades(v) {
  let out = '', x = v || 0;
  for (let k = 0; k < 5 && x; k++, x = Math.floor(x / 16)) { const n = x % 16; out = (n >= 5 ? '3' : n >= 3 ? '2' : '1') + out; }
  return out;
}
/**
 * Wczytuje bazę i zwraca Map guid -> {id, title, perDay, pages: Map(page -> stan), notes: Map(page -> tekst), stats}.
 * Stan strony: s=status (0 nowa, 1 w nauce, 2 do utrwalenia, 3 trwale pamiętam), n=następna powtórka, i=odstęp, l=zapomnienia.
 */
export function readSmDb(buf) {
  const db = openSqlite(buf), today = todayNum(), out = new Map(), byId = new Map();
  for (const c of db.rows('Courses')) {
    const o = { id: c.Id, guid: String(c.Guid).toLowerCase(), title: c.Title, perDay: c.ItemsPerDay, path: c.Path, pages: new Map(), notes: new Map(),
      subtypes: null, total: 0, hist: {}, stats: { learning: 0, due: 0, known: 0, notes: 0 } };
    out.set(o.guid, o); byId.set(o.id, o);
  }
  for (const r of db.rows('Subtypes')) { const o = byId.get(r.CourseId); if (!o) continue; (o.subtypes ||= new Set()); if (r.Enabled) o.subtypes.add(r.Id); }
  for (const r of db.rows('Items')) {
    const o = byId.get(r.CourseId); if (!o || r.Type !== 0) continue;
    if (!r.Disabled && (!o.subtypes || o.subtypes.has(r.Subtype))) o.total++;
    const st = { s: r.Status, n: r.NextRepetition, i: r.NewInterval, l: r.Lapses, r: r.Repetitions, d: r.Disabled, last: r.LastRepetition, sub: r.Subtype, g: smGrades(r.Grades) };
    o.pages.set(r.PageNum, st);
    if (r.Disabled) continue;
    if (r.Status === 3) o.stats.known++;
    else if (r.Status === 1 || r.Status === 2) { o.stats.learning++; if (r.NextRepetition <= today) o.stats.due++; }
  }
  // dzienne statystyki: SuperMemo zapisuje powtórki dnia (RepsLeft) i narastającą liczbę przerobionych stron
  const ls = db.rows('LearnStats').sort((a, b) => a.CourseId - b.CourseId || a.Day - b.Day); let prev = null;
  for (const r of ls) {
    const o = byId.get(r.CourseId); if (!o) continue;
    const nw = prev && prev.CourseId === r.CourseId ? Math.max(0, r.AllPagesDone - prev.AllPagesDone) : 0; prev = r;
    const rv = r.RepsDone || r.RepsLeft || 0;
    if (rv || nw) o.hist[r.Day] = { r: rv, n: nw, l: r.Lapses || 0 };
  }
  for (const r of db.rows('Notes')) { const o = byId.get(r.CourseId); if (o) { const t = rtfText(r.Text); if (t) { o.notes.set(r.PageNum, t); o.stats.notes++; } } }
  return out;
}
