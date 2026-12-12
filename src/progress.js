// Postępy nauki: stan stron, plan dnia, utrwalenia, zapis (IndexedDB + pliki w wybranym folderze).
import { grade, fromSm } from './sched.js';
import { kvGet, kvSet } from './store.js';

const r2 = x => x == null ? null : Math.round(x * 100) / 100;
// rekord strony: s (0 nowa, 1 w nauce, 3 trwale pamiętana), due, last, i (odstęp), S, D, ef, n, r (powtórki), l (zapomnienia), g (oceny), dis
// A, rc: A-Factor i kategoria powtórki z SuperMemo UX (tryb „Jak w SuperMemo UX”)
const FIELDS = ['s', 'due', 'last', 'i', 'S', 'D', 'ef', 'n', 'r', 'l', 'g', 'dis', 'sub', 'A', 'rc'];

export class CourseProgress {
  constructor(guid, title) {
    Object.assign(this, { guid, title, perDay: 10, subtypes: null, total: 0, pages: new Map(), notes: new Map(),
      day: 0, newToday: 0, drill: [], list: [], hist: {}, importedAt: 0, rytmReviews: 0, saved: 0, subset: 0, menu: null });
  }
  roll(today) { if (this.day !== today) { this.day = today; this.newToday = 0; this.drill = []; } }
  enabledSub(sub) { return !this.subtypes || !sub || this.subtypes.has(sub); }
  due(today) {
    const out = [];
    for (const [id, r] of this.pages) if (r.s === 1 && !r.dis && r.due <= today && this.enabledSub(r.sub)) out.push(id);
    // najpierw najdawniej zaległe; w obrębie dnia kolejność mieszana, ale stała
    const key = id => (this.pages.get(id).due * 1e6) + ((id * 2654435761) % 1e6);
    return out.sort((a, b) => key(a) - key(b));
  }
  /** Moja lista: dodaje strony na początek nauki (bez limitu dziennego). */
  addToList(ids) { let n = 0; for (const id of ids) if (!this.list.includes(id)) { this.list.push(id); n++; } return n; }
  removeFromList(ids) { const s = new Set(ids); this.list = this.list.filter(x => !s.has(x)); }
  newLeft() { return Math.max(0, this.perDay - this.newToday); }
  done() { let n = 0; for (const r of this.pages.values()) if (r.s && !r.dis && this.enabledSub(r.sub)) n++; return n; }
  /** Wybrany zestaw słów (np. tylko CAE): strona należy do zestawu, jeśli ona albo jej słowo ma go w atrybucie subsets. */
  inSubset(n) { if (!this.subset) return true; const s = n.subs || n.parent?.subs; return !!s && s.includes(this.subset); }
  /** Nowe strony na dziś wg kolejności kursu (potrzebny spis treści). */
  newPages(tree, has, limit = this.newLeft()) {
    const out = [];
    if (limit <= 0) return out;
    for (const n of tree.order) {
      const r = this.pages.get(n.id);
      if ((r && (r.s || r.dis)) || !this.enabledSub(n.parent?.sub === 1000 ? n.sub : 0) || !this.inSubset(n) || !has(n.id)) continue;
      out.push(n.id); if (out.length >= limit) break;
    }
    return out;
  }
  /** Ocena strony. Zwraca dane do cofnięcia. */
  rate(id, g, today, opts, sub = 0) {
    const before = { rec: this.pages.get(id), newToday: this.newToday, drill: this.drill.slice(), list: this.list.slice(), hist: { ...(this.hist[today] || {}) }, rytm: this.rytmReviews };
    const prev = this.pages.get(id), isNew = !prev || !prev.s, fromList = this.list.includes(id);
    const rec = grade(prev, g, today, opts.algo, opts.retention, id, this.ofm); rec.sub ??= sub;
    this.pages.set(id, rec);
    if (fromList) this.list = this.list.filter(x => x !== id); // Moja lista: poza dziennym limitem nowych
    else if (isNew) this.newToday++;
    const h = this.hist[today] ||= { r: 0, n: 0, l: 0 };
    if (isNew) h.n++; else h.r++; if (g === 1 && !isNew) h.l++;
    if (g < 3 && !this.drill.includes(id)) this.drill.push(id);
    this.rytmReviews++;
    return before;
  }
  /** Utrwalenie: Wiem zdejmuje stronę z listy, Nie wiem przesuwa na koniec. Terminy się nie zmieniają. */
  drillAnswer(id, ok) { const i = this.drill.indexOf(id); if (i < 0) return; this.drill.splice(i, 1); if (!ok) this.drill.push(id); }
  undo(id, before, today) {
    if (before.rec) this.pages.set(id, before.rec); else this.pages.delete(id);
    this.newToday = before.newToday; this.drill = before.drill; this.hist[today] = before.hist; this.rytmReviews = before.rytm; if (before.list) this.list = before.list;
  }
  known(id, today) { const r = this.pages.get(id) || {}; this.pages.set(id, { ...r, s: 3, last: today }); }
  forget(id) { this.pages.delete(id); }

