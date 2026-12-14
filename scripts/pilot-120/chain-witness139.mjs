// Replay frozen pre-experiment detections. Reference positions are consulted after recovery.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {decode} from '../../mcp/dsh-raster.mjs';
import {witnessChains139} from '../../mcp/vision/chain-witness139.mjs';

const truth=JSON.parse(fs.readFileSync(new URL('../../docs/results/chain-ref2011-139.json',import.meta.url)));
const reports=[];
for(const run of ['clean138','repeat138','reduced138','jpeg138']){
 const jobs=fs.readFileSync(path.join(run,'jobs.jsonl'),'utf8').trim().split(/\r?\n/).map(JSON.parse);
 assert.equal(jobs.length,11);
 for(const {index,sha} of jobs){
  const dir=path.join(run,String(index));
  const read=f=>JSON.parse(fs.readFileSync(path.join(dir,f),'utf8'));
  const file=path.join(dir,fs.readdirSync(dir).find(f=>/^source\./.test(f)));
  assert.equal(createHash('sha256').update(fs.readFileSync(file)).digest('hex'),sha);
  const src=await decode(file),sheet=read('interpret_sheet.json'),labels=read('detect_labels.json').items;
  const prior=JSON.stringify(sheet);
  const start=performance.now();
  const chains=witnessChains139(src,sheet,labels),ms=performance.now()-start;
  assert.equal(JSON.stringify(sheet),prior);
  const result={run,index,sha,ms,chains};
  if(sha===truth.reduced.sha256){
   const [chain]=chains;
   assert.equal(chains.length,1);
   assert.deepEqual(chain.rows.map(r=>r.anchors_px),truth.reduced.chain.map(r=>r.ends_px));
   const broken={...src,data:Uint8Array.from(src.data)};
   const [x,y]=chain.traces[1].from_px,[,toY]=chain.traces[1].to_px;
   assert(Math.abs(y-toY)>24);
   const mid=Math.round((y+toY)/2);
   for(let v=mid-5;v<=mid+5;v++)for(let u=x-4;u<=x+4;u++){
    const k=(v*src.width+u)*4;
    broken.data.fill(255,k,k+4);
   }
   result.broken_witness_rejected=!witnessChains139(broken,sheet,labels).length;
   assert(result.broken_witness_rejected);
  }else assert.equal(chains.length,0);
  reports.push(result);
 }
}
console.log(JSON.stringify(reports,null,2));
