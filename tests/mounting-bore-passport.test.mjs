import assert from 'node:assert/strict';
import test from 'node:test';
import {mountingBorePassport,mountingBoreSteps,mountingBoreChecks,mountingBoreMaterial} from '../mcp/mounting-bore-passport.mjs';
const observed=value=>({status:'confirmed',source_box:[0,0,2,2],value,...(typeof value==='number'&&{unit:'mm'})});
const feature=(id,x,y,side)=> {
  const values={shape:'mounting_bore',axis:'Z',x,y,lower_z:0,upper_z:20,diameter:10,
    ...(side&&{seat_side:side,seat_diameter:20,seat_depth:5})};
  return {id,required:Object.keys(values),parameters:Object.fromEntries(Object.entries(values).map(([key,value])=>[key,observed(value)]))};
};
test('keeps independent plain, high-seat and low-seat bores and proves each shoulder',()=>{
  const plan=mountingBorePassport([feature('up',-85,22.5,'high'),feature('plain',-85,0),feature('low',0,45,'low')],false);
  const steps=mountingBoreSteps(plan,{id:9});
  assert.equal(steps.length,7);
  assert.equal(steps[3].args.tool_refs.length,3);
  assert.deepEqual(steps[4].args.center_mm,[-85,22.5,18]);
  assert.deepEqual(steps[5].args.center_mm,[0,45,2]);
  assert.deepEqual(mountingBoreChecks(plan).map(row=>row.checks.map(check=>check.expected.z_span_mm??check.expected.min_mm[2])),
    [[[0,15],[15,20],15],[[0,20]],[[5,20],[0,5],5]]);
  const before=mountingBoreMaterial(plan,false),after=mountingBoreMaterial(plan,true);
  assert.equal(before.length,21);
  assert.equal(before.filter(row=>row.enclosure==='outside').length,6);
  assert.equal(after.filter(row=>row.enclosure==='outside').length,19);
});
test('rejects overlapping seats and missing or unauthorized depths',()=>{
  assert.equal(mountingBorePassport([feature('first',0,0,'high'),feature('second',15,0,'low')],false),null);
  const assumed=feature('first',0,0,'high');
  assumed.parameters.seat_depth={value:5,unit:'mm',status:'assumed',note:'Use matching group depth.'};
  assert.equal(mountingBorePassport([assumed],false),null);
  assert.ok(mountingBorePassport([assumed],true));
  delete assumed.parameters.seat_depth;
  assert.equal(mountingBorePassport([assumed],true),null);
});
