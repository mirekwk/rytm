// Rytm — nauka z kursów SuperMemo: plan dnia, powtórki, utrwalenia, terminarz, notatki.
import { handleDir, fileListDir, findCourses, Course, courseOutline } from './course.js';
import { findHenry, HenryCourse, readHenryProgress } from './henry.js';
import { renderItem } from './render.js';
import { readSmDb, diffDbs, todayNum, dayDate } from './smdb.js';
import { kvGet, kvSet, pref, permitted } from './store.js';
import { Progress, FILE } from './progress.js';
import { preview } from './sched.js';

const $ = (s, r = document) => r.querySelector(s);
const h = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
const fmt = n => n.toLocaleString('pl-PL');
const days = n => n === 1 ? '1 dzień' : fmt(n) + ' dni';
const shortDays = n => n < 30 ? days(n) : n < 365 ? Math.round(n / 30.4) + ' mies.' : (n / 365).toFixed(n < 3650 ? 1 : 0).replace('.', ',') + ' r.';
const main = $('#main');
const S = { root: null, rootHandle: null, dbHandle: null, dataHandle: null, courses: [], byGuid: new Map(), prog: new Progress(),
  cur: null, tree: null, node: null, view: null, phase: 'ask', task: null, skip: new Set(), urls: [], last: null };
const SUB = { 1: 'Powiedz słowo', 2: 'Uzupełnij zdanie', 3: 'Wybierz słowo', 4: 'Wybierz definicję', 5: 'Posłuchaj i powiedz', 6: 'Posłuchaj i uzupełnij' };
const GRADE = { 1: 'Nie wiem', 2: 'Prawie', 3: 'Wiem' };
const hasFSA = 'showDirectoryPicker' in window;
// algorytm osobno dla kursów SuperMemo i dla Profesora Henry'ego
const algoOf = c => c?.henry ? pref.get('algoHenry', pref.get('algo', 'fsrs')) : pref.get('algoSM', pref.get('algo', 'smux'));
const opts = c => ({ algo: algoOf(c), retention: pref.get('ret', 90) / 100 });
const algoName = a => a === 'fsrs' ? 'FSRS' : a === 'smux' ? 'jak w SuperMemo UX' : 'SM-2';
const T = () => todayNum();

// ---------- drobiazgi
function applyTheme() { const t = pref.get('theme', 'auto'); if (t === 'auto') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = t; }
applyTheme();
// wielkości elementów (zmienne CSS, zapamiętane)
const SIZES = { qs: [100, v => v / 100, v => v + '%'], ui: [100, v => v / 100, v => v + '%'], sheetw: [1180, v => v + 'px', v => v + ' px'],
  side: [320, v => v + 'px', v => v + ' px'], planh: [42, v => v + '%', v => v + '%'] };
const sizeKey = k => 'size.' + (k === 'sheetw' ? 'sheetL' : k); // szerokość kartki: nowy klucz, bo domyślnie jest teraz szeroka
function applySizes() { for (const [k, [d, css]] of Object.entries(SIZES)) document.documentElement.style.setProperty('--' + k, css(pref.get(sizeKey(k), d))); }
applySizes();
let toastEl;
function toast(msg, action, ms = 4000) {
  toastEl?.remove(); const t = toastEl = h('div', 'toast'); t.setAttribute('role', 'status'); t.append(h('span', '', msg));
  if (action) { const b = h('button', 'link', action.label); b.type = 'button'; b.onclick = () => { t.remove(); action.fn(); }; t.append(b); }
  document.body.append(t); setTimeout(() => t.remove(), ms);
}
function ask(title, text, yes = 'Tak') {
  const d = $('#ask'); $('#askT').textContent = title; $('#askP').textContent = text; $('#askYes').textContent = yes;
  d.showModal(); return new Promise(ok => d.addEventListener('close', () => ok(d.returnValue === 'yes'), { once: true }));
}
const dots = () => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 60 12'); s.setAttribute('aria-hidden', 'true');
  s.innerHTML = '<circle cx="5" cy="6" r="4" fill="currentColor"/><circle cx="17" cy="6" r="4" fill="currentColor"/><circle cx="35" cy="6" r="4" fill="currentColor"/><circle cx="55" cy="6" r="4" fill="var(--hl)"/>'; return s; };
$('#brand').prepend(dots());
const btn = (label, fn, cls = '') => { const b = h('button', 'btn ' + cls, label); b.type = 'button'; b.onclick = fn; return b; };
const row = (...b) => { const r = h('div', 'row'); r.append(...b.filter(Boolean)); return r; };
function chrome(on) { $('#side').hidden = !on; $('#nav').hidden = !on; $('#sideBtn').hidden = !on; $('#gs').hidden = !on; $('#app').classList.toggle('full', !on); }
function setView(...nodes) { closeAudio(); learnMode(false); S.view = null; S.node = null; main.replaceChildren(...nodes); main.scrollTop = 0; }
/** Ekran nauki: duża kartka na całą szerokość, panel boczny schowany (chyba że użytkownik go wysunie). */
function learnMode(on) { document.body.classList.toggle('learn', on); document.body.classList.toggle('side-on', on && pref.get('learnSide', false)); }

// ---------- start
async function boot() {
  S.rootHandle = await kvGet('coursesDir'); S.dbHandle = await kvGet('smdbFile'); S.dataHandle = await kvGet('dataDir');
  S.henryHandles = (await kvGet('henryDirs')) || [];
  if (!S.rootHandle) { await S.prog.load(null); return welcome(); }
  const rootOk = await permitted(S.rootHandle, false), dataOk = !S.dataHandle || await permitted(S.dataHandle, false, 'readwrite');
  if (rootOk && dataOk) await start(); else resume();
}
async function start() {
  const dataOk = S.dataHandle && await permitted(S.dataHandle, false, 'readwrite');
  await S.prog.load(dataOk ? S.dataHandle : null);
  await openRoot(handleDir(S.rootHandle));
  migrate();
}
/** Przejście ze starego zapisu (plik na kurs) na jeden plik. */
async function migrate() {
  if (!S.prog.legacy.length || !S.prog.dir) return;
  await S.prog.writeAll();
  const n = S.prog.legacy.length;
  const ok = await ask('Jeden plik z postępami', `Rytm zapisuje teraz wszystkie postępy w jednym pliku „${FILE}” w folderze „${S.prog.dir.name}”. Wszystko z ${n} starych plików rytm-….json jest już w nim. Usunąć stare pliki?`, 'Usuń stare pliki');
  if (ok) { const k = await S.prog.removeLegacy(); toast(`Usunięto ${k} ${k === 1 ? 'plik' : k < 5 ? 'pliki' : 'plików'}. Postępy są w „${FILE}”.`); }
}
function welcomeShell(title) {
  chrome(false); const w = h('section', 'welcome'); const t = h('h1'); const d = dots(); d.classList.add('dots'); t.append(d, title); w.append(t); return w;
}
function welcome() {
  const w = welcomeShell('Twoje kursy SuperMemo, w przeglądarce');
  w.append(h('p', '', 'Wskaż folder, w którym trzymasz kursy (pliki course.smpak i course.smdif). Rytm czyta je na miejscu, nic nie kopiuje i nic nie wysyła.'),
    row(btn('Wybierz folder z kursami', pickRoot, 'main')),
    h('small', '', hasFSA ? 'Chrome zapamięta folder, więc następnym razem wystarczy jedno kliknięcie.' : 'Ta przeglądarka nie zapamiętuje folderów. Najlepiej działa Chrome lub Edge.'));
  setView(w);
}
function resume() {
  const w = welcomeShell('Witaj z powrotem');
  w.append(h('p', '', 'Chrome prosi o potwierdzenie dostępu do Twoich folderów.'),
    row(btn('Otwórz Rytm', async () => {
      if (!(await permitted(S.rootHandle, true))) return toast('Bez zgody nie mogę odczytać kursów.');
      if (S.dataHandle && !(await permitted(S.dataHandle, true, 'readwrite'))) toast('Bez zgody na folder postępów zapisuję tylko w przeglądarce.');
      for (const hd of S.henryHandles) await permitted(hd, true).catch(() => false);
      await start();
    }, 'main'), btn('Wybierz inny folder z kursami', pickRoot)),
    h('small', '', 'W oknie Chrome wybierz „Zezwalaj przy każdej wizycie”, a ten krok zniknie.'));
  setView(w);
}
async function pickRoot() {
  if (hasFSA) {
    try { const hd = await showDirectoryPicker({ id: 'rytm-kursy', mode: 'read' }); S.rootHandle = hd; await kvSet('coursesDir', hd); if (!S.prog.courses.size) await S.prog.load(null); await openRoot(handleDir(hd)); }
    catch (e) { if (e.name !== 'AbortError') toast('Nie udało się otworzyć folderu: ' + e.message); }
  } else {
    const inp = h('input'); inp.type = 'file'; inp.webkitdirectory = true;
    inp.onchange = async () => { if (inp.files.length) { if (!S.prog.courses.size) await S.prog.load(null); openRoot(fileListDir(inp.files)); } }; inp.click();
  }
}
async function pickData() {
  try {
    const hd = await showDirectoryPicker({ id: 'rytm-postepy', mode: 'readwrite' });
    S.dataHandle = hd; await kvSet('dataDir', hd);
    const had = S.prog.courses.size; const old = S.prog.courses;
    S.prog.courses = new Map(); S.prog.cache.clear(); await S.prog.load(hd);
    for (const [g, c] of old) if (!S.prog.courses.has(g) || (c.saved || 0) > (S.prog.courses.get(g).saved || 0)) S.prog.courses.set(g, c);
    await S.prog.writeAll(); refreshSettings(); refreshAll(); migrate();
    toast(had ? 'Postępy zapisane w wybranym folderze.' : 'Folder na postępy ustawiony.');
  } catch (e) { if (e.name !== 'AbortError') toast('Nie udało się otworzyć folderu: ' + e.message); }
}
S.prog.onSaveError = e => toast('Nie udało się zapisać pliku postępów (' + e.message + '). Kopia jest w przeglądarce.');

