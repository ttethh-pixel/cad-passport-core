import fs from 'node:fs';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {decode} from '../../mcp/dsh-raster.mjs';
import {axes136} from '../../mcp/vision/axes136.mjs';

const read=f=>JSON.parse(fs.readFileSync(f,'utf8'));
const rows=['series,index,sha256,seconds,label,side,point_px,projection,centers_px'];
for(const run of process.argv.slice(2)){
 let additions=0,time=0;
 for(const job of fs.readFileSync(run+'/jobs.jsonl','utf8').trim().split(/\r?\n/).map(JSON.parse)){
  const dir=run+'/'+job.index+'/';
  const file=dir+fs.readdirSync(dir).find(f=>f.startsWith('source.'));
  assert.equal(createHash('sha256').update(fs.readFileSync(file)).digest('hex'),job.sha);
  const sheet=read(dir+'interpret_sheet.json');
  assert.equal(sheet.ready_for_construction,false);
  assert(!sheet.observations133?.items.length&&!sheet.local_review126&&!sheet.caption_evidence124);
  const previous=structuredClone(sheet);
  const src=await decode(file);
  const t=performance.now();
  axes136(src,sheet);
  const seconds=(performance.now()-t)/1000;
  time+=seconds;
  const deltas=[];
  for(const [i,a] of sheet.dimensions.datums123.entries()){
   const old=previous.dimensions.datums123[i];
   for(const [side,e] of a.evidence.entries()){
    if(e.kind===old.evidence[side].kind){assert.deepEqual(e,old.evidence[side]);continue}
    assert.equal(old.evidence[side].source,'unverified_support');
    assert.equal(e.kind,'axis');
    assert.equal(a.status,'review');
    assert.equal(a[side?'to':'from'],'axis');
    deltas.push([a.label_id,side,e.point_px.join(' '),e.matches[0].view_id,e.matches.map(m=>m.center_px.join(' ')).join('|')]);
   }
  }
  const frozen=structuredClone(sheet);
  axes136(src,sheet);
  assert.deepEqual(sheet,frozen);
  assert.deepEqual({...sheet,dimensions:{...sheet.dimensions,datums123:previous.dimensions.datums123}},previous);
  for(const row of deltas.length?deltas:[Array(5).fill('')])
   rows.push([run,job.index,job.sha,seconds.toFixed(7),...row].join(','));
  additions+=deltas.length;
 }
 console.log(run,additions,time);
}
fs.writeFileSync(new URL('../../docs/results/axes136.csv',import.meta.url),rows.join('\n')+'\n');
