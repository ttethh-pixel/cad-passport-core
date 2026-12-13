import test from 'node:test';
import assert from 'node:assert/strict';
import {datum114} from '../mcp/vision/datum114.mjs';

const draft=(...rows)=>({ops:[['block',52,28,12],...rows]});
const sheet=(...points)=>({
 roles:{layout:{status:'candidate',plan:'P'}},
 material:{views:[{id:'P',box:[10,20,260,140]}],
  bores:points.map(([x,y,d=4])=>({view:'P',kind:'through_bore',center_px:[140+5*x,90-5*y],diameter_px:d*5}))}
});
const a=draft(['hole',4,5,6],['hole',6,38,20,'Z']);
test('register top left block datum with one translation and reflection, then stay idempotent',()=>{
 const s=sheet([12,-6,6],[-21,8]),prior=structuredClone(a);
 const x=datum114(s,a);
 assert.deepEqual(a,prior);
 assert.deepEqual(x.plan,draft(['hole',4,-21,8],['hole',6,12,-6,'Z']));
 assert.equal(x.evidence.code,'DATUM_REGISTERED');
 assert.equal(x.evidence.matched,2);
 assert.equal(datum114(s,x.plan).changed,false);
});
test('symmetric signatures may have several equivalent transforms',()=>{
 const b=draft(...[6,46].flatMap(u=>[5,23].map(v=>['hole',4,u,v])));
 const s=sheet([-20,9],[-20,-9],[20,9],[20,-9]);
 assert.equal(datum114(s,b).changed,true);
});
test('reject unresolved sign, bad scale, incomplete data, overlapping bores, mixed datums',()=>{
 const b=draft(['hole',4,5,14.3]);
 assert.equal(datum114(sheet([-21,0]),b).changed,false);
 const s=sheet([-21,8],[12,-6,6]);
 const invalid=structuredClone(s);invalid.material.views[0].box[2]=300;
 for(const q of [invalid,sheet([-21,8]),sheet([-21,8],[12,6,6]),sheet([-21,8],[12,-6,10])]){
  const r=datum114(q,a);
  assert.equal(r.changed,false);
  assert.equal(r.evidence.code,'DATUM_UNRESOLVED');
 }
 const dup=draft(['hole',4,5,6],['hole',4,5,6]);
 assert.equal(datum114(sheet([-21,8],[-21,8]),dup).changed,false);
});
test('require a compatible floor and entry face for a blind bore',()=>{
 const s=sheet([-21,8]);
 const f=s.material.bores[0];
 f.kind='blind_bore';
 const b=draft(['blind',4,5,6,5,'min']);
 assert.equal(datum114(s,b).changed,false);
 f.evidence=[{depth_px:25,entry:'max'}];
 assert.equal(datum114(s,b).changed,false);
 f.evidence[0].entry='min';
 assert.deepEqual(datum114(s,b).plan,draft(['blind',4,-21,8,5,'min']));
});
test('malformed, mixed axes and locked plans are left alone',()=>{
 for(const p of [null,{}, {ops:[a.ops[0],null]},draft(['hole','D',5,6]),{...a,evidence:{}},
  {...a,constraints:[1]},{...a,size_mm:[1,2,3]},draft(['hole',4,5,6,'Y']),draft(['hole',4,5,6],['boss'])]){
  const r=datum114(sheet([-21,8]),p);
  assert.equal(r.changed,false);
  assert.equal(r.plan,p);
 }
});
