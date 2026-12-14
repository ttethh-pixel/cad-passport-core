// Offline only. Run from the pilot data directory after a clean 134 series.
import {createHash} from 'node:crypto';
import {decode} from '../../mcp/dsh-raster.mjs';
import {held133} from '../../mcp/vision/held133.mjs';
import {arrows134} from '../../mcp/vision/arrows134.mjs';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {quickReview} from './quick-review.mjs';
import {arrows135} from '../../mcp/vision/arrows135.mjs';

const rows=['series,index,sha256,held_before,held_after,internal,external,labels,seconds_module'];
for(const run of ['clean134','reduced134','jpeg134']){
 const start=performance.now(),times=[];
 const output=await quickReview(run,{
  before:()=>{},
  arrows135:(src,sheet,labels)=>{
   const t=performance.now();
   arrows135(src,sheet,labels);
   times.push((performance.now()-t)/1000);
  }
 });
 const totals=[0,0,0,0];
 for(let k=0;k<output.length;k+=2){
  const {index,sha,result:a}=output[k],{result:b}=output[k+1];
  assert.deepEqual(a.links,b.links);
  assert.deepEqual(a.datums,b.datums);
  const ids=(r,mode)=>r.pages.filter(p=>p.mode===mode).flatMap(p=>p.label_ids);
  const newItems=b.held?.released.filter(x=>x.code==='ARROWS_135')??[];
  const promoted=newItems.map(x=>x.label_id);
  for(const t of newItems){
   const l=a.links.find(l=>l.label_id===t.label_id);
   assert(l.status==='review'&&l.nominal_mm==null);
   assert(t.evidence.lengths_px.length===2);
  }
  assert.deepEqual(ids(a,'first'),ids(b,'first'));
  assert.deepEqual(ids(a,'held').sort(),[...ids(b,'held'),...promoted].sort());
  assert.deepEqual(ids(b,'next').sort(),[...ids(a,'next'),...promoted].sort());
  assert.deepEqual(b.ambiguous,a.ambiguous.filter(x=>!promoted.includes(x)));
  const stats=[ids(a,'held').length,ids(b,'held').length,...['internal','external'].map(o=>
    newItems.filter(t=>t.evidence.orientation===o).length)];
  stats.forEach((x,j)=>totals[j]+=x);
  rows.push([run,index,sha,...stats,promoted.join('|'),times[k/2].toFixed(7)].join(','));
 }
 console.log(run,output.length/2,totals,times.reduce((a,b)=>a+b,0),(performance.now()-start)/1000);
}
// Early transfer panel lacks a queue. Count only contested items here.
const run='transfer129',read=f=>JSON.parse(fs.readFileSync(f,'utf8'));
if(fs.existsSync(run)){
 const totals=[0,0,0,0];
 for(const job of fs.readFileSync(run+'/jobs.jsonl','utf8').trim().split(/\r?\n/).map(JSON.parse)){
  const dir=run+'/'+job.index+'/';
  const file=dir+fs.readdirSync(dir).find(n=>n.startsWith('source.'));
  assert.equal(createHash('sha256').update(fs.readFileSync(file)).digest('hex'),job.sha);
  const s=read(dir+'interpret_sheet.json'),d=s.dimensions,labels=read(dir+'detect_labels.json').items;
  assert(!s.local_review126&&!s.caption_evidence124&&!s.ready_for_construction);
  const src=d.ambiguous.length?await decode(file):null;
  if(src){held133(src,s,labels);arrows134(src,s,labels)}
  const before=d.held133?.items.length??0,ref=structuredClone([d.links,d.datums123]);
  const t=performance.now();
  arrows135(src,s,labels);
  const elapsed=(performance.now()-t)/1000;
  assert.deepEqual([d.links,d.datums123],ref);
  const hits=d.held133?.released.filter(x=>x.code==='ARROWS_135')??[];
  const stats=[before,d.held133?.items.length??0,...['internal','external'].map(o=>
    hits.filter(t=>t.evidence.orientation===o).length)];
  stats.forEach((x,j)=>totals[j]+=x);
  rows.push([run,job.index,job.sha,...stats,hits.map(t=>t.label_id).join('|'),elapsed.toFixed(7)].join(','));
 }
 console.log(run,totals);
}
fs.writeFileSync(new URL('../../docs/results/arrows135.csv',import.meta.url),rows.join('\n')+'\n');
