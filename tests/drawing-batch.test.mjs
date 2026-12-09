import assert from 'node:assert/strict';
import test from 'node:test';
import {compileDrawingAnnotations,prepareDrawingBatch,prepareAxialBushingDrawing,prepareChannelJunction,planSideBoreViews} from '../mcp/drawing-batch.mjs';
import {validateOperation} from '../mcp/catalog.mjs';

const measure={valid:true,body_count:1,size_mm:[40,30,12],volume_mm3:13800};
const edge=(start,end)=>({line_in_projection_page_mm:{start,end},from_model_operation:true});
const sheet={views:[
  {name:'base-view',contours:[edge([-20,-15],[-20,15]),edge([20,-15],[20,15]),edge([-20,-15],[20,-15]),
    edge([-20,15],[20,15]),{circle_in_projection_page_mm:{center_mm:[0,0],diameter_mm:8}}]},
  {name:'section-primary',contours:[edge([-6,-15],[-6,15])]},
  {name:'second-cut',contours:[edge([-20,-6],[-20,6])]},
]};

test('side views show blind openings from their respective directions',()=>{
  const plan=prepareDrawingBatch({...measure,size_mm:[70,56,22]});
  const face=(axis,center,span,positive)=>({bore_axial_axis:axis,cylinder_axis_origin_mm:center,
    bore_axial_span_mm:span,cylinder_diameter_mm:6,
    bore_axis_void_above:positive,bore_axis_void_below:!positive});
  const alongX=face('X',[0,16,10],[56,70],true);
  plan.faces=[alongX,face('Y',[26,0,12],[0,9],false),alongX];
  const sides=planSideBoreViews(plan);
  assert.deepEqual(sides.map(({axis,side})=>[axis,side]),[['X','positive'],['Y','negative']]);
  assert.notDeepEqual(sides[0].position_mm,sides[1].position_mm);
  assert.doesNotThrow(()=>validateOperation('create_flange_drawing',{...plan.creation,side_views:sides}));
});

test('an unconstrained view scale can shrink to fit the same sheet',()=>{
  const taller={valid:true,body_count:1,size_mm:[100,100,140],min_mm:[-50,-50,0],max_mm:[50,50,140]};
  assert.equal(prepareDrawingBatch(taller,{viewScale:1}),null);
  const fitted=prepareDrawingBatch(taller,{allowScaleReduction:true});
  assert.equal(fitted.creation.view_scale,0.5);
  assert.equal(fitted.creation.frame_fields.scale,'1:2');
});

test('reserves two separate lanes for parallel cuts and rejects nearby traces',()=>{
  const plan=prepareDrawingBatch({...measure,size_mm:[76,58,28],min_mm:[-38,-29,0],max_mm:[38,29,28]});
  plan.crossedChannels={x_interval_mm:[-5,5],y_interval_mm:[-4,4],z_mm:[8,14]};
  assert.equal(prepareChannelJunction(plan),null);
  plan.creation.additional_section.through_model_point_mm=[0,16.5,14];
  const placement=prepareChannelJunction(plan);
  assert.deepEqual(placement.junction.through_model_point_mm,[0,0,11]);
  assert.equal(placement.additionalPosition[0],placement.junction.position_mm[0]);
  assert.ok(placement.junction.position_mm[1]-placement.additionalPosition[1]>28);
  assert.doesNotThrow(()=>validateOperation('create_flange_drawing',{...plan.creation,junction_section:placement.junction}));
});

test('batch checks the nominal sheet and reserves captions and the title block before constructing views',()=>{
  assert.equal(prepareDrawingBatch({...measure,body_count:2}),null);
  assert.equal(prepareDrawingBatch({...measure,size_mm:[600,400,20]}),null);
  const plan=prepareDrawingBatch(measure);
  assert.equal(plan.kind,'plate');
  assert.equal(plan.creation.show_section_captions,true);
  assert.equal(plan.creation.additional_section.angle_deg,0);
  assert.doesNotThrow(()=>validateOperation('create_flange_drawing',plan.creation));
  const smaller=prepareDrawingBatch(measure,{sheetFormat:'A4',viewScale:0.5});
  assert.equal(smaller.creation.sheet_format,'A4');
  assert.equal(smaller.creation.view_scale,0.5);
  assert.equal(smaller.creation.frame_fields.scale,'1:2');
  assert.doesNotThrow(()=>validateOperation('create_flange_drawing',smaller.creation));
});

