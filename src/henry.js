// Profesor Henry (Edgard): 6.0 Słownictwo i 5.0 Idioms & Phrasal Verbs.
// Czyta bazy i postępy z folderu programu, udostępnia je jak kurs (ten sam interfejs co Course).
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const cp1250 = new TextDecoder('windows-1250');
const DELPHI = 25569; // dzień 1970-01-01 w kalendarzu Delphi (TDateTime)

// 6.0: UTF-16LE, każdy znak przesunięty o 5
function dec6(buf) {
  const s = new TextDecoder('utf-16le').decode(new Uint8Array(buf, 2));
  let o = ''; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); o += c >= 37 ? String.fromCharCode(c - 5) : s[i]; } return o;
}
// 5.0: od bajtu 11 pary bajtów (+0x14, +0x31) nad tekstem cp1250; starszy bajt 0x30 oznacza,
// że następny znak zapisano bez przesunięcia (tak program koduje litery od 0xEC, np. ó, ń)
function dec5(buf) {
  const b = new Uint8Array(buf), out = new Uint8Array(Math.max(0, (b.length - 11) >> 1)); let raw = false, k = 0;
  for (let i = 11; i + 1 < b.length; i += 2) {
    const lo = b[i], hi = b[i + 1];
    if (hi === 0x30) { out[k++] = (lo - 0x14) & 0xff; raw = true; }
    else if (raw) { out[k++] = lo; raw = false; }
    else out[k++] = (lo - 0x14) & 0xff;
  }
  return cp1250.decode(out.subarray(0, k));
}
const utf16 = buf => { const b = new Uint8Array(buf); return b[0] === 0xff && b[1] === 0xfe ? new TextDecoder('utf-16le').decode(b.subarray(2)) : cp1250.decode(b); };

/** Rekordy "kat id typ treść=pola=..." z tekstu bazy. */
function records(text) {
  const out = [], re = /(\d\d) (\d{6}) (\d\d) ([^]*?)(?=\r?\n?\d\d \d{6} \d\d |$)/g; let m;
  while ((m = re.exec(text))) {
    let body = m[4]; const k = body.lastIndexOf('='); if (k < 0) continue; body = body.slice(0, k + 1);
    out.push({ cat: +m[1], id: +m[2], type: m[3], f: body.split('=').map(s => s.trim()) });
  }
  return out;
}
const AUDIO = /^\d{5}$/;
function item(r, kind, own) {
  const f = r.f, key = r.id % 100000;
  if (kind === 'z') {
    const m = f[0].match(/^(.*?)<([^>]+)>(.*)$/);
    if (!m) return null;
    return { key, cat: r.cat, kind: 'z', before: m[1], gap: m[2], after: m[3], gapPl: f[1] || '', pl: f[2] || '', distract: (f[7] || '').trim(), audio: f.find(x => AUDIO.test(x)) || '' };
  }
  if (!f[0] || !f[1]) return null;
  const extra = f.slice(2).filter(x => x && !AUDIO.test(x) && !/^(n|qs|z|0+)$/.test(x));
  return { key, cat: r.cat, kind: 'w', en: f[0], pl: f[1], note: extra.join(' · '), audio: f.find(x => AUDIO.test(x)) || '', own };
}

async function readText(dir, path) {
  let d = dir; const parts = path.split('/');
  for (const p of parts.slice(0, -1)) d = await d.dir(p);
  return (await d.file(parts.at(-1))).arrayBuffer();
}
async function exists(dir, name) { for await (const e of dir.list()) if (e.name.toLowerCase() === name.toLowerCase()) return e; return null; }

/** Rozpoznaje folder Henry'ego. Zwraca listę baz (każda baza = osobny kurs) albo []. */
export async function findHenry(root) {
  const ents = []; for await (const e of root.list()) ents.push(e);
  const db = ents.find(e => e.kind === 'directory' && e.name.toLowerCase() === 'db');
  if (!db) return [];
  const dbDir = await root.dir(db.name), bases = [];
  for await (const e of dbDir.list()) {
    if (e.kind !== 'directory') continue;
    const bd = await dbDir.dir(e.name), names = []; for await (const x of bd.list()) if (x.kind === 'file') names.push(x.name);
    const v6 = names.filter(n => /^b_(sb|zd)_u\d\.txtde$/i.test(n)), v5 = names.filter(n => /^b_sb_50[sz]\.txt$/i.test(n));
    if (v6.length || v5.length) bases.push({ root, base: e.name, dir: bd, files: v6.length ? v6 : v5, version: v6.length ? 6 : 5, names });
  }
  return bases;
}

