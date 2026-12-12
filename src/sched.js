// Planowanie powtórek: FSRS-5 (domyślnie), SM-2 i „Jak w SuperMemo UX” (SM-8: macierz OF z bazy). Oceny: 1 = Nie wiem, 2 = Prawie, 3 = Wiem.
const W = [0.40255, 1.18385, 3.173, 15.69105, 7.1949, 0.5345, 1.4604, 0.0046, 1.54575, 0.1192, 1.01925,
  1.9395, 0.11, 0.29605, 2.2698, 0.2315, 2.9898, 0.51655, 0.6621];
const DECAY = -0.5, FACTOR = 19 / 81, MAXI = 36500;
const clampD = d => Math.min(10, Math.max(1, d));
const D0 = g => clampD(W[4] - Math.exp(W[5] * (g - 1)) + 1);
export const retr = (t, S) => Math.pow(1 + FACTOR * t / S, DECAY);
const ivlFor = (S, r) => S / FACTOR * (Math.pow(r, 1 / DECAY) - 1);

// niewielki rozrzut terminów, żeby powtórki nie zbijały się w jeden dzień (stały dla strony)
function fuzz(i, seed) {
  if (i < 3) return i;
  const x = Math.sin(seed * 12.9898) * 43758.5453, f = x - Math.floor(x);
  const span = Math.max(1, Math.round(i * 0.05));
  return i + Math.round((f * 2 - 1) * span);
}
const dayInt = x => Math.min(MAXI, Math.max(1, Math.round(x)));

/** Stan startowy z danych SuperMemo: odstęp, zapomnienia, liczba powtórek. */
export function fromSm(ivl, lapses, reps) {
  return { S: Math.max(0.5, ivl), D: clampD(3 + 1.1 * lapses), ef: Math.max(1.3, 2.5 - 0.15 * lapses), n: ivl >= 6 ? 2 : 1 };
}

/**
 * Następny stan strony po ocenie.
 * rec: {s, due, last, i, S, D, ef, n, r, l, g}; zwraca nowy obiekt (rec bez zmian).
 */
export function grade(rec, g, today, algo = 'fsrs', retention = 0.9, seed = 0, ofm = null) {
  const isNew = !rec || !rec.s;
  const o = { ...(rec || {}), s: 1, last: today, r: (rec?.r || 0) + 1, l: (rec?.l || 0) + (g === 1 && !isNew ? 1 : 0), g: ((rec?.g || '') + g).slice(-5) };
  if (algo === 'smux') smux(rec, o, g, today, isNew, seed, ofm, retention);
  else if (algo === 'sm2') {
    const q = g === 1 ? 1 : g === 2 ? 3 : 4;
    let ef = rec?.ef ?? 2.5, n = isNew ? 0 : (rec.n ?? 1), i;
    if (q < 3) { n = 0; i = 1; } else { i = n === 0 ? 1 : n === 1 ? 6 : Math.round((rec.i || 1) * ef * (q === 3 ? 0.8 : 1)); n++; }
    ef = Math.max(1.3, ef + 0.1 - (5 - q) * (0.08 + (5 - q) * 0.02));
    if (isNew) i = g === 3 ? 2 : 1;
    o.ef = ef; o.n = n; o.i = dayInt(fuzz(i, seed));
    // FSRS liczymy równolegle, żeby zmiana algorytmu nie gubiła historii
    const f = fsrsStep(rec, g, today, isNew, retention); o.S = f.S; o.D = f.D;
  } else {
    const f = fsrsStep(rec, g, today, isNew, retention);
    o.S = f.S; o.D = f.D; o.i = f.i;
    const q = g === 1 ? 1 : g === 2 ? 3 : 4, ef = rec?.ef ?? 2.5;
    o.ef = Math.max(1.3, ef + 0.1 - (5 - q) * (0.08 + (5 - q) * 0.02)); o.n = g === 1 ? 0 : (rec?.n || 0) + 1;
    o.i = dayInt(fuzz(o.i, seed));
  }
  o.due = today + o.i;
  return o;
}
/**
 * Jak w SuperMemo UX (odtworzone z bazy użytkownika: 278 ocen jednej sesji, macierz OF z Courses.OptRec).
 * - Wiem/Prawie: odstęp = faktyczny odstęp × OF[wiersz A-Factora][kategoria+1]; druga powtórka po zapomnieniu bierze kolumnę 2.
 *   Zgodność z SuperMemo (tests/smux-replay.mjs): Wiem 81% w granicach ±10% lub ±1 dnia, Nie wiem 81% ten sam dzień, 100% ±1 dzień.
 * - Nie wiem: odstęp = OF[liczba zapomnień][0] (1,65–1,9 dnia, czyli 1–3 dni), powtórki liczone od nowa.
 * - Nowa strona: Wiem 2 dni, Prawie i Nie wiem 1 dzień; A-Factor startowy 3 (jak w SuperMemo).
 * Bez macierzy z bazy (kurs nieprzekonwertowany) używamy macierzy zastępczej o podobnym kształcie.
 */