test('an axial bushing requires confirmed through geometry and uses native view roles',()=>{
  const measurement={valid:true,body_count:1,size_mm:[40,40,20],min_mm:[-20,-20,-10],
    max_mm:[20,20,10],volume_mm3:6000*Math.PI};
  const plan=prepareDrawingBatch(measurement);
  const cylindrical=diameter=>({surface_type:'CylinderSurface',cylinder_axis:[0,0,1],
    cylinder_axis_origin_mm:[0,0,0],cylinder_diameter_mm:diameter,min_mm:[0,0,-10],max_mm:[0,0,10]});
  plan.faces=[cylindrical(40),{...cylindrical(20),bore_axis_void_below:true,bore_axis_void_above:true},
    ...[-10,10].map(z=>({surface_type:'PlaneSurface',min_mm:[0,0,z],max_mm:[0,0,z]}))];
  const requested={outer_diameter_mm:40,inner_diameter_mm:20,height_mm:20};
  assert.equal(prepareAxialBushingDrawing(plan,measurement,{...requested,inner_diameter_mm:24}),null);
  const checked=prepareAxialBushingDrawing(plan,measurement,requested);
  assert.ok(checked);
  assert.equal(checked.creation.additional_section,undefined);
  const layout={views:[
    {name:'Projection 1',role:'end_view',contours:[20,40].map(diameter=>({
      from_model_operation:true,circle_in_projection_page_mm:{center_mm:[0,0],diameter_mm:diameter},
    }))},
    {name:'Projection 2',role:'section',contours:[edge([-10,20],[10,20])]},
  ]};
  const compiled=compileDrawingAnnotations(layout,checked);
  assert.deepEqual(compiled.steps.map(step=>step.args.view),['Projection 1','Projection 1','Projection 2']);
  assert.deepEqual(compiled.steps.map(step=>step.id),
    ['add_end_diameter_dimension','add_end_diameter_dimension','add_section_linear_dimension']);
  plan.faces[1].bore_axis_void_below=false;
  assert.equal(prepareAxialBushingDrawing(plan,measurement,requested),null);
});

test('axial drawing with older CAD accepts complete cylindrical BRep evidence without measured volume',()=>{
  const measurement={valid:true,body_count:1,size_mm:[40,40,20],min_mm:[-20,-20,-10],
    max_mm:[20,20,10],volume_mm3:null,volume_applicable:false};
  const plan=prepareDrawingBatch(measurement);
  const wall=(diameter)=>({surface_type:'CylinderSurface',cylinder_axis:[0,0,1],
    cylinder_axis_origin_mm:[0,0,0],cylinder_diameter_mm:diameter,
    min_mm:[-diameter/2,-diameter/2,-10],max_mm:[diameter/2,diameter/2,10]});
  plan.faces=[wall(40),{...wall(20),bore_axis_void_below:true,bore_axis_void_above:true},
    ...[-10,10].map(z=>({surface_type:'PlaneSurface',min_mm:[-20,-20,z],max_mm:[20,20,z]}))];
  const requested={outer_diameter_mm:40,inner_diameter_mm:20,height_mm:20};
  assert.equal(prepareAxialBushingDrawing(plan,measurement,requested)?.kind,'axial_bushing');
  assert.equal(prepareAxialBushingDrawing(plan,{...measurement,volume_applicable:true},requested),null);
  assert.equal(prepareAxialBushingDrawing(plan,{...measurement,volume_mm3:10000},requested),null);
  const incomplete=structuredClone(plan);
  incomplete.faces[1].max_mm[0]=9;
  assert.equal(prepareAxialBushingDrawing(incomplete,measurement,requested),null);
  const shortEnd=structuredClone(plan);
  shortEnd.faces[2].min_mm[1]=-19;
  assert.equal(prepareAxialBushingDrawing(shortEnd,measurement,requested),null);
});

test('scaled contours retain model dimensions and project only presentation offsets',()=>{
  const layout=structuredClone(sheet);
  for(const view of layout.views){
    view.scale=0.5;
    for(const contour of view.contours){
      const line=contour.line_in_projection_page_mm;
      if(line){line.start=line.start.map(n=>n/2);line.end=line.end.map(n=>n/2);}
      const circle=contour.circle_in_projection_page_mm;
      if(circle){circle.center_mm=circle.center_mm.map(n=>n/2);circle.diameter_mm/=2;}
    }
  }
  const baseline=compileDrawingAnnotations(sheet,prepareDrawingBatch(measure));
  const reduced=compileDrawingAnnotations(layout,prepareDrawingBatch(measure,{viewScale:0.5}));
  assert.equal(reduced.steps.length,baseline.steps.length);
  for(const [i,operation] of reduced.steps.entries()){
    const expected=structuredClone(baseline.steps[i]);
    const settings=Object.values(expected.args).find(value=>typeof value==='object');
    settings.offset_mm/=2;
    if(expected.args.end_diameter)settings.offset_mm=Math.max(14,settings.offset_mm);
    assert.deepEqual(operation,expected);
  }
});

test('uses opposed edges for the across-flats size of a regular hexagon',()=>{
  const drawing=structuredClone(sheet);
  const points=[[6,0],[3,3*Math.sqrt(3)],[-3,3*Math.sqrt(3)],[-6,0],
    [-3,-3*Math.sqrt(3)],[3,-3*Math.sqrt(3)]];
  const edges=points.map((start,i)=>edge(start,points[(i+1)%6]));
  drawing.views[0].contours.push(...edges);
  const rule=compileDrawingAnnotations(drawing,prepareDrawingBatch(measure));
  assert.ok(rule.steps.some(({args})=>Math.abs(args.section_between?.expected_mm-6*Math.sqrt(3))<0.001));
  drawing.views[0].contours.pop();
  const open=compileDrawingAnnotations(drawing,prepareDrawingBatch(measure));
  assert.ok(!open.steps.some(({args})=>Math.abs(args.section_between?.expected_mm-6*Math.sqrt(3))<0.001));
});

