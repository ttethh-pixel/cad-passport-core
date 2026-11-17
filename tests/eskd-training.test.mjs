import test from 'node:test';
import assert from 'node:assert/strict';
import {call,tools} from '../mcp/engineer-server.mjs';
import {describeOperation,validateOperation,validateValue} from '../mcp/catalog.mjs';

test('drawing layout preflight detects sheet, title zone and view conflicts without CAD',async()=>{
  const base={sheet:[0,0,420,297],views:[{id:'section',bounds_mm:[50,100,150,220]},{id:'end',bounds_mm:[250,100,350,220]}],reserved:[{id:'title',bounds_mm:[235,5,415,60]}],clearance_mm:5};
  assert.deepEqual((await call('tflex_check_drawing_layout',base)).issues,[]);
  const bad={...base,views:[{id:'section',bounds_mm:[1,40,260,220]},{id:'end',bounds_mm:[250,40,400,220]}]};
  const codes=(await call('tflex_check_drawing_layout',bad)).issues.map(x=>x.code);
  assert.ok(codes.includes('OUTSIDE_USABLE_SHEET'));
  assert.ok(codes.includes('RESERVED_ZONE_CONFLICT'));
  assert.ok(codes.includes('VIEW_CONFLICT'));
  await assert.rejects(call('tflex_check_drawing_layout',{...base,views:[{id:'bad',bounds_mm:[0,0,0,1]}]}),/positive area/);
});

test('layout search respects a required frame and offers larger formats only as alternatives',async()=>{
  const input={views:[{id:'front',size_mm:[120,150],padding_mm:0},{id:'end',size_mm:[120,150],padding_mm:0}],formats:[{id:'A4',usable_bounds_mm:[0,0,190,277]},{id:'A3',usable_bounds_mm:[0,0,277,400]}],required_format:'A4',clearance_mm:0};
  const compact=await call('tflex_suggest_drawing_layout',{...input,scales:[1,0.5]});
  assert.equal(compact.chosen.format,'A4');assert.equal(compact.chosen.scale,0.5);
  const rejected=await call('tflex_suggest_drawing_layout',{...input,scales:[1]});
  assert.equal(rejected.chosen,null);assert.equal(rejected.outcome,'candidate_not_found');assert.equal(rejected.alternatives[0].format,'A3');
  const withTitle=await call('tflex_suggest_drawing_layout',{views:[{id:'view',size_mm:[100,70]}],formats:[{id:'A4',usable_bounds_mm:[0,0,190,277],reserved:[{id:'title',bounds_mm:[0,0,190,55]}]}],required_format:'A4',clearance_mm:0,scales:[1]});
  assert.ok(withTitle.chosen.views[0].bounds_mm[1]>=55);
  await assert.rejects(call('tflex_suggest_drawing_layout',{...input,required_format:'A2'}),/Required format/);
});

test('layout search respects declared projection anchors and relative view positions',async()=>{
  const input={views:[{id:'front',size_mm:[80,60],anchor_mm:[32,25],padding_mm:3},{id:'end',size_mm:[45,35],anchor_mm:[20,10],padding_mm:4}],formats:[{id:'A4',usable_bounds_mm:[0,0,277,190]}],required_format:'A4',scales:[1],clearance_mm:5,relations:[{view_id:'end',relative_to:'front',position:'right'}]};
  const result=await call('tflex_suggest_drawing_layout',input);
  assert.equal(result.outcome,'candidate_found');
  const front=result.chosen.views.find(v=>v.id==='front'),end=result.chosen.views.find(v=>v.id==='end');
  assert.ok(end.bounds_mm[0]>=front.bounds_mm[2]+5);
  assert.ok(Math.abs(end.anchor_mm[1]-front.anchor_mm[1])<1e-7);
  await assert.rejects(call('tflex_suggest_drawing_layout',{...input,views:[{id:'front',size_mm:[80,60]},{id:'end',size_mm:[45,35]}]}),/anchor_mm/);
  const upper=await call('tflex_suggest_drawing_layout',{...input,scales:[0.5],relations:[{view_id:'end',relative_to:'front',position:'above'}]});
  const upperFront=upper.chosen.views.find(v=>v.id==='front'),upperEnd=upper.chosen.views.find(v=>v.id==='end');
  assert.ok(upperEnd.bounds_mm[1]>=upperFront.bounds_mm[3]+5);
  assert.ok(Math.abs(upperEnd.anchor_mm[0]-upperFront.anchor_mm[0])<1e-7);
  await assert.rejects(call('tflex_suggest_drawing_layout',{...input,views:[input.views[0],{...input.views[1],anchor_mm:[100,10]}]}),/Anchor/);
});