// ---------- kursy
async function openRoot(dir) {
  S.root = dir; S.courses = []; S.byGuid.clear();
  const w = welcomeShell('Szukam kursów…'); const p = h('p', '', ''); w.append(p); setView(w);
  try {
    const found = await findCourses(dir, n => p.textContent = `Znalezione: ${n}`);
    for (const info of found) {
      try { const c = await Course.open(info); c.meta = await c.head(); if (!c.meta?.guid) continue; c.guid = c.meta.guid.toLowerCase();
        if (S.byGuid.has(c.guid)) continue; S.courses.push(c); S.byGuid.set(c.guid, c);
        const cp = S.prog.get(c.guid, c.meta.title); if (!cp.importedAt && !cp.rytmReviews && c.meta.perDay) cp.perDay = c.meta.perDay; }
      catch (e) { console.warn(info.path, e); }
    }
  } catch (e) { p.textContent = 'Nie udało się przejrzeć folderu: ' + e.message; return; }
  await loadHenry();
  sortCourses();
  if (!S.courses.length) {
    const w2 = welcomeShell('Nie widzę tu kursów');
    w2.append(h('p', '', `W folderze „${dir.name}” nie ma kursów SuperMemo. Wybierz folder, w którym są podfoldery z plikami course.smpak.`), row(btn('Wybierz inny folder', pickRoot, 'main')));
    return setView(w2);
  }
  chrome(true); today();
}
const cpOf = c => S.prog.get(c.guid, c.meta.title);
/** Kolejność kursów jak w menu SuperMemo (MenuOrder z bazy), potem pozostałe alfabetycznie. */
function sortCourses() {
  const m = c => cpOf(c).menu ?? 1e6;
  S.courses.sort((a, b) => m(a) - m(b) || a.meta.title.localeCompare(b.meta.title, 'pl'));
}
async function treeOf(c) { if (!c.tr) c.tr = await c.tree(); return c.tr; }
const itemName = id => `item${String(id).padStart(5, '0')}.xml`;
const hasItem = c => id => c.has(itemName(id));
/** Liczby na dziś dla kursu: powtórki, nowe, utrwalenia, % przerobionych. */
function counts(c) {
  const cp = cpOf(c), t = T(); cp.roll(t);
  const due = cp.due(t).filter(id => !S.skip.has(c.guid + ':' + id)).length;
  let nw = cp.newLeft();
  if (c.tr) nw = cp.newPages(c.tr, hasItem(c), nw).filter(id => !S.skip.has(c.guid + ':' + id)).length;
  else if (cp.total && cp.done() >= cp.total) nw = 0;
  if (c.tr && !cp.total) cp.total = c.tr.order.filter(n => cp.enabledSub(n.parent?.sub === 1000 ? n.sub : 0) && !cp.pages.get(n.id)?.dis).length;
  const pct = cp.total ? Math.min(100, cp.done() / cp.total * 100) : 0;
  const list = cp.list.filter(id => !S.skip.has(c.guid + ':' + id)).length;
  return { due, nw, drill: cp.drill.length, list, pct };
}
const work = k => k.due + k.list + k.nw + k.drill;
const pctTxt = p => p.toLocaleString('pl-PL', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + '%';

// ---------- Plan nauki (lewy panel)
function renderPlan() {
  const ul = $('#plan'); ul.replaceChildren();
  for (const c of S.courses) {
    const k = counts(c), li = h('li', c === S.cur ? 'on' : ''), b = h('button', 'pc'); b.type = 'button';
    const tot = work(k);
    b.append(h('span', 't', c.meta.title), h('span', 'n' + (tot ? '' : ' zero'), tot ? fmt(tot) : '✓'));
    b.onclick = () => { learn(c); closeSide(); document.body.classList.remove('plan-open'); };
    li.append(b);
    if (c === S.cur) {
      const sub = h('ul', 'phases');
      for (const [key, label, n] of [['due', 'Powtórki', k.due], ['list', 'Moja lista', k.list], ['new', 'Nowy materiał', k.nw], ['drill', 'Utrwalenia', k.drill]]) {
        if (key === 'list' && !n) continue;
        const x = h('li'), xb = h('button', S.task?.kind === key ? 'cur' : ''); xb.type = 'button';
        xb.append(h('i', 'ph ' + key), label, h('b', '', fmt(n))); xb.disabled = !n;
        if (S.lock?.guid === c.guid && S.lock.kind === key) xb.classList.add('locked');
        xb.onclick = () => { learn(c, key); closeSide(); document.body.classList.remove('plan-open'); }; x.append(xb); sub.append(x);
      }
      li.append(sub);
    }
    ul.append(li);
  }
}

/** Wybór zakresu nowych słów (jak filtr w SuperMemo): wszystkie albo tylko jeden zestaw, np. CAE. */
function subsetPick(c, cp) {
  const s = h('select', 'subset'); s.setAttribute('aria-label', 'Nowe słowa w kursie ' + c.meta.title);
  s.append(new Option('Wszystkie słowa', '0'));
  for (const x of c.meta.subsets) s.append(new Option('Tylko ' + x.name, String(x.id)));
  s.value = String(cp.subset || 0);
  s.title = 'Z jakiego zakresu brać nowe słowa. Powtórki obejmują wszystko, czego już się uczysz.';
  s.onchange = async () => { cp.subset = +s.value; S.prog.save(cp); await treeOf(c); today();
    toast(cp.subset ? `${c.meta.title}: nowe słowa tylko z zestawu ${c.meta.subsets.find(x => x.id === cp.subset).name}, w kolejności kursu.` : `${c.meta.title}: nowe słowa z całego kursu.`); };
  return s;
}

// ---------- Na dzisiaj masz zaplanowane
function today() {
  chrome(true); S.task = null;
  const sec = h('section', 'today');
  const d = new Date();
  sec.append(h('p', 'date', d.toLocaleDateString('pl-PL', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })), h('h1', '', 'Na dzisiaj masz zaplanowane'));
  const anyImport = [...S.prog.courses.values()].some(c => c.importedAt);
  if (!anyImport) {
    const n = h('div', 'hint'); n.append(h('b', '', 'Masz postępy w SuperMemo?'), h('span', '', ' Wczytaj je, a Rytm przejmie Twoje terminy powtórek i notatki.'), btn('Wczytaj z SuperMemo', () => importDb(true), 'small'));
    sec.append(n);
  } else if (!S.dataHandle && hasFSA) {
    const n = h('div', 'hint'); n.append(h('b', '', 'Gdzie zapisywać postępy?'), h('span', '', ' Teraz są tylko w przeglądarce. Wskaż folder, a Rytm zapisze je w plikach.'), btn('Wybierz folder', pickData, 'small'));
    sec.append(n);
  }
  const tbl = h('table', 'plan-t'); const th = h('thead'); const hr = h('tr');
  const anyList = S.courses.some(c => cpOf(c).list.length);
  for (const [t, cls] of [['Kurs', ''], ['Powtórki', 'num'], ...(anyList ? [['Moja lista', 'num']] : []), ['Nowe', 'num'], ['Utrwalenia', 'num'], ['Przerobiono', 'num pct'], ['Nowych dziennie', 'num lim']]) hr.append(h('th', cls, t));
  th.append(hr); tbl.append(th);
  const tb = h('tbody'); let sum = { due: 0, nw: 0, drill: 0, list: 0 };
  for (const c of S.courses) {
    const k = counts(c), cp = cpOf(c), tr = h('tr');
    sum.due += k.due; sum.nw += k.nw; sum.drill += k.drill; sum.list += k.list;
    const name = h('td', 'name'); const nb = h('button', 'link0', c.meta.title); nb.type = 'button'; nb.onclick = () => learn(c); name.append(nb);
    if (c.meta.subsets?.length) name.append(subsetPick(c, cp));
    const cell = (v, cls = '') => h('td', 'num ' + cls + (v ? '' : ' zero'), fmt(v));
    const pc = h('td', 'num pct'); const bar = h('span', 'pbar'); const fill = h('i'); fill.style.width = k.pct + '%'; bar.append(fill); pc.append(h('span', '', pctTxt(k.pct)), bar);
    const lim = h('td', 'num lim'); const st = h('span', 'step');
    const minus = h('button', '', '−'), plus = h('button', '', '+'), val = h('output', '', String(cp.perDay));
    minus.type = plus.type = 'button'; minus.setAttribute('aria-label', 'Mniej nowych stron dziennie'); plus.setAttribute('aria-label', 'Więcej nowych stron dziennie');
    const setL = v => { cp.perDay = Math.max(0, Math.min(200, v)); S.prog.save(cp); today(); };
    minus.onclick = () => setL(cp.perDay - (cp.perDay > 20 ? 5 : 1)); plus.onclick = () => setL(cp.perDay + (cp.perDay >= 20 ? 5 : 1));
    st.append(minus, val, plus); lim.append(st);
    tr.append(name, cell(k.due, 'due'), ...(anyList ? [cell(k.list)] : []), cell(k.nw), cell(k.drill), pc, lim); tb.append(tr);
  }
  tbl.append(tb);
  const tf = h('tfoot'); const fr = h('tr'); fr.append(h('td', 'name', 'Razem'), h('td', 'num', fmt(sum.due)), ...(anyList ? [h('td', 'num', fmt(sum.list))] : []), h('td', 'num', fmt(sum.nw)), h('td', 'num', fmt(sum.drill)), h('td'), h('td')); tf.append(fr); tbl.append(tf);
  const wrap = h('div', 'tbl'); wrap.append(tbl); sec.append(wrap);
  const total = sum.due + sum.nw + sum.drill + sum.list;
  const go = btn(total ? 'Rozpocznij' : 'Na dziś wszystko zrobione', () => learnNext(), 'main big'); go.disabled = !total; go.id = 'startBtn';
  sec.append(row(go, btn('Terminarz', calendar)));
  sec.append(h('p', 'mute small', total ? `Najpierw powtórki, potem nowy materiał, na końcu utrwalenia stron, które dziś sprawiły kłopot. Algorytm: SuperMemo ${algoName(algoOf(null))}, Henry ${algoName(algoOf({ henry: true }))}.` : 'Wróć jutro albo zajrzyj do terminarza.'));
  S.cur = null; renderPlan(); $('#where').textContent = ''; $('#toc').replaceChildren(); $('#rep').replaceChildren(h('p', 'mute', 'Wybierz kurs z planu.'));
  setView(sec); go.focus({ preventScroll: true });
}
$('#brand').onclick = () => S.root && today();
$('#navToday').onclick = () => S.root && today();
$('#navCal').onclick = () => S.root && calendar();

