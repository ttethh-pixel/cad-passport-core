import assert from 'node:assert/strict';
import test from 'node:test';
import {placeDrawingAnnotations} from '../mcp/annotation-layout.mjs';

const creation={end_position_mm:[100,100],additional_section:{name:'second-cut'}};
const layout={sheet_bounds_mm:[0,0,200,200],views:[{name:'base-view',scale:1,contours:[]}]};
const leader=(x,y)=>({id:'add_end_leader',args:{view:'base-view',end_leader:{
  center_x_mm:x,center_y_mm:y,diameter_mm:10,angle_deg:0,offset_x_mm:20,offset_y_mm:10,
  text:'2 × Ø10',arrow_style:'filled',
}}});

test('moves a colliding leader shelf while retaining the circle and arrow attachment',()=>{
  const steps=[leader(0,0),leader(9,1)];
  const {steps:moved,evidence}=placeDrawingAnnotations(steps,layout,creation);
  assert.ok(evidence.before.some(pair=>pair.components.some(([a,b])=>a==='text'&&b==='text')));
  assert.equal(evidence.after.length,0);
  assert.ok(evidence.adjusted_operations.length);
  for(const [i,{args:{end_leader:result}}] of moved.entries()){
    const original=steps[i].args.end_leader;
    assert.deepEqual({...result,offset_x_mm:original.offset_x_mm,offset_y_mm:original.offset_y_mm},original);
  }
  assert.equal(steps[0].args.end_leader.offset_y_mm,10);
});

test('counts an unresolved attachment and retains its original operation',()=>{
  const unknown={id:'add_section_linear_dimension',args:{view:'base-view',section_linear:{
    mid_x_mm:10,mid_y_mm:10,length_mm:10,offset_mm:9,
  }}};
  const {steps,evidence}=placeDrawingAnnotations([unknown],layout,creation);
  assert.deepEqual(steps,[unknown]);
  assert.equal(evidence.assessed,0);
  assert.deepEqual(evidence.unassessed,[1]);
});

test('moves a callout whose text crosses a visible pitch centerline',()=>{
  const circle={id:'add_pitch_circle_dimension',args:{view:'base-view',pitch_circle:{
    center_x_mm:0,center_y_mm:0,diameter_mm:70,angle_deg:145,offset_mm:12,show_centerline:true,
  }}};
  const result=placeDrawingAnnotations([circle,leader(0,0)],layout,creation);
  assert.ok(result.evidence.before.some(pair=>pair.components.some(([a,b])=>a==='text'&&b==='centerline')));
  assert.ok(!result.evidence.after.some(pair=>pair.components.some(([a,b])=>a==='text'&&b==='centerline')));
});

test('keeps shared extension datums that only touch the tips of arrows',()=>{
  const dimension=(x,offset)=>({id:'add_section_linear_dimension',args:{view:'base-view',section_linear:{
    mid_x_mm:x,mid_y_mm:5,length_mm:10,direction:'vertical',offset_mm:offset,
  }}});
  const contours=[0,10].map(x=>({line_in_projection_page_mm:{start:[x,0],end:[x,10]}}));
  const snapshot={...layout,views:[{...layout.views[0],contours}]};
  const steps=[dimension(0,30),dimension(10,10)];
  const result=placeDrawingAnnotations(steps,snapshot,creation);
  assert.equal(result.evidence.assessed,2);
  assert.deepEqual(result.evidence.before,[]);
  assert.deepEqual(result.evidence.adjusted_operations,[]);
});

test('uses a narrow gap for an external dimension before its lines enter the title block',()=>{
  const contours=[0,-17].map(y=>({line_in_projection_page_mm:{start:[-10,y],end:[10,y]}}));
  const snapshot={...layout,title_block_bounds_candidate:{bounds_mm:[50,10,150,79.5]},
    views:[{...layout.views[0],contours}]};
  const source={id:'add_section_linear_dimension',args:{view:'base-view',section_linear:{
    mid_x_mm:0,mid_y_mm:0,length_mm:20,direction:'horizontal',offset_mm:25,
  }}};
  const result=placeDrawingAnnotations([source],snapshot,creation);
  assert.ok(result.evidence.before.some(conflict=>conflict.annotations.includes('title-block')));
  assert.deepEqual(result.evidence.after,[]);
  assert.deepEqual(result.steps[0].args.section_linear,{...source.args.section_linear,offset_mm:19});
});

test('allows for native ink on a vertical size drawn close to the A3 frame',()=>{
  const snapshot={...layout,sheet_bounds_mm:[0,0,420,297],
    frame_bounds_candidate:{bounds_mm:[20,5,415,292]},
    views:[{name:'second-cut',scale:1,contours:[
      {line_in_projection_page_mm:{start:[45,-50],end:[60,-50]}},
      {line_in_projection_page_mm:{start:[10,50],end:[15,50]}},
    ]}]};
  const plan={...creation,additional_section:{name:'second-cut',position_mm:[295,220]}};
  const original={view:'second-cut',section_between:{
    first:{mid_x_mm:52.5,mid_y_mm:-50,length_mm:15,direction:'horizontal',end:false},
    second:{mid_x_mm:12.5,mid_y_mm:50,length_mm:5,direction:'horizontal',end:false},
    expected_mm:100,offset_mm:-74,
  }};
  const result=placeDrawingAnnotations([{id:'add_section_between_dimension',args:original}],snapshot,plan);
  assert.ok(result.evidence.before.some(conflict=>conflict.annotations.includes('sheet-frame')));
  assert.deepEqual(result.evidence.after,[]);
  const {offset_mm,...other}=result.steps[0].args.section_between;
  assert.ok(offset_mm > -74);
  assert.deepEqual(other,{first:original.section_between.first,second:original.section_between.second,expected_mm:100});
});

test('rotates a concentric radial dimension within its measured supporting arc',()=>{
  const point=(radius,degrees)=>[radius*Math.cos(degrees*Math.PI/180),radius*Math.sin(degrees*Math.PI/180)];
  const arcs=[10,18].map(radius=>({center:[0,0],radius,start:point(radius,115),
    middle:point(radius,180),end:point(radius,245)}));
  const snapshot={...layout,views:[{...layout.views[0],contours:arcs.map(arc=>({arc_in_projection_page_mm:arc}))}]};
  const steps=arcs.map(arc=>({id:'add_end_radial_dimension',args:{view:'base-view',end_radial:{
    center_x_mm:0,center_y_mm:0,radius_mm:arc.radius,
    start_x_mm:arc.start[0],start_y_mm:arc.start[1],end_x_mm:arc.end[0],end_y_mm:arc.end[1],
    angle_deg:180,offset_mm:14,
  }}}));
  const {steps:placed,evidence}=placeDrawingAnnotations(steps,snapshot,creation);
  assert.ok(evidence.before.length);
  assert.deepEqual(evidence.after,[]);
  const angles=placed.map(({args:{end_radial}})=>end_radial.angle_deg);
  assert.notEqual(angles[0],angles[1]);
  placed.forEach(({args:{end_radial}},index)=>{
    const {angle_deg,offset_mm,...support}=end_radial;
    const {angle_deg:originalAngle,offset_mm:originalOffset,...originalSupport}=steps[index].args.end_radial;
    assert.ok(angle_deg>115&&angle_deg<245);
    assert.deepEqual(support,originalSupport);
  });
});
