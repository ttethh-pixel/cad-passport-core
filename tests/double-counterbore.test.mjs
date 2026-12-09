import test from 'node:test';
import assert from 'node:assert/strict';
import {doubleCounterbores,doubleCounterboreSteps,doubleCounterboreChecks,doubleCounterboreMaterial,opposedEntryWithRelief} from '../mcp/double-counterbore.mjs';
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


test('a narrower bottom entry preserves material in front of the internal seat',()=>{
  const [spec]=doubleCounterbores([feature('bore',{low_entry_diameter:59,low_entry_depth:5})],false);
  const steps=doubleCounterboreSteps(spec,{id:4});
  assert.equal(steps.length,8);
  assert.deepEqual(steps[2].args,{axis:'Z',center_mm:[-2,4,4.5],diameter_mm:59,height_mm:11});
  assert.deepEqual(steps[4].args,{axis:'Z',center_mm:[-2,4,7.5],diameter_mm:66,height_mm:5});
  const checks=doubleCounterboreChecks(spec);
  assert.deepEqual(checks.filter(row=>row.kind==='bore_z').map(row=>row.expected.z_span_mm),[[0,5],[5,10],[10,42],[42,52]]);
  const probes=doubleCounterboreMaterial(spec,true);
  assert.ok(probes.some(row=>row.point_mm[2]===5.25&&row.enclosure==='outside'));
  assert.ok(probes.some(row=>row.point_mm[2]===4.75&&row.enclosure==='inside'));
  for(const data of [{low_entry_diameter:59},{low_entry_diameter:66,low_entry_depth:5},
                     {low_entry_diameter:59,low_entry_depth:10}]){
    assert.deepEqual(doubleCounterbores([feature('bore',data)],false),[]);
  }
  const uncertain=feature('bore',{low_entry_diameter:59,low_entry_depth:5});
  uncertain.parameters.low_entry_diameter={value:59,status:'assumed',unit:'mm',note:'По разрезу'};
  assert.deepEqual(doubleCounterbores([uncertain],false),[]);
  assert.equal(doubleCounterbores([uncertain],true).length,1);
});


test('a verified open relief splits an entry into two exact cylinder caps',()=>{
  const [spec]=doubleCounterbores([feature('bore',{low_entry_diameter:59,low_entry_depth:5})],false);
  const relief={axis:'X',start:-100,end:44,side_min:-11,side_max:19,bottom_z:0,depth:5};
  const split=opposedEntryWithRelief(spec,relief);
  assert.deepEqual(split.faces.map(row=>row.expected.min_mm[1]),[-25.5,19]);
  assert.deepEqual(split.faces.map(row=>row.expected.max_mm[1]),[-11,33.5]);
  assert.ok(split.faces.every(row=>row.expected.cylinder_diameter_mm===59));
  assert.deepEqual(split.samples.map(row=>row.enclosure),['inside','outside','inside','outside']);
  assert.equal(opposedEntryWithRelief(spec,{...relief,depth:4}),null);
  assert.equal(opposedEntryWithRelief(spec,{...relief,start:1}),null);
  assert.equal(opposedEntryWithRelief(spec,{...relief,side_min:5}),null);
});