const TITLES = { eng60_12: 'Profesor Henry: Słownictwo 1 i 2', eng60_34: 'Profesor Henry: Słownictwo 1–4', phv_id: 'Profesor Henry: Idioms i Phrasal Verbs' };

export class HenryCourse {
  constructor(info) { this.info = info; this.items = new Map(); this.henry = true; }
  static async open(info) {
    const c = new HenryCourse(info), { dir, version, files, names } = info;
    const dec = version === 6 ? dec6 : dec5;
    for (const f of files.sort()) {
      const kind = /zd|50z/i.test(f) ? 'z' : 'w';
      for (const r of records(dec(await (await dir.file(f)).arrayBuffer()))) { const it = item(r, kind, false); if (it && !c.items.has(it.key)) c.items.set(it.key, it); }
    }
    // własne słówka użytkownika (zwykły tekst)
    const usr = names.find(n => /^sbusr(_u)?\.txt$/i.test(n) && n !== 'sbusr.txt') || names.find(n => /^sbusr\.txt$/i.test(n));
    for (const n of names.filter(n => /^sbusr(_u)?\.txt$/i.test(n))) {
      const t = utf16(await (await dir.file(n)).arrayBuffer());
      for (const r of records(t)) { const it = item(r, 'w', true); if (it) c.items.set(it.key, it); }
    }
    // kategorie
    c.cats = new Map();
    const gt = names.find(n => /^gt_s\.txt$/i.test(n));
    if (gt) for (const line of cp1250.decode(await (await dir.file(gt)).arrayBuffer()).split(/\r?\n/)) {
      const p = line.split('='); if (p.length > 3 && /^\d+$/.test(p[0].trim())) c.cats.set(+p[0], (p[3] || p[2]).trim() || p[2].trim());
    }
    // tytuł
    let title = TITLES[info.base.toLowerCase()];
    const ps = names.find(n => /^prof_s\.txt$/i.test(n));
    if (!title && ps) title = cp1250.decode(await (await dir.file(ps)).arrayBuffer()).split(/\r?\n/)[0].trim();
    c.guid = ('henry:' + info.base).toLowerCase();
    c.meta = { guid: c.guid, title: title || 'Profesor Henry: ' + info.base, type: 'henry', perDay: 10 };
    // nagrania słówek (6.0): bsslow*/D_xx/dd_xxx/NNNNN.ogg
    for await (const e of info.root.list()) if (e.kind === 'directory' && /^bsslow/i.test(e.name)) { c.audioDir = await info.root.dir(e.name); break; }
    return c;
  }
  has(name) { const m = /^item(\d+)\.xml$/i.exec(name); return !!m && this.items.has(+m[1]); }
  async head() { return this.meta; }
  async tree() {
    if (this._tree) return this._tree;
    const root = { id: 0, kids: [], name: '' }, byId = new Map(), groups = new Map();
    const catName = k => this.cats.get(k) || (k === 99 ? 'Moje słówka' : 'Kategoria ' + k);
    for (const it of this.items.values()) {
      const gk = it.own ? 99 : it.cat;
      if (!groups.has(gk)) groups.set(gk, { w: [], z: [] });
      groups.get(gk)[it.kind].push(it);
    }
    let gid = -1;
    const keys = [...groups.keys()].sort((a, b) => (a === 99) - (b === 99) || catName(a).localeCompare(catName(b), 'pl'));
    for (const k of keys) {
      const g = groups.get(k), cat = { id: gid--, type: 'pres', sub: 0, name: catName(k), kids: [], parent: root };
      root.kids.push(cat);
      for (const [kind, label] of [['w', 'Słówka'], ['z', 'Zdania']]) {
        if (!g[kind].length) continue;
        const sec = { id: gid--, type: 'pres', sub: 0, name: label, kids: [], parent: cat };
        cat.kids.push(sec);
        for (const it of g[kind]) {
          const n = { id: it.key, type: 'exercise', sub: 0, name: kind === 'w' ? it.en : it.gap, kw: kind === 'w' ? it.en : it.gap, pos: '', parent: sec, kids: [] };
          sec.kids.push(n); byId.set(n.id, n);
        }
      }
    }
    const order = []; (function walk(n) { for (const k of n.kids) { if (k.type === 'exercise') order.push(k); walk(k); } })(root);
    order.forEach((n, i) => n.ix = i);
    return (this._tree = { root, byId, order });
  }
  /** Strona w formacie SuperMemo (XML), żeby korzystać z tego samego wyświetlania i sprawdzania. */
  async item(id) {
    const it = this.items.get(+id); if (!it) return null;
    const cat = this.cats.get(it.cat) || '';
    const audio = !!(it.audio && this.audioDir);
    if (it.kind === 'w') {
      return `<item><lesson-title>${esc(it.own ? 'Moje słówka' : cat)}</lesson-title><chapter-title>Słówka</chapter-title>
<question-title><text><sentence>Przetłumacz na angielski.</sentence></text></question-title>
<question><p><strong>${esc(it.pl)}</strong></p><br/><spellpad correct="${esc(it.en.replace(/\s*\/\s*/g, '|'))}"></spellpad></question>
<answer><p><strong>${esc(it.en)}</strong> = ${esc(it.pl)}</p>${it.note ? `<br/><small>Uwagi:</small><br/><p class="ex">${esc(it.note)}</p>` : ''}</answer>
<question-audio>false</question-audio><answer-audio>${audio}</answer-audio></item>`;
    }
    return `<item><lesson-title>${esc(cat)}</lesson-title><chapter-title>Zdania</chapter-title>
<question-title><text><sentence>Uzupełnij zdanie.</sentence><translation lang="pl">Brakujące słowo po polsku: ${esc(it.gapPl)}</translation></text></question-title>
<question><p>${esc(it.before)}<spellpad correct="${esc(it.gap)}"></spellpad>${esc(it.after)}</p></question>
<answer><p>${esc(it.before)}<strong>${esc(it.gap)}</strong>${esc(it.after)}</p>${it.pl ? `<p class="ex">${esc(it.pl)}</p>` : ''}</answer>
<question-audio>false</question-audio><answer-audio>${audio}</answer-audio></item>`;
  }
  async media(id, letter) {
    const it = this.items.get(+id); if (letter !== 'a' || !it?.audio || !this.audioDir) return null;
    const n = +it.audio, d1 = 'D_' + String(Math.floor(n / 1000)).padStart(2, '0'), d2 = 'dd_' + String(Math.floor(n / 100)).padStart(3, '0');
    try { const f = await (await (await this.audioDir.dir(d1)).dir(d2)).file(it.audio + '.ogg'); return f ? new Blob([f], { type: 'audio/ogg' }) : null; } catch { return null; }
  }
  async image() { return null; }
}

