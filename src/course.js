// Kursy SuperMemo UX: wyszukiwanie w folderze, warstwy (smpak -> smdif* -> override), spis treści.
import { openArchive } from './smarch.js';

const pad5 = n => String(n).padStart(5, '0');
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
export const unent = s => s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e) =>
  e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : +e.slice(1)) : ENT[e] ?? m);

// --- adaptery folderów: File System Access (Chrome) i zwykła lista plików (inne przeglądarki)
export function handleDir(h) {
  return {
    name: h.name, handle: h,
    async *list() { for await (const e of h.values()) yield { name: e.name, kind: e.kind }; },
    async file(n) { return (await h.getFileHandle(n)).getFile(); },
    async dir(n) { return handleDir(await h.getDirectoryHandle(n)); },
  };
}
export function fileListDir(files) {
  const root = { kids: new Map(), files: new Map() };
  for (const f of files) {
    const parts = (f.webkitRelativePath || f.name).split('/'); let d = root;
    for (const p of parts.slice(0, -1)) { if (!d.kids.has(p)) d.kids.set(p, { kids: new Map(), files: new Map() }); d = d.kids.get(p); }
    d.files.set(parts.at(-1), f);
  }
  const wrap = (d, name) => ({
    name,
    async *list() { for (const k of d.kids.keys()) yield { name: k, kind: 'directory' }; for (const k of d.files.keys()) yield { name: k, kind: 'file' }; },
    async file(n) { return d.files.get(n); },
    async dir(n) { return wrap(d.kids.get(n), n); },
  });
  // folder wybrany przez użytkownika jest pierwszym członem ścieżek
  return root.kids.size === 1 && !root.files.size ? wrap([...root.kids.values()][0], [...root.kids.keys()][0]) : wrap(root, '');
}

const archOrder = n => n === 'course.smpak' ? 0 : +(n.match(/smdif(\d*)$/)[1] || 1);

/** Szuka folderów kursów (z course.smpak/smdif lub override/course.xml), do 4 poziomów w głąb. */
export async function findCourses(root, onProgress) {
  const found = [];
  async function rec(dir, path, depth) {
    const ents = [];
    for await (const e of dir.list()) ents.push(e);
    const arch = ents.filter(e => e.kind === 'file' && /^course\.(smpak|smdif\d*)$/i.test(e.name)).map(e => e.name);
    const ov = ents.find(e => e.kind === 'directory' && e.name.toLowerCase() === 'override');
    if (arch.length || ov) {
      found.push({ dir, path, archives: arch.sort((a, b) => archOrder(a.toLowerCase()) - archOrder(b.toLowerCase())), override: ov?.name });
      onProgress?.(found.length);
      return;
    }
    if (depth < 4) for (const e of ents)
      if (e.kind === 'directory' && !/^[.$]/.test(e.name)) await rec(await dir.dir(e.name), path ? path + '/' + e.name : e.name, depth + 1);
  }
  await rec(root, '', 0);
  return found;
}

/** Rozpakowuje wpis archiwum do strumienia bajtów. */
function entryStream(e) {
  const s = e.blob.slice(e.off, e.off + e.size).stream();
  return e.packed ? s.pipeThrough(new DecompressionStream('deflate-raw')) : s;
}

export class Course {
  constructor(info) { this.info = info; this.layers = []; this.ov = new Map(); }

  static async open(info) {
    const c = new Course(info);
    for (const a of info.archives) c.layers.push(await openArchive(await info.dir.file(a)));
    if (info.override) {
      const od = await info.dir.dir(info.override);
      for await (const e of od.list()) if (e.kind === 'file') c.ov.set(e.name.toLowerCase(), e.name);
      c.ovDir = od;
    }
    return c;
  }
  has(name) { name = name.toLowerCase(); return this.ov.has(name) || this.layers.some(l => l.has(name)); }
  /** Plik kursu jako Blob (z najnowszej warstwy) albo null. */
  async blob(name, type = '') {
    name = name.toLowerCase();
    if (this.ov.has(name)) return this.ovDir.file(this.ov.get(name));
    for (let i = this.layers.length - 1; i >= 0; i--) {
      const e = this.layers[i].get(name);
      if (e) return e.packed ? new Response(entryStream(e)).blob().then(b => new Blob([b], { type })) : e.blob.slice(e.off, e.off + e.size, type);
    }
    return null;
  }
  async text(name) { const b = await this.blob(name); return b ? stripBom(await b.text()) : null; }

