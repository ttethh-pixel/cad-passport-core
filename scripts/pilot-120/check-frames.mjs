// Run offline with context and guard directories, after both MCP runs.
import fs from 'node:fs';
import assert from 'node:assert/strict';
const [base,guard]=process.argv.slice(2);
const read=p=>JSON.parse(fs.readFileSync(p,'utf8'));
const jobs=dir=>fs.readFileSync(dir+'/jobs.jsonl','utf8').trim().split('\n').map(JSON.parse);
const panel=read(new URL('../pilot-1.10.8/regions.json',import.meta.url));
const before=jobs(base);
let removed=0,negative=0;
console.log('id,context,review,prior_kind,prior_task_ids,current_task_ids');
for(const row of jobs(guard)){
 const prev=before.find(j=>j.sha===row.sha);
 assert(prev&&row.study120==='guard');
 const id=panel.find(p=>p.sha256===row.sha).id;
 const path=guard+'/'+row.index+'/';
 const old=base+'/'+prev.index+'/';
 const prior=read(old+'interpret_sheet.json'),now=read(path+'interpret_sheet.json');
 assert.notEqual(now.drawing_id,prior.drawing_id);
 assert.deepEqual(read(path+'crops.json'),read(old+'crops.json'));
 const reviews=now.dimensions.frame_review??[];
 const ids=s=>s.reading_tasks.map(t=>t.label_id).join('|');
 if(reviews.length===0){
   assert.deepEqual(now.dimensions,prior.dimensions);
   assert.equal(ids(now),ids(prior));
   negative++;
   console.log([id,'','','',ids(prior),ids(now)].join(','));
 }
 for(const l of reviews){
   assert(prior.dimensions.links.some(q=>q.label_id===l.label_id));
   assert(now.dimensions.ambiguous.includes(l.label_id));
   assert(!now.dimensions.links.some(q=>q.label_id===l.label_id));
   assert(!now.anchors.label_ids.includes(l.label_id));
   assert(!now.reading_tasks.some(t=>t.label_id===l.label_id));
   assert(now.warnings.includes('VERIFY_TOLERANCE_FRAME_BEFORE_SCALING'));
   assert.equal(l.reason,'POSSIBLE_GEOMETRIC_TOLERANCE');
   assert(read(path+'crops.json').some(f=>f.label_id===l.context_id));
   removed++;
   console.log([id,l.context_id,l.label_id,l.kind,ids(prior),ids(now)].join(','));
 }
}
assert(removed&&negative,'Need both positive and negative controls');
