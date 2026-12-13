// Counterfactual unit and span checks on fresh measured geometry only.
// The synthetic block and numbers are deliberately unrelated to real parts.
// No drawing or model is generated, and no nominal is supplied to MCP.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {checkReadings} from '../../mcp/vision/anchors111.mjs';
const panel=JSON.parse(fs.readFileSync(new URL('../pilot-1.10.8/regions.json',import.meta.url)));
console.log('run,id,witnessed,consistent,wrong_units_blocked,wrong_size_blocked,duplicate_blocked,unknown_support_blocked');
for(const dir of process.argv.slice(2)){
 for(const job of fs.readFileSync(dir+'/jobs.jsonl','utf8').trim().split('\n').map(JSON.parse)){
  const s=JSON.parse(fs.readFileSync(dir+'/'+job.index+'/interpret_sheet.json'));
  const id=panel.find(p=>p.sha256===job.sha).id;
  let n=0,unit=0,size=0,ok=0,dupes=0,pending=0;
  for(const l of s.dimensions.links.filter(l=>l.kind==='overall')){
   const dims=[37,41,53],i='XYZ'.indexOf(l.axis);
   if(!l.axis||i<0)continue;
   const draft={ops:[['block',...dims]],size_mm:dims};
   const r={label_id:l.label_id,kind:'linear',unit:'mm',value:dims[i]};
   const result=(...args)=>checkReadings(s,args,draft).summary;
   if(!l.witness122?.verified){
     assert.equal(result(r).matched,0);
     pending++;continue;
   }
   n++;
   ok+=result(r).matched;
   unit+=result({...r,unit:'cm'}).conflicts;
   size+=result({...r,value:r.value+2}).conflicts;
   const d=result(r,r);
   if(d.matched===0&&d.review===2)dupes++;
  }
  assert.deepEqual([ok,unit,size,dupes],[n,n,n,n]);
  console.log([dir,id,n,ok,unit,size,dupes,pending].join(','));
 }
}
