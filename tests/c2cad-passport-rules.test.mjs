import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {inspectC2cadPassport} from '../mcp/c2cad-passport-rules.mjs';
import {auditPassport} from '../mcp/drawing-passport.mjs';
import {verifyModelFeatures} from '../mcp/model-verification.mjs';
import {matchPassportRecipe} from '../mcp/passport-recipe.mjs';

const fixture=JSON.parse(await readFile(new URL('./fixtures/c2cad-flange-acceptance.json',import.meta.url),'utf8'));
const measured=(value,unit)=>({status:'confirmed',value,...(unit&&{unit}),source_box:[0,0,15,10]});
const mm=value=>measured(value,'mm');
const make=(id,shape,parameters={})=>({id,label:id,parameters:{shape:measured(shape),...parameters}});
const array=(extra={})=>make('Flange','circular_hole_array',{
  axis:measured('X'),mode:measured('through'),distribution:measured('uniform_full_circle'),
  count:measured(8),pitch_circle_diameter_mm:mm(80),center_u_mm:mm(0),center_v_mm:mm(0),
  start_angle_deg:measured(0,'deg'),hole_diameter_mm:mm(7),...extra,
});

function savedPassport(features){
  const bound=features.map(feature=>({...feature,view_ids:['top'],required:Object.keys(feature.parameters)}));
  const passport={
    views:[{id:'top',kind:'view',reviewed:true,box:[0,0,120,120]}],
    source_requirements:bound.map(feature=>{
      feature.parameters.shape={...feature.parameters.shape,requirement_ids:[feature.id]};
      return {id:feature.id,feature_id:feature.id,description:feature.label};
    }),
    steps:bound.map(feature=>({id:feature.id,feature_ids:[feature.id],operation:'Construct',check:'Measure'})),
    gaps:[],
  };
  const body={candidate_ids:[],features:bound,passport};
  const audit=auditPassport({width:120,height:120,points:[]},body,{candidates:[]});
  return {drawing_id:'test-drawing',revision:2,body,audit};
}

test('calculate independently tabulated C2CAD centers without mutating the passport',()=>{
  for(const row of fixture.cases.filter(item=>item.axes_yz_mm)){
    const feature=array({count:measured(row.count,'шт.'),hole_diameter_mm:mm(row.diameter_mm)});
    const before=structuredClone(feature);
    const [result]=inspectC2cadPassport([feature]).features;
    assert.deepEqual(feature,before);
    assert.equal(result.status,'checked');
    assert.equal(result.derived.angular_step_deg,360/row.count);
    assert.deepEqual(result.derived.coordinate_axes,['Y','Z']);
    assert.equal(result.derived.centers_uv_mm.length,row.count);
    result.derived.centers_uv_mm.forEach(([y,z],index)=>{
      const [expectedY,expectedZ]=row.axes_yz_mm[index];
      assert.ok(Math.hypot(y-expectedY,z-expectedZ)<.001);
    });
    assert.deepEqual(result.route.params,{diameter_mm:row.diameter_mm,pitch_circle_diameter_mm:80,
      count:row.count,start_angle_deg:0,transverse_center_mm:[0,0],sweep_deg:360});
  }
});

test('keep diameter and orientation in one question and never replace a hole with its bolt',()=>{
  const feature=array({hole_diameter_mm:{status:'ambiguous'},bolt_diameter_mm:mm(6),
    start_angle_deg:{status:'assumed',value:0,unit:'deg',note:'Unconfirmed default'}});
  const [result]=inspectC2cadPassport([feature]).features;
  assert.equal(result.status,'needs_inputs');
  assert.deepEqual(result.missing_inputs,['start_angle_deg','hole_diameter_mm']);
  assert.equal(result.questions.length,1);
  assert.match(result.questions[0].question,/диаметр отверстия отдельно от диаметра болта/);
  assert.equal(result.derived.angular_step_deg,45);
  assert.equal(result.derived.centers_uv_mm,undefined);
  assert.equal(result.route,undefined);
});

test('an OCR conflict on a datum prevents its use; independent values remain available',()=>{
  const [result]=inspectC2cadPassport([array()],{
    blockedFacts:[{feature_id:'Flange',parameter:'pitch_circle_diameter_mm'}],
  }).features;
  assert.deepEqual(result.missing_inputs,['pitch_circle_diameter_mm']);
  assert.equal(result.derived.angular_step_deg,45);
  assert.equal(result.derived.centers_uv_mm,undefined);
  assert.equal(result.route,undefined);
});

