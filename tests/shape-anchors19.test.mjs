import test from 'node:test';
import assert from 'node:assert/strict';
import {shapeDraft} from '../mcp/vision/shape.mjs';

const record={source:{width:400,height:200},audit:{},body:{passport:{views:[]}},ocr:{candidates:[
 {id:'m1',role:'size',text:'Ø40',box:[30,30,24,15]},
 {id:'m2',role:'size',text:'10',box:[230,30,16,15]},
 {id:'m3',role:'size',text:'10',box:[40,80,16,15]},
 {id:'m4',role:'size',text:'R40',box:[50,130,16,15]}
]}};
const g={views:[{id:'A',box:[0,0,200,200]},{id:'B',box:[200,0,200,200]}]};
const views=g.views.map(({id})=>({id,kind:'view',reviewed:true}));
const diameter={op:1,ref:'m1',view:'A',locator:'две крайние образующие',checked:true};
const height={op:1,ref:'m2',view:'B',locator:'верхний и нижний торцы',checked:true};
const draft={datum:'центр',description:'диск',size_mm:[40,40,10],ops:[['cylinder','m1','m2']],views,evidence:[diameter,height]};
const run=(patch={},geometry=g)=>shapeDraft(record,geometry,{...draft,...patch});
const coord=q=>q.body.passport.engineering.coordinate_system;

test('structured datum is normalized without changing steps, references or legacy strings',()=>{
 const legacy=run();
 assert.deepEqual(coord(legacy),{origin:'центр',axes:'XYZ'});
 assert.equal(legacy.plan.accepted,true);
 for(const datum of [
  {center:[0,0,0],axes:['X','Y','Z']},
  {origin:'центр диска',axes:'X length, Y width, Z thickness'},
  {center:[0,0,0],axes:{z:'толщина',x:'длина',y:'ширина'}}
 ]){
  const q=run({datum});
  assert.deepEqual(q.plan.steps,legacy.plan.steps);
  assert.equal(q.plan.accepted,true);
  assert.equal(typeof coord(q).origin,'string');
  assert.equal(typeof coord(q).axes,'string');
 }
 assert.deepEqual(coord(run({datum:{center:[0,0,0],axes:['X','Y','Z']}})),{origin:'[0,0,0]',axes:'XYZ'});
 assert.match(coord(run({datum:{center:[0,0,0],axes:{z:'толщина',x:'длина',y:'ширина'}}})).axes,/Z.*толщина/);
});
test('single tool axis and translated origin remain diagnostic only',()=>{
 for(const datum of [{center:[0,0,0],axis:'Z'},{center:[0,0,0],axes:['Z']},{center:[0,0,8],axes:'XYZ'}]){
  const q=run({datum});
  assert.equal(q.plan.accepted,false);
  assert.ok(q.plan.steps.length);
  assert.ok(q.problems.some(p=>p.code==='CHECK_DATUM'));
 }
});
test('bad structures identify a field instead of passing malformed objects to the compiler',()=>{
 for(const [datum,field] of [
  [{center:[0,0,NaN],axes:'XYZ'},/datum.center/],
  [{origin:'A',center:[0,0,0],axes:'XYZ'},/datum.origin/],
  [{origin:'A',axes:['X','X','Z']},/datum.axes/],
  [{origin:'A',axes:{x:'a',y:'b'}},/datum.axes/],
  [{origin:'A',axes:'XYZ',axis:'Z'},/datum.axes/],
  [{origin:'A',axis:'Q'},/datum.axis/],
  [{origin:'A',axes:'Q'},/datum.axes/],
  [{origin:'A',axes:{x:'a',y:'b',z:null}},/datum.axes/],
  [[],/datum/]
 ])assert.throws(()=>run({datum}),field);
 assert.throws(()=>run({description:{}}),/description/);
 assert.throws(()=>run({views:[null]}),/views\[0\]/);
 assert.throws(()=>run({evidence:[null]}),/evidence\[0\]/);
 assert.throws(()=>run({ops:[...draft.ops,['pocket',5,[[0,0]],'max']]}),/POINTS ops\[1\]\[2\].*vertices/);
 assert.throws(()=>run({ops:[['profile',10,[[0,0],[10,0],[5,5]],[null]]]}),/ops\[0\]\[3\]\[0\]/);
});
test('an explicit unique ref disambiguates equal readings, a numeric literal never does',()=>{
 assert.equal(run().links[1].confirmed,true);
 const q=run({ops:[['cylinder','m1',10]]});
 assert.equal(q.links[1].confirmed,false);
 assert.deepEqual(q.problems.find(p=>p.code==='CHECK_LITERAL').detail.options,['m2','m3']);
});
test('a wrong view, overlapping view, unknown kind, or conflicting evidence cannot confirm a source',()=>{
 for(const q of [
  run({evidence:[diameter,{...height,view:'A'}]}),
  run({}, {views:[{id:'A',box:[0,0,400,200]},g.views[1]]}),
  run({views:[views[0],{...views[1],kind:'invalid'}]}),
  run({evidence:[diameter,height,{...height,checked:false}]}),
  run({evidence:[diameter,{...height,checked:false},height]}),
  run({evidence:[diameter,{...height,value:50}]}),
  run({evidence:[diameter,{...height,value_mm:50}]}),
  run({evidence:[diameter,{...height,op:2}]})
 ]){
  assert.equal(q.links[1].confirmed,false);
  assert.equal(q.body.features[0].parameters.height.status,'ambiguous');
  assert.equal(q.plan.accepted,false);
 }
});
test('a bare reading, OCR box, identifier or radius in a diameter slot does not establish anchors',()=>{
 for(const locator of ['Ø40','⌀ 40','m1','[30,30,24,15]','40 mm']){
  const q=run({evidence:[{...diameter,locator},height]});
  assert.equal(q.links[0].confirmed,false,locator);
  assert.equal(q.plan.accepted,false);
 }
 const q=run({ops:[['cylinder','m4','m2']],evidence:[{...diameter,ref:'m4'},height]});
 assert.equal(q.links[0].confirmed,false);
 assert.ok(q.problems.some(p=>p.code==='RADIUS_IN_DIAMETER'));
});
test('one unqualified anchor cannot confirm two different parameters of an operation',()=>{
 const spec={ops:[['block','m3','m3','m2']],size_mm:[10,10,10]};
 const shared={...diameter,ref:'m3'};
 const q=run({...spec,evidence:[shared,height]});
 assert.deepEqual(q.links.map(t=>t.confirmed),[false,false,true]);
 assert.equal(q.plan.accepted,false);
 const explicit=run({...spec,evidence:[{...shared,parameter:'f1.x',locator:'левая и правая грани'},
  {...shared,parameter:'y',locator:'передняя и задняя грани'},height]});
 assert.deepEqual(explicit.links.map(t=>t.confirmed),[true,true,true]);
});
