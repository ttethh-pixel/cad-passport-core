import test from 'node:test';
import assert from 'node:assert/strict';
import {rectangularPocketChecks,verifyModelFeatures,modelVerificationTool} from '../mcp/model-verification.mjs';
import {validateValue} from '../mcp/catalog.mjs';

test('bore guidance examples satisfy only their own expected shape',()=>{
  const {kind,expected}=modelVerificationTool.features.items.properties.checks.items.properties;
  const variants=['bore_z','bore_axis','bore_count'].map(name=>expected.anyOf[kind.enum.indexOf(name)]);
  for(const shape of variants){
    const example=JSON.parse(shape.description.split('Пример expected: ')[1]);
    assert.deepEqual(validateValue(shape,example),example);
    for(const other of variants.filter(item=>item!==shape))assert.throws(()=>validateValue(other,example));
  }
  const sources=modelVerificationTool.required_features;
  const sourceExample=JSON.parse(sources.description.split('Пример списка: ')[1]);
  assert.deepEqual(validateValue(sources,sourceExample),sourceExample);
});

const doc={document_id:'plate',revision:4};
const ref={...doc,kind:'operation',id:1};
const contexts=revision=>({status:'succeeded',document:{...doc,revision},operations:[{top_level:true,ref}]});
const whole={min_mm:[-20,-15,0],max_mm:[20,15,10]};
const hole=(x,diameter,span,below)=>({center_xy_mm:[x,0],diameter_mm:diameter,z_span_mm:span,void_below:below,void_above:true});
const bore=(x,diameter,span,below,index)=>({ref:{...ref,kind:'face',face_index:index},surface_type:'CylinderSurface',
  cylinder_axis:[0,0,-1],cylinder_axis_origin_mm:[x,0,99],cylinder_diameter_mm:diameter,
  bore_axial_span_mm:span,bore_axis_void_below:below,bore_axis_void_above:true});
const required_features=['base','left','right','pocket'].map(feature_id=>({feature_id,source:feature_id+' in text'}));
const features=[
  {feature_id:'base',checks:[{kind:'bounds',expected:whole}]},
  {feature_id:'left',checks:[{kind:'bore_z',expected:hole(-10,6,[0,10],true)}]},
  {feature_id:'right',checks:[{kind:'bore_z',expected:hole(10,8,[3,10],false)}]},
  {feature_id:'pocket',checks:[{kind:'face',expected:{surface_type:'PlaneSurface',min_mm:[-4,-6,7],max_mm:[4,-1,7],void_axis:2,void_side:1}}]},
];
const fixture={
  readContext:async()=>contexts(4),
  measure:async()=>({status:'succeeded',measurement:{valid:true,body_count:1,...whole}}),
  listFaces:async(target,needBore,needChannel)=>{
    assert.deepEqual(target,ref);
    assert.equal(needBore,true);
    assert.equal(needChannel,true);
    return {status:'succeeded',faces:[
      bore(-10,6,[0,10],true,0),bore(10,8,[3,10],false,1),
      {ref:{...ref,kind:'face',face_index:2},surface_type:'PlaneSurface',min_mm:[-4,-6,7],max_mm:[4,-1,7],planar_void_axis:2,planar_void_side:1},
    ]};
  },
};
const request={document_id:'plate',expected_revision:4,required_features,features};

test('caller-supplied bores cannot widen axial verification with a curved entry range',async()=>{
  const expected={...hole(-10,6,[3,10],true),lower_transition_mm:[0,4]};
  const custom=[{feature_id:'left',checks:[{kind:'bore_z',expected}]}];
  await assert.rejects(verifyModelFeatures({...request,features:custom},fixture),/curved entry/i);
});

test('stops before reading faces if the kernel reports missing geometry on the pinned revision',async()=>{
  await assert.rejects(verifyModelFeatures(request,{...fixture,
    measure:async()=>({status:'succeeded',context:contexts(4),measurement:{
      valid:false,body_count:1,...whole,geometry_diagnostics:[{state:13803}],
    }}),
    listFaces:async()=>assert.fail('Native face reads require a measurable body'),
  }),/CAD_GEOMETRY_UNAVAILABLE: T-FLEX diagnostic 13803/);
});

test('rejects measurement from a different revision even if the other context reads match',async()=>{
  await assert.rejects(verifyModelFeatures(request,{...fixture,
    measure:async()=>({status:'succeeded',context:contexts(5),measurement:{valid:true,body_count:1,...whole}}),
    listFaces:async()=>assert.fail('Measurement must refer to the verification revision'),
  }),/MODEL_CHECK_DOCUMENT_OR_REVISION_MISMATCH/);
});

