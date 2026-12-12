// test w node: import bazy i jeden dzień nauki (bez IndexedDB)
import { readSmDb } from '/home/claude/smweb/src/smdb.js';
import { CourseProgress } from '/home/claude/smweb/src/progress.js';
import { readFileSync } from 'node:fs';
const b = readFileSync('/home/claude/smdb/Repetitions_przed_testami.sqlite');
const sm = readSmDb(b.buffer.slice(b.byteOffset, b.byteOffset+b.length)); const T=20798;
for (const s of sm.values()) { const c=new CourseProgress(s.guid,s.title); c.importSm(s,T);
  console.log(s.title.padEnd(34), 'limit',c.perDay,'sub',c.subtypes?[...c.subtypes].join(','):'-','total',c.total,'done',c.done(), (c.done()/c.total*100).toFixed(1)+'%', 'due', c.due(T).length, 'due+30', c.due(T+30).length, 'notes', c.notes.size); }
const s = sm.get('159969e7-d1c0-4de4-b516-68ab9cdcc30e'); const c=new CourseProgress(s.guid,s.title); c.importSm(s,T);
const j = JSON.stringify(c.toJSON()); console.log('JSON Advanced KB', (j.length/1024).toFixed(0));
const c2 = CourseProgress.fromJSON(JSON.parse(j)); console.log('roundtrip', c2.pages.size===c.pages.size, JSON.stringify(c2.pages.get(417)), JSON.stringify(c.pages.get(417)));
const d = c.due(T+3); console.log('due in 3 days', d.length, d.slice(0,5));
const ids=d.slice(0,4); const opts={algo:'fsrs',retention:0.9};
console.log(JSON.stringify(c.pages.get(ids[1]))); c.rate(ids[0],3,T+3,opts); c.rate(ids[1],2,T+3,opts); c.rate(ids[2],1,T+3,opts); console.log("before", JSON.stringify(c.pages.get(ids[1]))); console.log("drill", c.drill, c.hist, ids.slice(0,3).map(i=>c.pages.get(i).i));
c.drillAnswer(ids[1],true); c.drillAnswer(ids[2],false); console.log('drill after', c.drill);
