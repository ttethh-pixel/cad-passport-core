import test from 'node:test';
import assert from 'node:assert/strict';
import {reviewHoles} from '../mcp/vision/holes193.mjs';
const report={views:[{id:'V',box:[0,0,180,180]},{id:'F',box:[0,220,180,44]}],
 layout_candidates:[{status:'candidate',plan:'V',front:'F'}]};
const marks=points=>({circles:points.map(center=>({center,radius:8,layer:'inner'}))});
const plate=['block',90,90,22],bolt=[[150,90],[90,30],[30,90],[90,150]];
const pattern=['pattern',8,0,0,4,60];
test('regular ring is measured without mutating the pattern or inventing extra cuts',()=>{
 const ops=[plate,pattern],before=structuredClone(ops);
 const r=reviewHoles(report,marks(bolt),null,[],ops,2);
 assert.deepEqual(ops,before);
 assert.equal(r.groups[0].kind,'bolt_circle');
 assert.equal(r.groups[0].pcd_mm,60);
 assert.deepEqual(r.candidates,[]);
 assert.deepEqual(r.issues,[]);
});
test('source pixels recover small holes without existing vector detections',()=>{
 const src={width:180,height:180,data:new Uint8Array(180*180*4).fill(255)};
 for(let y=0;y<180;y++)for(let x=0;x<180;x++){
  if(bolt.some(([a,b])=>Math.abs(Math.hypot(x-a,y-b)-8)<1)){
   const j=4*(y*180+x);src.data.fill(0,j,j+3);
  }
 }
 const r=reviewHoles(report,{},src,[],[plate,['pattern',8,15,0,4,60]],2);
 assert.equal(r.circles.length,4);
 assert.equal(r.groups[0].count,4);
 assert.equal(r.candidates.length,1);
 assert.ok(r.candidates[0].warnings.includes('PIXEL_ESTIMATE'));
 assert.equal(r.candidates[0].ops[1][4],4);
});
test('a complete rectangular grid can replace a circular hypothesis',()=>{
 const points=[[30,40],[90,40],[150,40],[30,140],[90,140],[150,140]];
 const r=reviewHoles(report,marks(points),null,[],[plate,['pattern',8,0,0,6,60]],2);
 assert.equal(r.groups[0].kind,'grid');
 assert.equal(r.candidates[0].ops.length,7);
 assert.deepEqual(r.candidates[0].ops[1],['hole',8,-30,25]);
 const broken=reviewHoles(report,marks(points.slice(1)),null,[],[plate,pattern],2);
 assert.deepEqual(broken.groups,[]);
});
test('cropped, offset and conflicting axes do not silently imply a bore',()=>{
 const empty=reviewHoles({...report,layout_candidates:[]},marks(bolt),null,[],[plate,pattern],2);
 assert.equal(empty.circles.length,0);
 const r=reviewHoles(report,marks([[80,80]]),null,[],[plate,['hole',8,0,0],['hole',15,-5,5]],2);
 assert.deepEqual(r.issues.map(x=>x.code),['CHECK_HOLE_POSITION','CHECK_HOLE_DIAMETER']);
 const blocked=reviewHoles(report,marks(bolt),null,[],[['ring',90,60,20],['pattern',8,9,0,4,60]],2);
 assert.ok(blocked.candidates[0].warnings.includes('CHECK_PATTERN_STOCK_CONFLICT'));
});
test('matched floors expose incorrect entry, incorrect depth and false through cuts',()=>{
 const f={view:'V',center:[90,90],radius:8,kind:'blind_bore',evidence:[{view:'F',hint:'blind_bore',floor_segment:'S',interval_px:[220,234]}]};
 const review=op=>reviewHoles(report,{},null,[f],[plate,op],2);
 const hole=review(['hole',8,0,0]);
 assert.deepEqual(hole.issues[0],{code:'CHECK_BLIND_DEPTH',index:1,depth_mm:7,entry:'max'});
 assert.equal(review(['blind',8,0,0,7,'min']).issues.length,1);
 assert.equal(review(['blind',8,0,0,12,'max']).issues.length,1);
 assert.equal(review(['blind',8,0,0,7,'max']).issues.length,0);
});
test('ambiguous concentric markings cannot be promoted to a pattern',()=>{
 const g=marks(bolt);g.circles.push({center:bolt[0],radius:16});
 const r=reviewHoles(report,g,null,[],[plate,['pattern',8,3,3,4,60]],2);
 assert.equal(r.groups.length,0);assert.equal(r.candidates.length,0);
});
test('missing sectors are not extrapolated to match an incorrect operation count',()=>{
 const wrong=['pattern',14,0,0,6,60];
 const r=reviewHoles(report,marks(bolt),null,[],[plate,wrong],2);
 assert.ok(r.issues.some(t=>t.code==='CHECK_PATTERN_COUNT'&&t.observed===4));
 assert.ok(r.issues.some(t=>t.code==='CHECK_PATTERN_DIAMETER'&&t.estimate_mm===8));
 assert.deepEqual(r.candidates[0].ops[1],pattern);
 assert.deepEqual(reviewHoles(report,marks(bolt.slice(1)),null,[],[plate,wrong],2).candidates,[]);
});
