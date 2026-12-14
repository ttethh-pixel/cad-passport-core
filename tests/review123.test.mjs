import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const {PNG}=createRequire(new URL('../mcp/package.json',import.meta.url))('pngjs');
import {caption123} from '../mcp/vision/caption123.mjs';
import {datums123} from '../mcp/vision/datums123.mjs';

test('caption crops retain local ids and never resolve axes',()=>{
 const src=new PNG({width:140,height:80});
 const sheet={roles:{views:[{id:'A',axes:null},{id:'B',axes:['X','Y']}]},
  dimensions:{local122:{local_links:[{label_id:'T',view_id:'A'},{label_id:'X',view_id:'B'}]}},
  captions119:{question:'?',candidates:['A','B'].map(view=>({view,
    labels:Array.from({length:10},(_,i)=>({id:'C'+i,box:[30,40,22,10]}))}))}};
 const before=structuredClone(sheet);
 const {fragments,caption_review123:r}=caption123(src,sheet);
 assert.equal(fragments.length,8);
 assert(r.review_only);
 assert.deepEqual(r.requests.map(q=>q.caption_id),fragments.map(f=>f.label_id));
 assert(r.requests.every(q=>q.view_id==='A'&&q.local_ids.join()==='T'));
 assert.deepEqual(before,sheet);
 assert.deepEqual(caption123(src,{}),{});
});

test('ordered witness contacts fill missing support only for unambiguous overall pairs',()=>{
 const link={label_id:'D',kind:'overall',view_id:'V',anchors:[[110,0],[10,0]],
   status:'candidate',witness122:{verified:true,ends:[{side:1,edge:'R',contact:20},{side:0,edge:'L',contact:25}]}};
 const sheet={dimensions:{links:[link]},material:{views:[{id:'V',box:[10,20,100,50]}]}};
 const get=()=>datums123(null,sheet,{},true)[0];
 assert.deepEqual(get().evidence.map(e=>e.support_px),[[110,20],[10,25]]);
 assert.equal(get().status,'review');
 link.witness122.ends.reverse();
 assert.equal(get().from,'unknown');
 link.witness122.ends.reverse();
 sheet.dimensions.ambiguous=['D'];
 assert.equal(get().to,'unknown');
 sheet.dimensions.ambiguous=[];
 link.kind='step';
 assert.equal(get().from,'unknown');
});
