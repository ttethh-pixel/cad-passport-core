import assert from 'node:assert/strict';
import test from 'node:test';
import {checkBuildPlan} from '../mcp/build-plan.mjs';
import {namedPassportStock} from '../mcp/named-passport-stock.mjs';

const steps=[
  {key:'base',id:'create_block',args:{x_mm:84,y_mm:54,z_mm:11,center_mm:[0,0,0]}},
  {key:'tool',id:'create_cylinder',args:{axis:'Z',center_mm:[-25,-13,0],diameter_mm:13,height_mm:13}},
  {key:'cut',id:'boolean',args:{target_ref:{$step:'base'},tool_ref:{$step:'tool'},type:'Subtract'}},
];

test('a verified through-cut plan keeps its checks and gains a linked named stock',async()=>{
  const lowered=namedPassportStock(steps);
  assert.equal(lowered[0].id,'create_parametric_block');
  assert.deepEqual(lowered[1].args.stock_ref,{$step:'base'});
  assert.equal(lowered[1].args.stock_opening,'through');
  assert.deepEqual(lowered[2],steps[2]);
  assert.equal(steps[0].id,'create_block');
  const checks=[{after:'cut',scope:'model',expected:{body_count:1,size_mm:[84,54,11]}}];
  const result=await checkBuildPlan({steps:lowered,checks,document_id:'test',expected_revision:0},{
    readContext:async()=>({status:'succeeded',document:{document_id:'test',revision:0},operations:[],profiles:[]})
  });
  assert.equal(result.first_call.id,'create_parametric_block');
  assert.deepEqual(result.checks,checks);
});

test('named stock never rewrites a blind or side cut and rejects an unrelated boolean',()=>{
  for(const change of [
    copy=>{copy[1].args.height_mm=4;},
    copy=>{copy[1].args.axis='X';},
    copy=>{copy[2].args.target_ref={$step:'elsewhere'};},
    copy=>{copy[2].args.type='Unite';}
  ]){
    const input=structuredClone(steps);
    change(input);
    assert.throws(()=>namedPassportStock(input),/NAMED_STOCK_REQUIRES/);
  }
});