test('checks each offset hole with its own center, diameter, depth and exits, and checks the separate pocket floor',async()=>{
  const result=await verifyModelFeatures(request,fixture);
  assert.equal(result.all_checks_passed,true);
  assert.deepEqual(result.features.map(row=>row.checks[0].ref?.face_index),[undefined,0,1,2]);
});

test('inclined wall checks match a line regardless of axis sign or origin along it',async()=>{
  const box={min_mm:[1,2,3],max_mm:[10,12,14]};
  const expected={...box,point_mm:[2,3,4],direction:[3,4,12],diameter_mm:1.5};
  const spec={...request,required_features:[{feature_id:'wall',source:'inclined Ø1.5 wall'}],
    features:[{feature_id:'wall',checks:[{kind:'cylindrical_wall_line',expected}]}]};
  const row={...box,surface_type:'CylinderSurface',ref:{...ref,kind:'face',face_index:4},
    cylinder_axis_origin_mm:[5,7,16],cylinder_axis:[-3/13,-4/13,-12/13],cylinder_diameter_mm:1.5};
  const check=(...faces)=>verifyModelFeatures(spec,{...fixture,listFaces:async(_target,needBore)=>{
    assert.equal(needBore,true);
    return {status:'succeeded',faces};
  }});
  assert.equal((await check(row)).all_checks_passed,true);
  assert.equal((await check({...row,cylinder_axis_origin_mm:[6,7,16]})).all_checks_passed,false);
  assert.equal((await check({...row,cylinder_axis:[0,0,1]})).all_checks_passed,false);
  assert.equal((await check({...row,max_mm:[10,12,13]})).all_checks_passed,false);
  assert.equal((await check(row,{...row,ref:{...row.ref,face_index:5}})).all_checks_passed,false);
});

test('counts ordinary bores by unique center and fails on unverified cylinders',async()=>{
  const features=[{feature_id:'holes',checks:[{kind:'bore_count',expected:{
    axis:'Z',diameter_mm:6,axial_span_mm:[0,10],void_below:true,void_above:true,count:2,
  }}]}];
  const ordinary={...doc,expected_revision:4,required_features:[{feature_id:'holes',source:'2 × Ø6 насквозь'}],features};
  const first=bore(-10,6,[0,10],true,0);
  const second=bore(10,6,[0,10],true,2);
  const split={...first,ref:{...first.ref,face_index:1}};
  const run=faces=>verifyModelFeatures(ordinary,{...fixture,
    listFaces:async(_target,needBore,needChannel)=>{
      assert.equal(needBore,true);
      assert.equal(needChannel,false);
      return {status:'succeeded',faces};
    },
  });
  const ok=await run([first,split,second,bore(3,8,[0,10],true,3)]);
  assert.equal(ok.all_checks_passed,true);
  assert.deepEqual(ok.features[0].checks[0].centers_uv_mm,[[-10,0],[10,0]]);
  assert.equal((await run([first,split])).all_checks_passed,false);
  assert.equal((await run([first,second,bore(0,6,[0,10],true,3)])).all_checks_passed,false);
  const uncertain=await run([first,second,{...bore(0,6,[0,10],true,3),bore_axial_span_mm:undefined}]);
  assert.equal(uncertain.features[0].checks[0].status,'unverified');
  await assert.rejects(verifyModelFeatures({...ordinary,drawing_id:'drawing',passport_revision:2,
    required_features:undefined},fixture),/MODEL_CHECK_PASSPORT_REQUIRES_INDIVIDUAL_BORE_CHECKS/);
});

test('circular stock needs both overall bounds and the axial cylindrical wall',async()=>{
  const bounds={min_mm:[-25,-25,0],max_mm:[25,25,24]};
  const sizeCheck={kind:'bounds',expected:bounds};
  const wall={kind:'face',expected:{surface_type:'CylinderSurface',cylinder_axis:'Z',...bounds}};
  const model={status:'succeeded',measurement:{valid:true,body_count:1,...bounds}};
  const passport={drawing_id:'sleeve',revision:2,audit:{complete_for_listed_features:true,issues:[]},
    body:{features:[{id:'base',parameters:{shape:{value:'circle'},diameter:{value:50,unit:'mm'},
      thickness:{value:24,unit:'mm'}}}],passport:{views:[{kind:'view',reviewed:true}],gaps:[],
      source_requirements:[{id:'base',feature_id:'base',description:'Оболочка втулки'}]}}};
  const verify=(checks,axis)=>verifyModelFeatures({document_id:'plate',expected_revision:4,drawing_id:'sleeve',passport_revision:2,
    features:[{feature_id:'base',checks}]},{
      ...fixture,measure:async()=>model,readPassport:async()=>passport,
      listFaces:async(_,needBoreEvidence)=>({status:'succeeded',faces:[{ref:{...ref,kind:'face',face_index:0},
        surface_type:'CylinderSurface',cylinder_axis:needBoreEvidence?axis:undefined,...bounds}]}),
    });
  await assert.rejects(verify([sizeCheck],[0,0,1]),/CYLINDRICAL_STOCK_NEEDS_WALL/);
  assert.equal((await verify([sizeCheck,wall],[0,1,0])).all_checks_passed,false);
  assert.equal((await verify([sizeCheck,wall],[0,0,1])).all_checks_passed,true);
});

