import assert from 'node:assert/strict';
import {test} from 'node:test';
import {checkBuildPlan} from '../mcp/build-plan.mjs';
import {translateC2cadCase} from '../scripts/translate-qwen-c2cad.mjs';

const testCase=shapes=>({case_id:'assembly',expected_shape_count:shapes.length,golden_shapes_json:JSON.stringify(shapes)});
const box={id:0,type:'box',center:[3,4,5],size:[2,4,6]};
const bolt={id:10,type:'cylinder',center:[0,-8,4],radius:3,height:12,axis:[-1,0,0]};
const pipe={id:'ring',type:'pipe',center:[-5,0,0],outer_radius:50,inner_radius:25,height:8,axis:[1,0,0]};

test('C2CAD golden primitives produce a checked native plan without losing source bodies or creating bolt holes',async()=>{
  const source=testCase([box,bolt,pipe]);
  const actual=translateC2cadCase(source);
  assert.equal(actual.status,'ready');
  assert.deepEqual(actual.steps.map(({id})=>id),[
    'create_block','create_cylinder','create_cylinder','create_cylinder','boolean',
  ]);
  assert.deepEqual(actual.steps[1].args,{name:'shape_2',center_mm:[0,-8,4],axis:'X',diameter_mm:6,height_mm:12});
  assert.deepEqual(actual.steps[4].args,{name:'shape_3',type:'Subtract',
    target_ref:{$step:'shape_3_blank'},tool_ref:{$step:'shape_3_cutter'}});
  assert.deepEqual(actual.expected_geometry.map(row=>[row.source_id,row.source_index,row.result_step]),
    [[0,0,'shape_1'],[10,1,'shape_2'],['ring',2,'shape_3']]);
  assert.deepEqual(actual.expected_geometry[0].min_mm,[2,2,2]);
  assert.deepEqual(actual.expected_geometry[0].max_mm,[4,6,8]);
  const ring=actual.expected_geometry[2];
  assert.deepEqual(ring.min_mm,[-9,-50,-50]);
  assert.deepEqual(ring.max_mm,[-1,50,50]);
  assert.equal(ring.volume_mm3,Math.PI*15000);
  assert.deepEqual(ring.samples,[
    {point_mm:[-5,0,0],enclosure:'outside'},{point_mm:[-5,37.5,0],enclosure:'inside'},
  ]);
  const plan=await checkBuildPlan({document_id:'doc',expected_revision:0,steps:actual.steps,checks:actual.checks},{
    readContext:async()=>({status:'succeeded',document:{document_id:'doc',revision:0},operations:[]}),
  });
  assert.equal(plan.status,'succeeded');
  assert.equal(plan.first_call.id,'create_block');
});

test('missing axes, tilted primitives and additional geometry fields prevent a partial executable plan',()=>{
  const {axis,...withoutAxis}=bolt;
  const actual=translateC2cadCase(testCase([box,withoutAxis,{...pipe,axis:[.6,.8,0]},
    {type:'beam',start:[0,0,0],end:[1,0,0],width:1,height:1},{...box,rotation:[0,30,0]}]));
  assert.equal(actual.status,'unsupported');
  assert.deepEqual(actual.unsupported.map(row=>[row.source_index,row.code]),[
    [1,'missing_axis'],[2,'unsupported_axis'],[3,'unsupported_primitive'],[4,'unsupported_fields'],
  ]);
  assert.deepEqual(actual.steps,[]);
  assert.deepEqual(actual.expected_geometry,[]);
});

test('malformed or oversized cases cannot be emitted as complete runnable plans',()=>{
  assert.equal(translateC2cadCase({...testCase([box]),expected_shape_count:2}).status,'invalid');
  const invalid=translateC2cadCase(testCase([{...pipe,inner_radius:51}]));
  assert.equal(invalid.status,'invalid');
  assert.equal(invalid.unsupported[0].code,'invalid_geometry');
  const oversized=translateC2cadCase(testCase(Array(21).fill(box)));
  assert.equal(oversized.status,'unsupported');
  assert.equal(oversized.unsupported[0].code,'native_plan_rejected');
  assert.equal(oversized.unsupported[0].step_count,21);
  assert.deepEqual(oversized.steps,[]);
});
