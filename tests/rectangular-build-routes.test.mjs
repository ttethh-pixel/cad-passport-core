import test from 'node:test';
import assert from 'node:assert/strict';
import {findBuildRoutes} from '../mcp/build-routes.mjs';
import {validateOperation} from '../mcp/catalog.mjs';

const bounds={min_mm:[-40,-30,0],max_mm:[40,30,12]};
const route=async (feature,params)=> (await findBuildRoutes({stages:[{query:feature,feature,axis:'Z',params}]})).stages[0];

test('stock route returns exact native dimensions and independently derived world bounds',async()=>{
  const row=await route('rectangular_stock',{x_mm:80,y_mm:60,z_mm:12,center_mm:[0,0,6]});
  assert.equal(row.decision,'review_route');
  const candidate=row.candidates[0];
  validateOperation('create_block',candidate.suggested_tool_args);
  assert.deepEqual(candidate.expected_feature_checks[0].expected,bounds);
  assert.equal(candidate.direct_run_allowed,false);
});

test('rectangular pocket tool overshoots only the top and preserves the specified floor',async()=>{
  const row=await route('rectangular_pocket',{x_mm:20,y_mm:15,center_xy_mm:[-2,-1.5],depth_mm:5,target_bounds_mm:bounds});
  const candidate=row.candidates[0],args=candidate.suggested_tool_args;
  validateOperation('create_block',args);
  assert.equal(args.center_mm[2]-args.z_mm/2,7);
  assert.ok(args.center_mm[2]+args.z_mm/2>12);
  assert.deepEqual(candidate.expected_feature_checks[0].expected,
    {surface_type:'PlaneSurface',min_mm:[-12,-9,7],max_mm:[8,6,7],void_axis:2,void_side:1});
});

test('a through window spans both ends and a blind pocket that would cut through stays unplanned',async()=>{
  const params={x_mm:10,y_mm:7,center_xy_mm:[2,-1],target_bounds_mm:bounds};
  const window=(await route('rectangular_window',params)).candidates[0].suggested_tool_args;
  assert.ok(window.center_mm[2]+window.z_mm/2>12&&window.center_mm[2]-window.z_mm/2<0);
  const pocket=await route('rectangular_pocket',{...params,depth_mm:12});
  assert.equal(pocket.decision,'needs_inputs');
  assert.equal(pocket.candidates[0].suggested_tool_args,undefined);
});
