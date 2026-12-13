import test from 'node:test';
import assert from 'node:assert/strict';
import {register118,parallelPair118,trim118} from '../mcp/vision/registration118.mjs';
const view=(id,box)=>({id,box,span_px:box.slice(2),rings:[],strokes:[0,1,2].map(d=>({a:[box[0],box[1]+d],b:[box[0]+box[2]-1,box[1]+d]}))});
test('combine pieces split by an axis, reject ambiguous component association',()=>{
 const views=[view('a',[0,0,113,40]),view('b',[0,90,110,55]),view('c',[160,0,55,40])];
 const pieces=[[0,0,100,40],[0,90,100,23],[0,115,100,25],[160,0,50,40]];
 const changed=register118(views,pieces);
 assert.deepEqual(changed[1].box,[0,90,100,50]);
 assert.equal(views[1].box[2],110);
 assert.equal(register118([...views,view('duplicate',views[0].box)],pieces),undefined);
 assert.equal(register118(views,pieces.slice(0,2)),undefined);
});
test('two equal long views are a pair, not proof of a third dimension',()=>{
 const a=view('a',[0,0,201,40]),b=view('b',[0,80,201,40]),c=view('c',[290,0,33,33]);
 for(const v of [a,b,c])v.registration118=true;
 assert.deepEqual(parallelPair118([a,b,c]).views,['a','b']);
 c.box=[0,200,201,40];
 assert.equal(parallelPair118([a,b,c]),undefined);
});
test('trim only along long lines confirmed at both levels on another view',()=>{
 const a=view('a',[0,0,200,36]),b=view('b',[300,10,120,26]);
 a.strokes=[10,36].map(y=>({a:[0,y],b:[200,y],layer:'outer',axis:'x'}));
 assert.equal(trim118([a]),undefined);
 assert.deepEqual(trim118([a,b])[0].box,[0,10,200,26]);
 a.rings.push({center:[80,5],radius:4});
 assert.equal(trim118([a,b]),undefined);
});
