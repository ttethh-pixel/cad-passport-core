import fs from 'node:fs';
import assert from 'node:assert/strict';
const get=f=>JSON.parse(fs.readFileSync(new URL(f,import.meta.url)));
const manifest=get('../../docs/results/manifest123.json'),panel=get('../pilot-1.10.8/regions.json');
const keys=['labels','focus','graphics','layers','contours','render'];
console.log(['run','id',...keys.map(k=>k+'_s'),'detect_s','start_s','interpret_s','total_s'].join(','));
for(const dir of process.argv.slice(2)){
 const jobs=fs.readFileSync(dir+'/jobs.jsonl','utf8').trim().split('\n').map(JSON.parse);
 const ids=new Set();
 for(const job of jobs){
   const hash=manifest.find(t=>t.sha256===job.sha)?.original??job.sha;
   const ref=panel.find(r=>r.sha256===hash);
   assert(ref&&!ids.has(ref.id));ids.add(ref.id);
   const profile=keys.map(k=>job.detail125.profile126[k]/1000);
   assert(profile.every(t=>Number.isFinite(t)&&t>=0));
   console.log([dir,ref.id,...profile.map(t=>t.toFixed(6)),job.seconds.detect_labels,job.seconds.start_analysis,job.seconds.interpret_sheet,job.total_s].join(','));
 }
 assert.equal(ids.size,panel.length);
}
