import test from 'node:test';
import assert from 'node:assert/strict';
import {choose,changes} from '../scripts/pilot-120/select-panel.mjs';

const r=(id,source,actual='unknown')=>({id,n:1,side:0,expected:'edge',source,actual});
test('cover every failure class, prefer shorter equivalent panels and retain a correct control',()=>{
 const rows=[r('a','gap'),r('b','gap'),r('c','pair'),r('d','boundary','edge')];
 const costs=new Map([['a',22],['b',3],['c',5],['d',2]]);
 assert.deepEqual(choose(rows,costs,'edge'),{ids:['b','c'],seconds:10,control:'d',reasons:['edge/gap','edge/pair']});
 assert.equal(choose(rows.slice(0,3),costs).control,null);
 assert.deepEqual(choose([...rows,{...r('a','pair'),n:2}],costs).ids,['a']);
});
test('same number correct can conceal a regression outside the selected panel',()=>{
 const before=[r('a','gap'),r('b','boundary','edge')];
 const after=[r('b','gap'),r('a','boundary','edge')];
 const res=changes(before,after,['a']);
 assert.equal(res.loss,1);
 assert.equal(res.gain_seen,1);
 assert.equal(res.loss_seen,0);
 assert.throws(()=>changes(before,[after[0],after[0]],[]));
 assert.throws(()=>changes(before,[after[0]],[]));
});
