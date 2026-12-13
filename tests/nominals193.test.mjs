import test from 'node:test';
import assert from 'node:assert/strict';
import {snapProfile} from '../mcp/vision/nominals193.mjs';

const anchor=(axis,from_mm,to_mm,value_mm,ref='dimension-a')=>({axis,from_mm,to_mm,value_mm,ref});
const stock=['profile',6,[[-26.01,-13],[-26.01,13],[-19,13],[-19,-4.97],[26.01,-4.97],[26.01,-13]]];
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-7);

test('a nominal span preserves the centre, sign, untouched levels and original stock',()=>{
 const copy=structuredClone(stock);
 const result=snapProfile(stock,[anchor('X',26.01,-26.01,52)]);
 assert.deepEqual(stock,copy);
 assert.deepEqual(result.warnings,[]);
 assert.deepEqual(result.stock,['profile',6,[[-26,-13],[-26,13],[-19,13],[-19,-4.97],[26,-4.97],[26,-13]]]);
 assert.deepEqual(result.applied,[{axis:'X',ref:'dimension-a',from_mm:26,to_mm:-26,value_mm:52,before_mm:52.02}]);
});

test('dimensions sharing supports are solved together, independent of input order',()=>{
 const a=anchor('X',-26.01,26.01,52),b=anchor('X',-26.01,-19,7,'dimension-b');
 const c=anchor('Y',-4.97,-13,8,'dimension-c');
 const first=snapProfile(stock,[a,b,c]);
 assert.deepEqual(first.stock,snapProfile(stock,[c,b,a]).stock);
 assert.deepEqual(first.stock[2], [[-26,-13],[-26,13],[-19,13],[-19,-5],[26,-5],[26,-13]]);
 assert.equal(first.applied.length,3);
});

test('a conflicting cycle rolls back all axes, even when each distance is plausible',()=>{
 const result=snapProfile(stock,[anchor('X',-26.01,26.01,52),anchor('X',-26.01,-19,7,'b'),
  anchor('X',-19,26.01,45.1,'c'),anchor('Y',-4.97,-13,8,'d')]);
 assert.deepEqual(result,{stock,applied:[],warnings:['CONFLICTING_NOMINALS']});
 const reused=snapProfile(stock,[anchor('X',-26.01,26.01,52),anchor('Y',-4.97,-13,8)]);
 assert.deepEqual(reused,{stock,applied:[],warnings:['CONFLICTING_NOMINALS']});
});

test('unknown references, absent supports, oversized corrections and non-finite values fail closed',()=>{
 for(const a of [anchor('X',-26.01,26.01,52,' '),anchor('X',-26,26,52),anchor('Y',-13,13,35),
  anchor('X',-26.01,26.01,Infinity),anchor('Z',-13,13,26),anchor('Y',-13,-13,.01)]){
  const result=snapProfile(stock,[a]);
  assert.deepEqual(result.stock,stock);
  assert.ok(result.warnings.length);
  assert.deepEqual(result.applied,[]);
 }
 assert.deepEqual(snapProfile(stock,[]),{stock,applied:[],warnings:[]});
});

test('an unlocated internal span cannot translate its two supports arbitrarily',()=>{
 const slot=['profile',4,[[-8,0],[-8,7],[-3,7],[-3,3],[2.96,3],[2.96,7],[8,7],[8,0]]];
 assert.deepEqual(snapProfile(slot,[anchor('X',-3,2.96,6)]).warnings,['UNLOCATED_NOMINAL_CHAIN']);
 const fixed=snapProfile(slot,[anchor('X',-8,-3,5),anchor('X',-3,2.96,6,'b')]);
 assert.equal(fixed.stock[2][4][0],3);
});

test('a small nominal correction cannot reverse, collapse or severely shorten a narrow slot',()=>{
 const slot=['profile',3,[[0,0],[0,9],[5,9],[5,3],[5.03,3],[5.03,9],[13,9],[13,0]]];
 for(const [value,warning] of [[5.04,'CHECK_NOMINAL_ORDER'],[5.03,'CHECK_NOMINAL_ORDER'],[5.02,'CHECK_NOMINAL_CORNER']]){
  assert.deepEqual(snapProfile(slot,[anchor('X',0,5,value)]),{stock:slot,applied:[],warnings:[warning]});
 }
});

test('corner crossing a remote edge is rejected, without mutating the profile',()=>{
 const concave=['profile',2,[[0,0],[10,10],[0,10],[4.99,5],[0,1]]];
 const correction=snapProfile(concave,[anchor('X',0,4.99,5.01)]);
 assert.deepEqual(correction,{stock:concave,warnings:['SELF_INTERSECTION'],applied:[]});
});

test('fractional nominals are retained without decimal grid snapping',()=>{
 const r=snapProfile(stock,[anchor('X',-26.01,26.01,52.01377)]);
 near(r.stock[2][4][0]-r.stock[2][0][0],52.01377);
 near(r.stock[2][3][1],-4.97);
 assert.equal(snapProfile(['block',1,1,1],[anchor('X',0,1,1)]).warnings[0],'UNSUPPORTED_NOMINAL_PROFILE');
});