// ---------- nauka
async function useCourse(c) {
  if (S.cur === c && c.tr) return;
  S.cur = c; await treeOf(c); S.tree = c.tr;
  $('#where').textContent = c.meta.title; buildToc();
}
/** Następna strona do nauki w kursie: powtórki -> Moja lista -> nowe -> utrwalenia.
 *  Wybrany etap (only) zostaje, aż się skończy; dopiero wtedy wracamy do zwykłej kolejności. */
async function learn(c, only) {
  await useCourse(c);
  const cp = cpOf(c), t = T(); cp.roll(t);
  const okItem = hasItem(c);
  const free = id => {
    if (S.skip.has(c.guid + ':' + id)) return false;
    if (!okItem(id)) { S.skip.add(c.guid + ':' + id); S.missing = (S.missing || 0) + 1; clearTimeout(S.missT);
      S.missT = setTimeout(() => toast(`Pominięto ${fmt(S.missing)} ${S.missing === 1 ? 'stronę' : 'stron'}: brak ich w plikach kursu (sprawdź pliki smpak i smdif).`, null, 6000), 300); return false; }
    return true;
  };
  let id, kind;
  if (!only || only === 'due') { id = cp.due(t).find(free); kind = 'due'; }
  if (!id && (!only || only === 'list')) { id = cp.list.find(free); kind = 'list'; }
  if (!id && (!only || only === 'new') && cp.newLeft() > 0) { id = cp.newPages(S.tree, okItem, cp.newLeft() + 20).find(free); kind = 'new'; }
  if (!id && (!only || only === 'drill')) { id = cp.drill.find(free); kind = 'drill'; }
  if (!id) {
    if (only) { const names = { due: 'Powtórki', list: 'Moja lista', new: 'Nowy materiał', drill: 'Utrwalenia' };
      toast(`${names[only]}: wszystko zrobione w tym kursie.`); S.lock = null; return learn(c); }
    return learnNext(c);
  }
  S.lock = only ? { guid: c.guid, kind: only } : null;
  S.task = { kind, guid: c.guid };
  await showPage(S.tree.byId.get(id) || { id, ix: -1, name: 'Strona ' + id });
}
/** Przechodzi do następnego kursu z pracą na dziś (albo kończy dzień). */
async function learnNext(after) {
  const list = S.courses, i0 = after ? list.indexOf(after) : -1;
  for (let k = 1; k <= list.length; k++) {
    const c = list[(i0 + k + list.length) % list.length];
    if (c === after) continue;
    if (work(counts(c))) return learn(c);
  }
  doneDay();
}
function doneDay() {
  const t = T(); let r = 0, n = 0, l = 0;
  for (const cp of S.prog.courses.values()) { const x = cp.hist[t]; if (x) { r += x.r; n += x.n; l += x.l; } }
  const w = h('section', 'today');
  w.append(h('p', 'date', 'Koniec na dziś'), h('h1', '', 'Wszystko zrobione'),
    h('p', 'lead', r + n ? `Dzisiaj: ${fmt(r)} ${r === 1 ? 'powtórka' : 'powtórek'}, ${fmt(n)} ${n === 1 ? 'nowa strona' : 'nowych stron'}${l ? `, zapomniane: ${l}` : ''}.` : 'Na dziś nie ma nic do zrobienia.'),
    row(btn('Terminarz', calendar, 'main'), btn('Plan na dziś', today)));
  leaveCourse(); setView(w);
}

// ---------- spis treści
function stOf(id) {
  const r = S.cur && cpOf(S.cur).pages.get(id); if (!r) return null;
  if (r.dis) return 'dis'; if (r.s === 3) return 's3'; if (r.s === 1) return r.due <= T() ? 'due' : 's1'; return null;
}
const ST_LABEL = { s1: 'w nauce', due: 'na dziś', s3: 'trwale pamiętana', dis: 'wyłączona' };
function label(n) {
  if (n.sub === 1000 && n.kw) return [n.kw, n.pos];
  if (n.type === 'exercise' && SUB[n.sub] && n.parent?.sub === 1000) return [SUB[n.sub]];
  if (n.type === 'exercise' && n.kw && n.kw !== n.name) return [n.kw];
  return [n.name.replace(/^-\s*/, '') || ('Strona ' + n.id)];
}
function nodeEl(n) {
  const li = h('li'), b = h('button'); b.type = 'button';
  const [t, small] = label(n); b.append(t); if (small) b.append(h('small', '', small));
  if (n.type === 'exercise') {
    li.className = 'pg'; b.dataset.id = n.id;
    const cp = cpOf(S.cur); if (!cp.enabledSub(n.parent?.sub === 1000 ? n.sub : 0)) li.classList.add('off');
    const st = stOf(n.id); if (st) { const d = h('span', 'st ' + st); d.title = ST_LABEL[st]; b.append(d); if (st === 'dis') li.classList.add('off'); }
    b.onclick = () => { browse(n); closeSide(); };
  } else {
    li.className = 'grp' + (n.sub === 1000 ? ' word' : '');
    b.setAttribute('aria-expanded', 'false'); b.onclick = () => toggle(li, n);
  }
  li._n = n; li.append(b); return li;
}
function toggle(li, n, force) {
  const open = force ?? !li.classList.contains('open');
  li.classList.toggle('open', open); li.firstChild.setAttribute('aria-expanded', open);
  let ul = li.querySelector(':scope > ul');
  if (open && !ul) { ul = h('ul'); for (const k of n.kids) ul.append(nodeEl(k)); li.append(ul); }
  if (ul) ul.hidden = !open; return ul;
}
function buildToc() {
  const ul = h('ul'); const top = S.tree.root.kids.length === 1 && S.tree.root.kids[0].kids.length ? S.tree.root.kids[0].kids : S.tree.root.kids;
  for (const k of top) if (k.kids.length || k.type === 'exercise') ul.append(nodeEl(k));
  $('#toc').replaceChildren(ul);
}
function revealInToc(n) {
  if (!n.parent) return;
  const chain = []; for (let p = n.parent; p && p.id; p = p.parent) chain.unshift(p);
  let scope = $('#toc > ul'); if (!scope) return;
  for (const p of chain) { const li = [...scope.children].find(x => x._n === p); if (!li) break; scope = toggle(li, p, true); }
  $('#toc [aria-current]')?.removeAttribute('aria-current');
  const b = $(`#toc .pg > button[data-id="${n.id}"]`);
  if (b) { b.setAttribute('aria-current', 'page'); const st = stOf(n.id); const d = b.querySelector('.st'); if (d) d.className = 'st ' + (st || ''); b.scrollIntoView({ block: 'nearest' }); }
}
function closeSide() { $('#side').classList.remove('open'); }
$('#sideBtn').onclick = () => {
  if (document.body.classList.contains('learn') && matchMedia('(min-width: 901px)').matches) { const on = !pref.get('learnSide', false); pref.set('learnSide', on); learnMode(true); if (on) revealInToc(S.node || {}); }
  else $('#side').classList.toggle('open');
};

/** Strona otwarta ze spisu treści: oceniamy ją tylko, jeśli jest dziś w planie. */
function browse(n) {
  const cp = cpOf(S.cur), r = cp.pages.get(n.id), t = T();
  let kind = 'browse';
  if (cp.list.includes(n.id)) kind = 'list';
  else if (cp.drill.includes(n.id)) kind = 'drill';
  else if (r?.s === 1 && r.due <= t && !r.dis) kind = 'due';
  else if ((!r || (!r.s && !r.dis)) && cp.newLeft() > 0 && cp.enabledSub(n.parent?.sub === 1000 ? n.sub : 0) && cp.inSubset(n)) kind = 'new';
  S.task = { kind, guid: S.cur.guid }; showPage(n);
}

