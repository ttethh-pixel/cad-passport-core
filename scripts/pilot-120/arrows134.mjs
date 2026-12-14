// Run in pilot118. Frozen intermediate data for a fast ablation, no OCR or answers.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {decode} from '../../mcp/dsh-raster.mjs';
import {held133,context133} from '../../mcp/vision/held133.mjs';
import {arrows134} from '../../mcp/vision/arrows134.mjs';

const read=f=>JSON.parse(fs.readFileSync(f,'utf8'));
const rows=['series,index,sha256,links,held_before,held_after,shared_before,shared_released,new_requests,seconds_arrows134'];
for(const run of ['cleanA133','jpeg133','reduced133','transfer129','repeat133']){
 const jobs=fs.readFileSync(run+'/jobs.jsonl','utf8').trim().split('\n').map(JSON.parse);
 const sums=[0,0,0,0,0,0,0];
 for(const job of jobs){
  const dir=run+'/'+job.index+'/';
  const sheet=read(dir+'interpret_sheet.json'),d=sheet.dimensions,labels=read(dir+'detect_labels.json').items;
  const src=d.ambiguous.length?await decode(dir+fs.readdirSync(dir).find(f=>f.startsWith('source.'))):null;
  if(src)held133(src,sheet,labels);
  const before=d.held133?.items??[],shared=before.filter(t=>t.code==='SHARED_ARROWS');
  const base=JSON.stringify([d.links,d.datums123]);
  const start=performance.now();
  arrows134(src,sheet,labels);
  const elapsed=(performance.now()-start)/1000;
  assert.equal(JSON.stringify([d.links,d.datums123]),base);
  const requests=d.held133?.released.filter(t=>t.code==='PAIRED_VS_CONTOUR').map(t=>t.label_id)??[];
  for(const id of requests){
   const l=d.links.find(l=>l.label_id===id);
   assert(!d.ambiguous.includes(id)&&l.status==='review'&&l.nominal_mm==null);
  }
  const after=d.held133?.items??[];
  for(const t of after){
   assert(d.ambiguous.includes(t.label_id));
   const tile=context133(src,sheet,t.label_id);
   assert(tile.review_only&&tile.question===t.question);
  }
  assert.equal(before.length,after.length+requests.length);
  const stats=[d.links.length,before.length,after.length,shared.length,
   shared.filter(x=>requests.includes(x.label_id)).length,requests.length,elapsed];
  stats.forEach((n,i)=>sums[i]+=n);
  rows.push([run,job.index,job.sha,...stats.slice(0,5),requests.join('|'),elapsed.toFixed(7)].join(','));
 }
 console.log(run,jobs.length,sums);
}
fs.writeFileSync(new URL('../../docs/results/arrows134.csv',import.meta.url),rows.join('\n')+'\n');
