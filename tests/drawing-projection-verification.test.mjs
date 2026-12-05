import assert from 'node:assert/strict';
import test from 'node:test';
import {verifyDrawingAxis,verifyDrawingProjection} from '../mcp/drawing-projection-verification.mjs';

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
