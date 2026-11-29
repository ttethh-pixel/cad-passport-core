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

test('round-ended prism selects exact circular geometry and calculates expected volume',async ()=>{
  const input={query:'Призма с круглыми концами',params:{
    centers_mm:[[2,-5],[22,10]],radii_mm:[5,5],axial_start_mm:-3,axial_end_mm:5}};
  const {candidates:[route]}=await stage(input);
  assert.equal(route.id,'round_ended_prism');
  assert.equal(route.suggested_tool_args.profile.plane,'Top');
  assert.deepEqual(route.suggested_tool_args.extrusion,{depth_mm:8,start_mm:-3});
  assert.ok(Math.abs(route.expected_geometry.volume_mm3-8*(25*Math.PI+250))<1e-9);
  assert.equal((await stage({...input,params:{...input.params,radii_mm:[40,2]}})).decision,'needs_inputs');
});

test('taper derives end diameter from axial angle and validates the redundant diameter',async ()=>{
  const p={axial_start_mm:2,axial_end_mm:12,transverse_center_mm:[4,-6],diameter_start_mm:24,
    angle_deg:15,radial_direction:'expand'};
  const taper={query:'Конический переход',axis:'Z',params:p};
  const {candidates:[increasing]}=await stage(taper);
  assert.equal(increasing.id,'expanding_axial_taper');
  assert.deepEqual(increasing.suggested_tool_args.cone.base_mm,[0,0,0]);
  assert.deepEqual(increasing.suggested_tool_args.placement,{translation_mm:[4,-6,12],rotation_deg:[180,0,0]});
  const end=24+20*Math.tan(Math.PI/12);
  assert.ok(Math.abs(increasing.suggested_tool_args.cone.diameter2_mm-end)<1e-9);
  const {candidates:[decreasing]}=await stage({...taper,params:{...p,radial_direction:'contract',diameter_start_mm:end}});
  assert.equal(decreasing.id,'contracting_axial_taper');
  assert.deepEqual(decreasing.suggested_tool_args.cone.base_mm,[4,-6,2]);
  assert.equal(decreasing.suggested_tool_args.placement,undefined);
  assert.equal((await stage({...taper,params:{...p,diameter_end_mm:25}})).decision,'clarify');
});

test('through-hole arrays derive distinct axes, use one Boolean and need measured stock',async ()=>{
  const params={diameter_mm:6,pitch_circle_diameter_mm:60,count:6,start_angle_deg:0,transverse_center_mm:[0,0]};
  const circle={query:'Круговой массив сквозных отверстий',axis:'Z',params};
  const bounds={min_mm:[-40,-40,-6],max_mm:[40,40,6]};
  assert.deepEqual((await stage(circle)).candidates[0].required_measurements,['target_bounds_mm']);
  assert.equal((await stage(circle)).decision,'needs_inputs');
  const {candidates:[route]}=await stage({...circle,params:{...params,target_bounds_mm:bounds}});
  assert.equal(route.steps.length,7);
  assert.equal(route.steps.at(-1),'boolean');
  const {cutters}=route.suggested_tool_args;
  assert.equal(cutters.length,6);
  assert.deepEqual(cutters[0].center_mm,[30,0,0]);
  assert.ok(Math.abs(cutters[3].center_mm[0]+30)<1e-9);
  assert.ok(Math.abs(cutters[3].center_mm[1])<1e-9);
  assert.ok(cutters.every(c=>c.height_mm>12));
  const invalid=await stage({...circle,params:{...params,count:17,target_bounds_mm:bounds}});
  assert.equal(invalid.decision,'needs_inputs');
  assert.equal(invalid.candidates[0].suggested_tool_args,undefined);
  const misplaced=await stage({...circle,params:{...params,transverse_center_mm:[15,0],target_bounds_mm:bounds}});
  assert.equal(misplaced.decision,'needs_inputs');
  assert.equal(misplaced.candidates[0].suggested_tool_args,undefined);
  const grid=await stage({query:'Прямоугольный массив сквозных отверстий',axis:'X',params:{
    target_bounds_mm:bounds,transverse_center_mm:[-2,0],diameter_mm:3,
    rows:2,columns:2,row_pitch_mm:6,column_pitch_mm:8}});
  assert.deepEqual(grid.candidates[0].suggested_tool_args.cutters.map(c=>c.center_mm),
    [[0,-6,-3],[0,2,-3],[0,-6,3],[0,2,3]]);
});

test('short axial bands extend their own end diameters and one row has no row pitch',async ()=>{
  const params={axial_start_mm:2,axial_end_mm:12,transverse_center_mm:[4,-6],diameter_start_mm:30,
    diameter_end_mm:24,start_band_mm:1.5,end_band_mm:5};
  const {candidates:[route]}=await stage({query:'Конический переход с поясками',axis:'Z',params});
  assert.equal(route.id,'axial_taper_bands_contract');
  assert.deepEqual(route.suggested_tool_args.bands,[
    {diameter_mm:30,height_mm:1.5,center_mm:[4,-6,1.25],axis:'Z'},
    {diameter_mm:24,height_mm:5,center_mm:[4,-6,14.5],axis:'Z'}
  ]);
  const {candidates:[grid]}=await stage({query:'Прямоугольный массив сквозных отверстий',axis:'Z',params:{
    rows:1,columns:3,column_pitch_mm:10,diameter_mm:3,transverse_center_mm:[2,1],
    target_bounds_mm:{min_mm:[-25,-20,-4],max_mm:[25,20,4]}
  }});
  assert.deepEqual(grid.missing_inputs,[]);
  assert.deepEqual(grid.suggested_tool_args.cutters.map(tool=>tool.center_mm),[[-8,1,0],[2,1,0],[12,1,0]]);
});

test('native metric group is discoverable only in qualified research sessions',async ()=>{
  const input={stages:[{query:'Группа условных резьб',axis:'Z',params:{count:6,diameter_mm:10,pitch_mm:1.5,bore_diameter_mm:8.5}}]};
  assert.equal((await findBuildRoutes(input)).stages[0].reason,'research_mode_required');
  const {stages:[{candidates:[route]}]}=await findBuildRoutes(input,undefined,{researchMode:true});
  assert.equal(route.steps.length,6);
  assert.equal(route.suggested_tool_args.pitch_mm,1.5);
  assert.equal(route.preflight_supported,false);
  assert.equal((await findBuildRoutes({stages:[{...input.stages[0],
    params:{...input.stages[0].params,diameter_mm:12}}]},undefined,{researchMode:true})).stages[0].decision,'needs_inputs');
  assert.equal(route.direct_run_allowed,false);
});
