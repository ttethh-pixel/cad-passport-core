import assert from 'node:assert/strict';
import test from 'node:test';
import {holeReview,centerReview} from '../mcp/vision/holes112.mjs';

const disk=['cylinder',60,7],bolts=['pattern',5,0,0,4,40];
const draft=(...ops)=>({ops:[disk,...ops],size_mm:[60,60,7]});
function sheet(){
 return {
  roles:{layout:{status:'candidate',plan:'P'}},
  material:{views:[{id:'P',box:[10,20,300,300]}],bores:[],conflicts:[]},
  families:[{frame:'plan',view:'P',family:'flange',bolt_circle:{count:4,pitch_diameter_px:200,diameter_px:25}}],
  hypotheses:[{frame:'plan',view:'P',ops_px:[['cylinder',300,35],['pattern',25,0,0,4,200]]}]
 };
}
const codes=(s,d)=>holeReview(s,d).checks.map(c=>c.code);
test('array has one feature per member, its origin is not a hole',()=>{
 const s=sheet(),d=draft(bolts);
 const review=holeReview(s,d);
 assert.deepEqual(review.features.map(f=>f.member),[1,2,3,4]);
 assert.equal(review.checks.filter(c=>c.code==='RIM_MATCH').length,4);
 assert.ok(codes(s,d).includes('VERIFY_THROUGH_OR_BLIND'));
 assert.equal(centerReview(s,d).blocked,false);
 const extra=draft(bolts,['hole',7,0,0]);
 assert.equal(centerReview(s,extra).reason,'UNSUPPORTED_CENTER');
 assert.equal(centerReview(s,extra).blocked,true);
 assert.ok(codes(s,extra).includes('HOLE_COUNT'));
});
test('inconsistent array flags count, pitch and diameter',()=>{
 const c=codes(sheet(),draft(['pattern',7,0,0,3,32]));
 for(const k of ['PATTERN_COUNT','PATTERN_PITCH','PATTERN_DIAMETER','UNMATCHED_RIM','VERIFY_CENTER'])assert.ok(c.includes(k));
});
test('a ring includes a through cut, central wall pair corroborates it',()=>{
 const s=sheet(),d={ops:[['ring',60,14,7],bolts]};
 assert.equal(centerReview(s,d).blocked,true);
 s.material.bores.push({view:'P',center_px:[160,170],diameter_px:70,kind:'through_bore'});
 assert.equal(centerReview(s,d).reason,null);
 assert.equal(holeReview(s,d).features.length,5);
 assert.ok(!codes(s,d).includes('HOLE_COUNT'));
 assert.ok(codes(s,draft(bolts,['blind',14,0,0,3,'min'])).includes('HOLE_TYPE'));
});
test('walls and floor compare depth, entry and diameter independently',()=>{
 const s=sheet();
 s.axial={hypotheses:[{view:'P',kind:'blind_bore',center_px:[160,170],diameter_px:50,depth_px:20,entry:'max'}]};
 const bad=draft(bolts,['blind',8,0,0,2,'min']);
 for(const k of ['HOLE_DEPTH','HOLE_ENTRY','HOLE_DIAMETER'])assert.ok(codes(s,bad).includes(k));
 const good=draft(bolts,['blind',10,0,0,4,'max']);
 assert.equal(centerReview(s,good).blocked,false);
 assert.ok(!codes(s,good).includes('HOLE_ENTRY'));
 s.material.conflicts.push(s.axial.hypotheses[0]);
 assert.ok(codes(s,good).includes('CONFLICTING_WALLS'));
 assert.equal(centerReview(s,good).reason,'VERIFY_DATUM');
});
test('opposite rims cannot be satisfied by duplicating one cut',()=>{
 const s=sheet();
 const d=draft(['hole',5,0,20],['hole',5,0,20],['hole',5,-20,0],['hole',5,20,0]);
 assert.equal(codes(s,d).filter(c=>c==='RIM_MATCH').length,3);
 assert.ok(codes(s,d).includes('UNMATCHED_RIM'));
});
test('profile translation is applied consistently and a leader checks nominal diameter',()=>{
 const s=sheet();
 const d={ops:[['profile',7,[[0,0],[60,0],[60,60],[0,60]]],['pattern',5,30,30,4,40]]};
 s.dimensions={links:[{view_id:'P',kind:'diameter',label_id:'L3',status:'candidate',
  center_px:[260,170],span_px:25,nominal_mm:5.1}]};
 assert.ok(!codes(s,d).includes('VERIFY_CENTER'));
 assert.ok(codes(s,d).includes('NOMINAL_DIAMETER'));
 d.ops.push(['blind',7,30,30,3,'max']);
 assert.equal(centerReview(s,d).blocked,true);
});
test('unresolved layout, datum, unsupported plane, tiny marks and malformed cuts abstain',()=>{
 const s=sheet(),d=draft(['hole',6,0,0]);
 assert.equal(centerReview({},d).blocked,false);
 assert.equal(centerReview(s,{...d,size_mm:[10,10,10]}).blocked,false);
 assert.equal(centerReview(s,draft(['hole',6,0,0,'Y'])).blocked,false);
 assert.ok(codes(s,draft(['hole',6,0,0,'Y'])).includes('VERIFY_TRANSVERSE_FACE'));
 assert.equal(centerReview(s,draft(['hole',1,0,0])).blocked,false);
 assert.ok(codes(s,draft(['pattern',4,0,0,999,20])).includes('INVALID_HOLE'));
 assert.equal(centerReview(s,{...d,frame:'front'}).blocked,false);
 assert.equal(centerReview(s,draft(['boss',5,[],'min'],['hole',5,0,0])).blocked,false);
});
