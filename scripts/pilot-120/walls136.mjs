// Fast diagnostic in pilot118. No truth, model responses or existing passports.
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {decode} from '../../mcp/dsh-raster.mjs';
import {walls136} from '../../mcp/vision/walls136.mjs';

const rows=['run,index,sha256,seconds,unknown_before,new_supports,label,side,kind,source,tip_px,support_px,interval_px,mark_px,gap_px,peer'];
const read=p=>JSON.parse(fs.readFileSync(p,'utf8'));
for(const run of ['clean135','reduced135','jpeg135','transfer129']){
 let changed=0,elapsed=0,active=0;
 const jobs=fs.readFileSync(run+'/jobs.jsonl','utf8').trim().split('\n').map(JSON.parse);
 for(const j of jobs){
  const dir=run+'/'+j.index+'/';
  const f=dir+fs.readdirSync(dir).find(name=>name.startsWith('source.'));
  assert.equal(createHash('sha256').update(fs.readFileSync(f)).digest('hex'),j.sha);
  const src=await decode(f);
  const sheet=read(dir+'interpret_sheet.json');
  assert.equal(sheet.ready_for_construction,false);
  assert(!sheet.observations133?.items.length&&!sheet.local_review126&&!sheet.caption_evidence124);
  const d=sheet.dimensions,before=structuredClone(d.datums123);
  const links=JSON.stringify([d.links,d.ambiguous,d.alternatives126,sheet.roles,sheet.reading_tasks]);
  const start=performance.now();
  walls136(src,sheet,[]);
  const seconds=(performance.now()-start)/1000;
  elapsed+=seconds;
  assert.equal(JSON.stringify([d.links,d.ambiguous,d.alternatives126,sheet.roles,sheet.reading_tasks]),links);
  const additions=[];
  let unknown=0;
  for(const [idx,a] of d.datums123.entries()){
   const prev=before[idx];
   for(const [k,e] of a.evidence.entries()){
    const prior=prev.evidence[k];
    if(prior.kind==='unknown')unknown++;
    if(prior.kind===e.kind){assert.deepEqual(e,prior);continue}
    assert.equal(prior.source,'unverified_support');
    assert.equal(prior.kind,'unknown');
    assert.equal(a.status,'review');
    assert.equal(a[k?'to':'from'],e.kind);
    assert.deepEqual(prior.point_px,e.point_px);
    assert(!a.conditional126&&!d.ambiguous.includes(a.label_id));
    additions.push([a.label_id,k,e.kind,e.source,e.point_px.join(' '),e.support_px.join(' '),
     e.interval_px.join(' '),e.rhythm.mark,e.rhythm.gap,e.projected.view_id]);
   }
  }
  const snapshot=structuredClone(d.datums123);
  walls136(src,sheet,[]);
  assert.deepEqual(d.datums123,snapshot);
  if(additions.length)active++;
  changed+=additions.length;
  const head=[run,j.index,j.sha,seconds.toFixed(7),unknown,additions.length];
  for(const a of additions.length?additions:[Array(10).fill('')])rows.push([...head,...a].join(','));
 }
 console.log(run,jobs.length,active,changed,elapsed);
}
fs.writeFileSync(new URL('../../docs/results/walls136.csv',import.meta.url),rows.join('\n')+'\n');
