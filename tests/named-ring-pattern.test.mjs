import test from 'node:test';
import assert from 'node:assert/strict';
import {namedRingPattern,namedRingPatternChecks} from '../mcp/named-ring-pattern.mjs';
import {compileBuildPlan} from '../mcp/workflows.mjs';

const ref=$step=>({$step});
const cylinder=(key,center_mm,diameter_mm,height_mm)=>({key,id:'create_cylinder',args:{axis:'Z',center_mm,diameter_mm,height_mm}});
const minus=(key,target,tool)=>({key,id:'boolean',args:{target_ref:ref(target),tool_ref:ref(tool),type:'Subtract'}});
const construction=[{feature_id:'stock',type:'ring'},{feature_id:'pattern',type:'pattern',axis:'Z',through:true}];
const steps=[
 cylinder('outer',[0,0,0],72,10),cylinder('inner',[0,0,0],22,12),minus('ring','outer','inner')
];
const positions=[[25,0,0],[0,25,0],[-25,0,0],[0,-25,0]];
for(const [i,p] of positions.entries()){
 steps.push(cylinder('tool'+i,p,8,12),minus('result'+i,i?'result'+(i-1):'ring','tool'+i));
}

test('an approved numeric ring becomes one named revolution and one native array',()=>{
 const result=namedRingPattern(steps,construction);
 assert.deepEqual(result.map(s=>s.id),['create_polygon_profile','revolve_profile','create_cylinder','circular_array','boolean']);
 assert.deepEqual(result[0].args.points_mm,[[36,-5],[36,5],[11,5],[11,-5]]);
 assert.equal(result[2].args.flange_ref.$step,result[1].key);
 assert.deepEqual(result[2].args.flange_span_mm,[-5,5]);
 assert.equal(result[3].args.count,4);
 assert.equal(result.at(-1).key,steps.at(-1).key);
 assert.throws(()=>compileBuildPlan({steps:result}),/Operation unavailable for build plan: revolve_profile/);
 assert.equal(compileBuildPlan({steps:result},{reviewedRevolution:true}).steps.length,5);
 const checks=namedRingPatternChecks(steps,construction);
 assert.deepEqual(checks.map(c=>c.checks.length),[3,4]);
 assert.deepEqual(checks[1].checks[0].expected.center_xy_mm,[25,0]);
 assert.deepEqual(checks[0].checks[2].expected.z_span_mm,[-5,5]);
});

test('a tilted, rotated or unrelated cut cannot be lowered to the native array',()=>{
 for(const change of [
  copy=>{copy[3].args.axis='X';},
  copy=>{copy[3].args.center_mm=[0,25,0];},
  copy=>{copy[5].args.height_mm=4;},
  copy=>{copy[6].args.target_ref=ref('ring');}
 ]){
  const copy=structuredClone(steps);
  change(copy);
  assert.throws(()=>namedRingPattern(copy,construction),/NAMED_RING_REQUIRES/);
 }
});
