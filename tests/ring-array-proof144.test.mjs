import assert from 'node:assert/strict';
import test from 'node:test';
import {ringArrayProof144} from '../mcp/vision/ring-array-proof144.mjs';

const datum=[195,220],crop=[395,92,30,20];
const mark=(ref,field,value,through)=>({ref,candidate_id:ref.split('.')[0],field,value,through,kind:'diameter',box:crop});
const marks=[mark('rim','value',72,false),mark('bore','value',20,true),
 mark('set','value',6,true),mark('set.count','count',4),mark('set.pcd','pcd',48)];
const draft={ops:[['ring',72,20,9],['pattern',6,0,0,4,48]]};
const views=[{id:'plan',box:[0,0,550,490],kind:'view',reviewed:true}];
const circle=(radius,center)=>({center,radius,support:.92});
const centers=[[291,220],[195,124],[99,220],[195,316]];
const circles=[circle(144,datum),circle(40,datum),...centers.map(c=>circle(12,c))];
const assess=(types=circles,request=draft,catalogue=marks)=>ringArrayProof144(request,{circles:types},catalogue,views);

test('explicit pitch and count match a unique concentric stock and phase on the drawing',()=>{
 const proof=assess();
 assert.equal(proof.review_only,true);
 assert.equal(proof.outer_ref,'rim');
 assert.equal(proof.bore_ref,'bore');
 assert.equal(proof.count_ref,'set.count');
 assert.equal(proof.pcd_ref,'set.pcd');
 assert.deepEqual(proof.centres_px,centers);
});

test('an extra circle, unknown pitch or a rotated pattern remains unresolved',()=>{
 assert.equal(assess([...circles,circle(8,[165,180])]),null);
 assert.equal(assess(circles,draft,marks.slice(0,-1)),null);
 const rotated=centers.map(([x,y])=>circle(12,[195+(x-195+y-220)*Math.SQRT1_2,220+(y-220-x+195)*Math.SQRT1_2]));
 assert.equal(assess([...circles.slice(0,2),...rotated]),null);
 assert.equal(assess(circles,{ops:[draft.ops[0],['pattern',6,5,0,4,48]]}),null);
});
