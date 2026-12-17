import assert from 'node:assert/strict';
import test from 'node:test';
import {describeDrawingConflicts,drawingInkClearance,repairRenderedDrawing,selectSavedDrawingPage,tryDrawingView} from '../mcp/drawing-presentation.mjs';

const pair=(kind,shared_pixels)=>({kind,shared_pixels,object_ids:['width','bore'],bounds_mm:[10,20,11,20]});
function layout(overlaps){
  return {page_name:'Test sheet',
    dimensions:[
      {object_id:'width',native_type:'LinearDimension',value:84,linear_offset_mm:-10,linked_outline_ids:['left','right'],
        frame_placement:'candidate_inside',title_block_placement:'candidate_clear'},
      {object_id:'bore',native_type:'CircularDimension',value:13,linked_outline_ids:['circle']}
    ],views:[{object_id:'top',name:'Top',contours:[{outline_id:'left'},{outline_id:'circle'}]}],
    rendered_annotation_ink:{status:'checked',pixels_per_mm:5,overlaps}
  };
}

test('reports line contacts and single pixels with view and position, and distinguishes no overlap from measured clearance',()=>{
  const start=layout([pair('straight_contact',3),pair('point_contact',1)]);
  assert.deepEqual(describeDrawingConflicts(start).map(p=>[p.kind,p.bounds_mm,p.views[0].name,p.dimensions.map(d=>d.value)]),
    [['straight_contact',[10,20,11,20],'Top',[84,13]],['point_contact',[10,20,11,20],'Top',[84,13]]]);
  assert.equal(drawingInkClearance(start).status,'contact_detected');
  assert.equal(drawingInkClearance(layout([])).status,'positive_gap_not_measured');
});

test('does not accept moving a dimension when any nominal or native support has changed',async()=>{
  const first=layout([pair('straight_contact',3)]);
  const moved=[];
  const result=await repairRenderedDrawing(first,async(target,offset)=>{
    moved.push(offset);
    assert.equal(target.object_id,'width');
    if(offset===-10)return first;
    const invalid=layout([]);
    invalid.dimensions[1].linked_outline_ids=['another-circle'];
    return invalid;
  });
  assert(moved.length>1);
  assert.equal(moved.at(-1),-10);
  assert.deepEqual(result.repairs,[]);
  assert.equal(result.layout,first);
});

test('keeps the native display failure separate from materialization of the drawing',async()=>{
  const failed=await tryDrawingView(async()=>{throw Error('DRAWING_2D_VIEW_OPEN_FAILED: T-FLEX returned no view');});
  assert.deepEqual(failed,{status:'failed',displayed:false,error:{message:'DRAWING_2D_VIEW_OPEN_FAILED: T-FLEX returned no view'}});
  assert.equal((await tryDrawingView(async()=>({status:'succeeded'}))).displayed,true);
});

test('selects an existing sheet only by its name or unique inventory entry',()=>{
  assert.deepEqual(selectSavedDrawingPage(['Лист 1']),{page_name:'Лист 1',pages:['Лист 1']});
  assert.deepEqual(selectSavedDrawingPage(['Лист 1','Лист 2'],'Лист 2'),{page_name:'Лист 2',pages:['Лист 1','Лист 2']});
  assert.equal(selectSavedDrawingPage(['Лист 1','Лист 2']).error,'DRAWING_PAGE_AMBIGUOUS');
  assert.equal(selectSavedDrawingPage(['Лист 1'],'Лист 3').error,'DRAWING_PAGE_NOT_FOUND');
  assert.equal(selectSavedDrawingPage(undefined,'Лист 1').error,'DRAWING_SHEET_INVENTORY_UNAVAILABLE');
});