test('workflow numeric schemas enforce inclusive and exclusive upper bounds',()=>{
  assert.equal(validateValue({type:'number',maximum:5},5),5);
  assert.throws(()=>validateValue({type:'number',maximum:5},5.01),/out of range/);
  assert.throws(()=>validateValue({type:'number',exclusiveMaximum:5},5),/out of range/);
  assert.equal(validateValue({type:'number',exclusiveMaximum:-1},-2),-2);
});

test('candidate radial dimension requires an arc selector and is experimental',()=>{
  assert.equal(describeOperation('add_end_radial_dimension').status,'experimental_unverified');
  assert.equal(describeOperation('add_end_radial_dimension').result_kind,'document');
  const arc={center_x_mm:0,center_y_mm:0,radius_mm:8,start_x_mm:8,start_y_mm:0,end_x_mm:0,end_y_mm:8,angle_deg:45,offset_mm:5};
  assert.doesNotThrow(()=>validateOperation('add_end_radial_dimension',{end_radial:arc}));
  assert.throws(()=>validateOperation('add_end_radial_dimension',{end_radial:{...arc,radius_mm:0}}));
  assert.throws(()=>validateOperation('add_end_radial_dimension',{end_radial:{...arc,end_x_mm:undefined}}));
});

test('radial dimension candidate cannot run in a regular MCP session',async()=>{
  const previous=process.env.TFLEX_RESEARCH_MODE;
  delete process.env.TFLEX_RESEARCH_MODE;
  try {
    await assert.rejects(call('tflex_run',{id:'add_end_radial_dimension',operation_id:'876e08bb-dbc2-4f8d-a150-d05d314cbec8',args:{end_radial:{center_x_mm:0,center_y_mm:0,radius_mm:8,start_x_mm:8,start_y_mm:0,end_x_mm:0,end_y_mm:8,angle_deg:45,offset_mm:5}}}),/RESEARCH_MODE_REQUIRED/);
  } finally {if(previous!==undefined)process.env.TFLEX_RESEARCH_MODE=previous;}
});

test('fillet resize for drawing diagnostics is experimental and requires a positive radius',()=>{
  const op=describeOperation('test_resize_fillet');
  assert.equal(op.status,'experimental_unverified');
  const target_ref={document_id:'test',revision:1,kind:'operation',id:1};
  assert.doesNotThrow(()=>validateOperation('test_resize_fillet',{target_ref,radius_mm:0.8}));
  assert.throws(()=>validateOperation('test_resize_fillet',{target_ref,radius_mm:0}));
  assert.throws(()=>validateOperation('test_resize_fillet',{target_ref:{...target_ref,kind:'face'},radius_mm:0.8}),/operation reference required/);
});

test('fillet resize cannot run in a regular MCP session',async()=>{
  const previous=process.env.TFLEX_RESEARCH_MODE;
  delete process.env.TFLEX_RESEARCH_MODE;
  try {
    await assert.rejects(call('tflex_run',{id:'test_resize_fillet',operation_id:'876e08bb-dbc2-4f8d-a150-d05d314cbec8',args:{target_ref:{document_id:'test',revision:1,kind:'operation',id:1},radius_mm:0.8}}),/RESEARCH_MODE_REQUIRED/);
  } finally {if(previous!==undefined)process.env.TFLEX_RESEARCH_MODE=previous;}
});

test('ordinary shaft drawing is experimental and cannot run in a regular session',async()=>{
  assert.equal(describeOperation('create_shaft_drawing').status,'experimental_unverified');
  assert.equal(describeOperation('regenerate_shaft_drawing').result_kind,'document');
  const previous=process.env.TFLEX_RESEARCH_MODE;delete process.env.TFLEX_RESEARCH_MODE;
  try{await assert.rejects(call('tflex_run',{id:'create_shaft_drawing',operation_id:'876e08bb-dbc2-4f8d-a150-d05d314cbec8',args:{}}),/RESEARCH_MODE_REQUIRED/);}
  finally{if(previous!==undefined)process.env.TFLEX_RESEARCH_MODE=previous;}
});

