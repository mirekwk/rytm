// Zamiana strony kursu (XML SuperMemo) na interaktywny widok i sprawdzanie odpowiedzi.
import { judge, diffMarks, norm } from './check.js';

const h = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
const kids = n => [...n.childNodes];
const ln = n => n.localName;
const isBlank = n => !n || !n.textContent.replace(/\s| /g, '');

function tidy(box) {
  const blankText = n => n.nodeType === 3 && !n.data.trim();
  const isBr = n => n.nodeType === 1 && n.tagName === 'BR';
  const emptyEl = n => n.nodeType === 1 && /^(SPAN|P|DIV|STRONG|EM)$/.test(n.tagName) && !n.textContent.trim() && !n.querySelector('input,button,img,ol');
  for (const el of [box, ...box.querySelectorAll('span,p,div,strong,em')]) {
    let run = [];
    const flush = () => { if (run.length > 1) { const g = document.createElement('span'); g.className = 'gap'; run[0].replaceWith(g); run.slice(1).forEach(x => x.remove()); } run = []; };
    for (const n of [...el.childNodes]) { if (isBr(n)) run.push(n); else if (!blankText(n)) flush(); }
    flush();
  }
  for (const end of ['firstChild', 'lastChild']) {
    let n = box[end];
    while (n && (blankText(n) || isBr(n) || emptyEl(n) || (n.nodeType === 1 && n.className === 'gap'))) { const nx = end === 'firstChild' ? n.nextSibling : n.previousSibling; n.remove(); n = nx; }
  }
}

// prosty generator liczb (stałe tasowanie dla danej strony)
function rng(seed) { let s = seed >>> 0 || 1; return () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296; }
function shuffle(a, r) { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }

/**
 * @param {string} xml treść itemXXXXX.xml
 * @param {{id:number, image:(letter:string)=>Promise<string|null>}} ctx
 */
