import test from 'node:test';
import assert from 'node:assert/strict';
import {align130,compare130} from '../mcp/vision/align130.mjs';

test('mirror correspondence survives input permutations and checks physical bases',()=>{
 const views=[{id:'u',box:[0,0,100,40]},{id:'v',box:[3,60,100,40]}];
 const links=[{label_id:'x',view_id:'u',anchors:[[10,25],[35,25]]},
              {label_id:'y',view_id:'v',anchors:[[92,65],[67,65]]}];
 const rows=links.map(({view_id,label_id})=>({view_id,label_id,bases:['outer','inner'],
   reported_mm:25,kind:'linear',possible_axis:'X',unit:'mm',codes:[]}));
 for(const local_links of [links,[...links].reverse()]){
  const candidate=align130({material:{views},dimensions:{local122:{local_links}}});
  assert.equal(candidate.pairs[0].mapping,'reflected');
  const result=(patch)=>compare130(candidate,{rows:[rows[0],{...rows[1],...patch}]}).pairs[0].result;
  assert.equal(result({}),'CONSISTENT');
  assert.equal(result({bases:['inner','outer']}),'CHECK_BASES');
  assert.equal(result({reported_mm:24}),'VALUE_CONFLICT');
  for(const patch of [{view_id:'u'},{unit:'cm'},{reported_mm:null},{label_id:'x'}])
   assert.equal(result(patch),'CHECK_READINGS');
 }
});
