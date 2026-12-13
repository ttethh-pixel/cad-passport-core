import test from 'node:test';
import assert from 'node:assert/strict';
import {screenVariants} from '../mcp/vision/correction193.mjs';
import {guardVariant} from '../mcp/vision/guard193.mjs';

function check({drop=false,resize=false,locks=[],flags}={}){
 const hole=['hole',4,0,0],src={ops:[['block',50,30,8],hole],size_mm:[50,30,8]};
 const size_mm=[50,30,resize?10:8];
 const candidate={origin:'outline_with_operations',ops:[['block',...size_mm],...(drop?[]:[hole])],
  size_mm,preview:{status:'review',warnings:[],score:.92}};
 const result={summary:{},candidates:[{origin:'draft',ops:src.ops,preview:{status:'review',score:.5}},candidate]};
 assert.equal(screenVariants(result,src,locks,flags),null);
 return candidate.guard;
}
test('review unverified dimensions and missing features independently, never auto-repair',()=>{
 for(const [key,flag,why] of [['resize','dimensions','CRITICAL_SIZE_CHANGE'],['drop','soft','REQUIRED_OPERATION_CHANGED']]){
  const g=check({[key]:true});
  assert.equal(g.review_only,true);
  assert.equal(g.blocked,false);
  assert.deepEqual(g.review_reasons,[why]);
  assert.equal(check({[key]:true,flags:{[flag]:false}}).blocked,true);
 }
 assert.ok(check({resize:true,drop:true,flags:{dimensions:false}}).blocked);
 assert.ok(check({resize:true,locks:[{op:0,ref:'thickness'}]}).blocked);
 assert.ok(check({drop:true,locks:[{op:1,ref:'diameter'}]}).blocked);
});
test('a contained pocket has no effect, a deeper cut or a material addition invalidates that proof',()=>{
 const rect=r=>[[-r,-r],[r,-r],[r,r],[-r,r]];
 const base=['block',50,30,8],pocket=['pocket',4,rect(8),'max'];
 const make=(...ops)=>({ops:[base,pocket,...ops],size_mm:[50,30,8]});
 const cut=['pocket',2,rect(4),'max'];
 const check=(...ops)=>guardVariant(make(),make(...ops),[],true);
 assert.equal(check(cut).material.no_effect[0].reason,'INSIDE_PREVIOUS_POCKET');
 assert.ok(check(cut).reasons.includes('INEFFECTIVE_CUT'));
 assert.equal(check(['pocket',5,rect(4),'max']).material.no_effect.length,0);
 assert.equal(check(['boss',2,rect(12),'max'],cut).material.no_effect.length,0);
 assert.equal(guardVariant(make(),make(cut),[],false).material,undefined);
});