test('a 45-degree corner needs unique long outer supports and individual anchor IDs',()=>{
  const drawing=structuredClone(sheet);
  const segments=[
    [[-18,-25],[12,-25]],[[12,-25],[12,25]],[[12,25],[-12,25]],
    [[-12,25],[-18,19]],[[-18,19],[-18,-25]],
  ];
  drawing.views[1].contours=segments.map(([start,end],i)=>({
    ...edge(start,end),outline_id:`edge-${i}`,
    attachment_points:[{id:1,position:start},{id:2,position:end}],
  }));
  const plan={...prepareDrawingBatch({valid:true,body_count:1,size_mm:[36,50,30],volume_mm3:52000}),
    useSectionChamfers:true};
  const output=compileDrawingAnnotations(drawing,plan);
  assert.deepEqual(output.chamferFeatures,[{kind:'outer_chamfer',view:'section-primary',width_mm:6,angle_deg:45,has_width_support:true}]);
  const width=output.steps.find(({args})=>args.contour_extent?.expected_mm===6);
  assert.notEqual(width.args.contour_extent.first.outline_id,width.args.contour_extent.second.outline_id);
  const angle=output.steps.find(({args})=>args.section_angular);
  assert.equal(angle.args.section_angular.expected_deg,45);
  assert.doesNotThrow(()=>validateOperation(angle.id,angle.args));
  drawing.views[1].contours.push(drawing.views[1].contours[3]);
  assert.deepEqual(compileDrawingAnnotations(drawing,plan).chamferFeatures,[]);
});

test('a full bore pattern uses three projected centres and one quantity callout',()=>{
  const drawing=structuredClone(sheet);
  const centers=[[-10,0],[0,-10],[10,0],[0,10]];
  const holes=centers.map((center,i)=>({
    outline_id:`hole-${i}`,from_model_operation:true,
    circle_in_projection_page_mm:{center_mm:center,diameter_mm:4},
    attachment_points:[{id:1,position:center}],
  }));
  drawing.views[0].contours.push(...holes);
  const plan={...prepareDrawingBatch({...measure,min_mm:[-20,-15,0],max_mm:[20,15,12]}),
    usePitchCircles:true,usePitchSteps:true,showPitchCenterlines:true,modelFeatures:{
      bores:centers.map(center_mm=>({center_mm,stages:[{diameter_mm:4}]})),
      patterns:[{kind:'circular',pitch_circle_mm:20,count:4,step_deg:90,centers_mm:centers}],
    }};
  const output=compileDrawingAnnotations(drawing,plan);
  const pitch=output.steps.find(step=>step.id==='add_pitch_circle_dimension');
  assert.equal(pitch.args.pitch_circle.diameter_mm,20);
  assert.equal(pitch.args.pitch_circle.show_centerline,true);
  assert.equal(new Set(pitch.args.pitch_circle.outlines).size,3);
  assert.doesNotThrow(()=>validateOperation(pitch.id,pitch.args));
  const step=output.steps.find(step=>step.id==='add_pitch_step_dimension');
  assert.equal(step.args.pitch_step.expected_deg,90);
  assert.equal(new Set(step.args.pitch_step.outlines).size,3);
  assert.doesNotThrow(()=>validateOperation(step.id,step.args));
  assert.equal(compileDrawingAnnotations(drawing,{...plan,showPitchCenterlines:false}).steps
    .find(step=>step.id==='add_pitch_circle_dimension').args.pitch_circle.show_centerline,undefined);
  assert.equal(output.steps.find(step=>step.id==='add_end_leader').args.end_leader.text,'4 × Ø4');
  assert.equal(output.steps.filter(step=>step.args.end_diameter?.diameter_mm===4).length,0);
  holes[0].attachment_points=[];
  assert.ok(!compileDrawingAnnotations(drawing,plan).steps.some(step=>step.id==='add_pitch_circle_dimension'));
});

test('a countersink callout requires a mouth and its depth requires two projected generators',()=>{
  const drawing=structuredClone(sheet);
  drawing.views[0].contours.push({circle_in_projection_page_mm:{center_mm:[0,0],diameter_mm:14}});
  const generators=[[[-4,3],[-7,6]],[[7,6],[4,3]]];
  drawing.views[2].contours.push(...generators.map(([start,end],i)=>({
    ...edge(start,end),outline_id:`generator-${i}`,attachment_points:[{id:1,position:start},{id:2,position:end}],
  })));
  const plan={...prepareDrawingBatch({...measure,min_mm:[-20,-15,0],max_mm:[20,15,12]}),
    useCountersinkDimensions:true,modelFeatures:{bores:[{center_mm:[0,0],countersinks:[
      {end:'above',z_mm:[9,12],diameter_mm:14,angle_deg:90},
    ]}]}};
  const result=compileDrawingAnnotations(drawing,plan);
  const depth=result.steps.find(step=>step.args.contour_extent?.expected_mm===3);
  assert.equal(depth.args.view,'second-cut');
  assert.doesNotThrow(()=>validateOperation(depth.id,depth.args));
  assert.equal(result.steps.find(step=>step.args.end_leader).args.end_leader.text,'Ø14 × 90°');
  assert.equal(result.steps.filter(step=>step.args.end_diameter?.diameter_mm===14).length,0);
  drawing.views[2].contours.pop();
  const partial=compileDrawingAnnotations(drawing,plan);
  assert.ok(!partial.steps.some(step=>step.args.contour_extent?.expected_mm===3));
  assert.ok(partial.omissions.some(text=>text.includes('Глубина зенковки Ø14')));
});

