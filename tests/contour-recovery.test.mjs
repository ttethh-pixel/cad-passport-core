import test from 'node:test';
import assert from 'node:assert/strict';
import {contourRecovery} from '../mcp/vision/contour-recovery.mjs';

const a=[-4,-2],b=[4,-2],c=[4,2],d=[-4,2];
const edges=[[a,b],[d,c],[a,d],[c,b]];
const draft=(points,kind='pocket')=>({ops:[['block',40,30,10],[kind,3,points,'max'],['hole',2,12,8]],
 size_mm:[40,30,10],unresolved:['Проверить допуск.']});
const layout={status:'candidate',plan:'P',front:'F',side:'S'};
const view=(id,...box)=>({id,box,boundaries:[]});
function sheet(){
 return {roles:{layout},material:{views:[view('P',10,100,200,150),view('F',10,10,200,50),view('S',240,10,150,50)]}};
}
function circle(){
 const s=sheet();
 s.material.bores=[{view:'P',kind:'blind_bore',diameter_px:30,center_px:[110,175],
  evidence:['F','S'].map(view=>({view,wall_ids:['a','b'],depth_px:15,entry:'max',floor:'floor'}))}];
 return s;
}
function square(){
 const s=sheet();
 function edge(i,axis,coordinate_px,left,right,layer='inner'){
  s.material.views[i].boundaries.push({axis,coordinate_px,interval_px:[left,right],layer});
 }
 for(const u of [90,130])edge(0,'y',u,165,185);
 for(const v of [165,185])edge(0,'x',v,90,130);
 for(const [i,x,l,r,end] of [[1,10,90,130,210],[2,240,305,325,390]]){
  edge(i,'x',10,x,l);edge(i,'x',10,r,end);
  edge(i,'y',l,10,25,'hidden');edge(i,'y',r,10,25,'hidden');edge(i,'x',25,l,r,'hidden');
 }
 return s;
}

