import assert from 'node:assert/strict';
import {test} from 'node:test';
import {findBuildRoutes} from '../mcp/build-routes.mjs';

const external={query:'Наружная кольцевая проточка',axis:'X',params:{
  stock_diameter_mm:100,groove_diameter_mm:82,axial_start_mm:-3,axial_end_mm:5,transverse_center_mm:[4,-8]
}};
async function stage(input, operation_ids){
  const result=await findBuildRoutes({stages:[input],operation_ids});
  return result.stages[0];
}

test('outer annular groove derives coaxial tools and retains both groove shoulders', async ()=>{
  const result=await stage(external);
  assert.equal(result.decision,'review_route');
  const [route]=result.candidates;
  assert.deepEqual(route.steps,['create_cylinder','create_cylinder','boolean','boolean']);
  assert.deepEqual(route.suggested_tool_args,{
    outer:{axis:'X',center_mm:[1,4,-8],height_mm:8,diameter_mm:100.02},
    core:{axis:'X',center_mm:[1,4,-8],height_mm:8.02,diameter_mm:82}
  });
  assert.equal(route.direct_run_allowed,false);
});

test('internal recess preserves its axial ends and requests an explicit orientation', async ()=>{
  const input={query:'Внутренняя проточка',axis:'Y',params:{groove_diameter_mm:82,
    axial_start_mm:0, axial_end_mm:6,transverse_center_mm:[2,-3]}};
  const result=await stage(input);
  assert.deepEqual(result.candidates[0].suggested_tool_args.cutter,
    {axis:'Y',center_mm:[2,3,-3],height_mm:6,diameter_mm:82});
  delete input.axis;
  assert.deepEqual((await stage(input)).candidates[0].missing_inputs,['axis']);
});

test('unknown groove type, inverted ranges and unavailable Boolean are handled before CAD', async ()=>{
  const vague=await stage('Кольцевая проточка Ø82');
  assert.equal(vague.reason,'groove_type_required');
  assert.deepEqual(vague.missing_inputs,['feature']);
  assert.equal((await stage({...external,params:{...external.params,axial_end_mm:-3}})).decision,'clarify');
  assert.equal((await stage({...external,params:{...external.params,groove_diameter_mm:100}})).decision,'clarify');
  assert.equal((await stage(external,['create_cylinder'])).candidates.length,0);
});