const ofAt = (m, row, col) => (m ? m[row * 20 + col] : col === 0 ? 1650 + 13 * row : col === 1 ? 1200 + 300 * row : 1200 + 300 * row / (1 + (col - 1) * 0.9)) / 1000;
const aRow = A => Math.max(0, Math.min(19, Math.floor(((A || 3) - 1.2) / 0.3 + 1e-9)));
// niewielki rozrzut ±5% (SuperMemo losuje szerzej, ale wtedy trudniej trafić w jego termin), stały dla strony i dnia
function smuxSpread(i, seed, today) {
  if (i < 3) return i;
  const x = Math.sin((seed + today * 7.31) * 12.9898) * 43758.5453, f = x - Math.floor(x);
  return i * (0.95 + 0.1 * f);
}
function smux(rec, o, g, today, isNew, seed, ofm, ret) {
  const f = fsrsStep(rec, g, today, isNew, ret); o.S = f.S; o.D = f.D; // FSRS równolegle, żeby zmiana trybu nie gubiła historii
  let A = rec?.A ?? 3, rc = rec?.rc ?? 0, i;
  if (isNew) { i = g === 3 ? 2 : 1; rc = 1; o.r = 1; }
  else if (g === 1) { i = Math.round(ofAt(ofm, Math.min(19, o.l), 0)) || 1; o.r = 1; }
  else {
    const used = Math.max(1, rec.last != null ? today - rec.last : rec.i || 1);
    const col = (rec.r || 0) <= 1 ? 2 : Math.min(19, rc + 1);
    i = used * ofAt(ofm, aRow(A), col); rc = col;
    if (g === 3) A = Math.max(1.2, A * 0.975); // po Wiem A-Factor powoli spada (tak było w bazie przy zapominaniu ~19%)
    i = smuxSpread(i, seed, today);
  }
  o.A = A; o.rc = rc; o.i = dayInt(i);
  const q = g === 1 ? 1 : g === 2 ? 3 : 4, ef = rec?.ef ?? 2.5;
  o.ef = Math.max(1.3, ef + 0.1 - (5 - q) * (0.08 + (5 - q) * 0.02)); o.n = g === 1 ? 0 : (rec?.n || 0) + 1;
}
function fsrsStep(rec, g, today, isNew, ret) {
  if (isNew || !rec.S) {
    const S = W[g - 1], D = D0(g);
    return { S, D, i: dayInt(ivlFor(S, ret)) };
  }
  const t = Math.max(0, today - (rec.last ?? today)), S = rec.S, D = rec.D ?? 5, R = retr(t, S);
  const dD = -W[6] * (g - 3), D1 = D + dD * (10 - D) / 9, D2 = clampD(W[7] * D0(4) + (1 - W[7]) * D1);
  let S2;
  if (g === 1) S2 = Math.min(S, W[11] * Math.pow(D, -W[12]) * (Math.pow(S + 1, W[13]) - 1) * Math.exp(W[14] * (1 - R)));
  else S2 = S * (Math.exp(W[8]) * (11 - D) * Math.pow(S, -W[9]) * (Math.exp(W[10] * (1 - R)) - 1) * (g === 2 ? W[15] : 1) + 1);
  if (t === 0 && g > 1) S2 = Math.max(S2, S); // powtórka tego samego dnia nie skraca
  let i = dayInt(ivlFor(S2, ret));
  if (g === 1) i = Math.min(i, 2) || 1;
  return { S: S2, D: D2, i };
}
/** Podgląd odstępów dla trzech przycisków (bez rozrzutu). */
export function preview(rec, today, algo, retention, ofm = null) {
  const out = {};
  for (const g of [1, 2, 3]) out[g] = grade(rec, g, today, algo, retention, 0, ofm).i;
  if (out[2] > out[3]) out[2] = out[3];
  if (out[3] <= out[2] && rec?.s) out[3] = out[2] + 1;
  return out;
}