test('a complete keyway is dimensioned from its walls and an arc extremum',()=>{
  const drawing=structuredClone(sheet);
  const x=Math.sqrt(91);
  const cap=edge([13,3],[13,-3]);
  Object.assign(cap,{outline_id:'cap',attachment_points:[{id:1,position:[13,3]}]});
  drawing.views[0].contours.push({
    outline_id:'bore',arc_in_projection_page_mm:{center:[0,0],radius:10,start:[x,3],middle:[-10,0],end:[x,-3]},
  },edge([x,3],[13,3]),edge([x,-3],[13,-3]),cap);
  const plan={...prepareDrawingBatch(measure),useKeywayDimensions:true,useKeywayDiameter:true};
  const result=compileDrawingAnnotations(drawing,plan);
  assert.deepEqual(result.keywayFeatures,[{kind:'internal_keyway',view:'base-view',width_mm:6,
    bore_diameter_mm:20,depth_from_bore_mm:3,opposite_wall_mm:23}]);
  assert.ok(result.steps.some(step=>step.args.section_linear?.length_mm===6));
  assert.ok(result.steps.some(step=>step.args.contour_extent?.expected_mm===23));
  const diameter=result.steps.find(step=>step.args.contour_extent?.prefix==='diameter');
  assert.equal(diameter.args.contour_extent.expected_mm,20);
  assert.doesNotThrow(()=>validateOperation(diameter.id,diameter.args));
  drawing.views[0].contours.pop();
  assert.equal(compileDrawingAnnotations(drawing,plan).keywayFeatures,undefined);
});

test('draws the native metric thread callout only on its unique visible cylindrical wall',()=>{
  const drawing=structuredClone(sheet);
  drawing.views[0].contours.at(-1).circle_in_projection_page_mm.diameter_mm=6.8;
  const plan={...prepareDrawingBatch({...measure,min_mm:[-20,-15,0],max_mm:[20,15,12]}),modelThreads:[{
    object_id:'thread',standard:'Резьба метрическая ГОСТ 8724-2002',side:'Inner',direction:'RightHand',
    diameter_mm:8,pitch_mm:1.25,start_limit_type:'FromStart',end_limit_type:'FromEnd',
    start_limit_value:0,end_limit_value:0,walls:[{
      center_mm:[0,0,12],axis:[0,0,1],diameter_mm:6.8,bounds_valid:true,min_mm:[-3.4,-3.4,2],max_mm:[3.4,3.4,12],
    }],
  }]};
  const result=compileDrawingAnnotations(drawing,plan);
  const leader=result.steps.find(({args})=>args.end_leader);
  assert.equal(leader.args.end_leader.text,'M8 × 1,25');
  assert.equal(leader.args.end_leader.diameter_mm,6.8);
  assert.equal(result.threadFeatures[0].full_wall_length_mm,10);
  assert.ok(!result.steps.some(({args})=>args.end_diameter?.diameter_mm===6.8));
  drawing.views[0].contours.push(structuredClone(drawing.views[0].contours.at(-1)));
  assert.equal(compileDrawingAnnotations(drawing,plan).threadFeatures.length,0);
  assert.equal(compileDrawingAnnotations(drawing,{...plan,modelThreads:[]}).threadFeatures.length,0);
});

test('batch compiles all anchors at once and fails when the snapshot lacks a dimension support',()=>{
  const plan=prepareDrawingBatch(measure);
  const {steps,omissions}=compileDrawingAnnotations(sheet,plan);
  assert.deepEqual(steps.map(step=>step.id),['add_section_linear_dimension','add_section_between_dimension',
    'add_section_between_dimension','add_end_diameter_dimension']);
  for(const step of steps)assert.doesNotThrow(()=>validateOperation(step.id,step.args));
  assert.deepEqual(omissions,[]);
  const incomplete=structuredClone(sheet);
  incomplete.views[0].contours=incomplete.views[0].contours.filter((_,index)=>![0,2,3].includes(index));
  const partial=compileDrawingAnnotations(incomplete,plan);
  assert.ok(partial.omissions.includes('Ассоциативный габарит по X'));
});

test('an inner rectangle is measured at its own width and height and left open with three sides',()=>{
  const drawing=structuredClone(sheet);
  const enclosing=[edge([-10,-12],[10,-12]),edge([10,-12],[10,12]),edge([10,12],[-10,12]),edge([-10,12],[-10,-12])];
  const internal=[edge([-7,-4],[7,-4]),edge([7,-4],[7,5]),edge([7,5],[-7,5]),edge([-7,5],[-7,-4])];
  drawing.views[1].contours=[...enclosing,...internal];
  const plan=prepareDrawingBatch(measure);
  const internalSizes=out=>out.steps.filter(step=>step.args.view==='section-primary').map(step=>step.args.section_linear.length_mm);
  assert.deepEqual(internalSizes(compileDrawingAnnotations(drawing,plan)),[14,9]);
  drawing.views[1].contours.pop();
  const partial=compileDrawingAnnotations(drawing,plan);
  assert.deepEqual(internalSizes(partial),[]);
  assert.ok(partial.omissions.some(item=>item.includes('отдельного обмера')));
});

