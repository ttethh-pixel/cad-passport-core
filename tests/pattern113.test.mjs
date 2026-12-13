import test from 'node:test';
import assert from 'node:assert/strict';
import {pattern113} from '../mcp/vision/pattern113.mjs';

const pattern=['pattern',7,0,0,5,42];
const disk=['cylinder',68,4],draft=(...rows)=>({ops:[disk,...rows],size_mm:[68,68,4]});
const bore=(x,y)=>({view:'P',kind:'through_bore',diameter_px:35,center_px:[180+x*5,190-y*5]});
const sheet=()=>({
 roles:{layout:{status:'candidate',plan:'P'}},
 material:{views:[{id:'P',box:[10,20,340,340]}],bores:Array.from({length:5},(_,i)=>
  bore(21*Math.cos(i*2*Math.PI/5),21*Math.sin(i*2*Math.PI/5)))},
 families:[{view:'P',frame:'plan',bolt_circle:{count:5,diameter_px:35,pitch_diameter_px:210,phase_deg:0}}]
});
const label={label_id:'L',view_id:'P',center_px:[285,190],kind:'diameter',diameter_mm:7,
 quantity:5,pitch_diameter_mm:42};

test('malformed, referenced and transverse drafts are left untouched',()=>{
 const s=sheet();
 for(const a of [null,undefined,[],{}, {ops:'bad'}, {ops:[null]}, {ops:[disk,,pattern]},
  draft({}),draft(['hole',7,0,0,'X']),draft(['hole',7,0,0,{}]),draft(['pattern',7,0,0,4,'R']),
  draft(['pattern',7,0,0,4,42,'Z',{}]),{...draft(),evidence:{}},{...draft(),size_mm:'xyz'}]){
  const r=pattern113(s,a,[label]);
  assert.equal(r.changed,false);
  assert.equal(r.plan,a);
 }
});

test('five projected through bores recover array, defer a mistaken center and keep input intact',()=>{
 const s=sheet(),a=draft(['hole',7,0,0],['pattern',4,0,0,6,42]);
 const copy=structuredClone(a);
 const r=pattern113(s,a);
 assert.equal(r.changed,true);
 assert.deepEqual(r.plan,draft(pattern));
 assert.deepEqual(a,copy);
 assert.deepEqual(r.evidence.deferred,a.ops[1]);
 assert.equal(pattern113(s,r.plan).changed,false);
});

test('preserve a verified bore, never edit a bound or ambiguous operation',()=>{
 const s=sheet(),hole=['hole',7,0,0],a=draft(hole,['pattern',7,0,0,4,42]);
 s.material.bores.push(bore(0,0));
 assert.deepEqual(pattern113(s,a).plan,draft(hole,pattern));
 for(const entry of [{evidence:[{op:3,ref:'D'}]},{constraints:[{}]},{frame:'side'},{size_mm:[40,40,4]}])
  assert.equal(pattern113(s,{...a,...entry}).changed,false);
 assert.equal(pattern113(s,draft(hole,['pattern','D',0,0,4,42])).changed,false);
});

test('a linked nominal diameter and pitch can supply a missing operation',()=>{
 const s=sheet();
 assert.deepEqual(pattern113(s,draft(),[label]).plan,draft(pattern));
 for(const extra of [{quantity:4},{view_id:'Q'},{pitch_diameter_mm:null},{depth_mm:1},{center_px:[180,190]}])
  assert.equal(pattern113(s,draft(),[{...label,...extra}]).changed,false);
 assert.equal(pattern113(s,draft(),[label,{...label,diameter_mm:7.1}]).changed,false);
});

test('no guessed nominal, phase, depth, duplicate center or inferred partial array',()=>{
 const a=draft(['pattern',7,0,0,4,42]);
 assert.equal(pattern113(sheet(),draft(['pattern',2,0,0,4,42])).changed,false);
 for(const edit of [
  s=>s.material.bores.pop(),
  s=>s.material.bores[2]=s.material.bores[1],
  s=>s.material.bores[2].kind='blind_bore',
  s=>s.material.conflicts=[bore(0,0)],
  s=>s.families[0].bolt_circle.phase_deg=18,
  s=>s.roles.layout.status='ambiguous',
 ]){
  const s=sheet();edit(s);
  assert.equal(pattern113(s,a).changed,false);
 }
});

test('complete a rectangular grid only from known stations and four wall pairs',()=>{
 const s=sheet(),centers=[[-17,-14],[-17,14],[13,14],[13,-14]];
 s.material.bores=centers.map(c=>bore(...c));
 const ops=[['block',68,68,4],...centers.map(c=>['hole',7,...c])];
 const a={ops:ops.slice(0,-1)};
 assert.deepEqual(pattern113(s,a).plan.ops,ops);
 s.material.bores[3].center_px[1]+=12;
 assert.equal(pattern113(s,a).changed,false);
});