// ---------- strona
// tła kategorii z kursów SuperMemo (images/NNNNN_1024.png); kilka różnych na kurs, więc trzymamy je w pamięci
const bgCache = new Map();
function courseBg(c, id) {
  const key = c.guid + ':' + id; if (bgCache.has(key)) return bgCache.get(key);
  const p = (async () => {
    const n = String(id).padStart(5, '0');
    for (const r of ['1024', '0720', '0512']) { const b = await c.blob(`images/${n}_${r}.png`, 'image/png'); if (b) return URL.createObjectURL(b); }
    return null;
  })();
  bgCache.set(key, p); return p;
}
const audio = new Audio(); audio.preload = 'auto';
function closeAudio() { audio.pause(); S.urls.forEach(u => URL.revokeObjectURL(u)); S.urls = []; }
async function mediaUrl(id, letter, kind) {
  const c = S.cur; const b = kind === 'img' ? await c.image(id, letter) : await c.media(id, letter);
  if (!b) return null; const u = URL.createObjectURL(b); S.urls.push(u); return u;
}
async function play(id, letter, el) {
  const u = el?._url || await mediaUrl(id, letter); if (!u) { el?.remove(); return false; }
  if (el) el._url = u;
  document.querySelectorAll('.play.on').forEach(b => b.classList.remove('on'));
  audio.src = u; el?.classList.add('on'); audio.onended = () => el?.classList.remove('on');
  try { await audio.play(); return true; } catch { el?.classList.remove('on'); return false; }
}
const ICON = {
  play: '<path d="M11 5 6 9H3v6h3l5 4V5Z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12"/>',
  playA: '<path d="M11 5 6 9H3v6h3l5 4V5Z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><circle cx="19.5" cy="17.5" r="2.5"/>',
  prev: '<path d="m15 18-6-6 6-6"/>', next: '<path d="m9 18 6-6-6-6"/>',
  note: '<path d="M5 4h14v11l-5 5H5z"/><path d="M14 20v-5h5"/>',
};
const iconBtn = (name, title, fn) => { const b = h('button', 'icon'); b.type = 'button'; b.title = title; b.setAttribute('aria-label', title);
  b.innerHTML = `<svg viewBox="0 0 24 24">${ICON[name]}</svg>`; b.onclick = fn; return b; };

async function showPage(n) {
  closeAudio(); S.node = n; S.phase = 'ask'; S.view = null; learnMode(true);
  pref.set('page.' + S.cur.guid, n.id);
  revealInToc(n); renderPlan(); renderRep(); focusInfo();
  const xml = await S.cur.item(n.id);
  if (S.node !== n) return;
  const sheet = h('article', 'sheet' + (pref.get('hidePl', false) ? ' hide-pl' : ''));
  const tag = { due: 'Powtórka', new: 'Nowa strona', list: 'Moja lista', drill: 'Utrwalenie', browse: 'Przeglądanie' }[S.task?.kind || 'browse'];
  if (!xml) {
    sheet.append(h('p', 'mute', 'Tej strony nie ma w plikach kursu. Sprawdź, czy w folderze kursu są wszystkie pliki: course.smpak oraz course.smdif, smdif2, smdif3.'));
    const bar = h('div', 'act'); bar.append(h('span', 'grow'), btn('Pomiń', () => { S.skip.add(S.cur.guid + ':' + n.id); next(); }, 'main'));
    main.replaceChildren(sheet, bar); return;
  }
  const v = renderItem(xml, { id: n.id, day: T(), typo: pref.get('typo', 'prawie'), image: letter => mediaUrl(n.id, letter, 'img') });
  S.view = v; S.sheet = sheet;
  const crumbs = h('div', 'crumbs'); crumbs.append(h('span', 'kind ' + (S.task?.kind || 'browse'), tag));
  for (const x of [v.lesson, v.chapter]) if (x && x.textContent.trim()) { const s = h('span'); s.append(...x.childNodes); crumbs.append(s); }
  sheet.append(crumbs);
  if (v.instruction.textContent.trim()) sheet.append(v.instruction);
  sheet.append(v.question, ...v.trays);
  if (v.bg && pref.get('bgs', true) && !S.cur.henry) courseBg(S.cur, v.bg).then(u => { if (u && S.sheet === sheet) { const b = h('div', 'bg'); b.style.backgroundImage = `url("${u}")`; sheet.prepend(b); sheet.classList.add('has-bg'); } });
  v.question.addEventListener('click', e => { if (e.target.classList.contains('pl')) sheet.classList.add('done'); });
  const noteBox = h('div', 'notebox'); noteBox.id = 'noteBox';
  main.replaceChildren(sheet, noteBox, actions(v)); main.scrollTop = 0;
  renderNote();
  const first = v.controls.find(c => c.kind === 'type')?.inp;
  if (first && matchMedia('(pointer: fine)').matches) { first.focus(); first.setSelectionRange(first.value.length, first.value.length); }
  else $('#primary')?.focus({ preventScroll: true });
  if (v.qAudio && pref.get('autoplay', true)) play(n.id, 'q', $('#playQ'));
}
function actions(v) {
  const bar = h('div', 'act'); bar.id = 'act';
  const n = S.node;
  const left = h('div', 'tools');
  if (v?.qAudio) { const b = iconBtn('play', 'Nagranie pytania (R)', () => play(n.id, 'q', b)); b.id = 'playQ'; b.classList.add('play'); left.append(b); }
  if (v?.aAudio) { const b = iconBtn('playA', 'Nagranie odpowiedzi', () => play(n.id, 'a', b)); b.id = 'playA'; b.classList.add('play'); b.hidden = true; left.append(b); }
  left.append(iconBtn('note', 'Notatka (Ctrl+H)', () => editNote()));
  if (S.task?.kind === 'browse') {
    const ix = n.ix ?? -1;
    const prev = iconBtn('prev', 'Poprzednia strona', () => step(-1)); prev.disabled = ix <= 0;
    const nx = iconBtn('next', 'Następna strona', () => step(1)); nx.disabled = ix < 0 || ix >= S.tree.order.length - 1;
    left.append(prev, nx);
  }
  const right = h('div', 'grades'); right.id = 'grades';
  const p = h('button', 'btn main check'); p.type = 'button'; p.id = 'primary';
  p.textContent = v.controls.length ? 'Sprawdź odpowiedź' : 'Pokaż odpowiedź'; p.onclick = () => reveal();
  right.append(p);
  bar.append(left, right);
  return bar;
}
function step(d) {
  const o = S.tree.order; let i = (S.node.ix ?? -1) + d;
  while (i >= 0 && i < o.length && !S.cur.has(itemName(o[i].id))) i += d;
  if (i >= 0 && i < o.length) browse(o[i]);
}
/** Sprawdzenie i odsłonięcie odpowiedzi, potem przyciski ocen. */
function reveal() {
  const v = S.view; if (!v || S.phase !== 'ask') return;
  S.phase = 'grade'; S.sheet.classList.add('done');
  const { verdict, notes } = v.check();
  const typoMode = pref.get('typo', 'prawie');
  const NOTE = { variant: 'Inna pisownia (brytyjska lub amerykańska), też poprawna.', spacing: 'Pisownia łączna lub rozdzielna nie ma znaczenia.',
    diacritics: 'Zabrakło polskich znaków.' };
  const typoText = notes.includes('diacritics') ? NOTE.diacritics : 'Drobna literówka, poprawne litery są podkreślone.';
  const msg = { ok: ['Dobrze', notes.map(n => NOTE[n]).filter(Boolean)[0] || ''],
    typo: typoMode === 'wiem' ? ['Dobrze, z literówką', typoText + ' Liczona jako dobra odpowiedź.'] : ['Prawie dobrze', typoText],
    synonym: ['To synonim', 'Znaczenie się zgadza, ale szukane jest inne słowo.'], wrong: ['Nie tym razem', ''] }[verdict];
  if (msg) { const d = h('p', 'verdict ' + verdict); d.setAttribute('role', 'status'); d.append(msg[0]); if (msg[1]) d.append(h('small', '', msg[1])); S.sheet.append(d); }
  if (v.answer.childNodes.length) S.sheet.append(v.answer);
  const pa = $('#playA'); if (pa) { pa.hidden = false; if (pref.get('autoplay', true)) play(S.node.id, 'a', pa); }
  const suggest = verdict === 'ok' || (verdict === 'typo' && typoMode === 'wiem') ? 3 : verdict === 'wrong' ? 1 : verdict === 'self' ? 0 : 2;
  gradeButtons(suggest);
}
function gradeButtons(suggest) {
  const box = $('#grades'); box.replaceChildren();
  const kind = S.task?.kind;
  if (kind === 'browse') {
    box.append(h('span', 'mute small', 'Ta strona nie jest dziś w planie.'));
    const b = btn('Dalej', () => step(1), 'main'); b.id = 'primary'; box.append(b); b.focus({ preventScroll: true }); return;
  }
  const cp = cpOf(S.cur), rec = cp.pages.get(S.node.id);
  const grades = kind === 'drill' ? [1, 3] : [1, 2, 3];
  const o = opts(S.cur), pv = kind === 'drill' ? null : preview(rec, T(), o.algo, o.retention, cp.ofm);
  for (const g of grades) {
    const b = h('button', 'grade g' + g); b.type = 'button'; b.dataset.g = g;
    b.append(h('kbd', '', String(kind === 'drill' ? (g === 1 ? 1 : 2) : g)), h('span', 'gl', GRADE[g]));
    if (pv) b.append(h('span', 'gi', shortDays(pv[g])));
    b.onclick = () => rate(g);
    if (kind === 'drill' ? (suggest === 3 ? g === 3 : suggest && g === 1) : g === suggest) b.classList.add('sug');
    box.append(b);
  }
  (box.querySelector('.sug') || box.querySelector('.g3')).focus({ preventScroll: true });
}
async function rate(g) {
  if (S.phase !== 'grade') return; S.phase = 'rated';
  const c = S.cur, cp = cpOf(c), id = S.node.id, t = T();
  if (S.task.kind === 'drill') {
    const before = cp.drill.slice(); cp.drillAnswer(id, g === 3);
    S.last = { undo: () => { cp.drill = before; }, c, id };
  } else {
    const before = cp.rate(id, g, t, opts(c), S.node.parent?.sub === 1000 ? S.node.sub : 0);
    S.last = { undo: () => cp.undo(id, before, t), c, id };
    const r = cp.pages.get(id);
    toast(`${GRADE[g]}: następna powtórka za ${days(r.i)} (${dayDate(r.due)}).`, { label: 'Cofnij', fn: undo }, 3500);
  }
  S.prog.save(cp);
  next();
}
async function undo() {
  const l = S.last; if (!l) return; S.last = null; l.undo(); S.prog.save(cpOf(l.c));
  await useCourse(l.c); const n = S.tree.byId.get(l.id); const r = cpOf(l.c).pages.get(l.id);
  const lc = cpOf(l.c);
  S.task = { kind: lc.list.includes(l.id) ? 'list' : lc.drill.includes(l.id) && r?.s === 1 && r.due > T() ? 'drill' : r && r.s ? 'due' : 'new', guid: l.c.guid };
  showPage(n);
}
function next() { learn(S.cur, S.lock?.guid === S.cur.guid ? S.lock.kind : undefined); }