test('a trimmed cylindrical wall must agree with its measured axis center and diameter',async()=>{
  const expected={surface_type:'CylinderSurface',cylinder_axis:'Z',
    cylinder_center_uv_mm:[70,34],cylinder_diameter_mm:20,
    min_mm:[61.17,38.7,62],max_mm:[78.83,44,80]};
  const row={...expected,ref:{...ref,face_index:0},cylinder_axis:[0,0,1],
    cylinder_axis_origin_mm:[70,34,71]};
  const verify=face=>verifyModelFeatures({...request,required_features:[{feature_id:'ear',source:'R10'}],
    features:[{feature_id:'ear',checks:[{kind:'face',expected}]}]},
    {...fixture,listFaces:async()=>({status:'succeeded',faces:[face]})});
  assert.equal((await verify(row)).all_checks_passed,true);
  assert.equal((await verify({...row,cylinder_diameter_mm:19})).all_checks_passed,false);
  assert.equal((await verify({...row,cylinder_axis_origin_mm:[70,33,71]})).all_checks_passed,false);
});

test('checks all four internal channel faces over one axial interval',async()=>{
  const bounds={min_mm:[18,-8,7],max_mm:[60,8,22]};
  const feature={feature_id:'channel',checks:[{kind:'rectangular_channel',expected:{axis:'X',...bounds}}]};
  const wall=(normal,side,index)=>{
    const position=(side>0?bounds.min_mm:bounds.max_mm)[normal];
    const min_mm=[12,...bounds.min_mm.slice(1)],max_mm=[65,...bounds.max_mm.slice(1)];
    min_mm[normal]=max_mm[normal]=position;
    return {ref:{...ref,kind:'face',body_index:0,face_index:index},surface_type:'PlaneSurface',
      planar_void_axis:normal,planar_void_side:side,min_mm,max_mm};
  };
  const walls=[wall(1,1,0),wall(1,-1,1),wall(2,1,2),wall(2,-1,3)];
  const verify=(faces,options={})=>verifyModelFeatures({
    document_id:'plate',expected_revision:4,features:[feature],...options,
  },{...fixture,listFaces:async(_,boreEvidence,channelEvidence)=>{
    assert.equal(boreEvidence,false);
    assert.equal(channelEvidence,true);
    return {status:'succeeded',faces};
  },readPassport:async()=>{
    const parameters={shape:{value:'rectangular_channel'},axis:{value:'X'},coordinate_basis:{value:'world_xyz'}};
    for(const [i,axis] of ['x','y','z'].entries()){
      parameters[axis+'_min']={value:bounds.min_mm[i],unit:'mm'};
      parameters[axis+'_max']={value:bounds.max_mm[i],unit:'mm'};
    }
    if(options.drawing_id==='mismatch')parameters.y_max.value=9;
    return {revision:2,audit:{complete_for_listed_features:true,issues:[]},body:{
      features:[{id:'channel',parameters}],passport:{source_requirements:[{id:'channel',feature_id:'channel'}]},
    }};
  }});
  const passport={drawing_id:'bracket',passport_revision:2};
  const proof=await verify(walls,passport);
  assert.equal(proof.all_checks_passed,true);
  assert.deepEqual(proof.features[0].checks[0].wall_refs.map(ref=>ref.face_index),[0,1,2,3]);
  for(const modified of [
    walls.slice(0,3),
    [{...walls[0],min_mm:[20,-8,7]},...walls.slice(1)],
    [{...walls[0],planar_void_side:-1},...walls.slice(1)],
    [{...walls[0],ref:{...walls[0].ref,body_index:1}},...walls.slice(1)],
    [...walls,{...walls[0],ref:{...walls[0].ref,face_index:4}}],
  ])assert.equal((await verify(modified,passport)).all_checks_passed,false);
  await assert.rejects(verify(walls,{...passport,drawing_id:'mismatch'}),/MODEL_CHECK_CHANNEL_CONFLICTS_WITH_PASSPORT/);
});

