import test from 'node:test';
import assert from 'node:assert/strict';
import {radialBorePassport,radialBoreSteps,checkRadialBoreFaces} from '../mcp/radial-bore-passport.mjs';

const observed=value=>({value,status:'confirmed',source_box:[1,2,3,4]});
const measured=value=>({...observed(value),unit:'mm'});
const feature={id:'cross_holes',required:['shape','axes','count','diameter','axial_position'],parameters:{
  shape:observed('opposed_radial_bores'),axes:observed('XY'),count:observed(4),diameter:measured(5),axial_position:measured(22),
}};
const stations=[[0,47,42],[15,47,42],[32,47,42],[34,54,42],[34,54,40],[44,54,40]];
const route=radialBorePassport([feature],stations,false);

test('uses a confirmed opposed pair along each axis on the straight hollow land',()=>{
  assert.deepEqual(route,{feature_id:'cross_holes',axes:['X','Y'],diameter_mm:5,axial_position_mm:22,
    outer_radius_mm:23.5,inner_radius_mm:21,witness_offset_mm:2.75});
  const original={kind:'operation',id:4};
  const steps=radialBoreSteps(route,original);
  assert.deepEqual(steps.map(step=>step.id),['create_cylinder','create_cylinder','boolean']);
  assert.deepEqual(steps[0].args,{axis:'X',diameter_mm:5,height_mm:49,center_mm:[0,0,22]});
  assert.strictEqual(steps[2].args.target_ref,original);
  assert.deepEqual(steps[2].args.tool_refs,[{$step:'radial_cutter_x'},{$step:'radial_cutter_y'}]);
});

test('rejects a bore that touches a shoulder, has an unproven axis, or falls in solid stock',()=>{
  const replace=(key,value)=>[{...feature,parameters:{...feature.parameters,[key]:value}}];
  assert.equal(radialBorePassport(replace('axial_position',measured(30)),stations,false),null);
  assert.equal(radialBorePassport(replace('axes',{value:'XY',status:'confirmed'}),stations,false),null);
  assert.equal(radialBorePassport(replace('axes',{value:'XY',status:'assumed',note:'orientation'}),stations,false),null);
  assert.ok(radialBorePassport(replace('axes',{value:'XY',status:'assumed',note:'orientation'}),stations,true));
  assert.equal(radialBorePassport(replace('count',observed(2)),stations,true),null);
  assert.equal(radialBorePassport([feature],stations.map(([z,d])=>[z,d,0]),false),null);
});

test('each opposed curved wall needs its own diameter, placement, bounded ends and openings',()=>{
  const wall=(axis,side,id)=>({
    ref:{id,face_index:id},surface_type:'CylinderSurface',bore_axial_axis:axis,cylinder_axis:axis==='X'?[-1,0,0]:[0,1,0],
    cylinder_axis_origin_mm:[0,0,22],cylinder_diameter_mm:5,
    bore_axial_span_mm:side===1?[20.70837,23.5]:[-23.5,-20.70837],
    bore_axis_void_below:true,bore_axis_void_above:true,
  });
  const faces=[wall('X',-1,1),wall('X',1,2),wall('Y',-1,3),wall('Y',1,4)];
  assert.ok(checkRadialBoreFaces(route,faces).every(row=>row.matched));
  assert.deepEqual(checkRadialBoreFaces(route,faces.slice(1)).map(row=>row.matched),[false,true,true,true]);
  for(const incorrect of [{bore_axis_void_below:false},{bore_axial_span_mm:[-23.5,-19]},
    {cylinder_diameter_mm:4},{cylinder_axis_origin_mm:[0,0,23]}]){
    assert.equal(checkRadialBoreFaces(route,[{...faces[0],...incorrect},...faces.slice(1)])[0].matched,false);
  }
  assert.equal(checkRadialBoreFaces(route,[...faces,faces[0]])[0].matched,false);
});
