import test from 'node:test';
import assert from 'node:assert/strict';
import {recoverResponse,bindReadings,readingTasks} from '../mcp/vision/read112.mjs';
const ids=['L1','L2','L3','L4','L5'];
const tasks=readingTasks({dimensions:{links:ids.map((label_id,i)=>({label_id,view_id:'P1',segment:i,span_px:150,kind:'step',axis:'X'}))}});
test('one answer per crop with no inference from duplicates or unrelated identifiers',()=>{
 assert.equal(tasks.length,4);
 const read=(label_id,value)=>({label_id,value,unit:'mm',kind:'linear'});
 const result=bindReadings(tasks,[read('L1',3),read('L1',4),read('L2','12,5'),read('L3','Ø5 ±1'),read('L99',10)]);
 assert.deepEqual(result.accepted,[read('L2',12.5)]);
 assert.deepEqual(result.rejected.map(r=>r.code),['UNKNOWN_LABEL','DUPLICATE_READING','INVALID_READING','UNREADABLE']);
 assert.equal(bindReadings(tasks,[read('L1',null)]).advice,'');
});
test('only formatting can be repaired locally, never a broken dimension or truncated contour',()=>{
 const orig={description:'part,} test',ops:[['block',1,2,3]],size_mm:[1,2,3],datum:'center',unresolved:[]};
 const raw='```json\n'+JSON.stringify(orig).slice(0,-1)+',}\n```';
 const a=recoverResponse(raw);
 assert.deepEqual(a.value,orig);assert.equal(a.repaired,true);
 for(const s of ['','{"ops":[["block",1,','{"choice":1.}','[]','{"choice":-1}','{"choice":1} extra'])
  assert.equal(recoverResponse(s,'review').action,'retry');
 assert.equal(recoverResponse('{"value":null,}','label').action,'validate');
});