export function renderItem(xml, ctx) {
  const doc = new DOMParser().parseFromString(xml.replace(/^﻿/, ''), 'text/xml');
  const item = doc.documentElement;
  const part = name => kids(item).find(n => ln(n) === name);
  const r = rng(ctx.id * 2654435761 + (ctx.day || 0));
  const controls = [];

  function inline(node, out, mode) {
    for (const n of kids(node)) {
      if (n.nodeType === 3) { out.append(n.data.replace(/\s*\n\s*/g, ' ')); continue; }
      if (n.nodeType !== 1) continue;
      const t = ln(n);
      switch (t) {
        case 'br': out.append(h('br')); break;
        case 'strong': case 'b': case 'em': case 'i': case 'u': case 'sub': case 'sup': case 'small': {
          const e = h(t === 'b' ? 'strong' : t === 'i' ? 'em' : t); inline(n, e, mode); out.append(e); break; }
        case 'p': { const e = h('p', n.getAttribute('class') === 'ex' ? 'ex' : ''); inline(n, e, mode); out.append(e); break; }
        case 'div': { const e = h('div'); inline(n, e, mode); out.append(e); break; }
        case 'span': { const st = (n.getAttribute('style') || '').toLowerCase();
          const e = h(/bold/.test(st) ? 'strong' : /italic/.test(st) ? 'em' : 'span'); inline(n, e, mode); out.append(e); break; }
        case 'a': { const e = h('span'); inline(n, e, mode); out.append(e); break; }
        case 'text': renderText(n, out, mode); break;
        case 'spellpad': out.append(spellpad(n)); break;
        case 'droplist': out.append(droplist(n)); break;
        case 'radio': out.append(radio(n)); break;
        case 'ordering-list': out.append(ordering(n)); break;
        case 'gfx': out.append(gfx(n)); break;
        default: inline(n, out, mode);
      }
    }
  }
  function renderText(n, out, mode) {
    const s = kids(n).find(k => ln(k) === 'sentence');
    const tr = kids(n).filter(k => ln(k) === 'translation');
    const pl = tr.find(k => k.getAttribute('lang') === 'pl') || tr.find(k => !k.getAttribute('lang'));
    if (s && !isBlank(s)) { const e = h('span', 'tx'); inline(s, e, mode); out.append(e); }
    if (pl && !isBlank(pl)) { const e = h('span', 'pl'); e.lang = 'pl'; inline(pl, e, mode); out.append(e); }
  }
  function spellpad(n) {
    const correct = n.getAttribute('correct') || '', hint = n.textContent || '';
    const wrap = h('span', 'slot type'), inp = h('input');
    inp.type = 'text'; inp.value = hint; inp.autocomplete = 'off'; inp.spellcheck = false;
    inp.setAttribute('autocapitalize', 'off'); inp.setAttribute('autocorrect', 'off'); inp.setAttribute('aria-label', 'Twoja odpowiedź');
    const len = Math.max(4, ...correct.split('|').map(v => v.replace(/\s*\([^)]*\)/g, '').length)) + 1;
    wrap.style.setProperty('--n', len);
    wrap.append(inp);
    controls.push({ kind: 'type', el: wrap, inp, correct, hint,
      value: () => inp.value, empty: () => norm(inp.value) === norm(hint) });
    return wrap;
  }
  function options(n) {
    return kids(n).filter(k => ln(k) === 'option').map(o => ({ node: o, text: o.textContent.trim(), ok: o.getAttribute('correct') === 'true' }));
  }
  function droplist(n) {
    const opts = shuffle(options(n), r);
    const slot = h('button', 'slot pick'); slot.type = 'button'; slot.textContent = '   ';
    slot.setAttribute('aria-label', 'Wybierz słowo');
    const c = { kind: 'pick', el: slot, opts, chosen: -1, value: () => c.chosen >= 0 ? opts[c.chosen].text : '', empty: () => c.chosen < 0 };
    c.choose = i => { c.chosen = i; slot.textContent = opts[i].text; slot.classList.add('filled'); c.tray?.querySelectorAll('.chip').forEach((b, j) => b.setAttribute('aria-pressed', j === i)); };
    slot.onclick = () => c.tray?.querySelector('.chip')?.focus();
    controls.push(c);
    return slot;
  }
  function radio(n) {
    const opts = shuffle(options(n), r);
    const list = h('ol', 'choices');
    const c = { kind: 'radio', el: list, opts, chosen: -1, value: () => c.chosen >= 0 ? opts[c.chosen].text : '', empty: () => c.chosen < 0 };
    c.btns = opts.map((o, i) => {
      const li = h('li'), b = h('button', 'choice'); b.type = 'button';
      b.append(h('kbd', '', String(i + 1)), h('span', '', o.text));
      b.onclick = () => c.choose(i); li.append(b); list.append(li); return b;
    });
    c.choose = i => { if (c.locked) return; c.chosen = i; c.btns.forEach((b, j) => b.setAttribute('aria-pressed', j === i)); };
    controls.push(c);
    return list;
  }
  function ordering(n) {
    const letters = options(n).map(o => o.text);
    const target = letters.join('');
    const order = shuffle(letters.map((t, i) => ({ t, i })), r);
    const slot = h('span', 'slot build'); slot.style.setProperty('--n', target.length + 1);
    const tiles = h('div', 'tiles');
    const c = { kind: 'order', el: slot, target, picked: [], value: () => c.picked.map(p => p.t).join(''), empty: () => !c.picked.length };
    const draw = () => { slot.textContent = c.value() || ' '; c.btns.forEach(b => b.disabled = c.locked || c.picked.includes(b._o)); };
    c.btns = order.map(o => { const b = h('button', 'tile', o.t); b.type = 'button'; b._o = o; b.onclick = () => { c.picked.push(o); draw(); }; tiles.append(b); return b; });
    c.pop = () => { c.picked.pop(); draw(); };
    c.key = ch => { const b = c.btns.find(b => !b.disabled && b._o.t.toLowerCase() === ch.toLowerCase()); if (b) { b.click(); return true; } return false; };
    slot.onclick = () => { if (!c.locked) c.pop(); };
    c.draw = draw; controls.push(c); c.tiles = tiles;
    const f = document.createDocumentFragment(); f.append(slot, tiles); draw(); return f;
  }
  function gfx(n) {
    const img = h('img', 'gfx'); img.alt = ''; img.decoding = 'async';
    if (n.getAttribute('float') === 'right') img.classList.add('right');
    ctx.image?.(n.getAttribute('file') || '').then(u => { if (u) img.src = u; else img.remove(); });
    return img;
  }

  // --- części strony
  const title = (name) => { const p = part(name); if (!p || isBlank(p)) return null; const e = h('span'); inline(p, e, 'title'); return e; };
  const question = h('div', 'q');
  const qn = part('question'); if (qn) inline(qn, question, 'q');
  const answer = h('div', 'a');
  const an = part('answer'); if (an && !isBlank(an)) inline(an, answer, 'a');
  const instruction = h('div', 'instr'); const qt = part('question-title'); if (qt) inline(qt, instruction, 'title');

  // porządkowanie odstępów: bez pustych linii na początku/końcu, seria <br> = jeden odstęp
  for (const box of [question, answer, instruction]) tidy(box);

  // tacka z opcjami dla list rozwijanych (pod pytaniem)
  const trays = [];
  for (const c of controls.filter(c => c.kind === 'pick')) {
    const tray = h('div', 'tray'); tray.setAttribute('role', 'group'); tray.setAttribute('aria-label', 'Do wyboru');
    c.opts.forEach((o, i) => { const b = h('button', 'chip'); b.type = 'button'; b.append(h('kbd', '', String(i + 1)), h('span', '', o.text)); b.onclick = () => { if (!c.locked) c.choose(i); }; tray.append(b); });
    c.tray = tray; trays.push(tray);
  }
  for (const c of controls.filter(c => c.kind === 'order')) trays.push(c.tiles);

  // synonimy podane w podpowiedzi (do rozpoznania „to synonim”)
  const syn = []; const lab = [...question.querySelectorAll('small')].find(s => /synonym/i.test(s.textContent));
  if (lab) { let e = lab.nextElementSibling; while (e && e.tagName === 'BR') e = e.nextElementSibling; if (e?.classList.contains('ex')) syn.push(...e.textContent.split(/[,;]\s*/)); }

  const was = t => { const e = h('s', 'was', t); e.setAttribute('aria-label', 'Twoja odpowiedź: ' + t); return e; };
  function check() {
    const notes = [];
    const res = controls.map(c => {
      c.locked = true;
      if (c.kind === 'type') {
        const j = judge(c.inp.value, c.correct, syn); c.inp.readOnly = true;
        if (j.verdict === 'typo' && ctx.typo === 'zle') j.verdict = 'wrong';
        if (j.note) notes.push(j.note);
        c.el.classList.add(j.verdict === 'ok' ? 'ok' : j.verdict === 'typo' ? 'typo' : 'bad');
        if (j.verdict === 'ok' && j.note === 'variant') c.el.append(Object.assign(h('span', 'alt'), { textContent: 'w kursie: ' + j.best }));
        if (j.verdict !== 'ok') {
          const fix = h('span', 'fix');
          if (j.verdict === 'typo') for (const m of diffMarks(c.inp.value, j.best)) fix.append(m.ok ? m.ch : Object.assign(h('mark'), { textContent: m.ch }));
          else fix.textContent = c.correct.split('|')[0].replace(/\s*\((AmE|BrE)\)/, '');
          c.el.append(fix);
        }
        return j.verdict === 'empty' ? 'wrong' : j.verdict;
      }
      if (c.kind === 'pick' || c.kind === 'radio') {
        const good = c.opts.findIndex(o => o.ok), ok = c.chosen === good;
        if (c.kind === 'pick') { c.el.classList.add(ok ? 'ok' : 'bad'); if (!ok) { if (c.chosen >= 0) c.el.before(was(c.opts[c.chosen].text)); c.el.textContent = c.opts[good].text; }
          c.tray.querySelectorAll('.chip').forEach((b, j) => { b.disabled = true; b.classList.toggle('right', j === good); b.classList.toggle('wrong', j === c.chosen && !ok); }); }
        else c.btns.forEach((b, j) => { b.disabled = true; b.classList.toggle('right', j === good); b.classList.toggle('wrong', j === c.chosen && !ok); });
        return ok ? 'ok' : 'wrong';
      }
      if (c.kind === 'order') {
        const ok = norm(c.value()) === norm(c.target); c.el.classList.add(ok ? 'ok' : 'bad'); c.draw();
        if (!ok) { if (c.value()) c.el.before(was(c.value())); c.el.textContent = c.target; }
        return ok ? 'ok' : 'wrong';
      }
    });
    const overall = !res.length ? 'self' : res.every(v => v === 'ok') ? 'ok' : res.some(v => v === 'wrong') ? 'wrong' : res.includes('synonym') ? 'synonym' : 'typo';
    return { verdict: overall, notes };
  }

  return {
    lesson: title('lesson-title'), chapter: title('chapter-title'), instruction,
    question, answer, trays, controls, check,
    bg: +(part('gfx-1')?.getAttribute('id') || 0),
    qAudio: part('question-audio')?.textContent === 'true', aAudio: part('answer-audio')?.textContent === 'true',
  };
}
