// Convert individual counters to seconds. Ring scans are nested in axes.
import fs from 'node:fs';
import assert from 'node:assert/strict';
const panel=JSON.parse(fs.readFileSync(new URL('../pilot-1.10.8/regions.json',import.meta.url)));
const variants=JSON.parse(fs.readFileSync(new URL('../../docs/results/manifest123.json',import.meta.url)));
const keys=['datums125','axes125','rings125','supports125'];
console.log('run,id,sha256,datums_s,axis_total_s,ring_subset_s,supports_s,scans,skipped,interpret_s,total_s');
for(const dir of process.argv.slice(2)){
 const rows=fs.readFileSync(dir+'/jobs.jsonl','utf8').trim().split('\n').map(JSON.parse);
 const seen=new Set();
 for(const r of rows){
   const sha=variants.find(v=>v.sha256===r.sha)?.original??r.sha;
   const ref=panel.find(t=>t.sha256===sha);
   assert(ref&&!seen.has(ref.id));seen.add(ref.id);
   const seconds=keys.map(k=>r.detail125[k]/1000);
   assert(seconds.every(n=>Number.isFinite(n)&&n>=0));
   assert(seconds[1]>=seconds[2]);
   assert(r.search125.scans<=64&&r.search125.skipped>=0);
   console.log([dir,ref.id,r.sha,...seconds.map(n=>n.toFixed(6)),r.search125.scans,r.search125.skipped,
     r.seconds.interpret_sheet,r.total_s].join(','));
 }
 if(rows.length===panel.length){
   const avg=f=>rows.reduce((sum,r)=>sum+f(r),0)/rows.length;
   console.error(dir,...keys.map(k=>(avg(r=>r.detail125[k])/1000).toFixed(5)),avg(r=>r.seconds.interpret_sheet).toFixed(4),
     avg(r=>r.total_s).toFixed(4),'scans',Math.max(...rows.map(r=>r.search125.scans)),'skipped',rows.reduce((s,r)=>s+r.search125.skipped,0));
 }
}