test('a sectional diameter requires a cylinder face while flange and floor use measured outlines',()=>{
  const arc=(start,end)=>({arc_in_projection_page_mm:{center:[-6,0],radius:8,start,end}});
  const views=[
    {name:'base-view',contours:[arc([-14,0],[-6,8]),arc([2,0],[-6,-8]),
      {circle_in_projection_page_mm:{center_mm:[-6,0],diameter_mm:6}}]},
    {name:'section-primary',contours:[edge([-10,-12],[10,-12]),edge([10,-12],[10,12]),edge([10,12],[-10,12]),
      edge([-10,12],[-10,-12]),edge([-3,-2],[4,-2]),edge([4,-2],[4,2]),edge([4,2],[-3,2]),edge([-3,2],[-3,-2])]},
    {name:'second-cut',contours:[edge([-14,15],[-14,20]),edge([2,20],[2,15]),edge([-12,-20],[-12,15]),edge([0,15],[0,-8]),
      edge([5,-20],[22,-20]),edge([5,-18],[15,-18]),edge([15,-11],[5,-11])]},
  ];
  const plan={kind:'generic',size:[44,32,40],min:[-22,-16,-20],max:[22,16,20],
    faces:[{cylinder_diameter_mm:12,min_mm:[0,-6,-20],max_mm:[12,6,15]}]};
  const pairs=source=>compileDrawingAnnotations({views},source).steps.map(step=>step.args.section_between).filter(Boolean);
  assert.ok(pairs(plan).some(p=>p.expected_mm===12&&p.prefix==='diameter'));
  assert.ok(pairs(plan).some(p=>p.expected_mm===16&&p.prefix===undefined));
  assert.ok(pairs(plan).some(p=>p.expected_mm===2&&p.prefix===undefined));
  assert.ok(!pairs({...plan,faces:[]}).some(p=>p.prefix==='diameter'));
});

test('a radial dimension points into the measured partial arc',()=>{
  const drawing=structuredClone(sheet);
  const x=10,y=Math.sqrt(125);
  drawing.views[0].contours=[
    {outline_id:'right-arc',arc_in_projection_page_mm:{
      center:[0,0],radius:15,start:[x,-y],middle:[15,0],end:[x,y],
    }},
    {circle_in_projection_page_mm:{center_mm:[0,0],diameter_mm:15}},
  ];
  const result=compileDrawingAnnotations(drawing,prepareDrawingBatch(measure));
  const radial=result.steps.find(step=>step.id==='add_end_radial_dimension').args.end_radial;
  assert.ok(Math.cos(radial.angle_deg*Math.PI/180)>0.99999);
  assert.deepEqual([radial.start_x_mm,radial.start_y_mm,radial.end_x_mm,radial.end_y_mm],[x,-y,x,y]);
});

test('rounded outer ends are selected as associative anchors for an overall size',()=>{
  const drawing=structuredClone(sheet);
  const cap=(id,x,side)=>({outline_id:id,arc_in_projection_page_mm:{
    center:[x,0],radius:15,start:[x,-15],end:[x,15],middle:[x+side*15,0]
  }});
  drawing.views[0].contours=[cap('left',-5,-1),cap('right',5,1),edge([-5,-15],[5,-15]),edge([-5,15],[5,15])];
  const plan={...prepareDrawingBatch(measure),useContourExtents:true};
  const result=compileDrawingAnnotations(drawing,plan);
  const x=result.steps.find(step=>step.args.contour_extent?.axis==='x');
  assert.equal(x.args.contour_extent.expected_mm,40);
  assert.deepEqual(x.args.contour_extent.first,{outline_id:'left',kind:'arc',side:'min'});
  assert.deepEqual(x.args.contour_extent.second,{outline_id:'right',kind:'arc',side:'max'});
  assert.strictEqual(result.contourMeasurements.find(item=>item.outline_id==='left').arc_length_mm,15*Math.PI);
  assert.doesNotThrow(()=>validateOperation(x.id,x.args));
});