test('flag contradictions in geometry, stated angle spacing and identical bolt/diameter evidence',()=>{
  const claimed=diameter=>({...mm(diameter),candidate_ids:['bolt-dimension']});
  const result=inspectC2cadPassport([array({
    hole_diameter_mm:claimed(45),bolt_diameter_mm:claimed(45),angular_step_deg:measured(46,'deg'),
  })]).features[0];
  assert.equal(result.status,'contradictory');
  assert.deepEqual(result.issues.map(issue=>issue.code),[
    'C2CAD_ARRAY_DIAMETER_SOURCE_CONFLICT','C2CAD_ARRAY_STEP_CONFLICT','C2CAD_ARRAY_HOLES_INTERSECT',
  ]);
  assert.equal(result.derived.centers_uv_mm,undefined);
  assert.equal(result.route,undefined);
});

test('do not classify unknown features and preserve true arc and large arrays',()=>{
  assert.deepEqual(inspectC2cadPassport([make('unknown','unfamiliar_feature')]),{features:[]});
  const [arc,large]=inspectC2cadPassport([array({distribution:measured('uniform_arc')}),
    array({count:measured(24)})]).features;
  assert.equal(arc.status,'unsupported');
  assert.deepEqual(arc.questions,[]);
  assert.equal(large.status,'checked');
  assert.equal(large.derived.angular_step_deg,15);
  assert.equal(large.route,undefined);
});

test('apply independent checks to a mixed passport with stepped bore and groove',()=>{
  const stepped=make('bore','stepped_bore',{
    axis:measured('Z'),mode:measured('blind'),alignment:measured('coaxial'),entry_end:measured('max'),
    hole_diameter_mm:mm(8),recess_diameter_mm:mm(12),recess_depth_mm:mm(2),blind_depth_mm:mm(10),
  });
  const groove=make('groove','axial_groove',{
    axis:measured('Y'),location:measured('internal'),axial_start_mm:mm(-6),groove_width_mm:mm(5),
    stock_diameter_mm:mm(10),groove_diameter_mm:mm(12),
  });
  const [flange,bore,channel]=inspectC2cadPassport([array(),stepped,groove]).features;
  assert.equal(flange.status,'checked');
  assert.deepEqual(bore.derived,{shoulder_radial_width_mm:2});
  assert.deepEqual(channel.derived,{axial_end_mm:-1,radial_depth_mm:1});
  assert.equal(bore.route,undefined);
  assert.equal(channel.route,undefined);
  stepped.parameters.blind_depth_mm=mm(1);
  groove.parameters.axial_end_mm=mm(1);
  const [wrongDepth,wrongWidth]=inspectC2cadPassport([stepped,groove]).features;
  assert.equal(wrongDepth.issues[0].code,'C2CAD_RECESS_DEPTH_CONFLICT');
  assert.equal(wrongWidth.issues[0].code,'C2CAD_GROOVE_WIDTH_CONFLICT');
});

test('passport audit keeps unknown features and blocks a single unanswered hole diameter',()=>{
  const feature=array();
  delete feature.parameters.hole_diameter_mm;
  feature.parameters.bolt_diameter_mm=mm(6);
  const unknown=make('special','unfamiliar_profile',{height:mm(12)});
  const {audit,body}=savedPassport([feature,unknown]);
  assert.equal(audit.complete_for_listed_features,false);
  assert.deepEqual(audit.missing,[{feature_id:'Flange',parameter:'hole_diameter_mm'}]);
  assert.equal(audit.c2cad_rules.length,1);
  assert.equal(audit.c2cad_rules[0].derived.angular_step_deg,45);
  assert.equal(audit.c2cad_rules[0].questions.length,1);
  assert.deepEqual(body.features[1].parameters.height,mm(12));
});

test('a confirmed plate array selects native bores and rejects a different claimed bore axis position',async()=>{
  const base=make('base','rectangle',{coordinate_basis:measured('world_xyz'),
    length:mm(100),width:mm(100),thickness:mm(8),x_min:mm(-50),y_min:mm(-50),z_min:mm(0)});
  const record=savedPassport([base,array({axis:measured('Z')})]);
  const {stepwise}=await matchPassportRecipe(record);
  assert.equal(stepwise.kind,'rectangular_plate_through_bores');
  assert.equal(stepwise.bores.length,8);
  assert.deepEqual(stepwise.bores[0],{feature_id:'Flange',x:40,y:0,d:7});
  const checks=stepwise.bores.map(({x,y,d})=>({kind:'bore_z',expected:{
    center_xy_mm:[x,y],diameter_mm:d,z_span_mm:[0,8],void_below:true,void_above:true,
  }}));
  checks[0].expected.center_xy_mm[0]+=1;
  await assert.rejects(verifyModelFeatures({drawing_id:record.drawing_id,passport_revision:2,
    document_id:'doc',expected_revision:1,features:[{feature_id:'Flange',checks}]},
  {readPassport:async()=>record}),/MODEL_CHECK_EXPECTATION_CONFLICTS_WITH_PASSPORT: Flange/);
});
