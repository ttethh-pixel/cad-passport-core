// Compare sequential runs by source hash. Never accept missing or duplicate jobs.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
const read=p=>fs.readFileSync(p,'utf8');
const panel=JSON.parse(read(new URL('../pilot-1.10.8/regions.json',import.meta.url)));
const keys=['prepare_drawing_passport','detect_labels','start_analysis','interpret_sheet','crops','total_s'];
const [base,...runs]=process.argv.slice(2);
assert(base&&runs.length);
const anchors=new Map(),repeat=new Map(),drawings=new Set();
console.log(['run','id','sha256','frame_count','added',...keys,'frames_sha256'].join(','));
for(const dir of [base,...runs]){
 const jobs=read(dir+'/jobs.jsonl').trim().split('\n').map(JSON.parse);
 assert.equal(jobs.length,panel.length);
 const seen=new Set(),timings=keys.map(()=>[]);
 for(const j of jobs){
   const id=panel.find(r=>r.sha256===j.sha)?.id;
   assert(id&&!seen.has(id));seen.add(id);
   const path=dir+'/'+j.index+'/';
   const p=JSON.parse(read(path+'prepare_drawing_passport.json'));
   assert(p.drawing_id&&!drawings.has(p.drawing_id)&&p.source.sha256===j.sha&&
     p.package_lookup==='SKIPPED_BY_REQUEST'&&!p.cad_package);
   drawings.add(p.drawing_id);
   const frames=JSON.parse(read(path+'crops.json'));
   const original=frames.map(c=>[c.label_id,c.box]);
   assert.equal(new Set(original.map(c=>c[0])).size,frames.length);
   if(dir===base)anchors.set(id,{original,views:j.views,roles:j.roles});
   const a=anchors.get(id);
   assert.deepEqual(original.slice(0,a.original.length),a.original);
   assert.deepEqual(j.views,a.views);assert.deepEqual(j.roles,a.roles);
   const digest=createHash('sha256').update(JSON.stringify(frames)).digest('hex');
   if(dir!==base){
     if(repeat.has(id))assert.equal(digest,repeat.get(id));
     repeat.set(id,digest);
   }
   const times=keys.map((k,i)=>{
     const t=k==='total_s'?j.total_s:j.seconds[k];
     assert(Number.isFinite(t)&&t>=0);timings[i].push(t);return t;
   });
   console.log([dir,id,j.sha,frames.length,frames.length-a.original.length,...times,digest].join(','));
 }
 const summary=timings.map(v=>{
   v.sort((a,b)=>a-b);
   return [v.reduce((s,x)=>s+x,0)/v.length,(v[Math.floor((v.length-1)/2)]+v[Math.floor(v.length/2)])/2,v[Math.ceil(v.length*.95)-1]].map(n=>n.toFixed(3)).join('/');
 });
 console.error('| '+dir+' | '+summary.join(' | ')+' |');
}
