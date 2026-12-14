import test from 'node:test';
import assert from 'node:assert/strict';
import {caption135} from '../mcp/vision/review135.mjs';
import {local134,correction134} from '../mcp/vision/correction134.mjs';
import {record133,summary133} from '../mcp/vision/observations133.mjs';

const ref={drawing_id:'d',revision:9};
function sample(){
 const chains=[],links=[],rows=[];
 for(const view_id of ['u','v']){
  const ids=['length','leg','rest'].map(id=>view_id+id);
  chains.push({code:'REVIEW',view_id,total_id:ids[0],part_ids:ids.slice(1)});
  for(const [i,label_id] of ids.entries()){
   links.push({label_id,origin:'local_chain131',view_id,axis:'Y',kind:i?'step':'overall',anchors:[[1,2],[1,9+i]]});
   rows.push({label_id,view_id,codes:[],possible_axis:'Y',kind:'linear',bases:['edge','outer'],reported_mm:[70,40,30][i]});
  }
 }
 return {views132:{chains},dimensions:{links},local_review126:{rows},roles:{views:[]}};
}
test('scoped caption recheck invalidates the affected chain and leaves a different view intact',()=>{
 const state={};
 const baseline=structuredClone(local134(state,ref,sample()));
 const sheet={caption_evidence124:{pending:[{caption_id:'A',view_id:'u',reason:'UNKNOWN_CAPTION',text:'L3FT'}]},
  fragments:[{label_id:'A',view_id:'u',purpose:'view_caption',crop:[2,4,10,9]}],roles:{views:[]},dimensions:{links:[]}};
 const scope=caption135(sheet,'partial',[{view_id:'u'}]);
 assert.equal(sheet.confirm135.requests[0].alternatives.at(-1).axes,null);
 assert.equal(sheet.confirm135.requests[0].fragment.label_id,'A');
 const after=local134(state,ref,sheet,scope);
 assert(after.items.slice(0,3).every(r=>r.status==='CHECK_CHAIN'));
 assert.deepEqual(after.items.slice(3),baseline.items.slice(3));
 assert(local134(state,ref,sheet).items.every(r=>r.status==='CHECK_CHAIN'));
 assert.deepEqual(local134(state,ref,sample()),baseline);
});
test('an empty or inconsistent partial request cannot suppress a dependent check',()=>{
 assert.throws(()=>caption135({},'partial',[]),/MISSING/);
 assert.throws(()=>caption135({},'partial',[{view_id:'a'}],[{view_id:'b'}]),/OUTSIDE/);
 assert.throws(()=>caption135({},'typo'),/INVALID/);
});
test('bounded conflict history keeps the original disagreement and forgotten count until revision change',()=>{
 const state={review135:true},label_id='a';
 const item={label_id,view_id:'left',axis:'X',kind:'overall',anchors_px:[[2,0],[30,0]],bases:['edge','outer']};
 for(let value=1;value<=12;value++)record133(state,ref,[item],[{label_id,value,unit:'cm',kind:'linear'}],'page');
 const row=summary133(state,ref).items[0];
 assert.equal(row.mm,10);
 assert.equal(row.conflict.mm,20);
 assert.deepEqual(row.rejected135.map(a=>a.mm),[50,60,70,80,90,100,110,120]);
 assert.equal(row.omitted135,2);
 const call=args=>correction134(state,ref,{groups:[{page:1,mode:'first',items:[item]}]},
  {page:1,correct_label:label_id,...args},()=>({label_id,png:'a',crop:[0,0,4,4]}));
 const fresh=call({});
 const res=call({verify_bases:item.bases,verify_view:item.view_id,verify_axis:item.axis,verify_anchors:item.anchors_px,page_id:fresh.page_id,
  answers:[{label_id,frame_id:fresh.items[0].frame_id,value:120,kind:'linear',unit:'mm'}]});
 assert.equal(res.accepted.length,0);
 assert.equal(res.observations133.items[0].omitted135,3);
 assert.deepEqual(summary133(state,{...ref,revision:10}).items,[]);
});

test('partial answers cannot create new chains or swap front and back with identical unsigned axes',()=>{
 const state={review135:true};
 const scoped=new Set(['u','v']);
 const make=direction=>{
  const s=sample();
  s.roles.views.push({id:'u',caption131:{direction}});
  return s;
 };
 assert.equal(local134(state,ref,make('front'),scoped).items.length,0);
 local134(state,ref,make('front'));
 const res=local134(state,ref,make('back'),scoped);
 assert(res.items.slice(0,3).every(r=>r.status==='CHECK_CHAIN'));
 assert(res.items.slice(3).every(r=>r.status==='REVIEW'));
});

test('internal callers cannot pass additional active chains outside the declared views',()=>{
 const state={review135:true};
 const partial=()=>local134(state,ref,sample(),new Set(['u']));
 assert.throws(partial,/OUTSIDE_REVIEW_SCOPE/);
 assert.deepEqual(summary133(state,ref).items,[]);
 const before=structuredClone(local134(state,ref,sample()));
 assert.throws(partial,/OUTSIDE_REVIEW_SCOPE/);
 assert.deepEqual(summary133(state,ref),before);
});
