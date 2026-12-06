import assert from 'node:assert/strict';
import test from 'node:test';
import {verifyDrawingAxis,verifyDrawingAxes,verifyDrawingProjection} from '../mcp/drawing-projection-verification.mjs';

const document = {document_id:'doc', revision:13};
const request = {...document,expected_revision:13,view_id:'section',dimension_id:'dim',model_axis:'Z'};
const line = (id,x1,y1,x2,y2) => ({
  outline_id:id,from_model_operation:true,service:false,line_in_projection_page_mm:{start:[x1,y1],end:[x2,y2]},
});
function evidence(){
  return [{
    context:{document},measurement:{valid:true,body_count:1,size_mm:[40,30,12]},
  },{
    document_id:'doc',revision_read_start:13,revision_read_end:13,
    views:[{object_id:'section',scale:1,projected_world_axes:[[0,0],[0,-1],[1,0]],contours:[
      line('bottom',-6,-15,-6,15),line('top',6,-15,6,15),line('side',-6,-15,6,-15),
      {...line('symbol',-100,-20,100,20),service:true},
    ]}],
    dimensions:[{object_id:'dim',native_type:'LinearDimension',value_type:'AutoCount',manual_value_correction:false,value:12,
      linked_outline_ids:['bottom','top']}],
  }];
}

test('a projected extent is checked against the model and both native supports',()=>{
  const result=verifyDrawingProjection(request,...evidence());
  assert.equal(result.verification,'verified');
  assert.equal(result.expected_mm,12);
  assert.equal(result.measured_mm,12);
  assert.deepEqual(result.supports,['bottom','top']);
});

test('scaled contours are converted to model units without scaling the native nominal',()=>{
  for(const scale of [0.5,2]){
    const [model,layout]=evidence();
    const view=layout.views[0];
    view.scale=scale;
    view.projected_world_axes=view.projected_world_axes.map(axis=>axis.map(value=>value*scale));
    for(const contour of view.contours){
      const line=contour.line_in_projection_page_mm;
      line.start=line.start.map(value=>value*scale);
      line.end=line.end.map(value=>value*scale);
    }
    const report=verifyDrawingProjection(request,model,layout);
    assert.equal(report.verification,'verified');
    assert.equal(report.measured_mm,12);
    assert.equal(report.nominal_mm,12);
    assert.equal(report.sheet_span_mm,12*scale);
    assert.equal(report.view_scale,scale);
    model.measurement.size_mm[2]=16;
    assert.equal(verifyDrawingProjection(request,model,layout).reason,'STALE_PROJECTION_SPAN');
    view.scale=1;
    assert.equal(verifyDrawingProjection(request,model,layout).verification,'incomplete');
  }
});

test('bores and arcs contribute their true spans while both supports remain native straight lines',()=>{
  const [model,layout]=evidence();
  const contours=layout.views[0].contours;
  contours.push({outline_id:'bore',from_model_operation:true,circle_in_projection_page_mm:{
    center_mm:[1,0],diameter_mm:4,
  }});
  assert.equal(verifyDrawingProjection(request,model,layout).verification,'verified');
  const nativeArc={outline_id:'arc',from_model_operation:true,arc_in_projection_page_mm:{
    center:[0,0],radius:7,start:[0,-7],middle:[Math.sqrt(24),5],end:[0,7],
  }};
  contours.push(nativeArc);
  // The sweep reaches X=7 between the start and middle samples. It cannot be ignored.
  const result=verifyDrawingProjection(request,model,layout);
  assert.equal(result.measured_mm,13);
  assert.equal(result.reason,'DIMENSION_SUPPORTS_DO_NOT_SPAN_PROJECTION');
  nativeArc.arc_in_projection_page_mm.middle=[0,0];
  assert.equal(verifyDrawingProjection(request,model,layout).reason,'SUPPORTED_PROJECTED_MODEL_CONTOURS_REQUIRED');
});

test('a scaled native arc endpoint is verified at the real extreme with its own outline link',()=>{
  const [model,layout]=evidence();
  model.measurement.size_mm[2]=13;
  const view=layout.views[0];
  view.projected_world_axes=[[0,0],[0,-0.5],[0.5,0]];
  view.scale=.5;
  view.contours=[
    line('bottom',-3,-7.5,-3,7.5),
    {outline_id:'arc',from_model_operation:true,arc_in_projection_page_mm:{
      center:[0,0],radius:3.5,start:[0,-3.5],middle:[3.5,0],end:[0,3.5],
    }},
  ];
  const dimension=layout.dimensions[0];
  dimension.linked_outline_ids=['bottom','arc'];
  dimension.value=13;
  dimension.linear_node_supports=[{outline_id:'bottom',point_model_mm:[-6,0]},
                                  {outline_id:'arc',point_model_mm:[7,0]}];
  const result=verifyDrawingProjection(request,model,layout);
  assert.equal(result.verification,'verified');
  assert.equal(result.measured_mm,13);
  assert.deepEqual(result.node_supports,dimension.linear_node_supports);
  dimension.linear_node_supports[1].point_model_mm=[7,1];
  assert.equal(verifyDrawingProjection(request,model,layout).reason,'DIMENSION_SUPPORTS_DO_NOT_SPAN_PROJECTION');
  dimension.linear_node_supports[1]={outline_id:'bottom',point_model_mm:[7,0]};
  assert.equal(verifyDrawingProjection(request,model,layout).reason,'NATIVE_DIMENSION_NODES_UNCONFIRMED');
  dimension.linear_node_supports=null;
  assert.equal(verifyDrawingProjection(request,model,layout).verification,'incomplete');
});

