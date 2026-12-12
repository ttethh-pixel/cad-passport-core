import {test} from 'node:test';
import assert from 'node:assert/strict';
import {profile,revolved,origins} from '../mcp/vision/profiles.mjs';
import {compile} from '../mcp/vision/compiler.mjs';
import {supports} from '../mcp/vision/supports.mjs';
import {projection,geometry} from '../mcp/vision/checks.mjs';
import {solve} from '../mcp/vision/solver.mjs';
import {semantics} from '../mcp/vision/layers.mjs';
const views=['front','right'].map(id=>({id,kind:'view',reviewed:true,box:[0,0,500,500]}));
const feature=(id,params)=>({id,view_ids:['front','right'],parameters:Object.fromEntries(Object.entries(params).map(([k,value])=>[k,{value,status:'confirmed',unit:k==='n'?'pcs':'mm'}]))});
const record=(...features)=>({body:{features,passport:{views}},audit:{}});
const ir={coordinate_system:{origin:'center',axes:'XYZ'},body_count:1,size_mm:[100,60,8],
 construction:[{feature_id:'stock',type:'block',size:['stock.x','stock.y','stock.z']},
 {feature_id:'bolt',type:'pattern',through:true,diameter:'bolt.d',center:[0,0],count:'bolt.n',pcd:'bolt.p'}]};
const stock=feature('stock',{x:100,y:60,z:8}),bolt=feature('bolt',{d:6,n:4,p:40});
test('closed profiles check orientation, arc area, bounds and invalid corners',()=>{
 const points=[[0,0],[20,0],[20,10],[0,10]];
 const q=profile({points,corners:[{type:'fillet',mm:2,index:1}]});
 assert.equal(q.orientation,'ccw');
 assert.ok(Math.abs(q.area_mm2-(196+Math.PI))<1e-6);
 assert.equal(profile({points:[...points].reverse()}).orientation,'cw');
 assert.equal(profile({points,corners:[{type:'chamfer',mm:2,index:0}]}).area_mm2,198);
 assert.throws(()=>profile({points,corners:[{type:'fillet',mm:11,index:3}]}));
 assert.throws(()=>profile({points:[[0,0],[20,20],[3,19],[21,1]]}));
});
test('origin alternatives retain distinct feasible solutions',()=>{
 assert.equal(origins({distance:9,span:30}).status,'ambiguous');
 assert.equal(origins({distance:9,span:30,reference:'max'}).value,21);
 assert.equal(origins({distance:2,span:30,extent:8,reference:'min'}).status,'outside');
});
test('axial regions keep a floor, taper and both diameters',()=>{
 const stations=[[0,16,0],[3,16,0],[3,16,6],[10,20,6]];
 const p=revolved(stations);
 assert.deepEqual(p.intervals.map(x=>x.center),['material','void']);
 const r=record(feature('a',{d:16,h:3,b:6,z:10,o:20}));
 const q=compile(r,{...ir,size_mm:[20,20,10],construction:[{type:'revolved',feature_id:'a',stations:[[0,'a.d',0],['a.h','a.d',0],['a.h','a.d','a.b'],['a.z','a.o','a.b']]}]});
 assert.deepEqual(q.issues,[]);
 assert.equal(q.steps.at(-1).id,'boolean');
});
test('pattern checks stock, collisions, quantity, source, feature coverage and envelope',()=>{
 const q=compile(record(stock,bolt),ir);
 assert.deepEqual(q.issues,[]);assert.equal(q.hole_count,4);
 assert.equal(q.steps.length,9);
 for(const [p,code] of [[60,'HOLE_OUTSIDE'],[5,'HOLE_COLLISION']]){
  const out=compile(record(stock,feature('bolt',{d:6,n:4,p})),ir);
  assert.ok(out.issues.some(v=>v.code===code));
 }
 const fail=compile(record(stock,bolt),{...ir,construction:[{...ir.construction[0],size:[90,'stock.y','stock.z']}]});
 for(const code of ['UNBOUND_LITERAL','UNUSED_PARAMETER','FEATURE_NOT_BUILT','BOUNDS_MISMATCH'])assert.ok(fail.issues.some(v=>v.code===code));
});
test('blind depth cannot cross stock, wrong unit cannot replace diameter',()=>{
 const hole={feature_id:'bolt',type:'hole',center:[0,0],entry:'min',through:false,depth:'stock.z',diameter:'bolt.n'};
 const q=compile(record(stock,bolt),{...ir,construction:[ir.construction[0],hole]});
 assert.ok(q.issues.some(i=>i.code==='UNIT_MISMATCH'));
 assert.ok(q.issues.some(i=>i.detail==='BLIND_DEPTH'));
});
test('mirrored views with different scales, automatic rules and conflict',()=>{
 const r=record(stock),frames=views.map(({id},i)=>({view_id:id,axes:i?['-X','Z']:['X','Y'],px_per_mm:i?3:2,
 landmarks:[{axis:'X',feature_id:'stock',origin:i?[300,40]:[10,10],target:i?[0,40]:[210,10]}]}));
 const g={edges:['x','y','z'].map(id=>({id,flags:[],parameters:['stock.'+id]})),relations:[{kind:'sum',ids:['x','y','z']}],scales:[]};
 const {pairs,rules}=supports(r,g,{circles:[]},{frames});
 assert.equal(projection(r,pairs[0]).status,'consistent_candidate');
 pairs[0].second.reverse=false;assert.equal(projection(r,pairs[0]).status,'conflict');
 assert.equal(geometry(r,rules).checks[0].status,'conflict');
});
test('Z3 respects diameter difference and external tangency',async()=>{
 const r=record(feature('s',{d:28,i:16,t:6,r:12,a:4}));
 const rules=[{kind:'wall',refs:['s.d','s.i','s.t']},{kind:'tangent',refs:['s.i','s.r','s.a']}];
 assert.equal((await solve(r,rules)).status,'consistent_candidate');
 r.body.features[0].parameters.t.value=7;
 assert.equal((await solve(r,rules)).status,'conflict');
});
test('title hypothesis never silently suppresses a hole callout',()=>{
 const r=record();r.body.passport={views:[{kind:'title',box:[0,0,100,200],reviewed:true}]};
 r.ocr={candidates:['Scale','Ø18','?'].map((text,id)=>({id,text,role:'note',box:[10,10,10,10]}))};
 const [scale,hole]=semantics(r);
 assert.ok(scale.confirmed_service);assert.equal(hole.severity,'critical');assert.equal(hole.confirmed_service,false);
});
