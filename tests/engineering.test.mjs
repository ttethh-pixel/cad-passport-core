import test from 'node:test';
import assert from 'node:assert/strict';
import {nominal} from '../mcp/dimension-text.mjs';
import {calibration,orthos} from '../mcp/vision/graph.mjs';
import {solve} from '../mcp/vision/solver.mjs';
test('group annotations keep count separate from nominal',()=>{
  assert.deepEqual(nominal('4 отв. Ø6,5'),{kind:'diameter',count:4,mm:6.5});
  assert.equal(nominal('2×45°'),null);
  assert.equal(nominal('M6×1'),null);
});
test('calibration rejects repeated lines, competing scales and outliers',()=>{
  const votes=a=>a.map((length,i)=>({mm:10,line:{segment:i,length,extensions:['a','b']}}));
  const v=votes([40,41,39,95]);
  assert.equal(calibration(v).px_per_mm,4);
  assert.equal(calibration([v[0],v[0],v[1]]),null);
  assert.equal(calibration(votes([40,41,39,80,82,81])),null);
  assert.equal(orthos({body:{passport:{views:['view','section','frame','isometry','notes'].map(kind=>({kind,reviewed:true}))}}}).length,2);
});
test('independent solver rejects a slot breaking out of stock and compares readings',async()=>{
  const parameters=Object.fromEntries([['offset',3],['slot',13],['stock',16]].map(([k,value])=>[k,{value,status:'confirmed',unit:'mm'}]));
  const r={audit:{},body:{features:[{id:'f',parameters}]}};
  const x=await solve(r,[{kind:'enclosed',refs:['f.offset','f.slot','f.stock']}],[{ref:'f.slot',value:10},{ref:'f.slot',value:14}]);
  assert.deepEqual(x.results.map(x=>x.result),['unsat','sat','unsat']);
  assert.equal(parameters.slot.value,13);
});