test('an unexpected planar cap fails an open-end check',async()=>{
  const cap={surface_type:'PlaneSurface',min_mm:[-4,-6,0],max_mm:[4,-1,0]};
  const query={...request,required_features:[{feature_id:'window',source:'Through window'}],
    features:[{feature_id:'window',checks:[{kind:'face_absent',expected:cap}]}]};
  const inspect=faces=>verifyModelFeatures(query,{...fixture,listFaces:async()=>({status:'succeeded',faces})});
  assert.equal((await inspect([])).all_checks_passed,false);
  const outer={...cap,min_mm:whole.min_mm,max_mm:[...whole.max_mm.slice(0,2),0]};
  assert.equal((await inspect([outer])).all_checks_passed,true);
  const closed=await inspect([{...cap,ref:{...ref,kind:'face',face_index:2}}]);
  assert.equal(closed.all_checks_passed,false);
  assert.equal(closed.features[0].checks[0].status,'unexpected');
});

test('matching overall bounds cannot cover a missing pocket or a through bore in place of a blind one',async()=>{
  const result=await verifyModelFeatures({...request,features:features.slice(0,3)},
    {...fixture,listFaces:async()=>({status:'succeeded',faces:[bore(-10,6,[0,10],true,0),bore(10,8,[0,10],true,1)]})});
  assert.equal(result.all_checks_passed,false);
  assert.deepEqual(result.features.map(row=>row.status),['checks_passed','checks_passed','mismatch','unverified']);
});

test('rejects document drift and duplicate whole body checks instead of labeling them geometric evidence',async()=>{
  let count=0;
  await assert.rejects(verifyModelFeatures(request,{...fixture,readContext:async()=>contexts(count++?5:4)}),/REVISION_MISMATCH/);
  await assert.rejects(verifyModelFeatures({...request,features:[...features.slice(0,3),{...features[0],feature_id:'pocket'}]},fixture),
    /BOUNDS_CAN_ONLY_VERIFY_ONE_FEATURE/);
});

test('saved requirements remain visible when the model passes no checks for one feature',async()=>{
  const {required_features:_,...arg}=request;
  const source_requirements=required_features.map(({feature_id})=>({feature_id,id:feature_id+'-source'}));
  const base={shape:{value:'rectangle'},length:{value:40,unit:'mm'},width:{value:30,unit:'mm'},thickness:{value:10,unit:'mm'}};
  const record={revision:2,body:{passport:{source_requirements},
    features:required_features.map(({feature_id:id})=>({id,...(id==='base'&&{parameters:base})}))},
    audit:{complete_for_listed_features:true,issues:[]}};
  const result=await verifyModelFeatures({...arg,drawing_id:'sheet',passport_revision:2,features:features.slice(0,3)},
    {...fixture,listFaces:async()=>({status:'succeeded',faces:[]}),readPassport:async()=>record});
  assert.deepEqual(result.features.at(-1),{feature_id:'pocket',requirement_ids:['pocket-source'],checks:[],status:'unverified'});
  await assert.rejects(verifyModelFeatures({...arg,drawing_id:'sheet',passport_revision:3},{...fixture,readPassport:async()=>record}),
    /PASSPORT_REVISION_CHANGED/);
});

test('saved bore mode and dimensions cannot be replaced by a convenient measured value',async()=>{
  const {required_features:_,...arg}=request;
  const record={revision:2,body:{passport:{source_requirements:[{feature_id:'right',id:'bore'}]},
    features:[{id:'right',parameters:{axis:{value:'Z'},mode:{value:'blind'},diameter:{value:8,unit:'mm'},
      depth:{value:7,unit:'mm'},coordinate_basis:{value:'world_xy'},x:{value:10,unit:'mm'}}}]},
    audit:{complete_for_listed_features:true,issues:[]}};
  const reads={...fixture,readPassport:async()=>record};
  const report=await verifyModelFeatures({...arg,drawing_id:'sheet',passport_revision:2,features:[features[2]]},
    {...reads,listFaces:async()=>({status:'succeeded',faces:[bore(10,8,[3,10],false,0)]})});
  assert.equal(report.all_checks_passed,true);
  const changeExpected=expected=>({feature_id:'right',checks:[{kind:'bore_z',expected}]});
  for(const wrong of [hole(10,10,[3,10],false),hole(9,8,[3,10],false),hole(10,8,[2,10],false),hole(10,8,[0,10],true)]){
    await assert.rejects(verifyModelFeatures({...arg,drawing_id:'sheet',passport_revision:2,
      features:[changeExpected(wrong)]},reads),/EXPECTATION_CONFLICTS_WITH_PASSPORT/);
  }
});

