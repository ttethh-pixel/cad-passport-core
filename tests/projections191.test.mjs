import test from 'node:test';
import assert from 'node:assert/strict';
import {projectionHypotheses} from '../mcp/vision/projections.mjs';

const sheet=()=>({views:[],segments:[],circles:[]});
function line(g,a,b,layer='outer'){
 const axis=a[0]===b[0]?'y':a[1]===b[1]?'x':'oblique';
 const id='S'+(1+g.segments.length);
 g.segments.push({a,b,id,layer,axis});
 return id;
}
function view(g,x,y,w,h){
 const id='V'+(1+g.views.length);
 g.views.push({id,box:[x-2,y-2,w+4,h+4]});
 const points=[[x,y],[x+w,y],[x+w,y+h],[x,y+h]];
 points.forEach((p,i)=>line(g,p,points[(i+1)%4]));
}
function three(depth=60){
 const g=sheet();
 view(g,10,10,120,40);
 view(g,10,90,120,60);
 view(g,200,10,depth,40);
 return g;
}
test('aligned views give local coordinate hypotheses without changing source geometry',()=>{
 const g=three(),saved=structuredClone(g);
 const p=projectionHypotheses(g);
 assert.deepEqual(g,saved);
 assert.equal(p.status,'review');
 assert.equal(p.units,'source_px');
 assert.equal(p.layout_candidates.length,1);
 assert.deepEqual(p.layout_candidates[0].depth_px,[60,60]);
 assert.deepEqual(p.layout_candidates[0].extent_px,[120,60,40]);
 assert.equal(p.links.filter(l=>l.status==='candidate').length,2);
 for(const [role,axes] of [['front','XZ'],['plan','XY'],['side','YZ']]){
  const v=p.views.find(v=>v.id===p.layout_candidates[0][role]);
  assert.equal(v.kind_hint,'possible_'+role);
  assert.equal(v.axes.join(''),axes);
 }
});
test('a shared width cannot excuse an inconsistent depth or a changed scale',()=>{
 const p=projectionHypotheses(three(90));
 assert.ok(p.warnings.includes('CHECK_DEPTH'));
 assert.equal(p.layout_candidates[0].extent_px,undefined);
 assert.ok(p.views.every(v=>v.axes===null));
 const g=sheet();
 view(g,10,10,100,30);
 view(g,35,100,50,30);
 g.circles.push({center:[60,115],radius:10});
 line(g,[50,10],[50,40],'hidden');
 line(g,[70,10],[70,40],'hidden');
 const q=projectionHypotheses(g);
 assert.equal(q.status,'insufficient');
 assert.ok(q.warnings.includes('CHECK_VIEW_SCALE_OR_SPAN'));
 assert.equal(q.features[0].evidence.length,0);
});
test('thick outlines use centre spans while source crop boxes retain outer ink',()=>{
 const g=three();
 for(const x of [10,200]){
  const w=x===10?120:60;
  for(const y of [11,12,48,49])line(g,[x,y],[x+w,y]);
 }
 const p=projectionHypotheses(g);
 assert.equal(p.views.find(v=>v.kind_hint==='possible_front').box[3],40);
 assert.deepEqual(p.layout_candidates[0].extent_px,[120,60,38]);
});
test('two projected hidden walls still allow a blind recess',()=>{
 const g=three();
 g.circles.push({center:[70,120],radius:10,layer:'inner'});
 const a=line(g,[60,49],[60,11],'hidden');
 const b=line(g,[80,11],[80,49],'hidden');
 const f=projectionHypotheses(g).features[0];
 assert.equal(f.kind_hint,'possible_bore');
 assert.deepEqual(f.evidence[0].segments,[a,b]);
 assert.equal(f.normal_axis,'Z');
 assert.ok(f.alternatives.includes('blind_recess'));
 assert.equal(f.status,'review');
});
test('a single tangent, witness, nonoverlapping walls and a leader never corroborate a hole',()=>{
 const g=three();
 g.circles.push({center:[70,120],radius:10});
 line(g,[60,10],[60,25],'hidden');
 line(g,[80,30],[80,50],'hidden');
 for(const layer of ['extension','leader','axis','hatch','dimension'])line(g,[80,10],[80,50],layer);
 const f=projectionHypotheses(g).features[0];
 assert.equal(f.kind_hint,'unresolved_circle');
 assert.deepEqual(f.evidence,[]);
});
test('a side circle maps to horizontal edges, without turning a visible rim into a confirmed boss',()=>{
 const g=three();
 g.circles.push({center:[230,30],radius:10});
 line(g,[10,20],[130,20],'inner');
 line(g,[130,40],[10,40],'inner');
 const f=projectionHypotheses(g).features[0];
 assert.equal(f.kind_hint,'possible_cylindrical_step');
 assert.equal(f.normal_axis,'X');
 assert.ok(f.alternatives.includes('boss'));
});
test('overlapping regions cannot double-count a view, merged projections split at the gap',()=>{
 const g=three();
 g.views=[{id:'A',box:[0,0,270,170]},{id:'B',box:[0,80,140,80]}];
 g.circles.push({center:[70,120],radius:10});
 const p=projectionHypotheses(g);
 assert.equal(p.views.length,3);
 assert.equal(p.features.length,1);
 assert.equal(p.layout_candidates.length,1);
});
test('multiple consistent layouts preserve ambiguity, missing geometry gives no inferred views',()=>{
 const g=three();
 view(g,10,210,120,60);
 const p=projectionHypotheses(g);
 assert.ok(p.layout_candidates.filter(l=>l.status==='candidate').length>1);
 assert.ok(p.views.every(v=>v.axes===null));
 assert.ok(p.warnings.includes('CHECK_VIEW_ASSIGNMENT'));
 assert.equal(projectionHypotheses({views:g.views}).status,'insufficient');
});
test('section strokes and oblique outlines carry hints, never an orthographic link to axonometry',()=>{
 const g=sheet();
 view(g,20,30,80,40);
 for(const x of [30,40,50])line(g,[x,30],[x+40,70],'hatch');
 g.views.push({id:'iso',box:[20,100,81,81]});
 line(g,[20,140],[60,100]);
 line(g,[60,100],[100,140]);
 line(g,[100,140],[60,180]);
 line(g,[60,180],[20,140]);
 const p=projectionHypotheses(g);
 assert.ok(p.views.some(v=>v.kind_hint==='possible_section'));
 assert.ok(p.views.some(v=>v.kind_hint==='possible_axonometric'));
 assert.equal(p.links.length,0);
});
