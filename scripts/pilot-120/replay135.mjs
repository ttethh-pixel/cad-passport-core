import fs from 'node:fs';
import assert from 'node:assert/strict';
import {fingerprint,verify} from './stamp135.mjs';
import {quickReview} from './quick-review.mjs';
import {arrows135} from '../../mcp/vision/arrows135.mjs';
import {edge135} from '../../mcp/vision/edge135.mjs';

const [before,after]=process.argv.slice(2);
assert(before&&after&&before!==after);
const now=()=>performance.now(),start=now();
const stamp=fingerprint();
function jobs(root,mode){
 const rows=fs.readFileSync(root+'/jobs.jsonl','utf8').trim().split('\n').map(JSON.parse);
 const indexed=new Map(rows.map(j=>[j.sha,j]));
 assert(indexed.size===rows.length&&rows.length>0);
 for(const j of rows)verify(stamp,j,root+'/'+j.index,mode);
 return indexed;
}
const base=jobs(before,'');
const checked=now();
const runs=await quickReview(before,{arrows135,edge135,combined:(...args)=>{arrows135(...args);edge135(...args)}});
const end=now();
const fresh=jobs(after,'combined');
assert.deepEqual(new Set(base.keys()),new Set(fresh.keys()));
const report=[];
for(const [sha,j] of fresh){
 const sheet=JSON.parse(fs.readFileSync(after+'/'+j.index+'/interpret_sheet.json','utf8'));
 const {arrows135:a,edge135:e,combined:c}=Object.fromEntries(runs.filter(row=>row.sha===sha).map(r=>[r.name,r.result]));
 assert.deepEqual(c.pages,sheet.queue132.pages);
 assert.deepEqual(c.held,sheet.dimensions.held133);
 assert.deepEqual(c.links,sheet.dimensions.links);
 assert.deepEqual(c.datums,sheet.dimensions.datums123);
 assert.deepEqual(c.ambiguous,sheet.dimensions.ambiguous);
 assert.deepEqual(a.pages,c.pages);
 assert.deepEqual(e.datums,c.datums);
 report.push({sha,added:c.held?.released.filter(x=>x.code==='ARROWS_135').length??0,
  supports:c.datums?.flatMap(d=>d.evidence).filter(x=>['paired_return135','closed_rail135'].includes(x.source)).length??0});
}
console.log(JSON.stringify({diagnostic:true,stamp,check_s:(checked-start)/1000,replay_s:(end-checked)/1000,
 with_audit_s:(now()-start)/1000,full_mcp_s:[...fresh.values()].reduce((n,j)=>n+j.total_s,0),report},null,2));
