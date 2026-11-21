import {test} from 'node:test';
import assert from 'node:assert/strict';
import {reconcileDrawingLayout, suggestDrawingLayout} from '../mcp/drawing-layout.mjs';

const mmpt=n=>n*72/25.4;
const item=(id,bounds_mm,status='measured')=>({id,bounds_mm,status});
const base={sheet:[10,20,220,317],frame:item('frame',[20,25,215,312],'nominal'),title_block:item('title',[100,25,215,80]),views:[item('front',[30,90,100,160])],annotations:[item('dim',[90,150,110,170])]};

test('nominal frame and bounding box overlap remain unverified candidates',()=>{
  const r=reconcileDrawingLayout(base);
  assert.equal(r.status,'unverified');
  assert.deepEqual(r.candidate_overlaps.map(x=>x.object_ids),[['front','dim']]);
  assert.ok(r.unverified.some(x=>x.reason==='nominal_bounds'));
  assert.ok(r.unverified.some(x=>x.object==='visible_geometry_and_print_readability'));
});
test('edge contact is distinct from overlapping area',()=>{
  const r=reconcileDrawingLayout({...base,annotations:[item('dim',[100,90,110,100])]});
  assert.equal(r.candidate_overlaps.length,0);
  assert.deepEqual(r.candidate_contacts[0].object_ids,['front','dim']);
});
test('PDF points, top-left origin and translated CAD sheet compare at 100%',()=>{
  const pdf={width_pt:mmpt(210),height_pt:mmpt(297),origin:'top_left',rotation_degrees:0,objects:[{id:'front',bounds_pt:[mmpt(20),mmpt(157),mmpt(90),mmpt(227)]}]};
  const r=reconcileDrawingLayout({...base,pdf});
  assert.equal(r.pdf_comparison.page_matches,true);
  assert.equal(r.pdf_comparison.objects[0].status,'bounds_match');
  assert.ok(r.unverified.some(x=>x.reason==='pdf_bounds_unavailable'));
  assert.equal(reconcileDrawingLayout({...base,pdf:{...pdf,width_pt:mmpt(297),height_pt:mmpt(210)}}).pdf_comparison.page_matches,false);
  assert.equal(reconcileDrawingLayout({...base,pdf:{...pdf,rotation_degrees:90}}).pdf_comparison.status,'unverified');
});
test('quarter turns use the PDF rotation on explicitly unrotated page boxes',()=>{
  const examples=[
    {rotation_degrees:90,origin:'bottom_left',size:[297,210],bounds:[157,20,227,90]},
    {rotation_degrees:180,origin:'top_left',size:[210,297],bounds:[120,70,190,140]},
    {rotation_degrees:-90,origin:'bottom_left',size:[297,210],bounds:[70,120,140,190]}
  ];
  for(const {rotation_degrees,origin,size,bounds} of examples){
    const pdf={width_pt:mmpt(size[0]),height_pt:mmpt(size[1]),rotation_degrees,origin,
      coordinate_space:'unrotated_page',objects:[{id:'front',bounds_pt:bounds.map(mmpt)}]};
    const {pdf_comparison}=reconcileDrawingLayout({...base,pdf});
    assert.equal(pdf_comparison.page_matches,true);
    assert.equal(pdf_comparison.objects[0].status,'bounds_match');
    assert.equal(pdf_comparison.rotation_degrees,(rotation_degrees+360)%360);
  }
});

test('missing annotations and evidence cannot become a pass',()=>{
  const r=reconcileDrawingLayout({...base,annotations:undefined});
  assert.ok(r.unverified.some(x=>x.object==='annotations'));
  assert.equal(r.status,'unverified');
});
test('tight required A4 retains the format and reports an alternative',()=>{
  const r=suggestDrawingLayout({views:[{id:'v',size_mm:[250,200]}],formats:[{id:'A4',usable_bounds_mm:[0,0,210,297]},{id:'A3',usable_bounds_mm:[0,0,420,297]}],required_format:'A4',scales:[1],clearance_mm:0});
  assert.equal(r.chosen,null);
  assert.equal(r.alternatives[0].format,'A3');
});