test('passport rejects overall bounds for a pocket and verifies sourced stock size',async()=>{
  const make=(id,parameters)=>({revision:2,body:{passport:{source_requirements:[{feature_id:id,id:'source'}]},
    features:[{id,parameters}]},audit:{complete_for_listed_features:true,issues:[]}});
  const saved={document_id:'plate',expected_revision:4,drawing_id:'sheet',passport_revision:2};
  const mm=value=>({value,unit:'mm'});
  const base={shape:{value:'rectangle'},length:mm(40),width:mm(30),thickness:mm(10)};
  await assert.rejects(verifyModelFeatures({...saved,features:[{...features[0],feature_id:'pocket'}]},
    {...fixture,readPassport:async()=>make('pocket',{depth:mm(3)})}),/BOUNDS_NEED_OVERALL_FEATURE/);
  await assert.rejects(verifyModelFeatures({...saved,features:[features[0]]},
    {...fixture,readPassport:async()=>make('base',{...base,corner_radius:mm(3)})}),/BOUNDS_CANNOT_PROVE_DETAIL/);
  await assert.rejects(verifyModelFeatures({...saved,features:[features[0]]},
    {...fixture,readPassport:async()=>make('base',{...base,length:mm(42)})}),/EXPECTATION_CONFLICTS_WITH_PASSPORT/);
  const report=await verifyModelFeatures({...saved,features:[features[0]]},
    {...fixture,readPassport:async()=>make('base',base)});
  assert.equal(report.all_checks_passed,true);
});

test('verifies a side bore by its own axis, transverse coordinates, depth and open end',async()=>{
  const request={document_id:'plate',expected_revision:4,drawing_id:'sheet',passport_revision:2};
  const mm=value=>({value,unit:'mm'});
  const feature={feature_id:'side',checks:[{kind:'bore_axis',expected:{axis:'Y',center_uv_mm:[20,6],
    diameter_mm:5,axial_span_mm:[0,8],void_below:true,void_above:false}}]};
  const reads={...fixture,readPassport:async()=>({revision:2,body:{
     passport:{source_requirements:[{id:'side-spec',feature_id:'side'}]},
     features:[{id:'side',parameters:{mode:{value:'blind'},axis:{value:'Y'},diameter:mm(5),depth:mm(8),
       x:mm(20),z:mm(6),coordinate_basis:{value:'world_xz'}}}],
   },audit:{complete_for_listed_features:true,issues:[]}}),
   listFaces:async()=>({status:'succeeded',faces:[{...bore(20,5,[0,8],true,0),bore_axis_void_above:false,
     bore_axial_axis:'Y',cylinder_axis:[0,1,0],cylinder_axis_origin_mm:[20,99,6]}]})};
  assert.equal((await verifyModelFeatures({...request,features:[feature]},reads)).all_checks_passed,true);
  await assert.rejects(verifyModelFeatures({...request,features:[{...feature,checks:features[1].checks}]},reads),
    /EXPECTATION_CONFLICTS_WITH_PASSPORT/);
  for(const change of [{axis:'X'},{center_uv_mm:[20,7]},{axial_span_mm:[0,7]},{void_above:true}]){
    const falsified={...feature,checks:[{kind:'bore_axis',expected:{...feature.checks[0].expected,...change}}]};
    await assert.rejects(verifyModelFeatures({...request,features:[falsified]},reads),/EXPECTATION_CONFLICTS_WITH_PASSPORT/);
  }
});

test('one native bore cannot satisfy two independently listed holes',async()=>{
  const featuresToCheck=[features[1],{...features[1],feature_id:'right'}];
  const report=await verifyModelFeatures({...request,features:featuresToCheck},
    {...fixture,listFaces:async()=>({status:'succeeded',faces:[bore(-10,6,[0,10],true,0)]})});
  assert.equal(report.all_checks_passed,false);
  assert.equal(report.features.find(r=>r.feature_id==='left').checks[0].status,'reused_evidence');
  assert.equal(report.features.find(r=>r.feature_id==='right').status,'mismatch');
});