// ---------- panel Powtórka
function renderRep() {
  const box = $('#rep'); box.replaceChildren();
  if (!S.cur || !S.node) { box.append(h('p', 'mute', 'Wybierz kurs z planu.')); return; }
  const cp = cpOf(S.cur), r = cp.pages.get(S.node.id), t = T(), k = counts(S.cur);
  const dl = h('dl', 'facts');
  const add = (dt, dd) => { dl.append(h('dt', '', dt), h('dd', '', dd)); };
  if (!r || (!r.s && !r.dis)) add('Stan', 'Nowa strona');
  else if (r.dis) add('Stan', 'Wyłączona');
  else if (r.s === 3) add('Stan', 'Trwale pamiętana');
  else {
    const span = Math.max(1, r.i || 1), gone = Math.min(span, Math.max(0, t - (r.last ?? t)));
    const bar = h('div', 'ivl'); const f = h('i'); f.style.width = Math.min(100, gone / span * 100) + '%'; bar.append(f);
    bar.title = `Minęło ${days(gone)} z ${days(span)}`;
    box.append(bar);
    add('Interwał', days(r.i)); add('Następna powtórka', r.due <= t ? (r.due < t ? `zaległa od ${dayDate(r.due)}` : 'dzisiaj') : dayDate(r.due));
    if (r.last) add('Ostatnio', dayDate(r.last));
    add('Powtórki', fmt(r.r || 0)); if (r.l) add('Zapomniana', `${r.l}×`);
    if (r.g) { const gd = h('dd', 'gdots'); for (const ch of r.g) { const i = h('i', 'gd g' + ch); i.title = GRADE[ch]; gd.append(i); } dl.append(h('dt', '', 'Ostatnie oceny'), gd); }
  }
  add('Przerobiono', pctTxt(k.pct));
  box.append(dl);
  const acts = h('div', 'row');
  const ids = listIds(S.cur, S.node), onList = ids.length && ids.every(i => cp.list.includes(i));
  acts.append(btn(onList ? 'Na mojej liście ✓' : 'Do mojej listy', () => toggleList(S.cur, S.node), 'small'));
  if (!r || r.s !== 3) acts.append(btn('Trwale pamiętam', markKnown, 'small'));
  else acts.append(btn('Przywróć do nauki', restore, 'small'));
  box.append(acts);
}
async function markKnown() {
  if (!S.node) return;
  const cp = cpOf(S.cur), id = S.node.id, before = cp.pages.get(id), drill = cp.drill.slice();
  const name = S.node.parent?.sub === 1000 ? `„${S.node.parent.kw}” (${SUB[S.node.sub] || S.node.name})` : 'ta strona';
  const ok = await ask('Trwale pamiętam?', `Strona ${name} zniknie z powtórek na stałe. W razie czego przywrócisz ją przyciskiem „Przywróć do nauki” w panelu Powtórka.`, 'Wyłącz z powtórek');
  if (!ok || S.node?.id !== id) return;
  cp.known(id, T()); cp.drill = cp.drill.filter(x => x !== id); S.prog.save(cp);
  S.last = { undo: () => { if (before) cp.pages.set(id, before); else cp.pages.delete(id); cp.drill = drill; }, c: S.cur, id };
  toast('Strona wyłączona z powtórek.', { label: 'Cofnij', fn: undo });
  if (S.task?.kind === 'browse') renderRep(); else next();
}
function restore() {
  const cp = cpOf(S.cur), id = S.node.id, r = cp.pages.get(id);
  if (r?.i) cp.pages.set(id, { ...r, s: 1, due: T() + 1 }); else cp.forget(id);
  S.prog.save(cp); renderRep(); toast('Strona wróci do powtórek.');
}

// ---------- notatki
function renderNote() {
  const box = $('#noteBox'); if (!box || !S.node) return;
  const n = cpOf(S.cur).notes.get(S.node.id); box.replaceChildren();
  if (!n) return;
  const a = h('aside', 'note'); a.append(h('b', '', n.own ? 'Twoja notatka' : 'Twoja notatka z SuperMemo'), h('div', 'nt', n.t));
  a.onclick = () => editNote(); a.title = 'Kliknij, aby edytować'; box.append(a);
}
function editNote() {
  const box = $('#noteBox'); if (!box || !S.node) return;
  const cp = cpOf(S.cur), id = S.node.id, n = cp.notes.get(id);
  const a = h('aside', 'note edit'); const ta = h('textarea'); ta.value = n?.t || ''; ta.rows = Math.max(3, (n?.t || '').split('\n').length + 1);
  ta.placeholder = 'Twoja notatka do tej strony…'; ta.setAttribute('aria-label', 'Notatka');
  const save = () => { const v = ta.value.trim(); if (v) cp.notes.set(id, { t: v, own: true }); else cp.notes.delete(id); S.prog.save(cp); renderNote(); };
  ta.onkeydown = e => { if (e.key === 'Escape') { e.preventDefault(); renderNote(); } if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); save(); } e.stopPropagation(); };
  const r = row(btn('Zapisz', save, 'small main'), btn('Anuluj', renderNote, 'small'), n ? btn('Usuń', () => { ta.value = ''; save(); }, 'small') : null);
  a.append(h('b', '', 'Notatka'), ta, r); box.replaceChildren(a); ta.focus();
}

// ---------- wyszukiwanie słów we wszystkich kursach (pasek u góry i Moja lista)
function wordStatus(x) {
  const cp = cpOf(x.c), ids = listIds(x.c, x.n);
  if (ids.length && ids.every(i => cp.list.includes(i))) return ['na liście', 'on'];
  const rs = ids.map(i => cp.pages.get(i)).filter(Boolean);
  if (rs.some(r => r.s === 1)) return ['w nauce', ''];
  if (rs.length && rs.every(r => r.s === 3)) return ['trwale pamiętane', ''];
  return ['nowe', 'new'];
}
async function openWord(x) {
  const n = x.n.sub === 1000 ? (x.n.kids.find(k => cpOf(x.c).enabledSub(k.sub) && x.c.has(itemName(k.id))) || x.n.kids[0]) : x.n;
  closeSearch(); chrome(true); await useCourse(x.c); browse(n); closeSide();
}
/** Wiersz wyniku: słowo, część mowy, znaczenie, kurs, stan i przycisk „Dodaj do nauki”. */
function resultRow(x, after) {
  const li = h('li'), t = h('button', 't'); t.type = 'button'; t.title = 'Otwórz w kursie';
  t.append(h('b', '', label(x.n)[0]), x.pos ? h('i', 'pos', ' ' + x.pos) : '', x.pl ? h('span', 'pl', ' ' + x.pl) : '', h('small', '', x.c.meta.title));
  t.onclick = () => openWord(x);
  const [st, cls] = wordStatus(x);
  const b = h('button', 'btn small ' + (cls === 'on' ? '' : 'main'), cls === 'on' ? 'Usuń z nauki' : 'Dodaj do nauki'); b.type = 'button';
  b.onclick = e => { e.stopPropagation(); toggleList(x.c, x.n); li.replaceWith(resultRow(x, after)); after?.(); };
  li.append(t, h('span', 'st2 ' + cls, st), b);
  if (!x.pl && !x.c.henry) fillPl(x, t);
  return li;
}
async function fillPl(x, t) {
  const n = x.n.sub === 1000 ? x.n.kids.find(k => x.c.has(itemName(k.id))) : x.n; if (!n) return;
  const xml = await x.c.item(n.id); const m = xml && xml.slice(xml.indexOf('<question>')).match(/<translation lang="pl">([^<]+)</);
  if (m && m[1].trim()) { x.pl = m[1].trim(); (t.querySelector('.pos') || t.querySelector('b')).after(h('span', 'pl', ' ' + x.pl)); }
}
async function findWords(v, box) {
  if (!searchIndex) { box.replaceChildren(h('li', 'mute pad', 'Wczytuję spisy kursów…')); searchIndex = await buildIndex(t => box.firstChild && (box.firstChild.textContent = `Wczytuję: ${t}…`)); }
  const a = [], b = [];
  for (const x of searchIndex) { if (x.key.startsWith(v) || x.alt.startsWith(v)) a.push(x); else if (x.key.includes(v) || x.alt.includes(v)) b.push(x); if (a.length >= 50) break; }
  return [...a, ...b].slice(0, 50);
}
const gq = $('#gq'), gres = $('#gres');
function closeSearch() { gres.hidden = true; }
let gT;
gq.oninput = () => { clearTimeout(gT); gT = setTimeout(async () => {
  const v = gq.value.trim().toLowerCase();
  if (v.length < 2) { gres.hidden = true; return; }
  const ul = h('ul', 'results'); gres.replaceChildren(ul); gres.hidden = false;
  const hits = await findWords(v, ul);
  if (gq.value.trim().toLowerCase() !== v) return;
  ul.replaceChildren(...(hits.length ? hits.map(x => resultRow(x)) : [h('li', 'mute pad', 'Nic nie znaleziono.')]));
}, 150); };
gq.onfocus = () => { if (gq.value.trim().length >= 2 && gres.childNodes.length) gres.hidden = false; };
gq.onkeydown = e => { if (e.key === 'Escape') { gq.value = ''; closeSearch(); gq.blur(); } if (e.key === 'ArrowDown') { e.preventDefault(); gres.querySelector('button')?.focus(); } e.stopPropagation(); };
gres.onkeydown = e => { if (e.key === 'Escape') { closeSearch(); gq.focus(); } e.stopPropagation(); };
document.addEventListener('pointerdown', e => { if (!e.target.closest('#gs')) closeSearch(); });

