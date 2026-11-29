import test from 'node:test';
import assert from 'node:assert/strict';
import {call,tools} from '../mcp/engineer-server.mjs';
import {describeOperation,validateOperation,validateValue} from '../mcp/catalog.mjs';
import {checkShaftSheetBounds} from '../mcp/shaft-drawing-layout.mjs';

test('section operation explains hatch contour evidence and its limits',()=>{
  for(const id of ['create_flange_drawing','regenerate_flange_drawing'])
    assert.match(describeOperation(id).result.drawing_evidence,/area_geometry_candidate/);
});

test('suppression of unconfirmed auto mass accepts the default stock frame and requires a boolean',()=>{
  for(const id of ['create_flange_drawing','create_shaft_drawing']) {
    assert.doesNotThrow(()=>validateOperation(id,{frame_fields:{suppress_auto_mass:true}}));
    assert.throws(()=>validateOperation(id,{frame_template_path:'C:/frame.grb',frame_fields:{suppress_auto_mass:'true'}}),/boolean/i);
    assert.throws(()=>validateOperation(id,{frame_template_path:'C:/frame.grb',frame_fields:{suppress_auto_mass:true}}),/FRAME_MASS_POLICY_UNSUPPORTED/);
    assert.doesNotThrow(()=>validateOperation(id,{frame_template_path:'C:/Конструкторский чертеж. Первый лист. ГОСТ 2.104-2006.grb',frame_fields:{suppress_auto_mass:true}}));
  }
});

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

test('layout search considers an unplaced view anchor and preserves honest diagnostics',async()=>{
  const input={views:[{id:'front',size_mm:[40,30],anchor_mm:[20,0]},{id:'end',size_mm:[20,20],anchor_mm:[10,10]}],formats:[{id:'test',usable_bounds_mm:[0,0,100,100]}],required_format:'test',scales:[1],clearance_mm:5,relations:[{view_id:'end',relative_to:'front',position:'right'}]};
  const result=await call('tflex_suggest_drawing_layout',input);assert.equal(result.outcome,'candidate_found');
  const [front,end]=result.chosen.views;assert.ok(Math.abs(front.anchor_mm[1]-end.anchor_mm[1])<1e-7);
  assert.equal((await call('tflex_check_drawing_layout',{sheet:[0,0,100,100],views:result.chosen.views.map(({id,bounds_mm})=>({id,bounds_mm})),clearance_mm:5})).has_conflicts,false);
  const none=await call('tflex_suggest_drawing_layout',{...input,formats:[{id:'test',usable_bounds_mm:[0,0,10,10]}]});
  assert.equal(none.outcome,'candidate_not_found');assert.ok(none.results[0].attempts.length);
  await assert.rejects(call('tflex_suggest_drawing_layout',{...input,formats:[{id:'test',usable_bounds_mm:[0,0,100,100],reserved:[{id:'front',bounds_mm:[0,0,1,1]}]}]}),/unique/);
  assert.equal((await call('tflex_suggest_drawing_layout',{...input,formats:[{id:'test',usable_bounds_mm:[0,0,100,100],reserved:[{id:'__validation_probe__',bounds_mm:[90,90,91,91]}]}]})).status,'succeeded');
  const huge=await call('tflex_suggest_drawing_layout',{views:[{id:'v',size_mm:[0.1,0.2]}],formats:[{id:'huge',usable_bounds_mm:[1e17,1e17,1e17+1000,1e17+1000]}],scales:[1],clearance_mm:0});
  assert.equal(huge.outcome,'candidate_not_found');
});

test('workflow numeric schemas enforce inclusive and exclusive upper bounds',()=>{
  assert.equal(validateValue({type:'number',maximum:5},5),5);
  assert.throws(()=>validateValue({type:'number',maximum:5},5.01),/out of range/);
  assert.throws(()=>validateValue({type:'number',exclusiveMaximum:5},5),/out of range/);
  assert.equal(validateValue({type:'number',exclusiveMaximum:-1},-2),-2);
});

test('partially verified radial dimension requires an arc selector',()=>{
  assert.equal(describeOperation('add_end_radial_dimension').status,'implemented_partially_verified');
  assert.equal(describeOperation('add_end_radial_dimension').result_kind,'document');
  const arc={center_x_mm:0,center_y_mm:0,radius_mm:8,start_x_mm:8,start_y_mm:0,end_x_mm:0,end_y_mm:8,angle_deg:45,offset_mm:5};
  assert.doesNotThrow(()=>validateOperation('add_end_radial_dimension',{end_radial:arc}));
  assert.throws(()=>validateOperation('add_end_radial_dimension',{end_radial:{...arc,radius_mm:0}}));
  assert.throws(()=>validateOperation('add_end_radial_dimension',{end_radial:{...arc,end_x_mm:undefined}}));
});