  /** Szybki odczyt nagłówka course.xml (tytuł, guid) bez rozpakowywania całego pliku. */
  async head() {
    const name = 'course.xml';
    let stream;
    if (this.ov.has(name)) stream = (await this.ovDir.file(this.ov.get(name))).stream();
    else for (let i = this.layers.length - 1; i >= 0 && !stream; i--) { const e = this.layers[i].get(name); if (e) stream = entryStream(e); }
    if (!stream) return null;
    const rd = stream.pipeThrough(new TextDecoderStream()).getReader(); let s = '';
    while (s.length < 400000) { const { value, done } = await rd.read(); if (done) break; s += value; if (s.includes('<element')) break; }
    rd.cancel().catch(() => {});
    const tag = t => { const m = s.match(new RegExp(`<${t}(?: [^>]*)?>([^<]*)</${t}>`)); return m ? unent(m[1]).trim() : ''; };
    const desc = s.match(/<description lang="pl">([^<]*)</);
    return { guid: tag('guid'), title: tag('title'), type: tag('type'), perDay: +tag('default-items-per-day') || 0,
      langInstr: tag('language-of-instruction'), desc: desc ? unent(desc[1]) : '', sorting: tag('sorting'),
      // zestawy słów zdefiniowane w kursie (np. CAE, CPE, IELTS) — w SuperMemo to „filtr” kursu
      subsets: [...s.matchAll(/<define-subset id="(\d+)" name="([^"]*)"/g)].map(m => ({ id: +m[1], name: unent(m[2]) })) };
  }

  /** Pełny spis treści (parser strumieniowy elementów, szybki także dla 10 MB). */
  async tree() {
    if (this._tree) return this._tree;
    const xml = await this.text('course.xml');
    const root = { id: 0, kids: [], name: '' }, stack = [root], byId = new Map();
    const re = /<element\s([^>]*?)(\/?)>|<\/element>/g; let m;
    while ((m = re.exec(xml))) {
      if (!m[1] && !m[2]) { if (stack.length > 1) stack.pop(); continue; }
      const a = {}; for (const x of m[1].matchAll(/([\w-]+)="([^"]*)"/g)) a[x[1]] = x[2];
      const n = { id: +a.id, type: a.type, sub: +a.subtype || 0, name: unent(a.name || ''), kw: a.keywords ? unent(a.keywords) : '',
        pos: a.partOfSpeech || '', dis: a.disabled === 'true', parent: stack.at(-1), kids: [] };
      if (a.subsets) n.subs = a.subsets.split(',').map(Number);
      stack.at(-1).kids.push(n); byId.set(n.id, n);
      if (!m[2]) stack.push(n);
    }
    // płaska lista ćwiczeń w kolejności kursu (do przechodzenia Dalej/Wstecz)
    const order = []; (function walk(n) { for (const k of n.kids) { if (k.type === 'exercise') order.push(k); walk(k); } })(root);
    order.forEach((n, i) => n.ix = i);
    return (this._tree = { root, byId, order });
  }

  item(id) { return this.text(`item${pad5(id)}.xml`); }
  /** Nagranie strony: litera q (pytanie) / a (odpowiedź). */
  async media(id, letter, exts = ['mp3', 'media', 'wav', 'ogg']) {
    for (const x of exts) { const n = `media/${pad5(id)}${letter}.${x}`; if (this.has(n)) return this.blob(n, x === 'wav' ? 'audio/wav' : x === 'ogg' ? 'audio/ogg' : 'audio/mpeg'); }
    return null;
  }
  async image(id, letter) {
    for (const x of ['png', 'jpg', 'gif']) { const n = `media/${pad5(id)}${letter}.${x}`; if (this.has(n)) return this.blob(n, 'image/' + (x === 'jpg' ? 'jpeg' : x)); }
    return null;
  }
}
const stripBom = s => s.charCodeAt(0) === 0xfeff ? s.slice(1) : s;

/** Zarys kursu do analizy: rozdziały ze wszystkimi atrybutami, liczba słów i stron w każdym oraz zestawienie atrybutów stron i słów. */
export async function courseOutline(c) {
  const xml = await c.text('course.xml'); if (!xml) return null;
  const head = xml.slice(0, xml.indexOf('<element')).replace(/<description[^]*?<\/description>/g, '').slice(0, 4000);
  const groups = [], stack = [{ id: 0, g: true }], attrStats = { page: {}, word: {} };
  const stat = (kind, a) => { for (const [k, v] of Object.entries(a)) { if (k === 'id' || k === 'name' || k === 'keywords') continue;
    const s = attrStats[kind][k] ||= {}; if (Object.keys(s).length < 60 || s[v]) s[v] = (s[v] || 0) + 1; } };
  const re = /<element\s([^>]*?)(\/?)>|<\/element>/g; let m;
  while ((m = re.exec(xml))) {
    if (!m[1] && !m[2]) { if (stack.length > 1) stack.pop(); continue; }
    const a = {}; for (const x of m[1].matchAll(/([\w-]+)="([^"]*)"/g)) a[x[1]] = unent(x[2]);
    const grp = stack.findLast(x => x.g), kind = a.type === 'exercise' ? 'page' : a.subtype === '1000' ? 'word' : null;
    let node;
    if (kind) { grp[kind + 's'] = (grp[kind + 's'] || 0) + 1; stat(kind, a); if (!grp.first) grp.first = +a.id; grp.last = +a.id; node = { id: +a.id }; }
    else { node = { ...a, id: +a.id, parent: grp.id, g: true }; groups.push(node); }
    if (!m[2]) stack.push(node);
  }
  for (const g of groups) delete g.g;
  return { guid: c.guid, title: c.meta.title, head, groups: groups.slice(0, 5000), groupCount: groups.length, attrs: attrStats };
}
