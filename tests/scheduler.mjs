import { grade, fromSm, preview } from '/home/claude/smweb/src/sched.js';
const T=20798;
// strony z testu w SuperMemo: odstęp, zapomnienia, powtórki -> co daje FSRS
for (const [w,ivl,l,r] of [['serum',368,0,6],['mutation',10,2,8],['spice',484,0,7],['aquarium',22,17,30],['chemical',5,4,10],['complement',325,0,6],['boundary',407,1,8]]) {
  const rec={s:1, ...fromSm(ivl,l,r), i:ivl, last:T-ivl, due:T, l, r};
  const p=preview(rec,T,'fsrs',0.9), p2=preview(rec,T,'sm2',0.9);
  console.log(w.padEnd(10), 'ivl',String(ivl).padStart(4),'| FSRS NW/P/W', p[1],p[2],p[3], '| SM-2', p2[1],p2[2],p2[3]);
}
let rec=null; let s='';
for (const g of [3,3,3,2,3,1,3,3]) { rec=grade(rec,g,rec?rec.due:T,'fsrs',0.9,7); s+=` ${g}->${rec.i}`; } console.log('nowa strona FSRS:',s);
rec=null; s=''; for (const g of [3,3,3,2,3,1,3,3]) { rec=grade(rec,g,rec?rec.due:T,'sm2',0.9,7); s+=` ${g}->${rec.i}`; } console.log('nowa strona SM-2:',s);
