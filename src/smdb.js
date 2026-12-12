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
      subtypes: null, total: 0, hist: {}, stats: { learning: 0, due: 0, known: 0, notes: 0 },
      // filtr kursu w SuperMemo: FilterId = numer zestawu (np. 11 CAE), FilterMode 1 = tylko ten zestaw; MenuOrder = kolejność kursów w menu
      filter: { mode: c.FilterMode || 0, id: c.FilterId || 0, sorting: c.FilterSorting || 0 }, menu: c.MenuOrder ?? null, ofm: readOptRec(c.OptRec) };
    out.set(o.guid, o); byId.set(o.id, o);
  }
  for (const r of db.rows('Subtypes')) { const o = byId.get(r.CourseId); if (!o) continue; (o.subtypes ||= new Set()); if (r.Enabled) o.subtypes.add(r.Id); }
  for (const r of db.rows('Items')) {
    const o = byId.get(r.CourseId); if (!o || r.Type !== 0) continue;
    if (!r.Disabled && (!o.subtypes || o.subtypes.has(r.Subtype))) o.total++;
    const st = { s: r.Status, n: r.NextRepetition, i: r.NewInterval, l: r.Lapses, r: r.Repetitions, d: r.Disabled, last: r.LastRepetition, sub: r.Subtype, g: smGrades(r.Grades),
      A: r.AFactor, rc: r.RepetitionsCategory };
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

// ---- plik do analizy algorytmu: porównanie dwóch kopii bazy (przed i po sesji)
const MAX_ROWS = 30000;
const cell = v => v instanceof Uint8Array ? (v.length <= 48 ? 'hex:' + [...v].map(b => b.toString(16).padStart(2, '0')).join('') : `blob:${v.length}`) : v;
/**
 * Zwraca mały obiekt z tym, co się zmieniło między bazami: dla każdej tabeli wiersze dodane, zmienione (przed i po) i usunięte.
 * Małe tabele (np. Courses, Subtypes) w całości. Notatek (Notes) nie przepisujemy, tylko liczymy.
 * Dodatkowo: strony, które w bazie „przed” były do powtórki, a nie zostały powtórzone (do ustalenia kolejności).
 */
export function diffDbs(bufA, bufB) {
  const A = openSqlite(bufA), B = openSqlite(bufB), out = { app: 'Rytm', kind: 'analiza-sm', v: 1, made: new Date().toISOString(), tables: {} };
  const names = [...new Set([...A.tables, ...B.tables])];
  for (const name of names) {
    const a = A.raw(name), b = B.raw(name), t = { sqlA: A.sql(name), sqlB: B.sql(name), colsA: a.cols, colsB: b.cols, countA: a.rows.length, countB: b.rows.length };
    out.tables[name] = t;
    if (name === 'Notes') continue;
    const fix = name === 'Courses' ? r => r.map(v => v instanceof Uint8Array ? 'b64:' + btoa(String.fromCharCode(...v)) : v) : r => r.map(cell);
    if (a.rows.length + b.rows.length <= 4000 && name !== 'Items') { t.allA = a.rows.map(fix); t.allB = b.rows.map(fix); continue; }
    const mapA = new Map(a.rows.map(r => [r[0], r])), seen = new Set(), added = [], changed = [];
    for (const r of b.rows) {
      const p = mapA.get(r[0]); seen.add(r[0]);
      if (!p) added.push(fix(r));
      else if (JSON.stringify(fix(p)) !== JSON.stringify(fix(r))) changed.push([fix(p), fix(r)]);
    }
    const removed = a.rows.filter(r => !seen.has(r[0])).map(fix);
    t.added = added.slice(0, MAX_ROWS); t.changed = changed.slice(0, MAX_ROWS); t.removed = removed.slice(0, MAX_ROWS);
    t.cut = added.length > MAX_ROWS || changed.length > MAX_ROWS || removed.length > MAX_ROWS;
    if (name === 'Items') {
      // strony do powtórki w dniu sesji, których nie ruszono (kolejność i limit dnia)
      const ci = n => a.cols.indexOf(n), iS = ci('Status'), iN = ci('NextRepetition'), iT = ci('Type'), iD = ci('Disabled');
      const lastCol = b.cols.indexOf('LastRepetition'); let day = 0;
      for (const r of b.rows) day = Math.max(day, r[lastCol + 1] || 0);
      const changedIds = new Set(changed.map(x => x[0][0]));
      t.sessionDay = day;
      t.dueUntouched = a.rows.filter(r => !changedIds.has(r[0]) && r[iT + 1] === 0 && !r[iD + 1] && (r[iS + 1] === 1 || r[iS + 1] === 2) && r[iN + 1] <= day).slice(0, MAX_ROWS).map(fix);
    }
  }
  return out;
}

/**
 * Macierz OF z rekordu optymalizacji SuperMemo UX (Courses.OptRec, format .NET BinaryFormatter).
 * Wiersze: A-Factor 1,2…6,9 co 0,3; kolumny: kategoria powtórki 0…19 (kolumna 0 = pierwszy odstęp po L zapomnieniach, wiersz = L).
 * Zwraca 400 liczb (×1000) albo null.
 */
export function readOptRec(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 100) return null;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength); let p = 0;
  const u8 = () => bytes[p++], i32 = () => { const v = dv.getInt32(p, true); p += 4; return v; };
  const lps = () => { let n = 0, sh = 0, b; do { b = bytes[p++]; n |= (b & 0x7f) << sh; sh += 7; } while (b & 0x80); const s = new TextDecoder().decode(bytes.subarray(p, p + n)); p += n; return s; };
  const SIZE = { 1: 1, 2: 1, 6: 8, 7: 2, 8: 4, 9: 8, 10: 1, 11: 4, 14: 2, 15: 4, 16: 8 };
  const prim = t => { if (t === 18) return lps(); const n = SIZE[t]; const v = t === 14 ? dv.getUint16(p, true) : t === 6 ? dv.getFloat64(p, true) : t === 8 ? dv.getInt32(p, true) : t === 11 ? dv.getFloat32(p, true) : t === 7 ? dv.getInt16(p, true) : bytes[p]; p += n; return v; };
  const objs = new Map();
  function record() {
    const rt = u8();
    if (rt === 0) { p += 16; return null; }
    if (rt === 12) { i32(); lps(); return record(); }
    if (rt === 5 || rt === 4) {
      const id = i32(); lps(); const n = i32(), names = []; for (let i = 0; i < n; i++) names.push(lps());
      const bts = []; for (let i = 0; i < n; i++) bts.push(u8());
      const add = bts.map(bt => bt === 0 || bt === 7 ? u8() : bt === 3 ? lps() : bt === 4 ? (lps(), i32()) : null);
      if (rt === 5) i32();
      const o = {}; objs.set(id, o);
      names.forEach((nm, i) => { o[nm] = bts[i] === 0 ? prim(add[i]) : record(); });
      return o;
    }
    if (rt === 7) {
      const id = i32(), at = u8(), rank = i32(), lens = []; for (let i = 0; i < rank; i++) lens.push(i32());
      if (at >= 3 && at <= 5) p += 4 * rank;
      const te = u8(), ad = te === 0 || te === 7 ? u8() : te === 3 ? lps() : null;
      const n = lens.reduce((a, b) => a * b, 1), v = [];
      for (let i = 0; i < n; i++) v.push(te === 0 ? prim(ad) : record());
      const o = { lens, v }; objs.set(id, o); return o;
    }
    if (rt === 15) { const id = i32(), n = i32(), t = u8(), v = []; for (let i = 0; i < n; i++) v.push(prim(t)); const o = { lens: [n], v }; objs.set(id, o); return o; }
    if (rt === 9) return { ref: i32() };
    if (rt === 10 || rt === 11) return null;
    throw new Error('NRBF ' + rt);
  }
  try {
    let root = null;
    while (p < bytes.length) { const r = record(); if (r && !root && 'OFM' in r) root = r; if (bytes[p - 1] === 11 && root) break; }
    let m = root?.OFM; if (m?.ref != null) m = objs.get(m.ref);
    return m?.v?.length === 400 ? m.v.slice() : null;
  } catch (e) { console.warn('OptRec', e); return null; }
}
