import test from 'node:test';
import assert from 'node:assert/strict';
import {doubleCounterbores,doubleCounterboreSteps,doubleCounterboreChecks,doubleCounterboreMaterial} from '../mcp/double-counterbore.mjs';
const observed=value=>({value,status:'confirmed',source_box:[1,2,3,4]});
const feature=(id='bore',data={})=>{
  const parameters={shape:observed('double_counterbore'),axis:observed('Z')};
  for(const [key,value] of Object.entries({x:-2,y:4,lower_z:0,upper_z:52,diameter:30,low_diameter:66,high_diameter:42,
      low_depth:10,high_depth:10,...data})){
    parameters[key]={...observed(value),unit:'mm'};
  }
  return {id,parameters,required:Object.keys(parameters)};
};
test('plans two independent seats at the proper ends of an off-centre through bore',()=>{
  const [spec]=doubleCounterbores([feature()],false);
  const ref={id:4};
  const steps=doubleCounterboreSteps(spec,ref);
  assert.strictEqual(steps[1].args.target_ref,ref);
  assert.deepEqual(steps[2].args,{axis:'Z',center_mm:[-2,4,4.5],diameter_mm:66,height_mm:11});
  assert.deepEqual(steps[3].args.target_ref,{$step:'through'});
  assert.deepEqual(steps[4].args,{axis:'Z',center_mm:[-2,4,47.5],diameter_mm:42,height_mm:11});
  assert.deepEqual(steps[5].args.target_ref,{$step:'lower_seat'});
  const checks=doubleCounterboreChecks(spec);
  assert.deepEqual(checks.slice(0,3).map(row=>row.expected.z_span_mm),[[0,10],[10,42],[42,52]]);
  assert.deepEqual(checks[3].expected.min_mm,[-35,-29,10]);
  assert.deepEqual(checks[4].expected.max_mm,[19,25,42]);
  assert.equal(doubleCounterboreMaterial(spec,false).filter(row=>row.enclosure==='outside').length,2);
  assert.equal(doubleCounterboreMaterial(spec,true).filter(row=>row.enclosure==='outside').length,11);
});
test('rejects unresolved measurements, overlapping bores and vanishing throats',()=>{
  assert.deepEqual(doubleCounterbores([feature('bore',{high_depth:42})],false),[]);
  assert.deepEqual(doubleCounterbores([feature(),feature('neighbor',{x:55})],false),[]);
  assert.equal(doubleCounterbores([feature(),feature('neighbor',{x:80})],false).length,2);
  const missing=feature();
  delete missing.parameters.low_depth.source_box;
  assert.deepEqual(doubleCounterbores([missing],false),[]);
});