/**
 * Postępy Henry'ego dla bazy: szuka w folderach profili najnowszego pliku <baza>.p.
 * Rekord 6.0: 72 bajty (id, pusto, daty od 8), 5.0: 64 bajty (daty od 4).
 * Daty: pierwsza nauka, ostatnia powtórka; dalej: powtórki, odstęp (dni), poprzedni odstęp, łatwość.
 */
export async function readHenryProgress(info) {
  const want = info.base.toLowerCase() + '.p'; let best = null;
  for await (const e of info.root.list()) {
    if (e.kind !== 'directory' || /^(db|bsslow|gfx|htm|but|lang|cw_|prezentacja|oldversion|backup)/i.test(e.name)) continue;
    const pd = await info.root.dir(e.name);
    for await (const x of pd.list()) if (x.kind === 'file' && x.name.toLowerCase() === want) {
      const f = await pd.file(x.name); if (!best || f.lastModified > best.file.lastModified) best = { file: f, profile: e.name };
    }
  }
  if (!best) return null;
  const buf = await best.file.arrayBuffer(), dv = new DataView(buf);
  const size = info.version === 6 ? 72 : 64, off = info.version === 6 ? 8 : 4, recs = [];
  for (let p = 0; p + size <= buf.byteLength; p += size) {
    // 6.0: bajty 48–53 równe 2 = słowo oznaczone jako znane/pominięte (Henry go nie powtarza)
    let known = false;
    if (info.version === 6) { known = true; for (let k = 48; k < 54; k++) if (dv.getUint8(p + k) !== 2) { known = false; break; } }
    recs.push({ known, key: dv.getInt32(p, true) % 100000, first: Math.round(dv.getFloat64(p + off, true)) - DELPHI, last: Math.round(dv.getFloat64(p + off + 8, true)) - DELPHI,
      reps: dv.getInt32(p + off + 16, true), ivl: dv.getInt32(p + off + 20, true), prev: dv.getInt32(p + off + 24, true),
      ef: dv.getFloat64(info.version === 6 ? p + 40 : p + 32, true) });
  }
  return { profile: best.profile, saved: best.file.lastModified, recs };
}