test('stale geometry, an incorrect nominal and a manual value yield distinct outcomes',()=>{
  const [model,layout]=evidence();
  model.measurement.size_mm[2]=16;
  assert.equal(verifyDrawingProjection(request,model,layout).reason,'STALE_PROJECTION_SPAN');
  model.measurement.size_mm[2]=12;
  layout.dimensions[0].value=10;
  assert.equal(verifyDrawingProjection(request,model,layout).reason,'WRONG_DIMENSION_NOMINAL');
  layout.dimensions[0].value_type='Manual';
  assert.equal(verifyDrawingProjection(request,model,layout).verification,'incomplete');
});

test('missing, unrelated and duplicate supports stay unverified',()=>{
  const [model,layout]=evidence();
  for(const supports of [[],['bottom','side'],['bottom','bottom'],['bottom','unknown']]){
    layout.dimensions[0].linked_outline_ids=supports;
    assert.equal(verifyDrawingProjection(request,model,layout).verification,'incomplete');
  }
  assert.equal(verifyDrawingProjection({...request,model_axis:'X'},model,layout).verification,'incomplete');
  layout.revision_read_end++;
  assert.throws(()=>verifyDrawingProjection(request,model,layout),/DRAWING_PROJECTION_REVISION_MISMATCH/);
});

test('automatic discovery reports only dimensions with two extreme supports in the same view',()=>{
  const [model,layout]=evidence();
  layout.views.unshift({...layout.views[0],object_id:'different-section',
    contours:layout.views[0].contours.map(row=>({...row,outline_id:'other-'+row.outline_id}))});
  const report=verifyDrawingAxis(request,model,layout);
  assert.equal(report.verification,'verified');
  assert.deepEqual(report.observations.map(row=>row.view_id),['section']);
  layout.dimensions[0].manual_value_correction=true;
  assert.equal(verifyDrawingAxis(request,model,layout).verification,'incomplete');
});

test('the all-axis proof preserves incomplete and mismatched axes alongside verified ones',()=>{
  const [model,layout]=evidence();
  const all={document_id:'doc',expected_revision:13,model_axis:'ALL'};
  const first=verifyDrawingAxes(all,model,layout);
  assert.equal(first.verification,'incomplete');
  assert.deepEqual(first.axes.map(row=>[row.model_axis,row.verification]),[
    ['X','incomplete'],['Y','incomplete'],['Z','verified'],
  ]);
  model.measurement.size_mm[2]=16;
  const second=verifyDrawingAxes(all,model,layout);
  assert.equal(second.verification,'mismatch');
  assert.equal(second.axes[2].observations[0].reason,'STALE_PROJECTION_SPAN');
});

test('external projection uses only its native source receipt and retains both revisions',()=>{
  const [drawingModel,layout]=evidence();
  layout.projection_models={section:{source_document_id:'external',source_revision:5,
    measurement:{valid:true,body_count:1,size_mm:[50,34,12]}}};
  drawingModel.measurement.size_mm[2]=19;
  const report=verifyDrawingProjection(request,drawingModel,layout);
  assert.equal(report.verification,'verified');
  assert.equal(report.source_document_id,'external');
  assert.equal(report.source_revision,5);
  assert.equal(report.revision,13);
  layout.projection_models.section.measurement.size_mm[2]=16;
  assert.equal(verifyDrawingAxis(request,null,layout).observations[0].reason,'STALE_PROJECTION_SPAN');
  layout.projection_models.section={reason:'OPEN_PROJECTION_SOURCE_REQUIRED'};
  assert.equal(verifyDrawingProjection(request,drawingModel,layout).reason,'OPEN_PROJECTION_SOURCE_REQUIRED');
  assert.equal(verifyDrawingAxis(request,null,layout).reason,'OPEN_PROJECTION_SOURCE_REQUIRED');
  delete layout.projection_models.section;
  assert.equal(verifyDrawingProjection(request,drawingModel,layout).reason,'PROJECTION_SOURCE_UNCONFIRMED');
});