// ---------- Moja lista
/** Strony do dodania: w kursach słownictwa SuperMemo całe słowo (włączone rodzaje ćwiczeń), poza tym jedna strona. */
function listIds(c, n) {
  const cp = cpOf(c), word = n.sub === 1000 ? n : n.parent?.sub === 1000 ? n.parent : null;
  if (word) return word.kids.filter(k => k.type === 'exercise' && cp.enabledSub(k.sub) && !cp.pages.get(k.id)?.dis && c.has(itemName(k.id))).map(k => k.id);
  return n.type === 'exercise' ? [n.id] : [];
}
function toggleList(c, n) {
  const cp = cpOf(c), ids = listIds(c, n); if (!ids.length) { toast('Tego słowa nie ma w plikach kursu, więc nie da się go uczyć.'); return; }
  const on = ids.every(i => cp.list.includes(i));
  if (on) { cp.removeFromList(ids); toast('Usunięto z mojej listy.'); }
  else { cp.addToList(ids); toast(`Dodano do mojej listy: ${label(n.sub === 1000 || n.parent?.sub !== 1000 ? n : n.parent)[0]}. Będzie zaraz po powtórkach, poza dziennym limitem.`); }
  S.prog.save(cp); renderPlan(); if (S.node) renderRep(); return !on;
}
let searchIndex = null;
async function buildIndex(onProgress) {
  const out = [];
  for (const c of S.courses) {
    onProgress?.(c.meta.title); const tr = await treeOf(c);
    for (const n of tr.byId.values()) {
      if (c.henry) { if (n.type !== 'exercise') continue; const it = c.items.get(n.id); out.push({ c, n, key: (it.kind === 'w' ? it.en : it.gap).toLowerCase(), alt: (it.kind === 'w' ? it.pl : it.gapPl).toLowerCase(), pl: it.kind === 'w' ? it.pl : it.before + '…' + it.after }); }
      else if (n.sub === 1000 && n.kw) out.push({ c, n, key: n.kw.toLowerCase(), alt: '', pl: '', pos: n.pos });
      else if (n.type === 'exercise' && !n.parent?.sub && (n.kw || n.name)) out.push({ c, n, key: (n.kw || n.name).replace(/^-\s*/, '').toLowerCase(), alt: '', pl: '' });
    }
  }
  return out;
}
async function myList() {
  chrome(true); leaveCourse();
  const sec = h('section', 'mylist');
  sec.append(h('h1', '', 'Moja lista'), h('p', 'mute', 'Wyszukaj słowo we wszystkich kursach i dodaj je do listy. Słowa z listy są do nauki od razu, zaraz po powtórkach, poza dziennym limitem nowych stron.'));
  const q = h('input', 'bigsearch'); q.type = 'search'; q.placeholder = 'Szukaj słowa po angielsku albo po polsku (Henry)'; q.setAttribute('aria-label', 'Szukaj słowa');
  const res = h('ul', 'results'), mine = h('div', 'onlist');
  sec.append(q, res, mine); setView(sec); q.focus();
  const row = x => resultRow(x, drawMine);
  function drawMine() {
    mine.replaceChildren();
    const groups = S.courses.map(c => [c, cpOf(c).list]).filter(([, l]) => l.length);
    if (!groups.length) { mine.append(h('p', 'mute', 'Lista jest pusta.')); return; }
    const total = groups.reduce((a, [, l]) => a + l.length, 0);
    const head = h('div', 'lhead'); head.append(h('h2', '', `Na liście: ${fmt(total)}`), btn('Ucz się z listy', async () => { const [c] = groups[0]; await learn(c, 'list'); }, 'main'));
    mine.append(head);
    for (const [c, l] of groups) {
      const box = h('div', 'lgroup'); box.append(h('h3', '', c.meta.title));
      const ul = h('ul'); const tr = c.tr;
      const seen = new Set();
      for (const id of l) {
        const n = tr?.byId.get(id); const shown = n?.parent?.sub === 1000 ? n.parent : n; if (!shown || seen.has(shown)) continue; seen.add(shown);
        const li = h('li'); li.append(h('span', '', label(shown)[0]));
        const x = h('button', 'link', 'Usuń'); x.type = 'button'; x.onclick = () => { toggleList(c, shown); drawMine(); };
        li.append(x); ul.append(li);
      }
      box.append(ul); mine.append(box);
    }
  }
  for (const c of S.courses) if (cpOf(c).list.length) await treeOf(c);
  drawMine();
  let tm;
  q.oninput = () => { clearTimeout(tm); tm = setTimeout(async () => {
    const v = q.value.trim().toLowerCase(); if (v.length < 2) { res.replaceChildren(); return; }
    const hits = await findWords(v, res);
    res.replaceChildren(...(hits.length ? hits.map(row) : [h('li', 'mute', 'Nic nie znaleziono.')]));
  }, 150); };
}
$('#navList').onclick = () => S.root && myList();

// ---------- Terminarz
let calMonth = null, calCourse = 'all';
function leaveCourse() { S.task = null; S.cur = null; S.node = null; $('#where').textContent = ''; $('#toc').replaceChildren(); $('#rep').replaceChildren(h('p', 'mute', 'Wybierz kurs z planu.')); renderPlan(); }
function calendar() {
  chrome(true); leaveCourse();
  const t = T(), now = new Date();
  calMonth ??= { y: now.getFullYear(), m: now.getMonth() };
  const sel = calCourse === 'all' ? [...S.prog.courses.values()] : [S.prog.courses.get(calCourse)].filter(Boolean);
  const due = new Map(), done = new Map();
  for (const cp of sel) {
    for (const r of cp.pages.values()) if (r.s === 1 && !r.dis && cp.enabledSub(r.sub)) { const d = Math.max(t, r.due); due.set(d, (due.get(d) || 0) + 1); }
    for (const [d, x] of Object.entries(cp.hist)) done.set(+d, (done.get(+d) || 0) + x.r + x.n);
  }
  const sec = h('section', 'cal');
  const head = h('div', 'calhead');
  const mName = new Date(calMonth.y, calMonth.m, 1).toLocaleDateString('pl-PL', { month: 'long', year: 'numeric' });
  const prev = iconBtn('prev', 'Poprzedni miesiąc', () => { calMonth.m--; if (calMonth.m < 0) { calMonth.m = 11; calMonth.y--; } calendar(); });
  const nx = iconBtn('next', 'Następny miesiąc', () => { calMonth.m++; if (calMonth.m > 11) { calMonth.m = 0; calMonth.y++; } calendar(); });
  const s = h('select'); s.setAttribute('aria-label', 'Kurs');
  s.append(new Option('Wszystkie kursy', 'all')); for (const c of S.courses) s.append(new Option(c.meta.title, c.guid)); s.value = calCourse;
  s.onchange = () => { calCourse = s.value; calendar(); };
  head.append(h('h1', '', 'Terminarz'), h('span', 'grow'), s);
  const nav = h('div', 'calnav'); nav.append(prev, h('h2', '', mName), nx, btn('Dziś', () => { calMonth = null; calendar(); }, 'small'));
  const grid = h('div', 'grid'); grid.setAttribute('role', 'grid');
  for (const d of ['pon', 'wt', 'śr', 'czw', 'pt', 'sob', 'nd']) grid.append(h('div', 'dow', d));
  const first = new Date(calMonth.y, calMonth.m, 1), lead = (first.getDay() + 6) % 7, nDays = new Date(calMonth.y, calMonth.m + 1, 0).getDate();
  let max = 1; for (let i = 1; i <= nDays; i++) { const dn = todayNum(new Date(calMonth.y, calMonth.m, i)); max = Math.max(max, dn >= t ? due.get(dn) || 0 : done.get(dn) || 0); }
  for (let i = 0; i < lead; i++) grid.append(h('div', 'day blank'));
  for (let i = 1; i <= nDays; i++) {
    const dn = todayNum(new Date(calMonth.y, calMonth.m, i)), fut = dn >= t, v = fut ? due.get(dn) || 0 : done.get(dn) || 0;
    const cell = h('div', 'day' + (dn === t ? ' today' : '') + (fut ? ' fut' : ' past'));
    cell.append(h('span', 'dn', String(i)));
    if (v) { const b = h('span', 'cnt', fmt(v)); cell.append(b); cell.style.setProperty('--a', Math.min(1, 0.15 + v / max * 0.85).toFixed(2)); }
    cell.title = fut ? `${dayDate(dn)}: zaplanowane ${v}` : `${dayDate(dn)}: zrobione ${v}`;
    grid.append(cell);
  }
  // najbliższe 14 dni
  const wk = h('div', 'week'); wk.append(h('h2', '', 'Najbliższe dwa tygodnie'));
  const bars = h('div', 'bars'); let m2 = 1; for (let i = 0; i < 14; i++) m2 = Math.max(m2, due.get(t + i) || 0);
  for (let i = 0; i < 14; i++) {
    const v = due.get(t + i) || 0, d = new Date((t + i) * 864e5);
    const b = h('div', 'b' + (i === 0 ? ' today' : '')); const f = h('i'); f.style.height = (v / m2 * 100) + '%';
    b.append(h('span', 'v', fmt(v)), f, h('span', 'l', i === 0 ? 'dziś' : d.toLocaleDateString('pl-PL', { weekday: 'short', timeZone: 'UTC' })));
    b.title = `${dayDate(t + i)}: ${v}`; bars.append(b);
  }
  wk.append(bars);
  sec.append(head, nav, grid, h('p', 'mute small', 'Żółte: zaplanowane powtórki (zaległe liczą się do dzisiaj). Zielone: strony przerobione danego dnia, w SuperMemo lub w Rytmie.'), wk);
  setView(sec);
}

