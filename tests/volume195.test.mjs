import test from 'node:test';
import assert from 'node:assert/strict';
import {estimateVolume as estimate} from '../mcp/vision/volume195.mjs';

const rect=[[-2,-2],[2,-2],[2,2],[-2,2]];
const blank=['block',12,10,5];
const close=(x,y)=>assert.ok(Math.abs(x-y)<.002*y,`${x} vs ${y}`);

test('same cut does not double count and a facing pocket can overlap it',()=>{
 const top=['pocket',3,rect,'max'];
 const r=estimate([blank,top,top,['pocket',3,rect,'min']]);
 assert.equal(r.status,'exact');
 assert.equal(r.volume_mm3,520);
 assert.equal(r.removed_mm3,80);
 assert.equal(r.delta_mm3[2],0);
 assert.equal(r.delta_mm3[3],-32);
});
test('a boss adds material, subsequent pocket crosses the old face',()=>{
 for(const face of ['min','max']){
  const r=estimate([blank,['boss',3,rect,face],['pocket',5,rect,face]]);
  assert.equal(r.added_mm3,48);
  assert.equal(r.removed_mm3,80);
  assert.equal(r.volume_mm3,568);
 }
});
test('analytic stock and sampled ring with a repeated inner bore and circular pattern',()=>{
 const ring=['ring',50,10,8],v=8*Math.PI*(25**2-5**2);
 assert.equal(estimate([ring]).volume_mm3,v);
 const result=estimate([ring,['hole',10,0,0],['pattern',4,0,0,6,30]]);
 assert.equal(result.status,'estimated');
 close(result.volume_mm3,v-8*6*4*Math.PI);
 close(result.removed_mm3,8*6*4*Math.PI);
 assert.equal(result.delta_mm3[1],0);
 assert.ok(result.sampling_change_mm3>0);
});
test('overlapping pattern discs use union and blind depths are limited to remaining stock',()=>{
 const r=estimate([blank,['pattern',4,0,0,2,2]]);
 const intersection=8*Math.acos(.5)-Math.sqrt(12);
 close(r.removed_mm3,5*(8*Math.PI-intersection));
 const b=estimate([blank,['blind',4,0,0,3,'min'],['blind',4,0,0,4,'max']]);
 close(b.removed_mm3,5*Math.PI*4);
 close(-b.delta_mm3[2],2*Math.PI*4);
});
test('contour clips an off-centre bore, retaining actual Z thickness',()=>{
 const r=estimate([['profile',3,[[0,-4],[6,-4],[6,4],[0,4]]],['hole',4,0,0]]);
 close(r.removed_mm3,6*Math.PI);
 close(r.volume_mm3,144-6*Math.PI);
});
test('narrow through hole inside wide stock still contributes',()=>{
 const r=estimate([['block',5000,5000,2],['hole',1,0,0]]);
 close(r.removed_mm3,Math.PI/2);
});
test('invalid features, unsupported orientation and excessive work never return guessed volumes',()=>{
 for(const ops of [[],[['turn',[]]],[blank,['hole',2,0,0,'X']],
  [blank,['pattern',2,0,0,100,6],['pattern',2,0,0,100,8]],
  [blank,['blind',1,0,0,8,'max']],[blank,['pocket',2,[[1,2]],'min']],
  [['profile',4,rect,[0,'chamfer',1]]],[blank,['hole',NaN,0,0]]]){
  const r=estimate(ops);
  assert.equal(r.status,'unsupported');
  assert.equal(r.volume_mm3,null);
 }
});
