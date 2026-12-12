// Sprawdzanie odpowiedzi: warianty (a|b), części opcjonalne brace(s), adnotacje (AmE), literówki.
export function norm(s) {
  return s.normalize('NFC').toLowerCase().replace(/[’‘`´]/g, "'").replace(/[“”„]/g, '"')
    .replace(/\s+/g, ' ').trim().replace(/[.!?,;:]+$/, '').trim();
}
/** Wszystkie poprawne formy z zapisu SuperMemo, np. "appal|appall (AmE)", "brace(s)". */
export function variants(correct) {
  const out = new Set();
  for (let v of correct.split('|')) {
    v = v.replace(/\s*\((?:AmE|BrE|US|UK|informal|formal)\)\s*/gi, ' ').trim();
    // nawiasy przyklejone do słowa: część opcjonalna, np. brace(s)
    let forms = [v];
    while (forms.some(f => /\w\(([^)\s]+)\)/.test(f)))
      forms = forms.flatMap(f => { const m = f.match(/(\w)\(([^)\s]+)\)/); if (!m) return [f];
        return [f.replace(m[0], m[1]), f.replace(m[0], m[1] + m[2])]; });
    // osobne słowa w nawiasie też są opcjonalne, np. "(to go) off the beaten track"
    while (forms.some(f => /\(([^)]+)\)/.test(f)))
      forms = forms.flatMap(f => { const m = f.match(/\(([^)]+)\)/); if (!m) return [f];
        return [f.replace(m[0], ' ').replace(/\s+/g, ' ').trim(), f.replace(m[0], m[1])]; });
    forms.forEach(f => out.add(norm(f)));
  }
  return [...out].filter(Boolean);
}
// odległość Damerau-Levenshteina (z przestawieniem sąsiednich liter)
export function dist(a, b) {
  const m = a.length, n = b.length; if (Math.abs(m - n) > 3) return 9;
  const d = Array.from({ length: m + 1 }, (_, i) => { const r = new Array(n + 1).fill(0); r[0] = i; return r; });
  for (let j = 0; j <= n; j++) d[0][j] = j;
  for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++) {
    const c = a[i - 1] === b[j - 1] ? 0 : 1;
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + c);
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
  }
  return d[m][n];
}
// --- oczywiste różnice, które nie są błędem
// pisownia brytyjska i amerykańska
const SPELL = { grey: 'gray', programme: 'program', programmes: 'programs', tyre: 'tire', tyres: 'tires', aluminium: 'aluminum', plough: 'plow',
  mould: 'mold', moult: 'molt', defence: 'defense', offence: 'offense', licence: 'license', pretence: 'pretense', pyjamas: 'pajamas', cosy: 'cozy',
  sceptic: 'skeptic', sceptical: 'skeptical', jewellery: 'jewelry', kerb: 'curb', cheque: 'check', storey: 'story', manoeuvre: 'maneuver',
  draught: 'draft', enrol: 'enroll', fulfil: 'fulfill', instil: 'instill', skilful: 'skillful', wilful: 'willful', ageing: 'aging', judgement: 'judgment',
  acknowledgement: 'acknowledgment', anaesthetic: 'anesthetic', encyclopaedia: 'encyclopedia', paediatric: 'pediatric', oestrogen: 'estrogen',
  foetus: 'fetus', diarrhoea: 'diarrhea', haemorrhage: 'hemorrhage', gaol: 'jail', whisky: 'whiskey', doughnut: 'donut', axe: 'ax' };
const ISE_STOP = new Set(['promise', 'exercise', 'precise', 'concise', 'paradise', 'expertise', 'enterprise', 'merchandise', 'compromise', 'surprise',
  'comprise', 'despise', 'devise', 'revise', 'supervise', 'televise', 'otherwise', 'likewise', 'clockwise', 'franchise', 'chastise', 'disguise',
  'premise', 'demise', 'treatise', 'advise', 'improvise', 'incise', 'excise', 'circumcise', 'reprise', 'surmise', 'apprise', 'arise', 'uprise']);
const DOUBLE_L = /^(travel|cancel|label|model|signal|fuel|level|marvel|quarrel|counsel|dial|total|equal|channel|tunnel|jewel|duel|rival|pedal|shovel|snorkel|swivel|panel|libel|grovel|revel|cruel|initial|refuel)l(ed|ing|er|ers|est)$/;
function spell(w) {
  if (SPELL[w]) return SPELL[w];
  if (DOUBLE_L.test(w)) return w.replace(DOUBLE_L, '$1$2');
  if (w.length >= 6) {
    w = w.replace(/our(s|ed|ing|ite|ites|able)?$/, 'or$1');
    const m = w.match(/^(.+)is(e|es|ed|ing|ation|ations|er|ers)$/);
    if (m && m[1].length >= 3 && !ISE_STOP.has(m[1] + 'ise')) w = m[1] + 'iz' + m[2];
    w = w.replace(/ys(e|es|ed|ing)$/, 'yz$1').replace(/ogue(s)?$/, 'og$1');
  }
  if (w.length >= 5) w = w.replace(/([tb])re(s|d)?$/, '$1er$2');
  return w;
}
const stripMarks = s => s.normalize('NFD').replace(/\p{M}/gu, '').replace(/ł/g, 'l').normalize('NFC');
// postać porównawcza: bez rodzajnika/„to” na początku, myślniki i spacje bez znaczenia, pisownia ujednolicona
function base(s) { return s.replace(/[‐‑‒–—―−]/g, '-').replace(/^(?:to|a|an|the)\s+/, '').split(/[\s\-/]+/).filter(Boolean); }
const canon = s => base(s).map(spell).join(' ');
const join = s => s.replace(/ /g, '');
const allow = len => len >= 10 ? 2 : len >= 4 ? 1 : 0;
/** Literówki słowo po słowie: zwraca liczbę poprawek albo -1, jeśli to już nie literówka. */
function typoEdits(x, v) {
  const a = x.split(' '), b = v.split(' ');
  if (a.length === b.length && a.length > 1) {
    let sum = 0;
    for (let i = 0; i < a.length; i++) { const d = dist(a[i], b[i]); if (d > allow(b[i].length)) return -1; sum += d; }
    return sum <= 3 ? sum : -1;
  }
  const d = dist(join(x), join(v));
  return d <= allow(join(v).length) ? d : -1;
}
/**
 * Ocena wpisanej odpowiedzi.
 * note: 'variant' (inna pisownia, np. brytyjska), 'spacing' (spacja/łącznik), 'diacritics' (bez polskich znaków)
 * @returns {{verdict:'ok'|'typo'|'synonym'|'wrong'|'empty', best:string, note?:string}}
 */
export function judge(input, correct, synonyms = []) {
  const x = norm(input), all = variants(correct), best = all[0] || '';
  if (!x) return { verdict: 'empty', best };
  if (all.includes(x)) return { verdict: 'ok', best: x };
  const cx = canon(x);
  for (const v of all) {
    const cv = canon(v);
    if (join(cv) !== join(cx)) continue;
    const bx = base(x), bv = base(v);
    if (bx.join('') !== bv.join('')) return { verdict: 'ok', best: v, note: 'variant' };
    return { verdict: 'ok', best: v, note: bx.join(' ') === bv.join(' ') ? undefined : 'spacing' };
  }
  for (const v of all) if (stripMarks(canon(v)) === stripMarks(cx) && stripMarks(v) !== v) return { verdict: 'typo', best: v, note: 'diacritics' };
  let bd = 99, bv = best;
  for (const v of all) { const d = typoEdits(cx, canon(v)); if (d >= 0 && d < bd) { bd = d; bv = v; } }
  if (bd < 99) return { verdict: 'typo', best: bv };
  if (synonyms.map(norm).includes(x)) return { verdict: 'synonym', best };
  return { verdict: 'wrong', best };
}
/** Różnice litera po litrze do podświetlenia literówki: [{ch, ok}] wg poprawnej formy. */
export function diffMarks(input, target) {
  const a = norm(input), b = target, m = a.length, n = b.length;
  const d = Array.from({ length: m + 1 }, (_, i) => Array.from({ length: n + 1 }, (_, j) => i + j * 0 + (i ? 0 : j)));
  for (let i = 0; i <= m; i++) d[i][0] = i;
  for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++)
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  const out = []; let i = m, j = n;
  while (j > 0) {
    if (i > 0 && d[i][j] === d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)) { out.push({ ch: b[j - 1], ok: a[i - 1] === b[j - 1] }); i--; j--; }
    else if (d[i][j] === d[i][j - 1] + 1) { out.push({ ch: b[j - 1], ok: false }); j--; }
    else i--;
  }
  return out.reverse();
}