test('split sides form a closed channel and outside lips identify an open slot',()=>{
  const drawing=structuredClone(sheet);
  const base=[edge([-20,-15],[20,-15]),edge([20,-15],[20,-4]),edge([20,-4],[14,-4]),
    edge([14,-4],[14,4]),edge([14,4],[20,4]),edge([20,4],[20,15]),edge([20,15],[-20,15]),edge([-20,15],[-20,-15])];
  drawing.views[0].contours=base;
  drawing.views[1].contours=[edge([-10,-12],[10,-12]),edge([10,-12],[10,12]),edge([10,12],[-10,12]),edge([-10,12],[-10,-12]),
    edge([-7,-4],[0,-4]),edge([0,-4],[7,-4]),edge([7,-4],[7,5]),edge([7,5],[0,5]),edge([0,5],[-7,5]),edge([-7,5],[-7,-4])];
  const result=compileDrawingAnnotations(drawing,prepareDrawingBatch(measure));
  assert.deepEqual(result.contourFeatures.map(f=>[f.kind,f.width_mm,f.depth_mm,f.segment_count]),[
    ['closed_channel',14,9,6],['open_slot',8,6,3]]);
  assert.ok(result.steps.some(s=>s.args.section_between?.expected_mm===14&&s.args.view==='section-primary'));
  assert.ok(result.steps.some(s=>s.args.section_linear?.length_mm===8&&s.args.view==='base-view'));
  assert.ok(result.steps.some(s=>s.args.section_linear?.length_mm===6&&s.args.view==='base-view'));
});
test('partial section walls of a measured blind bore are not an extra rectangular cavity',()=>{
  const drawing=structuredClone(sheet);
  drawing.views[2].contours=[
    edge([-20,-20],[20,-20]),edge([20,-20],[20,20]),edge([20,20],[-20,20]),edge([-20,20],[-20,-20]),
    {...edge([-5,-15],[5,-15]),outline_id:'bore-floor'},
    {...edge([-5,-15],[-5,10]),outline_id:'bore-full-wall'},
    {...edge([5,-15],[5,-12]),outline_id:'bore-clipped-wall'},
  ];
  const stage={diameter_mm:10,z_mm:[5,30],depth_mm:25,void_below:false,void_above:true};
  const bore={kind:'blind_at_sampled_end',center_mm:[0,0],stages:[stage]};
  const plan={...prepareDrawingBatch(measure),min:[-20,-15,0],max:[20,15,40],modelFeatures:{bores:[bore]}};
  const unresolved=result=>result.unresolvedContours.some(c=>c.outline_ids.includes('bore-floor'));
  const verified=compileDrawingAnnotations(drawing,plan);
  assert.equal(unresolved(verified),false);
  assert.ok(verified.steps.some(step=>step.args.section_linear?.length_mm===25));
  assert.deepEqual(verified.contourFeatures.find(feature=>feature.kind==='blind_bore_section_trace').outline_ids,
    ['bore-floor','bore-full-wall','bore-clipped-wall']);

  assert.equal(unresolved(compileDrawingAnnotations(drawing,{
    ...plan,modelFeatures:{bores:[{...bore,stages:[{...stage,void_below:true}]}]},
  })),true);
  assert.equal(unresolved(compileDrawingAnnotations(drawing,{
    ...plan,modelFeatures:{bores:[{...bore,center_mm:[0,7]}]},
  })),true);
});

test('measures a verified blind bore when the primary section carries its longitudinal trace',()=>{
  const drawing=structuredClone(sheet);
  drawing.views[1].contours=[
    edge([-4,-30],[-4,30]),edge([4,-30],[4,30]),
    edge([4,30],[-4,30]),edge([4,-30],[-4,-30]),
    {...edge([0,-21],[0,-13]),outline_id:'bore-floor'},
    {...edge([-4,-21],[0,-21]),outline_id:'bore-left'},
    {...edge([-4,-13],[0,-13]),outline_id:'bore-right'},
  ];
  const model={valid:true,body_count:1,size_mm:[22,60,8],min_mm:[-11,-30,0],max_mm:[11,30,8]};
  const stage={diameter_mm:8,z_mm:[4,8],depth_mm:4,void_below:false,void_above:true};
  const bore={kind:'blind_at_sampled_end',center_mm:[0,17],stages:[stage]};
  const plan={...prepareDrawingBatch(model),modelFeatures:{bores:[bore]}};
  const verified=compileDrawingAnnotations(drawing,plan);
  const trace=verified.contourFeatures.find(feature=>feature.kind==='blind_bore_section_trace');
  assert.equal(trace?.depth_mm,4);
  assert.equal(trace.view,'section-primary');
  assert.ok(verified.steps.some(step=>step.args.view==='section-primary'&&step.args.section_linear?.length_mm===4));
  const displaced=compileDrawingAnnotations(drawing,{...plan,modelFeatures:{bores:[{...bore,center_mm:[0,18]}]}});
  assert.ok(displaced.unresolvedContours.some(item=>item.outline_ids.includes('bore-floor')));
});

test('classifies an exterior shoulder only with matching 3D and section supports',()=>{
  const drawing=structuredClone(sheet);
  drawing.views[2].contours=[
    edge([-25,-20],[25,-20]),edge([25,-20],[25,20]),edge([25,20],[-25,20]),edge([-25,20],[-25,-20]),
    {...edge([-5,-10],[-5,10]),outline_id:'upright'},
    {...edge([-5,-10],[25,-10]),outline_id:'ledge'},
  ];
  const top={surface_type:'PlaneSurface',bounds_valid:true,plane_normal:[0,0,1],
    min_mm:[-25,-15,10],max_mm:[5,15,10]};
  const cylinder={surface_type:'CylinderSurface',bounds_valid:true,cylinder_axis:[0,0,1],
    cylinder_diameter_mm:20,cylinder_axis_origin_mm:[15,0,10],
    min_mm:[5,-10,0],max_mm:[25,10,30]};
  const plan={...prepareDrawingBatch(measure),kind:'generic',min:[-25,-15,0],max:[25,15,40],
    faces:[top,cylinder]};
  const resolved=compileDrawingAnnotations(drawing,plan);
  const shoulder=resolved.contourFeatures.find(feature=>feature.kind==='exterior_shoulder_trace');
  assert.deepEqual(shoulder,{view:'second-cut',kind:'exterior_shoulder_trace',base_top_mm:10,
    shoulder_top_mm:30,outline_ids:['upright','ledge']});
  for(const faces of [[top],[cylinder],[top,{...cylinder,bore_axial_span_mm:[0,30]}]]){
    const unresolved=compileDrawingAnnotations(drawing,{...plan,faces});
    assert.ok(unresolved.unresolvedContours.some(item=>item.outline_ids.includes('upright')));
    assert.ok(!unresolved.contourFeatures.some(feature=>feature.kind==='exterior_shoulder_trace'));
  }
});