test('join all explicit line segments in one closed walk, preserving unrelated work and source',()=>{
 const original=draft(edges),before=structuredClone(original);
 const result=contourRecovery({},original);
 assert.equal(result.changed,true);
 assert.ok(result.evidence.review_only&&!result.evidence.pixel_estimate);
 assert.deepEqual(result.plan.ops,draft([a,b,c,d]).ops);
 assert.equal(result.plan.unresolved[0],original.unresolved[0]);
 assert.deepEqual(original,before);
 assert.equal(contourRecovery({},result.plan).changed,false);
 const profile=contourRecovery({},{ops:[['profile',4,edges]]});
 assert.deepEqual(profile.plan.ops,[['profile',4,[a,b,c,d]]]);
});
test('a missing side, duplicate, branch, disconnected loop, crossing or slight gap is never bridged',()=>{
 for(const p of [edges.slice(0,-1),[...edges,edges[0]],[...edges,[a,c]],
  [...edges,[[8,0],[10,0]],[[10,0],[9,4]],[[9,4],[8,0]]],[[a,c],[c,b],[b,d],[d,a]],
  [...edges.slice(0,-1),[c,[4,-1.9999]]]]){
  const plan=draft(p),result=contourRecovery({},plan);
  assert.equal(result.plan,plan);
  assert.equal(result.evidence.issues[0].op,2);
  assert.equal(result.evidence.issues[0].reason,'EDGE_LOOP');
 }
});
test('only explicit rectangles carry both axis limits without projection evidence',()=>{
 const result=contourRecovery({},draft(['rect',a,c]));
 assert.deepEqual(result.plan.ops,draft([a,b,c,d]).ops);
 for(const p of [[a,c],[[0,0]],['rect',a,b],[],[a,b,c,d],[a,b,c,d,a],null]){
  const plan=draft(p);
  assert.equal(contourRecovery({},plan).plan,plan);
 }
});
test('incomplete pocket agrees with a closed rectangle and both elevations',()=>{
 for(const p of [[a,c],[[0,0]]]){
  const r=contourRecovery(square(),draft(p));
  assert.deepEqual(r.plan.ops,draft([a,b,c,d]).ops);
  assert.equal(r.evidence.changes[0].method,'projected_rectangle');
  assert.ok(r.evidence.pixel_estimate);
 }
 const broken=square();broken.material.views[2].boundaries.pop();
 assert.equal(contourRecovery(broken,draft([a,c])).changed,false);
 assert.equal(contourRecovery(square(),draft([b,c])).changed,false);
 assert.equal(contourRecovery(square(),draft([a,c],'boss')).changed,false);
});
test('one point becomes a round recess only with independent depth, diameter, centre and entry checks',()=>{
 const plan=draft([[0,0]]),before=structuredClone(plan);
 const r=contourRecovery(circle(),plan);
 assert.deepEqual(r.plan.ops,[plan.ops[0],['blind',6,0,0,3,'max'],plan.ops[2]]);
 assert.equal(r.evidence.changes[0].method,'projected_bore');
 assert.deepEqual(plan,before);
 const incomplete=circle();incomplete.material.bores[0].evidence.pop();
 assert.equal(contourRecovery(incomplete,plan).changed,false);
 for(const bad of [draft([[1,0]]),draft([[0,0]],'boss'),draft([[0,0],[1,1]])])
  assert.equal(contourRecovery(circle(),bad).changed,false);
 plan.ops[1][3]='min';
 assert.equal(contourRecovery(circle(),plan).changed,false);
 plan.ops[1][3]='max';plan.ops[1][1]=4;
 assert.equal(contourRecovery(circle(),plan).changed,false);
});
test('ambiguous cross-view interpretation, constraints and indexed corners veto automatic repair',()=>{
 const both=square();both.material.bores=circle().material.bores;
 assert.equal(contourRecovery(both,draft([[0,0]])).changed,false);
 for(const plan of [{...draft(edges),constraints:[{}]},{...draft(edges),evidence:[{op:2}]},
  {ops:[['profile',4,edges,[[0,'fillet',1]]]]},null,{},draft([])]){
  assert.equal(contourRecovery({},plan).plan,plan);
 }
});
test('repair a crossed perimeter by reordering measured vertices only, with a shared scale and datum',()=>{
 const views=Object.fromEntries(['plan','front','side'].map(k=>[k,{id:layout[k],score:.96}]));
 const points=[[-20,-15],[20,-15],[20,7],[12,15],[-20,15]];
 const seed={origin:'sheet_outline',view:'P',frame:'plan',size_px:[200,150,50],
  preview:{status:'review',views},ops_px:[['profile',50,points.map(([x,y])=>[x*5,y*5])]]};
 const s={...sheet(),hypotheses:[seed]};
 const p={size_mm:[40,30,10],ops:[['profile',10,[0,2,1,3,4].map(i=>points[i])],['hole',3,0,0]]};
 const r=contourRecovery(s,p);
 assert.deepEqual(r.plan.ops,[['profile',10,points],p.ops[1]]);
 assert.equal(r.evidence.changes[0].method,'outline_order');
 assert.equal(r.evidence.pixel_estimate,false);
 const moved=structuredClone(p);
 moved.ops[0][2]=moved.ops[0][2].map(([x,y])=>[x+.2,y]);
 assert.equal(contourRecovery(s,moved).changed,false);
 assert.equal(contourRecovery(s,p,[{kind:'overall',axis:'Z',nominal_mm:12}]).changed,false);
 for(const mutate of [q=>q.size_px[1]+=4,q=>q.preview.views.side.score=.5,q=>q.ops_px[0][2].pop(),
  q=>q.ops_px[0][2][2][1]+=5]){
  const q=structuredClone(seed);mutate(q);
  assert.equal(contourRecovery({...s,hypotheses:[q]},p).changed,false);
 }
 assert.equal(contourRecovery({...s,hypotheses:[seed,seed]},p).changed,false);
});
