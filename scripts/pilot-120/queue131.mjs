// Offline inventory only. Existing MCP task order and model prompts stay unchanged.
import fs from 'node:fs';
import assert from 'node:assert/strict';
const read=f=>JSON.parse(fs.readFileSync(f,'utf8'));
const panel=read(new URL('../pilot-1.10.8/regions.json',import.meta.url));
const rows=['run,id,first,additional,additional_groups_of_four,review,local,details,global,global_missing_frames'];
for(const run of ['baseline131','cleanF131','repeatF131']){
 for(const job of fs.readFileSync(run+'/jobs.jsonl','utf8').trim().split('\n').map(JSON.parse)){
  const {id}=panel.find(r=>r.sha256===job.sha);
  const dir=run+'/'+job.index+'/';
  const s=read(dir+'interpret_sheet.json'),d=s.dimensions;
  const frames=new Set(read(dir+'crops.json').map(r=>r.label_id));
  const links=d.links.filter(l=>['overall','step'].includes(l.kind));
  const used=new Set(s.reading_tasks.map(t=>t.label_id));
  const review=new Set(d.ambiguous);
  const remaining=links.filter(l=>!used.has(l.label_id)&&!review.has(l.label_id));
  const held=links.filter(l=>review.has(l.label_id));
  const first=links.filter(l=>used.has(l.label_id));
  const missing=links.filter(l=>!frames.has(l.label_id));
  assert.equal(first.length+remaining.length+held.length,links.length);
  const buckets=new Map();
  for(const l of remaining)buckets.set(l.view_id,(buckets.get(l.view_id)??0)+1);
  const pages=[...buckets.values()].reduce((n,count)=>n+Math.ceil(count/4),0);
  rows.push([run,id,first.length,remaining.length,pages,held.length,d.local122?.local_links.length??0,
   d.detail128?.requests.length??0,links.length,missing.length].join(','));
 }
}
fs.writeFileSync(new URL('../../docs/results/queue131.csv',import.meta.url),rows.join('\n')+'\n');