test('a turn away from a candidate mouth identifies an opposing solid step',()=>{
  const drawing=structuredClone(sheet);
  const lines=drawing.views[1].contours=[
    edge([-10,-12],[10,-12]),edge([10,-12],[10,12]),edge([10,12],[-10,12]),edge([-10,12],[-10,-12]),
    edge([-7,-4],[7,-4]),edge([-7,-4],[-7,5]),
  ];
  const plan=prepareDrawingBatch(measure);
  const unresolved=()=>compileDrawingAnnotations(drawing,plan).unresolvedContours.some(
    item=>item.view==='section-primary'&&item.profile_axis==='x'&&item.missing==='opposite_wall');
  assert.equal(unresolved(),true);
  lines.push(edge([7,-4],[7,-8]));
  assert.equal(unresolved(),false);
  lines.push(edge([7,-4],[7,2]));
  assert.equal(unresolved(),true);
});

test('dimensions the upper bore depth only from both matching section walls',()=>{
  const drawing=structuredClone(sheet);
  drawing.views[0].contours=drawing.views[0].contours.filter(c=>!c.circle_in_projection_page_mm);
  const lines=drawing.views[2].contours=[
    edge([-20,-6],[20,-6]),edge([-20,-6],[-20,6]),edge([20,-6],[20,6]),
    {...edge([-4,1],[-4,6]),outline_id:'upper-left'},
    {...edge([4,6],[4,1]),outline_id:'upper-right'},
    edge([-4,1],[4,1]),
  ];
  const plan=prepareDrawingBatch({...measure,min_mm:[-20,-15,0],max_mm:[20,15,12]});
  const bore={center_mm:[0,0],stages:[
    {diameter_mm:4,z_mm:[0,7]},
    {diameter_mm:8,z_mm:[7,12],void_above:true},
  ]};
  plan.modelFeatures={bores:[bore]};
  const result=compileDrawingAnnotations(drawing,plan);
  assert.equal(result.contourFeatures.find(f=>f.kind==='counterbore_depth')?.depth_mm,5);
  assert.ok(result.steps.some(s=>s.args.view==='second-cut'&&s.args.section_linear?.mid_x_mm===-4&&
    s.args.section_linear?.length_mm===5));
  assert.ok(result.steps.some(s=>s.args.view==='second-cut'&&s.args.section_between?.prefix==='diameter'&&
    s.args.section_between?.expected_mm===8));
  for(const step of result.steps)assert.doesNotThrow(()=>validateOperation(step.id,step.args));
  drawing.views[0].contours.push({circle_in_projection_page_mm:{center_mm:[0,0],diameter_mm:8}});
  const deduplicated=compileDrawingAnnotations(drawing,plan).steps;
  assert.ok(deduplicated.some(s=>s.args.end_diameter?.diameter_mm===8));
  assert.ok(!deduplicated.some(s=>s.args.section_between?.prefix==='diameter'));
  assert.equal(result.unresolvedContours.some(c=>c.view==='second-cut'&&c.missing==='roof_or_opening'),false);
  const shifted={...plan,creation:{...plan.creation,additional_section:{through_model_point_mm:[0,3,6]}}};
  assert.equal(compileDrawingAnnotations(drawing,shifted).contourFeatures.some(f=>f.kind==='counterbore_depth'),false);
  lines.splice(4,1);
  assert.equal(compileDrawingAnnotations(drawing,plan).contourFeatures.some(f=>f.kind==='counterbore_depth'),false);
});

test('the total stepped blind depth uses the mouth segment and measured floor',()=>{
  const drawing=structuredClone(sheet);
  drawing.views[2].contours=[
    edge([-20,-6],[20,-6]),edge([-20,-6],[-20,6]),edge([20,-6],[20,6]),
    edge([-4,1],[-4,6]),edge([4,6],[4,1]),edge([4,6],[20,6]),
    edge([-2,-3],[2,-3]),
  ];
  const plan=prepareDrawingBatch({...measure,min_mm:[-20,-15,0],max_mm:[20,15,12]});
  plan.modelFeatures={bores:[{center_mm:[0,0],kind:'blind_at_sampled_end',stages:[
    {diameter_mm:4,z_mm:[3,7]},
    {diameter_mm:8,z_mm:[7,12],void_above:true},
  ]}]};
  const depth=()=>compileDrawingAnnotations(drawing,plan).steps.find(s=>s.args.section_between?.expected_mm===9);
  assert.equal(depth()?.args.view,'second-cut');
  drawing.views[2].contours.pop();
  assert.equal(depth(),undefined);
});

