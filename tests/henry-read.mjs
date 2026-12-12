import { findHenry, HenryCourse, readHenryProgress } from '/home/claude/smweb/src/henry.js';
import { openAsBlob, readdirSync, statSync } from 'node:fs';
const nodeDir = (p, name) => ({ name,
  async *list() { for (const n of readdirSync(p)) yield { name: n, kind: statSync(p+'/'+n).isDirectory() ? 'directory' : 'file' }; },
  async file(n) { const b = await openAsBlob(p+'/'+n); return Object.assign(b, { lastModified: statSync(p+'/'+n).mtimeMs, name: n }); }, async dir(n) { return nodeDir(p+'/'+n, n); } });
for (const root of ['/mnt/user-data/uploads/Profesor Henry 6.0 Slownictwo', '/mnt/user-data/uploads/Edgard Multimedia/Angielski CD - Idioms_Phrasal Verbs']) {
  for (const info of await findHenry(nodeDir(root, root.split('/').pop()))) {
    const t0=performance.now(); const c = await HenryCourse.open(info); const tr = await c.tree();
    const pr = await readHenryProgress(info);
    console.log(c.meta.title, '| pozycji', c.items.size, 'stron', tr.order.length, 'kategorii', tr.root.kids.length, Math.round(performance.now()-t0)+'ms', '| postępy:', pr ? `profil ${pr.profile}, ${pr.recs.length} rek., brak w bazie ${pr.recs.filter(r=>!c.items.has(r.key)).length}` : 'brak');
    console.log('   kategorie:', tr.root.kids.slice(0,6).map(k=>k.name).join(', '));
    const w=[...c.items.values()].find(i=>i.kind==='w'&&i.audio), z=[...c.items.values()].find(i=>i.kind==='z');
    console.log('   ', JSON.stringify(w)); console.log('   ', JSON.stringify(z)?.slice(0,250));
    if (pr) { const r=pr.recs.sort((a,b)=>b.last-a.last)[0]; console.log('   ostatnia:', JSON.stringify(r), JSON.stringify(c.items.get(r.key))?.slice(0,120)); }
    const a = await c.media(w?.key,'a'); console.log('   audio', a?.size, a?.type);
  }
}