test('passport requires the cylindrical step and shoulder of a counterbore',async()=>{
  const saved={document_id:'plate',expected_revision:4,drawing_id:'sheet',passport_revision:2};
  const mm=value=>({value,unit:'mm'});
  const params={axis:{value:'Z'},mode:{value:'through'},diameter:mm(6),depth:mm(10),
    coordinate_basis:{value:'world_xy'},x:mm(-10),y:mm(0),
    counterbore_diameter:mm(10),counterbore_depth:mm(3),counterbore_side:{value:'high'}};
  const record={revision:2,body:{passport:{source_requirements:[{feature_id:'left',id:'counterbore'}]},
    features:[{id:'left',parameters:params}]},audit:{complete_for_listed_features:true,issues:[]}};
  const cb=[{kind:'bore_z',expected:hole(-10,6,[0,7],true)},
    {kind:'bore_z',expected:hole(-10,10,[7,10],true)},
    {kind:'face',expected:{surface_type:'PlaneSurface',min_mm:[-15,-5,7],max_mm:[-5,5,7]}}];
  const faces=[bore(-10,6,[0,7],true,0),bore(-10,10,[7,10],true,1),
     {ref:{...ref,kind:'face',face_index:2},surface_type:'PlaneSurface',min_mm:[-15,-5,7],max_mm:[-5,5,7]}];
  const run=(checks,actual=faces)=>verifyModelFeatures({...saved,features:[{feature_id:'left',checks}]},
    {...fixture,readPassport:async()=>record,listFaces:async()=>({status:'succeeded',faces:actual})});
  assert.equal((await run(cb)).all_checks_passed,true);
  const shifted={kind:'bore_z',expected:hole(-9,10,[7,10],true)};
  for(const wrong of [cb.slice(0,1),cb.slice(0,2),[cb[0],shifted,cb[2]]]){
    await assert.rejects(run(wrong),/ENTRANCE_NOT_SUPPORTED_OR_INCOMPLETE/);
  }
  assert.equal((await run(cb,faces.slice(0,2))).all_checks_passed,false);
  params.counterbore_side.value='low';
  await assert.rejects(run(cb),/ENTRANCE_NOT_SUPPORTED_OR_INCOMPLETE/);
});

test('passport requires the coaxial countersink with the prescribed angle, exit and orientation',async()=>{
  const saved={document_id:'plate',expected_revision:4,drawing_id:'sheet',passport_revision:2};
  const mm=value=>({value,unit:'mm'});
  const record={revision:2,body:{passport:{source_requirements:[{feature_id:'left',id:'countersink'}]},
    features:[{id:'left',parameters:{axis:{value:'Z'},mode:{value:'through'},diameter:mm(6),
      countersink_diameter:mm(12),countersink_angle:{value:90,unit:'deg'}}}]},
    audit:{complete_for_listed_features:true,issues:[]}};
  const main={kind:'bore_z',expected:hole(-10,6,[0,7],true)};
  const cone={kind:'countersink_z',expected:{center_xy_mm:[-10,0],z_span_mm:[7,10],diameters_mm:[6,12],angle_deg:90}};
  const face={ref:{...ref,kind:'face',face_index:1},surface_type:'ConeSurface',
    countersink_axis_origin_mm:[-10,0,7],countersink_axial_span_mm:[7,10],countersink_signed_diameters_mm:[6,12],
    countersink_angle_deg:90,countersink_axis_void_below:true,countersink_axis_void_above:true};
  const run=(checks,finish=face)=>verifyModelFeatures({...saved,features:[{feature_id:'left',checks}]},
    {...fixture,readPassport:async()=>record,listFaces:async()=>({status:'succeeded',faces:[bore(-10,6,[0,7],true,0),finish]})});
  assert.equal((await run([main,cone])).all_checks_passed,true);
  await assert.rejects(run([main]),/ENTRANCE_NOT_SUPPORTED_OR_INCOMPLETE/);
  for(const change of [{angle_deg:82},{diameters_mm:[12,6]},{center_xy_mm:[-9,0]}]){
    await assert.rejects(run([main,{...cone,expected:{...cone.expected,...change}}]),/ENTRANCE_NOT_SUPPORTED_OR_INCOMPLETE/);
  }
  assert.equal((await run([main,cone],{...face,countersink_axis_void_above:false})).all_checks_passed,false);
});


