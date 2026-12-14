// Offline diagnostics only. Reuse pre-change MCP observations, never user readings.
// Each variant receives an independent copy. Compare to fresh outputs only afterwards.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {decode} from '../../mcp/dsh-raster.mjs';
import {queue132} from '../../mcp/vision/queue132.mjs';
import {arrows134} from '../../mcp/vision/arrows134.mjs';

const read=f=>JSON.parse(fs.readFileSync(f,'utf8'));
const jobs=root=>fs.readFileSync(path.join(root,'jobs.jsonl'),'utf8').trim().split(/\r?\n/).map(JSON.parse);
const result=s=>({pages:queue132(s).pages,held:s.dimensions.held133,ambiguous:s.dimensions.ambiguous,
 links:s.dimensions.links,datums:s.dimensions.datums123});
export async function quickReview(root,variants,indices=[]){
 const rows=jobs(root).filter(j=>!indices.length||indices.includes(j.index));
 assert(rows.length&&(!indices.length||rows.length===indices.length));
 const output=[];
 for(const j of rows){
  const dir=path.join(root,String(j.index));
  const file=path.join(dir,fs.readdirSync(dir).find(n=>n.startsWith('source.')));
  assert.equal(createHash('sha256').update(fs.readFileSync(file)).digest('hex'),j.sha);
  const sheet=read(path.join(dir,'interpret_sheet.json'));
  assert.equal(sheet.ready_for_construction,false);
  assert.equal(sheet.observations133.items.length,0);
  assert(!sheet.local_review126&&!sheet.caption_evidence124);
  assert.deepEqual(queue132(sheet).pages,sheet.queue132.pages);
  const labels=read(path.join(dir,'detect_labels.json')).items;
  const src=await decode(file);
  for(const [name,fn] of Object.entries(variants)){
   const copy=structuredClone(sheet);
   await fn({...src,data:Uint8Array.from(src.data)},copy,structuredClone(labels));
   assert.equal(copy.ready_for_construction,false);
   assert.deepEqual(copy.observations133.items,[]);
   output.push({name,sha:j.sha,index:j.index,result:result(copy)});
  }
 }
 return output;
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const [base,fresh,...indices]=process.argv.slice(2);
 assert(base&&fresh,'quick-review.mjs baseline134 clean134 [index ...]');
 const t=performance.now();
 const out=await quickReview(base,{arrows134:(src,s,labels)=>{
  assert(!s.dimensions.held133?.released.some(x=>x.code==='PAIRED_VS_CONTOUR'));
  arrows134(src,s,labels);
 }},indices.map(Number));
 const replay=(performance.now()-t)/1000;
 const byHash=new Map(jobs(fresh).map(j=>[j.sha,j]));
 let full=0,added=0;
 for(const r of out){
  const j=byHash.get(r.sha);
  const s=read(path.join(fresh,String(j.index),'interpret_sheet.json'));
  assert.deepEqual(r.result,result(s));
  assert.deepEqual(r.result.pages,s.queue132.pages);
  full+=j.total_s;
  added+=r.result.held?.released.filter(x=>x.code==='PAIRED_VS_CONTOUR').length??0;
 }
 console.log(JSON.stringify({diagnostic:true,sheets:out.length,added,replay_s:replay,with_audit_s:(performance.now()-t)/1000,full_mcp_s:full}));
}