  /** Zastępuje stan danymi z SuperMemo (kurs z readSmDb). Notatki dopisane w Rytmie zostają. */
  importSm(sm, today) {
    this.title ||= sm.title; this.perDay = sm.perDay || this.perDay; this.subtypes = sm.subtypes; this.total = sm.total;
    this.subset = sm.filter?.mode === 1 ? sm.filter.id : 0; this.smFilter = sm.filter || null; this.menu = sm.menu ?? null; this.ofm = sm.ofm || this.ofm || null;
    this.pages = new Map();
    for (const [id, p] of sm.pages) {
      const sub = p.sub || 0;
      if (p.d) { this.pages.set(id, { s: 0, dis: 1, sub }); continue; }
      if (p.s === 3) { this.pages.set(id, { s: 3, last: p.last, r: p.r, l: p.l, g: p.g, sub }); continue; }
      if (p.s !== 1 && p.s !== 2) continue;
      const f = fromSm(p.i, p.l, p.r);
      this.pages.set(id, { s: 1, due: p.n, last: p.last || p.n - p.i, i: p.i, S: f.S, D: f.D, ef: f.ef, n: f.n, r: p.r, l: p.l, g: p.g, sub, A: p.A, rc: p.rc });
    }
    const own = [...this.notes].filter(([, n]) => n.own);
    this.notes = new Map([...sm.notes].map(([id, t]) => [id, { t }]));
    for (const [id, n] of own) this.notes.set(id, n);
    this.hist = { ...(sm.hist || {}) };
    this.importedAt = Date.now(); this.rytmReviews = 0; this.roll(today); this.drill = [];
  }
  /** Zastępuje stan postępami z Profesora Henry'ego (readHenryProgress). */
  importHenry(pr, total, today) {
    this.pages = new Map();
    for (const r of pr.recs) {
      if (r.known) { this.pages.set(r.key, { s: 3, last: r.last, r: r.reps }); continue; }
      const i = Math.max(1, r.ivl || 1), ef = r.ef > 0.5 && r.ef < 10 ? r.ef : 2.5;
      this.pages.set(r.key, { s: 1, last: r.last, i, due: r.last + i, S: i, D: Math.min(10, Math.max(1, 3 + (3 - ef) * 3.5)), ef: Math.min(ef, 3), n: r.reps > 1 ? 2 : 1, r: r.reps, l: 0, g: '' });
    }
    this.total = total; this.subtypes = null;
    this.importedAt = Date.now(); this.rytmReviews = 0; this.roll(today); this.drill = [];
  }
  toJSON() {
    return { v: 1, app: 'Rytm', guid: this.guid, title: this.title, perDay: this.perDay, subtypes: this.subtypes ? [...this.subtypes] : null,
      total: this.total, day: this.day, newToday: this.newToday, drill: this.drill, list: this.list, hist: this.hist, importedAt: this.importedAt,
      rytmReviews: this.rytmReviews, saved: this.saved, subset: this.subset || 0, smFilter: this.smFilter || null, menu: this.menu ?? null, ofm: this.ofm || null, fields: FIELDS,
      pages: [...this.pages].map(([id, r]) => [id, ...FIELDS.map(f => f === 'S' || f === 'D' || f === 'ef' || f === 'A' ? r2(r[f]) : r[f] ?? null)]),
      notes: [...this.notes].map(([id, n]) => [id, n.t, n.own ? 1 : 0]) };
  }
  static fromJSON(o) {
    const c = new CourseProgress(o.guid, o.title);
    Object.assign(c, { perDay: o.perDay, subtypes: o.subtypes ? new Set(o.subtypes) : null, total: o.total, day: o.day, newToday: o.newToday,
      drill: o.drill || [], list: o.list || [], hist: o.hist || {}, importedAt: o.importedAt, rytmReviews: o.rytmReviews || 0, saved: o.saved || 0, subset: o.subset || 0, smFilter: o.smFilter || null, menu: o.menu ?? null, ofm: o.ofm || null });
    const f = o.fields || FIELDS;
    for (const row of o.pages) { const r = {}; f.forEach((k, i) => { const v = row[i + 1]; if (v != null) r[k] = v; }); c.pages.set(row[0], r); }
    for (const [id, t, own] of o.notes || []) c.notes.set(id, own ? { t, own: true } : { t });
    return c;
  }
}

