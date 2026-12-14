import test from 'node:test';
import assert from 'node:assert/strict';
import {record133,summary133} from '../mcp/vision/observations133.mjs';
import {correction134,local134} from '../mcp/vision/correction134.mjs';

const ref={drawing_id:'demo',revision:8};
const item={label_id:'d',axis:'Y',kind:'overall',view_id:'side',bases:['outer','outer'],anchors_px:[[8,5],[8,61]]};
const render=label_id=>({label_id,png:'fragment',crop:[0,1,2,3],rotation:90});
function setup(task=structuredClone(item)){
 const state={},groups=[{page:3,mode:'next',items:[task]}];
 const call=a=>correction134(state,ref,{groups},{page:3,correct_label:'d',...a},render);
 for(const value of [4,6])record133(state,ref,[structuredClone(task)],[{label_id:'d',unit:'cm',value,kind:'linear'}],'page');
 function submit(p,value,extra={}){
  return call({page_id:p.page_id,verify_view:'side',verify_axis:'Y',verify_anchors:item.anchors_px,verify_bases:item.bases,
   answers:[{label_id:'d',frame_id:p.items[0].frame_id,kind:'linear',unit:'mm',value}],...extra});
 }
 return {call,submit,state,groups};
}
test('a new frame can select the second reading after converting units and preserve both sources',()=>{
 const {call,submit,state}=setup();
 const p=call();
 const saved=structuredClone(summary133(state,ref).items[0]);
 const row=submit(p,60).observations133.items[0];
 assert.deepEqual(row.history,[saved]);
 assert.equal(row.status,'REVIEW');
 assert.equal(row.mm,60);
 assert.throws(()=>submit(p,40),/NOT_ALLOWED/);
 record133(state,ref,[item],[{label_id:'d',unit:'mm',value:40,kind:'linear'}],'page');
 const second=submit(call(),40).observations133.items[0];
 assert.equal(second.history.length,2);
 assert.deepEqual(second.history[0],saved);
});
test('no guess, null or stale receipt resolves a conflict',()=>{
 const {call,submit,state}=setup();
 const first=call();
 for(const value of [null,50]){
  const p=call();
  const res=submit(p,value);
  assert.deepEqual(res.accepted,[]);
  assert.deepEqual(res.observations133.conflicts,['d']);
 }
 const p=call();
 assert.throws(()=>submit(first,40),/STALE_PAGE/);
 for(const extra of [{verify_axis:'X'},{verify_bases:['edge','outer']},{verify_view:'front'},
  {verify_anchors:[[8,5],[8,60]]}])assert.throws(()=>submit(p,60,extra),/CHECK_BASES/);
 summary133(state,{...ref,revision:9});
 assert.throws(()=>submit(p,40),/NOT_ALLOWED/);
});
test('unknown, shifted and held geometry cannot be settled numerically',()=>{
 assert.throws(()=>setup({...item,bases:['unknown','edge']}).call(),/CHECK_BASES/);
 const {groups,call}=setup();
 assert.throws(()=>call({retry_label:'d'}),/NOT_ALLOWED/);
 groups[0].mode='held';
 assert.throws(()=>call(),/NOT_ALLOWED/);
 groups[0].mode='next';
 groups[0].items[0].anchors_px[1][1]++;
 assert.throws(()=>call(),/NOT_ALLOWED/);
});
function makeSheet(){
 const ids=['a','b','c','p','q','r'];
 const chains=[0,3].map(k=>({total_id:ids[k],part_ids:ids.slice(k+1,k+3),code:'REVIEW'}));
 const links=ids.map((label_id,i)=>({label_id,origin:'local_chain131',view_id:i<3?'left':'front',axis:'X',
  kind:i%3?'step':'overall',anchors:[[1,1],[i+4,1]]}));
 const rows=links.map(({label_id,view_id},i)=>({label_id,view_id,codes:[],possible_axis:'X',
  kind:'linear',bases:['edge','edge'],reported_mm:i%3?5:10}));
 return {views132:{chains},dimensions:{links},local_review126:{rows},roles:{views:[]}};
}
test('compensating errors invalidate only the dependent chain and cannot be cleared piecemeal',()=>{
 const state={};
 const initial=structuredClone(local134(state,ref,makeSheet()));
 const trial=makeSheet();
 trial.local_review126.rows[1].reported_mm++;
 trial.local_review126.rows[2].reported_mm--;
 const read=local134(state,ref,trial);
 assert.deepEqual(trial.dimensions.links.map(l=>l.label_id),['p','q','r']);
 assert.deepEqual(read.items.slice(3),initial.items.slice(3));
 assert(read.items.slice(0,3).every(r=>r.status==='CHECK_CHAIN'));
 const partial=makeSheet();
 partial.local_review126.rows.splice(2,1);
 assert.equal(local134(state,ref,partial).items[0].status,'CHECK_CHAIN');
 assert.deepEqual(local134(state,ref,makeSheet()),initial);
});