test('normal MCP radial dimension requires the qualified bridge version',async()=>{
  const previous=process.env.TFLEX_RESEARCH_MODE;
  delete process.env.TFLEX_RESEARCH_MODE;
  try {
    await assert.rejects(call('tflex_run',{id:'add_end_radial_dimension',operation_id:'876e08bb-dbc2-4f8d-a150-d05d314cbec8',args:{end_radial:{center_x_mm:0,center_y_mm:0,radius_mm:8,start_x_mm:8,start_y_mm:0,end_x_mm:0,end_y_mm:8,angle_deg:45,offset_mm:5}}}),/BRIDGE_UPDATE_REQUIRED/);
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

test('shaft drawing requests place the bottom view above the front view on A3 and A4',()=>{
  const schema=describeOperation('create_shaft_drawing').inputSchema;
  assert.deepEqual(schema.properties.sheet_format.enum,['A3','A4']);
  assert.equal(schema.properties.sheet_format.default,'A3');
  assert.ok(!schema.required.includes('sheet_format'));
  const validate=args=>validateOperation('create_shaft_drawing',args);
  assert.deepEqual(validate({}),{side_position_mm:[210,110],end_position_mm:[210,205]});
  assert.deepEqual(validate({side_position_mm:[145,120]}),{side_position_mm:[145,120],end_position_mm:[145,215]});
  assert.deepEqual(validate({end_position_mm:[145,225]}),{side_position_mm:[145,130],end_position_mm:[145,225]});
  assert.throws(()=>validate({side_position_mm:[100,180],end_position_mm:[300,180]}),/SHAFT_VIEW_POSITION_MISMATCH/);
  assert.throws(()=>validate({side_position_mm:[210,205],end_position_mm:[210,110]}),/SHAFT_VIEW_POSITION_MISMATCH/);
  const a4={sheet_format:'A4'};
  assert.deepEqual(validate(a4),{...a4,side_position_mm:[105,110],end_position_mm:[105,205]});
  assert.deepEqual(validate({...a4,side_position_mm:[90,100]}),{...a4,side_position_mm:[90,100],end_position_mm:[90,195]});
  assert.deepEqual(validate({...a4,end_position_mm:[90,190]}),{...a4,side_position_mm:[90,95],end_position_mm:[90,190]});
  const explicit={...a4,side_position_mm:[90,100],end_position_mm:[90,200]};
  assert.deepEqual(validate(explicit),explicit);
  assert.throws(()=>validate({...explicit,end_position_mm:[100,200]}),/SHAFT_VIEW_POSITION_MISMATCH/);
  assert.throws(()=>validate({sheet_format:'A5'}),/sheet_format/);
});

test('shaft probe confirms alignment only from suitable sheet bounds',()=>{
  const front=[192,100,228,120],bottom=[192,187,228,223];
  assert.equal(checkShaftSheetBounds(front,bottom),true);
  assert.equal(checkShaftSheetBounds(),false);
  assert.throws(()=>checkShaftSheetBounds(front),/Invalid shaft view bounds/);
  assert.throws(()=>checkShaftSheetBounds(front,[192,187,228,Infinity]),/Invalid shaft view bounds/);
  assert.throws(()=>checkShaftSheetBounds(front,[193,187,229,223]),/placement/);
  assert.throws(()=>checkShaftSheetBounds(front,[192,124,228,160]),/placement/);
  assert.throws(()=>checkShaftSheetBounds(bottom,front),/placement/);
});

test('drawing routes validate title block format and scale against the requested sheet',()=>{
  for(const id of ['create_shaft_drawing','create_flange_drawing']){
    assert.doesNotThrow(()=>validateOperation(id,{frame_template_path:'C:/frame.grb',frame_fields:{format:'А3',scale:'1:2'},view_scale:0.5}));
    assert.throws(()=>validateOperation(id,{frame_fields:{format:'A4'}}),/FRAME_FORMAT_MISMATCH/);
    assert.throws(()=>validateOperation(id,{frame_fields:{format:'A3',scale:'1:1'},view_scale:2}),/FRAME_SCALE_MISMATCH/);
  }
  assert.doesNotThrow(()=>validateOperation('create_shaft_drawing',{sheet_format:'A3',frame_template_path:'C:/frame.grb',frame_fields:{format:'A3'}}));
  assert.doesNotThrow(()=>validateOperation('create_shaft_drawing',{sheet_format:'A4',frame_template_path:'C:/frame.grb',frame_fields:{format:' а4 ',scale:'1:2'},view_scale:0.5}));
  assert.throws(()=>validateOperation('create_shaft_drawing',{sheet_format:'A4',frame_fields:{format:'A3'}}),/FRAME_FORMAT_MISMATCH/);
  assert.doesNotThrow(()=>validateOperation('create_flange_drawing',{sheet_format:'A4',frame_fields:{format:'A4'}}));
  assert.throws(()=>validateOperation('create_flange_drawing',{sheet_format:'A4',frame_fields:{format:'A3'}}),/FRAME_FORMAT_MISMATCH/);
});

test('MCP refuses a false A4 label on the A3 drawing route before connecting to CAD',async()=>{
  await assert.rejects(call('tflex_run',{id:'create_flange_drawing',operation_id:'876e08bb-dbc2-4f8d-a150-d05d314cbec8',args:{frame_fields:{format:'A4'}}}),/FRAME_FORMAT_MISMATCH/);
});

test('drawing routes validate explicit title block sheet numbers',()=>{
  const frame_template_path='C:/templates/first-sheet.grb';
  for(const id of ['create_shaft_drawing','create_flange_drawing']){
    const validate=frame_fields=>validateOperation(id,{frame_template_path,frame_fields}).frame_fields;
    assert.deepEqual(validate({sheet_number:1,sheet_count:1}),{sheet_number:1,sheet_count:1});
    assert.deepEqual(validate({sheet_number:2}),{sheet_number:2});
    assert.deepEqual(validate({sheet_count:10000}),{sheet_count:10000});
    assert.deepEqual(validate({title:'Учебная деталь'}),{title:'Учебная деталь'});
    for(const key of ['sheet_number','sheet_count']){
      for(const value of [0,-1,1.5,'1',null,10001]){
        assert.throws(()=>validate({[key]:value}),new RegExp(`frame_fields\\.${key}`));
      }
      assert.doesNotThrow(()=>validateOperation(id,{frame_fields:{[key]:1}}));
    }
    assert.throws(()=>validate({sheet_number:2,sheet_count:1}),/FRAME_SHEET_NUMBER_EXCEEDS_COUNT/);
  }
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
  assert.match(byId.get('axial-inner').model_target,/1,5 и 16 мм/);
  assert.match(byId.get('relief').value,/15°/);
  const surfaceMarks=byId.get('roughness').source_marks;
  assert.equal(surfaceMarks.filter(mark=>mark.scope==='local').length,8);
  for(const mark of surfaceMarks){
    const [x,y,w,h]=mark.box;
    assert.ok(x>=0&&y>=0&&w>0&&h>0&&x+w<=fixture.source.width_px&&y+h<=fixture.source.height_px);
  }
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

test('flange output passport tracks model and drawing independently across all 27 source items',async()=>{
  const report=deliverable_reviews=>call('tflex_check_eskd_flange',{reviews:[{id:'outer-diameter',state:'checked',evidence:'Прочитано на исходном листе'}],deliverable_reviews});
  const model={id:'outer-diameter',deliverable:'model',state:'checked',evidence:'Стенка Ø122, тестовая ревизия 9'};
  const result=await report([model,
    {id:'cut-trace',deliverable:'drawing',state:'outcome_unknown',evidence:'Неизвестный исход операции создания листа'},
    {id:'datums',deliverable:'drawing',state:'omitted_missing_capability',missing_capability:'Проверенная операция постановки баз',evidence:'Поиск по каталогу учебного моста'},
    {id:'pocket-r8',deliverable:'model',state:'failed',evidence:'Поддерживаемая операция вернула ошибку выбора ребра'}]);
  const entries=result.deliverables.entries;
  assert.equal(entries.filter(row=>row.deliverable==='drawing').length,27);
  assert.equal(entries.filter(row=>row.deliverable==='model').length,18);
  assert.equal(result.deliverables.reported_checked,1);
  assert.equal(result.disposition,'training_draft');
  assert.equal(entries.find(row=>row.id==='outer-diameter' && row.deliverable==='drawing').state,'not_verified');
  assert.equal(entries.find(row=>row.id==='cut-trace').state,'outcome_unknown');
  for(const invalid of [[model,model],[{...model,id:'datums'}],[{...model,state:'omitted_missing_capability'}],[{...model,state:'failed',missing_capability:'fake'}]]) {
    await assert.rejects(report(invalid),/unique ID\/output pair/);
  }
  const empty=await call('tflex_check_eskd_flange',{deliverable_reviews:[]});
  assert.equal(empty.deliverables.required,45);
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