/** Wszystkie postępy + zapis. Jeden plik rytm-postepy.json w wybranym folderze (główna kopia) + IndexedDB (zapasowa). */
export const FILE = 'rytm-postepy.json';
export class Progress {
  constructor() { this.courses = new Map(); this.dir = null; this.timer = 0; this.dirty = new Set(); this.cache = new Map(); this.onSaveError = null; this.index = new Set(); this.legacy = []; }
  get(guid, title) {
    guid = guid.toLowerCase();
    if (!this.courses.has(guid)) this.courses.set(guid, new CourseProgress(guid, title));
    const c = this.courses.get(guid); if (title && !c.title) c.title = title; return c;
  }
  take(o) { const cur = this.courses.get(o.guid); if (!cur || (o.saved || 0) >= (cur.saved || 0)) this.courses.set(o.guid, CourseProgress.fromJSON(o)); }
  async load(dir) {
    this.dir = dir || null; this.legacy = [];
    const idx = (await kvGet('prog:index')) || [];
    for (const g of idx) { this.index.add(g); const o = await kvGet('prog:' + g); if (o) this.courses.set(g, CourseProgress.fromJSON(o)); }
    if (!this.dir) return;
    for await (const e of this.dir.values()) {
      if (e.kind !== 'file') continue;
      try {
        if (e.name === FILE) { const o = JSON.parse(await (await e.getFile()).text()); if (o.app === 'Rytm') for (const c of o.courses || []) if (c.guid) this.take(c); }
        else if (/^rytm-[0-9a-z-]+\.json$/i.test(e.name)) { // starszy zapis: plik na kurs
          const o = JSON.parse(await (await e.getFile()).text()); if (o.app === 'Rytm' && o.guid) { this.take(o); this.legacy.push(e.name); }
        }
      } catch (err) { console.warn('Pominięto plik', e.name, err); }
    }
  }
  /** Zapis z opóźnieniem: seria ocen to jeden zapis pliku. */
  save(c, delay = 2000) {
    this.dirty.add(c.guid); clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), delay);
  }
  async flush() {
    clearTimeout(this.timer); this.timer = 0;
    if (!this.dirty.size) return;
    const list = [...this.dirty]; this.dirty.clear();
    for (const g of list) {
      const c = this.courses.get(g); if (!c) continue;
      c.saved = Date.now(); const o = c.toJSON();
      this.cache.set(g, JSON.stringify(o)); // tylko zmienione kursy serializujemy ponownie
      await kvSet('prog:' + g, o);
      if (!this.index.has(g)) { this.index.add(g); await kvSet('prog:index', [...this.index]); }
    }
    await this.writeFile();
  }
  async writeFile() {
    if (!this.dir) return;
    for (const [g, c] of this.courses) if (!this.cache.has(g) && (c.pages.size || c.notes.size || c.importedAt)) this.cache.set(g, JSON.stringify(c.toJSON()));
    const body = `{"app":"Rytm","v":2,"saved":${Date.now()},"courses":[\n${[...this.cache.values()].join(',\n')}\n]}`;
    try { const fh = await this.dir.getFileHandle(FILE, { create: true }); const w = await fh.createWritable(); await w.write(body); await w.close(); }
    catch (e) { this.onSaveError?.(e); }
  }
  async writeAll() { for (const g of this.courses.keys()) this.dirty.add(g); await this.flush(); }
  /** Usuwa stare pliki rytm-<kurs>.json (po zapisaniu wszystkiego w jednym pliku). */
  async removeLegacy() {
    let n = 0; for (const name of this.legacy) { try { await this.dir.removeEntry(name); n++; } catch (e) { console.warn(name, e); } }
    this.legacy = []; return n;
  }
}