test('native metric thread needs a live support, matching limits and pitch in addition to the pilot bore',async()=>{
  const saved={document_id:'plate',expected_revision:4,drawing_id:'sheet',passport_revision:2};
  const mm=value=>({value,unit:'mm'});
  const parameters={axis:{value:'Z'},mode:{value:'blind'},diameter:mm(5),depth:mm(7),
    thread_diameter:mm(6),thread_pitch:mm(1),thread_length:mm(4),thread_representation:{value:'native'}};
  const record={revision:2,body:{passport:{source_requirements:[{feature_id:'right',id:'thread'}]},
    features:[{id:'right',parameters}]},audit:{complete_for_listed_features:true,issues:[]}};
  const pilot=features[2].checks[0];
  const pilotCheck={...pilot,expected:{...pilot.expected,diameter_mm:5}};
  const thread={kind:'thread_z',expected:{center_xy_mm:[10,0],z_span_mm:[6,10],
    diameter_mm:6,pitch_mm:1,wall_diameter_mm:5,side:'Inner',direction:'RightHand'}};
  const actual={object_id:'native-thread',support_operation_ids:[1],standard:'Резьба ISO 261:1998',
    diameter_mm:6,pitch_mm:1,side:'Inner',direction:'RightHand',
    start_limit_type:'FromObject',end_limit_type:'FromObject',
    start_limit_measure:'Units',end_limit_measure:'Units',start_limit_value:0,end_limit_value:0,
    start_limit_point_mm:[10,0,10],end_limit_point_mm:[10,0,6],
    walls:[{axis:[0,0,1],center_mm:[10,0,9],diameter_mm:5,min_mm:[7.5,-2.5,3],max_mm:[12.5,2.5,10]}]};
  const verify=(checks,threads)=>verifyModelFeatures({...saved,features:[{feature_id:'right',checks}]},{
    ...fixture,readPassport:async()=>record,listFaces:async()=>({status:'succeeded',faces:[bore(10,5,[3,10],false,0)]}),
    listThreads:async()=>({status:'succeeded',...doc,threads}),
  });
  await assert.rejects(verify([pilotCheck],[actual]),/REQUIRES_NATIVE_THREAD/);
  assert.equal((await verify([pilotCheck,thread],[])).all_checks_passed,false);
  for(const change of [{pitch_mm:1.25},{support_operation_ids:[2]},{end_limit_point_mm:[10,0,5]},
    {end_limit_value:2},{start_limit_type:'FromStart',end_limit_type:'FromEnd'}]){
    assert.equal((await verify([pilotCheck,thread],[{...actual,...change}])).all_checks_passed,false);
  }
  const loose={...thread,expected:{...thread.expected,tolerance_mm:.1}};
  assert.equal((await verify([pilotCheck,loose],[{...actual,pitch_mm:1.05}])).all_checks_passed,false);
  const report=await verify([pilotCheck,thread],[actual]);
  assert.equal(report.all_checks_passed,true);
  assert.equal(report.features[0].checks[1].thread_object_id,'native-thread');

  parameters.thread_length=mm(7);
  const full={...thread,expected:{...thread.expected,z_span_mm:[3,10]}};
  const fullWall={...actual,start_limit_type:'FromStart',end_limit_type:'FromEnd'};
  assert.equal((await verify([pilotCheck,full],[fullWall])).all_checks_passed,true);
  parameters.thread_representation.value='physical';
  await assert.rejects(verify([pilotCheck,full],[fullWall]),/NATIVE_THREAD_PARAMETERS_INCOMPLETE/);
});


test('saved world-coordinate pocket requires its own floor and four walls at the specified depth',async()=>{
  const request={document_id:'plate',expected_revision:4,drawing_id:'sheet',passport_revision:2};
  const mm=value=>({value,unit:'mm'});
  const record={revision:2,body:{passport:{source_requirements:[{id:'depth',feature_id:'pocket'}]},
    features:[{id:'pocket',parameters:{shape:{value:'rectangle'},mode:{value:'blind'},axis:{value:'Z'},
      coordinate_basis:{value:'world_xyz'},x_min:mm(22),x_max:mm(38),y_min:mm(20),y_max:mm(32),
      top_z:mm(10),depth:mm(3)}}]},audit:{complete_for_listed_features:true,issues:[]}};
  const checks=rectangularPocketChecks([22,20],[38,32],7,10);
  const native=checks.map(({expected:e},i)=>({ref:{...ref,kind:'face',face_index:i},surface_type:e.surface_type,
    min_mm:e.min_mm,max_mm:e.max_mm,planar_void_axis:e.void_axis,planar_void_side:e.void_side}));
  const verify=(expected,faces)=>verifyModelFeatures({...request,features:[{feature_id:'pocket',checks:expected}]},
    {...fixture,readPassport:async()=>record,listFaces:async()=>({status:'succeeded',faces})});
  assert.equal((await verify(checks,native)).all_checks_passed,true);
  await assert.rejects(verify([checks[0]],native),/POCKET_FLOOR_OR_WALLS_MISSING/);
  await assert.rejects(verify(rectangularPocketChecks([22,20],[38,32],8,10),native),/POCKET_FLOOR_OR_WALLS_MISSING/);
  assert.equal((await verify(checks,native.slice(1))).all_checks_passed,false);
});