// ---------- Profesor Henry
S.henry = []; // [{dir, name, courses:[HenryCourse], handle?}]
async function openHenryDir(dir, handle) {
  const bases = await findHenry(dir);
  if (!bases.length) return null;
  const entry = { dir, name: dir.name, handle, courses: [] };
  for (const info of bases) {
    try { const c = await HenryCourse.open(info); c.henryInfo = info; entry.courses.push(c); } catch (e) { console.warn('Henry', info.base, e); }
  }
  return entry;
}
function addHenryCourses(entry) {
  searchIndex = null;
  for (const c of entry.courses) {
    if (S.byGuid.has(c.guid)) S.courses = S.courses.filter(x => x.guid !== c.guid);
    S.courses.push(c); S.byGuid.set(c.guid, c);
    const cp = S.prog.get(c.guid, c.meta.title); if (!cp.total) cp.total = c.items.size;
  }
}
async function loadHenry() {
  S.henry = [];
  for (const hd of S.henryHandles || []) {
    if (!(await permitted(hd, false))) continue;
    try { const e = await openHenryDir(handleDir(hd), hd); if (e) { S.henry.push(e); addHenryCourses(e); } } catch (e) { console.warn('Henry', e); }
  }
}
async function pickHenry() {
  let dir, handle;
  try {
    if (hasFSA) { handle = await showDirectoryPicker({ id: 'rytm-henry', mode: 'read' }); dir = handleDir(handle); }
    else dir = await new Promise(ok => { const i = h('input'); i.type = 'file'; i.webkitdirectory = true; i.onchange = () => ok(i.files.length ? fileListDir(i.files) : null); i.click(); });
  } catch (e) { if (e.name !== 'AbortError') toast('Nie udało się otworzyć folderu: ' + e.message); return; }
  if (!dir) return;
  toast('Wczytuję Profesora Henry\'ego…', null, 2000);
  const entry = await openHenryDir(dir, handle);
  if (!entry?.courses.length) return toast('To nie jest folder Profesora Henry\'ego (nie ma w nim folderu db z bazą słówek).', null, 6000);
  S.henry = S.henry.filter(e => !(handle && e.handle && e.name === entry.name));
  S.henry.push(entry);
  if (handle) { const list = (S.henryHandles || []).filter(x => x.name !== handle.name); list.push(handle); S.henryHandles = list; await kvSet('henryDirs', list); }
  addHenryCourses(entry);
  sortCourses();
  await convertHenry(entry);
}
/** Przerabia postępy Henry'ego (najnowszy profil) na postępy Rytmu. */
async function convertHenry(entry) {
  const found = [];
  for (const c of entry.courses) { const pr = await readHenryProgress(c.henryInfo); if (pr) found.push([c, pr]); }
  if (!found.length) { refreshSettings(); today(); return toast('Folder dodany. Nie znalazłem w nim postępów, kursy zaczynasz od nowa.', null, 5000); }
  const mine = found.filter(([c]) => cpOf(c).rytmReviews);
  if (mine.length) {
    const n = mine.reduce((a, [c]) => a + cpOf(c).rytmReviews, 0);
    if (!(await ask('Zastąpić postępy z Rytmu?', `W Rytmie oceniłeś ${fmt(n)} ${n === 1 ? 'stronę' : 'stron'} w kursach Henry'ego. Konwersja zastąpi je stanem z programu Profesor Henry.`, 'Konwertuj'))) return;
  }
  const t = T(), lines = [];
  for (const [c, pr] of found) {
    const cp = cpOf(c); cp.importHenry(pr, c.items.size, t); S.prog.dirty.add(cp.guid);
    const when = new Date(pr.saved).toLocaleDateString('pl-PL', { day: 'numeric', month: 'long', year: 'numeric' });
    lines.push(`${c.meta.title}: ${fmt(pr.recs.length)} (profil „${pr.profile}”, stan z ${when})`);
  }
  await S.prog.flush();
  pref.set('henryInfo', lines);
  S.skip.clear(); refreshSettings(); today();
  toast('Postępy Henry\'ego przekonwertowane. ' + lines.join('; '), null, 7000);
}
async function reconvertHenry() {
  if (!S.henry.length) return toast('Najpierw dodaj folder Profesora Henry\'ego.');
  for (const e of S.henry) { if (e.handle && !(await permitted(e.handle, true))) continue; await convertHenry(e); }
}

// ---------- import z SuperMemo
async function importDb(pickFirst) {
  let file;
  try {
    if (pickFirst || !S.dbHandle) {
      if ('showOpenFilePicker' in window) {
        const [fh] = await showOpenFilePicker({ id: 'rytm-baza', types: [{ description: 'Baza SuperMemo (Repetitions.dat)', accept: { 'application/octet-stream': ['.dat'] } }] });
        S.dbHandle = fh; await kvSet('smdbFile', fh);
      } else file = await new Promise(ok => { const i = h('input'); i.type = 'file'; i.accept = '.dat'; i.onchange = () => ok(i.files[0]); i.click(); });
    } else if (!(await permitted(S.dbHandle, true))) return toast('Bez zgody nie mogę odczytać bazy.');
    file ||= await S.dbHandle.getFile();
  } catch (e) { if (e.name !== 'AbortError') toast('Nie udało się otworzyć pliku: ' + e.message); return; }
  let sm;
  try { sm = readSmDb(await file.arrayBuffer()); }
  catch (e) { console.error(e); return toast(/SQLite/.test(e.message) ? 'To nie jest baza SuperMemo (Repetitions.dat).' : 'Nie udało się wczytać bazy. Zamknij SuperMemo i spróbuj ponownie.', null, 6000); }
  const mine = [...sm.values()].map(x => S.prog.courses.get(x.guid)).filter(c => c?.rytmReviews);
  if (mine.length) {
    const n = mine.reduce((a, c) => a + c.rytmReviews, 0);
    const ok = await ask('Zastąpić postępy z Rytmu?', `Od ostatniego wczytania oceniłeś w Rytmie ${fmt(n)} ${n === 1 ? 'stronę' : 'stron'} (${mine.map(c => c.title).join(', ')}). Wczytanie z SuperMemo zastąpi te oceny stanem z SuperMemo. Twoje notatki z Rytmu zostaną.`, 'Wczytaj z SuperMemo');
    if (!ok) return;
  }
  const t = T(); let pages = 0;
  for (const x of sm.values()) { const cp = S.prog.get(x.guid, x.title); cp.importSm(x, t); pages += cp.pages.size; S.prog.dirty.add(cp.guid); }
  await S.prog.flush();
  const when = new Date(file.lastModified).toLocaleString('pl-PL', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
  pref.set('smInfo', { name: file.name, when, pages, at: Date.now() });
  S.skip.clear(); S.cur = null;
  refreshSettings(); today();
  toast(S.dataHandle ? `Baza SuperMemo przekonwertowana (stan z ${when}). Postępy zapisane w folderze „${S.dataHandle.name}”.`
    : `Baza SuperMemo przekonwertowana (stan z ${when}). Wskaż folder na postępy, aby zapisać je w plikach.`, null, 6000);
}
// ---------- plik do analizy: porównanie dwóch kopii bazy SuperMemo (wszystko liczone lokalnie)
async function analyzeDbs() {
  const files = await new Promise(ok => { const i = h('input'); i.type = 'file'; i.accept = '.dat'; i.multiple = true; i.onchange = () => ok([...i.files]); i.oncancel = () => ok([]); i.click(); });
  if (!files.length) return;
  if (files.length !== 2) return toast('Zaznacz naraz dwa pliki: bazę sprzed sesji i bazę po sesji (z Ctrl).', null, 6000);
  // „przed” rozpoznajemy po nazwie, a jeśli się nie da, po dacie zmiany pliku
  const isBefore = f => /przed|before|stara|old/i.test(f.name), isAfter = f => /po\b|po[_ .-]|after|nowa|new/i.test(f.name);
  let [a, b] = files;
  if (isBefore(b) || isAfter(a) || (!isBefore(a) && !isAfter(b) && a.lastModified > b.lastModified)) [a, b] = [b, a];
  toast('Porównuję bazy…', null, 60000);
  try {
    const out = diffDbs(await a.arrayBuffer(), await b.arrayBuffer());
    out.files = { before: { name: a.name, size: a.size, modified: new Date(a.lastModified).toISOString() }, after: { name: b.name, size: b.size, modified: new Date(b.lastModified).toISOString() } };
    out.prefs = { algoSM: algoOf(null), algoHenry: algoOf({ henry: true }) };
    out.courses = [];
    for (const c of S.courses) if (!c.henry) { try { const o = await courseOutline(c); if (o) out.courses.push(o); } catch (e) { console.warn(c.meta.title, e); } }
    const blob = new Blob([JSON.stringify(out)], { type: 'application/json' });
    const u = URL.createObjectURL(blob), link = h('a'); link.href = u; link.download = 'rytm-analiza.json'; document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(u), 5000);
    const it = out.tables.Items || {};
    toast(`Zapisano rytm-analiza.json (${fmt(Math.round(blob.size / 1024))} KB, w folderze Pobrane). Zmienione strony: ${fmt(it.changed?.length || 0)}. „Przed”: ${a.name}, „po”: ${b.name}.`, null, 12000);
  } catch (e) { console.error(e); toast(/SQLite/.test(e.message) ? 'Jeden z plików nie jest bazą SuperMemo.' : 'Nie udało się porównać baz: ' + e.message, null, 8000); }
}
$('#sAnalyze').onclick = () => { dlg.close(); analyzeDbs(); };
function refreshAll() { if (S.root) { if (S.view && S.node) { renderPlan(); renderRep(); } else today(); } }

