// Zgodność trybów Rytmu z SuperMemo UX na prawdziwej sesji.
// Użycie: node tests/smux-replay.mjs <rytm-analiza.json>  (plik z Ustawienia → „Porównaj dwie bazy i zapisz plik”)
import { readFileSync } from 'node:fs';
import { grade, fromSm } from '../src/sched.js';
import { readOptRec } from '../src/smdb.js';
const d = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const ct = d.tables.Courses, cc = ['rowid', ...ct.colsA], ofm = new Map();
for (const r of ct.allA) { const v = r[cc.indexOf('OptRec')]; if (typeof v === 'string' && v.startsWith('b64:')) ofm.set(r[cc.indexOf('Id')], readOptRec(Uint8Array.from(Buffer.from(v.slice(4), 'base64')))); }
const t = d.tables.Items, C = ['rowid', ...t.colsA], obj = r => Object.fromEntries(C.map((c, i) => [c, r[i]]));
const G = { 5: 3, 3: 2, 0: 1 }, res = {};
for (const [ra, rb] of t.changed) {
  const a = obj(ra), b = obj(rb); if (a.Status !== 1 || b.Status !== 1) continue;
  const g = G[(b.Grades || 0) % 16]; if (!g) continue;
  const today = b.LastRepetition, f = fromSm(a.NewInterval, a.Lapses, a.Repetitions);
  const rec = { s: 1, due: a.NextRepetition, last: a.LastRepetition, i: a.NewInterval, S: f.S, D: f.D, ef: f.ef, n: f.n, r: a.Repetitions, l: a.Lapses, g: '', A: a.AFactor, rc: a.RepetitionsCategory };
  for (const algo of ['smux', 'fsrs', 'sm2']) {
    const p = grade(rec, g, today, algo, 0.9, a.PageNum, ofm.get(a.CourseId)).i, n = b.NewInterval;
    const k = res[algo + ' ' + g] ||= { n: 0, ok: 0, same: 0 }; k.n++;
    if (p === n) k.same++; if (Math.abs(p - n) <= Math.max(1, 0.1 * n)) k.ok++;
  }
}
const name = { 1: 'Nie wiem', 2: 'Prawie', 3: 'Wiem' };
for (const [k, v] of Object.entries(res).sort()) { const [algo, g] = k.split(' ');
  console.log(algo.padEnd(5), name[g].padEnd(9), `n=${String(v.n).padStart(3)}  ten sam dzień ${String(Math.round(v.same / v.n * 100)).padStart(3)}%  ±10% lub ±1 dzień ${String(Math.round(v.ok / v.n * 100)).padStart(3)}%`); }
