import test from 'node:test';
import assert from 'node:assert/strict';
import {queue132,page132} from '../mcp/vision/queue132.mjs';
const links=Array.from({length:12},(_,i)=>({label_id:'L'+i,view_id:i<9?'A':'B',kind:'step',axis:'X',anchors:[[1,2],[6,2]]}));
const plan=queue132({reading_tasks:[links[1],links[0],links[2],links[3]],dimensions:{links,ambiguous:['L11']}});
const render=id=>({label_id:id,png:'test'+id,rotation:0,crop:[1,2,3,4]});
const ref={drawing_id:'d',revision:1};
test('unchanged first tasks, bounded view groups and isolated ambiguous labels',()=>{
 assert.deepEqual(plan.pages.map(p=>p.label_ids.length),[4,4,1,2,1]);
 assert.deepEqual(plan.pages[0].label_ids,['L1','L0','L2','L3']);
 assert.equal(plan.pages.at(-1).mode,'held');
 const state={};
 const r=page132(state,ref,plan,{page:5},render);
 assert.throws(()=>page132(state,ref,plan,{page:5,page_id:r.page_id,answers:[]},render),/CHECK_BINDING/);
});
test('reject forged, stale, repeated and mismatched readings before accepting a page',()=>{
 const state={};
 const read=(args,ctx=ref)=>page132(state,ctx,plan,{page:2,...args},render);
 const p=read({});
 const answers=p.items.map(({label_id,frame_id},k)=>({label_id,frame_id,kind:'linear',unit:'mm',value:k?3:null}));
 const args={page_id:p.page_id,answers};
 assert.throws(()=>read(args,{...ref,revision:2}),/STALE_PAGE/);
 assert.throws(()=>read(args,{...ref,drawing_id:'x'}),/STALE_PAGE/);
 assert.throws(()=>read({...args,page:3}),/STALE_PAGE/);
 assert.throws(()=>read({...args,answers:answers.map(()=>answers[0])}),/DUPLICATE/);
 for(const [patch,code] of [[{frame_id:'x'},/WRONG_FRAME/],[{kind:'diameter'},/CHECK_KIND/],[{unit:'fake'},/CHECK_READING/]]){
  const rows=structuredClone(answers);Object.assign(rows[1],patch);
  assert.throws(()=>read({...args,answers:rows}),code);
 }
 const reply=read(args);
 assert.equal(reply.accepted.length,3);
 assert.equal(reply.rejected[0].code,'UNREADABLE');
 assert(reply.review_only);
 assert.throws(()=>read(args),/ALREADY_SUBMITTED/);
 assert(read({}).submitted);
});