test('matches a slot-interrupted bore across both axial sections without a duplicate size',()=>{
  const drawing=structuredClone(sheet);
  const tagged=(id,start,end)=>({...edge(start,end),outline_id:id});
  drawing.views[1].contours=[
    edge([-6,-15],[6,-15]),edge([6,-15],[6,15]),edge([6,15],[-6,15]),edge([-6,15],[-6,-15]),
    tagged('shoulder',[-1,-4],[-1,4]),
    tagged('near-wall',[-3,-4],[-1,-4]),tagged('far-wall',[-3,4],[-1,4]),
  ];
  drawing.views[2].contours=[
    edge([-20,-6],[20,-6]),edge([-20,-6],[-20,6]),edge([20,-6],[20,6]),
    tagged('bore-left',[-4,1],[-4,6]),tagged('bore-right',[4,6],[4,1]),
    edge([-4,1],[4,1]),
    edge([-20,6],[-2,6]),edge([-2,6],[-2,3]),
    tagged('slot-floor',[-2,3],[2,3]),edge([2,3],[2,6]),edge([2,6],[20,6]),
  ];
  const plan=prepareDrawingBatch({...measure,min_mm:[-20,-15,0],max_mm:[20,15,12]});
  plan.modelFeatures={bores:[{center_mm:[0,0],stages:[
    {diameter_mm:4,z_mm:[0,7]},
    {diameter_mm:8,z_mm:[7,12],void_above:true},
  ]}]};
  const unresolved=result=>result.unresolvedContours.some(c=>c.view==='section-primary'&&c.floor_level_mm===-1);
  const result=compileDrawingAnnotations(drawing,plan);
  assert.deepEqual(result.contourFeatures.find(f=>f.kind==='counterbore_interrupted_by_slot'),{
    kind:'counterbore_interrupted_by_slot',views:['section-primary','second-cut'],diameter_mm:8,
    visible_wall_mm:2,slot_depth_mm:3,outline_ids:['near-wall','far-wall'],slot_floor_outline_ids:['slot-floor'],
  });
  assert.equal(unresolved(result),false);
  const displaced={...plan,creation:{...plan.creation,primary_section_point_mm:[1,0,6]}};
  const unproven=compileDrawingAnnotations(drawing,displaced);
  assert.equal(unresolved(unproven),true);
  assert.deepEqual(result.steps,unproven.steps);
  drawing.views[2].contours=drawing.views[2].contours.filter(line=>line.outline_id!=='slot-floor');
  assert.equal(unresolved(compileDrawingAnnotations(drawing,plan)),true);
});

test('anchors coaxial quantity callouts at distinct measured holes',()=>{
  const drawing=structuredClone(sheet);
  for(const [x,y] of [[-12,9],[12,8]]){
    for(const diameter_mm of [8,5]){
      drawing.views[0].contours.push({from_model_operation:true,
        circle_in_projection_page_mm:{center_mm:[x,y],diameter_mm}});
    }
    drawing.views[0].contours.push({from_model_operation:true,
      arc_in_projection_page_mm:{center:[x,y],radius:6,start:[x+6,y],middle:[x,y+6],end:[x-6,y]}});
  }
  const plan=prepareDrawingBatch(measure);
  const leaders=compileDrawingAnnotations(drawing,plan).steps.flatMap(step=>step.args.end_leader??[]);
  assert.deepEqual(leaders.map(({text,center_x_mm,center_y_mm})=>[text,center_x_mm,center_y_mm]),
    [['2 × Ø8',-12,9],['2 × Ø5',12,8]]);
});

test('uses matched cylinder, slot and cap geometry to classify two shoulder traces',()=>{
  const model={...measure,size_mm:[40,30,30],min_mm:[-20,-15,0],max_mm:[20,15,30]};
  let ordinal=0;
  const line=(start,end)=>({...edge(start,end),outline_id:'line-'+(++ordinal)});
  const boundary=[line([-20,-15],[20,-15]),line([20,-15],[20,15]),line([20,15],[-20,15]),line([-20,15],[-20,-15])];
  const caps=[-1,1].map(side=>({from_model_operation:true,arc_in_projection_page_mm:{
    center:[0,0],radius:10,start:[-6,side*8],middle:[0,side*10],end:[6,side*8],
  }}));
  const drawing={views:[
    {name:'base-view',contours:[...boundary,...caps]},
    {name:'section-primary',contours:[...boundary,...[-1,1].flatMap(side=>[
      line([-12,side*10],[5,side*10]),line([-12,side*10],[-12,side*8]),line([-15,side*8],[-12,side*8]),
    ])]},
    {name:'second-cut',contours:[boundary[0],boundary[1],boundary[3],
      line([-20,15],[-6,15]),line([6,15],[20,15]),line([-6,15],[-6,12]),line([6,12],[6,15]),line([-6,12],[6,12])]},
  ]};
  const cylinder={bounds_valid:true,cylinder_diameter_mm:20,cylinder_axis:[0,0,1],
    cylinder_axis_origin_mm:[0,0,20],min_mm:[-10,-10,10],max_mm:[10,10,30]};
  const walls=[-1,1].flatMap(side=>[-1,1].map(x=>({bounds_valid:true,surface_type:'PlaneSurface',
    planar_void_axis:0,planar_void_side:-x,min_mm:[x*6,side===1?4:-8,27],max_mm:[x*6,side===1?8:-4,30]})));
  const plan={...prepareDrawingBatch(model),faces:[cylinder,...walls]};
  const classify=(layout,source)=>compileDrawingAnnotations(layout,source);
  const result=classify(drawing,plan);
  const shoulders=result.contourFeatures.filter(row=>row.kind==='cylindrical_slot_shoulder_trace');
  assert.deepEqual(shoulders.map(row=>[row.slot_width_mm,row.slot_depth_mm]),[[12,3],[12,3]]);
  assert.ok(shoulders.every(row=>row.outline_ids.length===2));
  const withoutWall=classify(drawing,{...plan,faces:plan.faces.slice(0,-1)});
  assert.equal(withoutWall.contourFeatures.filter(row=>row.kind==='cylindrical_slot_shoulder_trace').length,1);
  assert.ok(withoutWall.unresolvedContours.some(row=>row.missing==='opposite_wall'));
});