test('derives the directed bore axis and adjacent material checks from the saved passport',async()=>{
  const fields={shape:'directed_bore',diameter:3,start_x:-9,start_y:-3,start_z:-13,end_x:9,end_y:3,end_z:13};
  const feature={id:'inclined',required:Object.keys(fields),parameters:Object.fromEntries(
    Object.entries(fields).map(([key,value])=>[key,{value,status:'confirmed',source_box:[1,2,3,4],
      ...(key==='shape'?{}:{unit:'mm'})}])
  )};
  const record={revision:2,body:{passport:{source_requirements:[{feature_id:feature.id,id:'oblique'}]},
    features:[feature]},audit:{complete_for_listed_features:true,issues:[]}};
  const dir=[18,6,26],length=Math.hypot(...dir);
  const wall={ref:{...ref,kind:'face',face_index:17},surface_type:'CylinderSurface',
    cylinder_diameter_mm:3,cylinder_axis:dir.map(value=>-value/length),cylinder_axis_origin_mm:[0,0,0],
    min_mm:[-10,-5,-10],max_mm:[10,5,10]};
  const verify=(faces=[wall],validSample=true)=>verifyModelFeatures({
    document_id:'plate',expected_revision:4,drawing_id:'drawing',passport_revision:2,features:[],
  },{
    ...fixture,readPassport:async()=>record,listFaces:async(target,needBore)=>{
      assert.deepEqual(target,ref);
      assert.equal(needBore,true);
      return {status:'succeeded',faces};
    },sampleMaterial:async(target,points)=>({
      status:'succeeded',target_ref:target,samples:points.map((point_mm,i)=>({
        point_mm,enclosure:i%2||!validSample?'inside':'outside',
      })),
    }),
  });
  const passed=await verify();
  assert.equal(passed.all_checks_passed,true);
  assert.deepEqual(passed.features[0].checks.map(check=>check.kind),
    ['passport_directed_bore','passport_directed_bore_material']);
  assert.equal((await verify([{...wall,cylinder_axis_origin_mm:[0,1,0]}])).all_checks_passed,false);
  assert.equal((await verify([{...wall,cylinder_diameter_mm:3.1}])).all_checks_passed,false);
  assert.equal((await verify([{...wall,min_mm:[20,20,20],max_mm:[30,30,30]}])).all_checks_passed,false);
  assert.equal((await verify([wall],false)).all_checks_passed,false);
});

test('verified mounting entry shortens its own cylindrical span only with a native through cone',async()=>{
  const field=(value,unit)=>({value,status:'confirmed',source_box:[0,0,2,2],...(unit&&{unit})});
  const mounting={id:'left',parameters:{
    shape:field('mounting_bore'),axis:field('Z'),x:field(-10,'mm'),y:field(0,'mm'),
    diameter:field(6,'mm'),lower_z:field(0,'mm'),upper_z:field(10,'mm'),
  }};
  mounting.required=Object.keys(mounting.parameters);
  const chamfer={id:'entry',parameters:{
    shape:field('mounting_entry_chamfer'),hole_id:field('left'),side:field('low'),
    diameter:field(6,'mm'),width:field(1,'mm'),angle:field(45,'deg'),
  }};
  chamfer.required=Object.keys(chamfer.parameters);
  const record={revision:2,body:{features:[mounting,chamfer],passport:{source_requirements:[
    {feature_id:'left',id:'hole'}, {feature_id:'entry',id:'cone'},
  ]}},audit:{complete_for_listed_features:true,issues:[]}};
  const cone={ref:{...ref,kind:'face',face_index:1},surface_type:'ConeSurface',
    countersink_axis_origin_mm:[-10,0,1],countersink_axial_span_mm:[0,1],
    countersink_signed_diameters_mm:[8,6],countersink_angle_deg:90,
    countersink_axis_void_below:true,countersink_axis_void_above:true};
  const full=bore(-10,6,[0,10],true,0);
  const shortened=bore(-10,6,[1,10],true,0);
  const params={document_id:'plate',expected_revision:4,drawing_id:'sheet',passport_revision:2,features:[]};
  const run=(...faces)=>verifyModelFeatures(params,
    {...fixture,readPassport:async()=>record,listFaces:async()=>({status:'succeeded',faces})});
  const prototype=await run(full);
  assert.deepEqual(prototype.features.map(row=>row.status),['checks_passed','mismatch']);
  assert.equal(prototype.all_checks_passed,false);
  const finished=await run(shortened,cone);
  assert.equal(finished.all_checks_passed,true);
  assert.deepEqual(finished.features.map(row=>row.checks[0].ref.face_index),[0,1]);
  for(const faces of [[shortened], [full,cone], [cone], [shortened,cone,{...cone,ref:{...cone.ref,face_index:2}}],
      [shortened,{...cone,surface_type:'CylinderSurface'}],
      [shortened,{...cone,countersink_signed_diameters_mm:[6,8]}],
      [shortened,{...cone,countersink_axis_void_above:false}],
      [shortened,{...cone,ref:{...cone.ref,revision:3}}]]){
    const bad=await run(...faces);
    assert.equal(bad.all_checks_passed,false);
    assert.equal(bad.features[1].status,'mismatch');
  }
});