test('experimental angular offsets accept signed numeric values without changing existing calls',()=>{
  const spec=describeOperation('add_section_angular_dimension');
  assert.equal(spec.status,'experimental_unverified');
  const line={mid_x_mm:0,mid_y_mm:0,length_mm:10,end:false};
  const base={first:line,second:{...line,mid_x_mm:10},position:'BetweenHeadAndHead',expected_deg:90};
  assert.doesNotThrow(()=>validateOperation('add_section_angular_dimension',{section_angular:base}));
  assert.doesNotThrow(()=>validateOperation('add_section_angular_dimension',{section_angular:{...base,text_offset:-5,shelf_offset:2}}));
  assert.throws(()=>validateOperation('add_section_angular_dimension',{section_angular:{...base,text_offset:'5'}}));
  assert.throws(()=>validateOperation('add_section_angular_dimension',{section_angular:{...base,expected_deg:360}}),/out of range/);
  assert.throws(()=>validateOperation('add_section_angular_dimension',{section_angular:{...base,expected_deg:0}}),/out of range/);
  assert.doesNotThrow(()=>validateOperation('add_section_angular_dimension',{section_angular:{...base,expected_deg:359.9}}));
});

test('flange fixture preserves the two hole groups, cut direction and reference dimension',async()=>{
  const fixture=await call('tflex_get_eskd_training');
  const byId=new Map(fixture.requirements.map(item=>[item.id,item]));
  assert.equal(byId.size,fixture.requirements.length);
  const ids=new Set(fixture.views.map(view=>view.id));
  for(const item of fixture.requirements){
    assert.ok(ids.has(item.view));
    const [x,y,w,h]=item.box;
    assert.ok(x>=0&&y>=0&&w>0&&h>0&&x+w<=fixture.source.width_px&&y+h<=fixture.source.height_px);
    assert.ok(fixture.profile.standards[item.kind]);
  }
  assert.equal(fixture.views.find(view=>view.id==='section').kind,'aligned_section');
  assert.equal(byId.get('overall-reference').qualifier,'reference');
  assert.match(byId.get('outer-pattern').value,/6.*M10–7H/);
  assert.match(byId.get('inner-pattern').value,/4.*Ø9.*Ø15/);
  const filtered=await call('tflex_get_eskd_training',{topic:'tolerance'});
  assert.ok(filtered.requirements.length&&filtered.requirements.every(item=>item.kind==='tolerance'));
  assert.equal(tools.find(tool=>tool.name==='tflex_check_eskd_flange').inputSchema.properties.reviews.maxItems,byId.size);
});

test('review cannot turn geometry gaps or missing checks into release approval',async()=>{
  const result=await call('tflex_check_eskd_flange',{reviews:[
    {id:'overall-reference',state:'checked',evidence:'41* and associated technical note.'},
    {id:'outer-pattern',state:'checked',evidence:'The source calls for six threaded holes.'},
    {id:'datums',state:'unresolved',evidence:'Needs visual verification.'}
  ]});
  assert.equal(result.disposition,'training_draft');
  assert.ok(!result.issues.some(item=>item.id==='overall-reference'));
  assert.equal(result.issues.find(item=>item.id==='outer-pattern').reason,'fixture_model_gap');
  assert.equal(result.issues.find(item=>item.id==='datums').reason,'unresolved');
  assert.ok(result.issues.some(item=>item.reason==='not_reviewed'));
  const entry={id:'material',state:'checked',evidence:'Read title block.'};
  await assert.rejects(call('tflex_check_eskd_flange',{reviews:[entry,entry]}),/unique/);
});

test('unverified diameter markup is unavailable in a regular MCP session',async()=>{
  const previous=process.env.TFLEX_RESEARCH_MODE;
  delete process.env.TFLEX_RESEARCH_MODE;
  try {
    await assert.rejects(call('tflex_run',{
      id:'create_flange_drawing',
      operation_id:'876e08bb-dbc2-4f8d-a150-d05d314cbec8',
      args:{section_kind:'simple',end_diameter:{
        diameter_mm:40,center_x_mm:0,center_y_mm:0,angle_deg:45,offset_mm:10
      }}
    }),/RESEARCH_MODE_REQUIRED/);
  } finally {
    if(previous!==undefined)process.env.TFLEX_RESEARCH_MODE=previous;
  }
});
