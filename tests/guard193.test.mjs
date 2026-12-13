import test from 'node:test';
import assert from 'node:assert/strict';
import {guardVariant} from '../mcp/vision/guard193.mjs';
const block=['block',80,60,20];
const make=(...ops)=>({size_mm:[80,60,20],ops:[block,...ops]});
const plate={size_mm:[80,60,20],ops:[['profile',20,[[-40,-30],[40,-30],[40,20],[30,30],[-40,30]]]]};
const hole=['hole',8,1,2],blind=['blind',7,-12,4,9,'max'],pattern=['pattern',5,0,0,7,30];

test('profile substitution preserves unmodified through holes but cannot change locked stock',()=>{
 const a=make(hole),b={...plate,ops:plate.ops.concat([[...hole,'Z']])},copy=structuredClone(b);
 assert.equal(guardVariant(a,b,[{op:1,ref:'h'}]).blocked,false);
 assert.ok(guardVariant(a,b,[{op:0,ref:'base'}]).reasons.includes('CONFIRMED_OPERATION_CHANGED'));
 assert.deepEqual(copy,b);
});

test('ring and cylinder with axial hole are equivalent both ways, even when the hole was locked',()=>{
 const a={size_mm:[50,50,8],ops:[['ring',50,16,8]]};
 const b={size_mm:{z:8,Y:50,x:50},ops:[['cylinder',50,8],['hole',16,0,0,'Z']]};
 assert.equal(guardVariant(a,b,[{op:0,ref:'ring'}]).blocked,false);
 assert.equal(guardVariant(b,a,[{op:1,ref:'hole'}]).blocked,false);
 assert.ok(guardVariant(a,{...b,ops:[b.ops[0],['hole',16,0,0,'X']]}).blocked);
});

test('array count, PCD and placement cannot change or be replaced by one hole',()=>{
 const a=make(pattern);
 for(const op of [hole,['pattern',5,0,0,6,30],['pattern',5,0,0,7,31],['pattern',5,1,0,7,30]]){
  const g=guardVariant(a,make(op),[{op:1,ref:'a'}]);
  assert.ok(g.reasons.includes('CONFIRMED_OPERATION_CHANGED'));
  assert.ok(g.reasons.includes('REQUIRED_OPERATION_CHANGED'));
 }
 assert.ok(guardVariant(make(hole,hole),make(hole)).blocked);
});

test('blind depth, entry and direction must be retained and cut may not go through the stock',()=>{
 assert.equal(guardVariant(make(),make(blind)).blocked,false);
 for(const op of [['hole',7,-12,4],['blind',7,-12,4,9,'min'],['blind',7,-12,4,10,'max'],[...blind,'Y']])
  assert.ok(guardVariant(make(blind),make(op)).blocked);
 for(const n of [0,-1,20,21])
  assert.ok(guardVariant(make(),make(['blind',3,1,2,n,'max'])).blocked);
});

test('contradictory material: crossing axes, overlapping holes, cut beyond stock or outside profile',()=>{
 assert.ok(guardVariant(make(),make(hole,['hole',6,0,0,'X'])).reasons.includes('CHECK_CROSS_DRILLING'));
 assert.equal(guardVariant(make(),make(hole,['hole',6,21,0,'X'])).blocked,false);
 assert.ok(guardVariant(make(),make(hole,['hole',5,2,1])).reasons.includes('HOLE_COLLISION'));
 assert.ok(guardVariant(make(),make(['hole',3,39,0])).reasons.includes('HOLE_OUTSIDE'));
 assert.ok(guardVariant(make(),{...plate,ops:plate.ops.concat([['hole',2,37,27]])}).blocked);
});

test('critical size, altered pocket or invalid lock veto automatic replacement',()=>{
 const a=make(['pocket',3,[[-4,-4],[4,-4],[4,4],[-4,4]],'max']);
 assert.ok(guardVariant(a,make()).blocked);
 const b={size_mm:[80,60,15],ops:[['block',80,60,15]]};
 assert.ok(guardVariant(make(),b).reasons.includes('CRITICAL_SIZE_CHANGE'));
 assert.ok(guardVariant(make(),{...b,size_mm:make().size_mm}).reasons.includes('STOCK_SIZE_CONFLICT'));
 for(const locks of [null,[{op:1,ref:'bad'}],[{op:0,ref:''}]])assert.ok(guardVariant(make(),make(),locks).blocked);
 assert.ok(guardVariant(make(),{ops:[],size_mm:[80,60,20]}).blocked);
});
