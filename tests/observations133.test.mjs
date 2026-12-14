import assert from 'node:assert/strict';
import test from 'node:test';
import {dimension133,record133,summary133,initial133,local133} from '../mcp/vision/observations133.mjs';

const items=['A','B'].map((label_id,k)=>({label_id,axis:'Y',kind:'step',view_id:'v',anchors_px:[[k,0],[k,10]],bases:['outer','edge']}));
const plan={groups:[{mode:'first',page:1,items}]};
const ref={drawing_id:'x',revision:3};
const render=label_id=>({label_id,png:'image'+label_id,crop:[4,1,5,6],rotation:90});
const answer=(p,values)=>({page_id:p.page_id,answers:p.items.map(({label_id,frame_id},i)=>({label_id,frame_id,kind:'linear',unit:'mm',value:values[i]}))});

test('only unreadable items get a fresh receipt and a replay cannot replace their answers',()=>{
 const state={},call=a=>dimension133(state,ref,plan,{page:1,...a},render);
 const p=call({});
 assert.throws(()=>call({retry_label:'B'}),/RETRY_NOT_ALLOWED/);
 const partial=call(answer(p,[7,null]));
 const retry=a=>call({...a,retry_label:'B'});
 const retryPage=retry({});
 assert.equal(retryPage.items.length,1);
 assert.throws(()=>retry(answer(p,[1,2])),/STALE_PAGE/);
 retry(answer(retryPage,[null]));
 const next=retry({});
 assert.notEqual(next.page_id,retryPage.page_id);
 assert.throws(()=>retry(answer(retryPage,[6])),/STALE_PAGE/);
 const done=retry(answer(next,[4])).observations133;
 assert.deepEqual(done.items[0],partial.observations133.items[0]);
 assert.deepEqual(done.items.map(t=>t.mm),[7,4]);
 assert.throws(()=>retry({}),/RETRY_NOT_ALLOWED/);
 assert.equal(summary133(state,{...ref,revision:4}).items.length,0);
});
test('equivalent units deduplicate, different values and bases remain in conflict',()=>{
 const state={},first=(value,unit='mm')=>initial133(state,ref,plan,[{label_id:'A',value,unit,kind:'linear'}]);
 first(25.4);
 first(2.54,'cm');
 const r=first(1,'in');
 assert.equal(r.items.length,1);
 assert.equal(r.items[0].status,'REVIEW');
 const mismatch=first(26);
 assert.deepEqual(mismatch.conflicts,['A']);
 assert.equal(first(25.4).items[0].conflict.mm,26);
 const other={};
 record133(other,ref,items,[{label_id:'A',value:10,kind:'linear',unit:'mm'}],'page');
 const local=local133(other,ref,{dimensions:{links:[{...items[0],origin:'local_chain131',anchors:items[0].anchors_px}]},
   local_review126:{rows:[{label_id:'A',kind:'linear',view_id:'v',possible_axis:'Y',codes:[],reported_mm:10,bases:['edge','outer']}]}});
 assert.deepEqual(local.conflicts,['A']);
 assert.equal(summary133(other,{...ref,drawing_id:'y'}).items.length,0);
});
test('legacy readings cannot turn a conflict into a usable page',()=>{
 const state={};
 initial133(state,ref,plan,[{label_id:'A',value:9,unit:'mm',kind:'linear'}]);
 const page=dimension133(state,ref,plan,{page:1},render);
 const result=dimension133(state,ref,plan,{page:1,...answer(page,[10,5])},render);
 assert.deepEqual(result.accepted.map(a=>a.label_id),['B']);
 assert.equal(result.observations133.items[0].mm,9);
 assert.equal(result.observations133.items[0].conflict.mm,10);
});
