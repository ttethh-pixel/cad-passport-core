import test from 'node:test';
import assert from 'node:assert/strict';
import {boltCircle,familyFor,familyEvidence,instantiate,acrossViews} from '../mcp/vision/hypotheses110.mjs';
import {guardVariant} from '../mcp/vision/guard193.mjs';

test('bolt pattern preserves phase and rejects duplicate slots',()=>{
 const ports=Array.from({length:6},(_,k)=>({x:50*Math.cos(k*Math.PI/3+.2),y:50*Math.sin(k*Math.PI/3+.2),d:8}));
 assert.equal(familyFor('circle',[150,150,10],ports),'flange');
 assert.deepEqual(boltCircle(ports),{count:6,diameter_px:8,pitch_diameter_px:100,phase_deg:11.459});
 assert.equal(boltCircle([...ports.slice(1),ports[1]]),null);
 assert.equal(familyEvidence('revolution',[{center:true,d:50}],[90,90,5],{}).radial_wall_px,20);
 assert.equal(familyEvidence('housing',[],[50,50,50],{}).confirmed_depth,false);
});

test('weak projection and missed rims lower the score, missing view abstains',()=>{
 const p={status:'review',score:.8,views:{plan:{score:.9},side:{score:.6},front:{score:.9,inner_rims:2,unmatched_rims:1}}};
 assert.deepEqual(acrossViews(p),{weakest:.6,missed:1,score:.7});
 delete p.views.side;
 assert.equal(acrossViews(p),null);
});

test('local extrusions preserve global dimensions but do not transfer verified operations',()=>{
 const candidate_mm=[20,30,5],draft={ops:[['block',...candidate_mm]],size_mm:candidate_mm};
 for(const [frame,expected] of [['front',[20,5,30]],['side',[30,5,20]]]){
  const {ops,size}=instantiate({frame,outline:{kind:'rectangle'},holes:[]},{candidate_mm,px_per_mm:4});
  assert.deepEqual(size,expected);
  const proposal={frame,ops,size_mm:size};
  assert.equal(guardVariant(draft,proposal).blocked,false);
  assert.ok(guardVariant(draft,proposal,[{op:0,ref:'confirmed'}]).reasons.includes('CONFIRMED_REFERENCE_MOVED'));
 }
});