// ---------- klawiatura
document.addEventListener('keydown', e => {
  if ($('dialog[open]')) return;
  const typing = (e.target.tagName === 'INPUT' && !['checkbox', 'range'].includes(e.target.type)) || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT';
  if (e.key === 'F4' && S.root) { e.preventDefault(); myList(); return; }
  if (e.key === 'F11' && S.root) { e.preventDefault(); setFocus(!document.body.classList.contains('focus')); return; }
  if (e.key === 'Escape' && document.body.classList.contains('focus') && !document.fullscreenElement) { setFocus(false); return; }
  if (((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') && S.root && !$('#gs').hidden) { e.preventDefault(); gq.focus(); gq.select(); return; }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'h' && S.node) { e.preventDefault(); editNote(); return; }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd' && S.node) { e.preventDefault(); markKnown(); return; }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !typing && S.last) { e.preventDefault(); undo(); return; }
  if (!S.view || !S.node) return;
  if (e.target.tagName === 'TEXTAREA') return;
  if (e.key === 'Enter' && !e.isComposing) {
    if (S.phase === 'ask' && (typing || !e.target.matches('button') || e.target.matches('.choice, .chip, .tile, .slot, #primary'))) { e.preventDefault(); reveal(); }
    return; // w fazie ocen Enter naciska podświetlony przycisk
  }
  if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key.toLowerCase() === 'r') { $('#playQ')?.click(); return; }
  if (S.phase === 'grade') {
    const map = S.task?.kind === 'drill' ? { 1: 1, 2: 3 } : { 1: 1, 2: 2, 3: 3 };
    if (map[e.key]) { e.preventDefault(); rate(map[e.key]); }
    else if (S.task?.kind === 'browse' && e.key === 'ArrowRight') step(1);
    return;
  }
  if (S.phase === 'ask') {
    if (S.task?.kind === 'browse' && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) { step(e.key === 'ArrowRight' ? 1 : -1); return; }
    const c = S.view.controls.find(c => c.kind === 'pick' && c.chosen < 0) || S.view.controls.find(c => c.kind === 'pick' || c.kind === 'radio');
    const ord = S.view.controls.find(c => c.kind === 'order');
    if (/^[1-9]$/.test(e.key) && c && +e.key <= c.opts.length) { c.choose(+e.key - 1); e.preventDefault(); }
    else if (ord && e.key === 'Backspace') { ord.pop(); e.preventDefault(); }
    else if (ord && e.key.length === 1 && ord.key(e.key)) e.preventDefault();
  }
});
addEventListener('pagehide', () => S.prog.flush());
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') S.prog.flush(); });

// ---------- ustawienia
const dlg = $('#settings');
$('#gear').onclick = () => { refreshSettings(); dlg.showModal(); };
function seg(id, key, def, after) {
  $(id).querySelectorAll('button').forEach(b => { b.setAttribute('aria-pressed', b.dataset.v === pref.get(key, def)); b.onclick = () => { pref.set(key, b.dataset.v); after?.(); refreshSettings(); }; });
}
function refreshSettings() {
  $('#sRoot').textContent = S.root ? `„${S.root.name}”, ${S.courses.length} ${S.courses.length === 1 ? 'kurs' : 'kursów'}` : 'Nie wybrano';
  $('#sData').textContent = S.dataHandle ? `„${S.dataHandle.name}”` : hasFSA ? 'Nie wybrano, postępy są tylko w przeglądarce' : 'Ta przeglądarka nie zapisuje do folderów, postępy są w przeglądarce';
  $('#sDataPick').hidden = !hasFSA;
  const si = pref.get('smInfo');
  $('#sDb').textContent = si ? `Ostatnio: ${si.name}, stan z ${si.when}` : 'Jeszcze nie wczytano';
  $('#sDbLoad').hidden = !S.dbHandle;
  $('#sHenry').textContent = S.henry.length ? S.henry.map(e => `„${e.name}”: ${e.courses.map(c => c.meta.title.replace('Profesor Henry: ', '')).join(', ')}`).join('; ') : 'Nie dodano';
  $('#sHenryAgain').hidden = !S.henry.length;
  $('#sAuto').checked = pref.get('autoplay', true); $('#sPl').checked = pref.get('hidePl', false);
  $('#sRet').value = pref.get('ret', 90); $('#sRetOut').textContent = pref.get('ret', 90) + '%'; $('#sRetRow').hidden = algoOf(null) !== 'fsrs' && algoOf({ henry: true }) !== 'fsrs';
  seg('#sAlgo', 'algoSM', algoOf(null)); seg('#sAlgoH', 'algoHenry', algoOf({ henry: true })); $('#sBg').checked = pref.get('bgs', true); seg('#sTheme', 'theme', 'auto', applyTheme); seg('#sTypo', 'typo', 'prawie');
}
$('#sRootPick').onclick = () => { dlg.close(); pickRoot(); };
$('#sDataPick').onclick = () => pickData();
$('#sHenryAdd').onclick = () => { dlg.close(); pickHenry(); };
$('#sHenryAgain').onclick = () => { dlg.close(); reconvertHenry(); };
$('#sDbPick').onclick = () => { dlg.close(); importDb(true); };
$('#sDbLoad').onclick = () => { dlg.close(); importDb(false); };
$('#sAuto').onchange = e => pref.set('autoplay', e.target.checked);
$('#sBg').onchange = e => { pref.set('bgs', e.target.checked); if (S.node && S.task) showPage(S.node); };
$('#sPl').onchange = e => { pref.set('hidePl', e.target.checked); S.sheet?.classList.toggle('hide-pl', e.target.checked); };
$('#sRet').oninput = e => { pref.set('ret', +e.target.value); $('#sRetOut').textContent = e.target.value + '%'; };
dlg.addEventListener('close', () => { if (S.phase === 'grade' && S.view) gradeButtons(0); });
dlg.querySelectorAll('.sz input').forEach(inp => {
  const k = inp.dataset.k, [d, , show] = SIZES[k], out = inp.nextElementSibling;
  const sync = () => { inp.value = pref.get(sizeKey(k), d); out.textContent = show(+inp.value); };
  inp.oninput = () => { pref.set(sizeKey(k), +inp.value); out.textContent = show(+inp.value); applySizes(); };
  inp._sync = sync; sync();
});
$('#sizeReset').onclick = () => { for (const k in SIZES) pref.set(sizeKey(k), SIZES[k][0]); applySizes(); dlg.querySelectorAll('.sz input').forEach(i => i._sync()); };

// ---------- tryb pełnoekranowy
function setFocus(on) {
  document.body.classList.toggle('focus', on); document.body.classList.remove('plan-open');
  if (on) { document.documentElement.requestFullscreen?.().catch(() => {}); focusInfo(); }
  else if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
}
function focusInfo() { const el = $('#focusLeft'); if (!el) return; el.textContent = S.cur ? S.cur.meta.title : ''; }
$('#focusBtn').onclick = () => setFocus(true);
$('#focusExit').onclick = () => setFocus(false);
$('#focusPlan').onclick = () => { document.body.classList.toggle('plan-open'); renderPlan(); };
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && document.body.classList.contains('focus')) setFocus(false); });

boot();
