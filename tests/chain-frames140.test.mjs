import test from 'node:test';
import assert from 'node:assert/strict';
import {issueChain140,submitChain140} from '../mcp/vision/chain-frames140.mjs';

test('issue distinct frames and accept a misspelled declaration only with explicit normalization',()=>{
 const src={width:100,height:100,data:Buffer.alloc(40000,255)};
 const context={};
 const ref={drawing_id:'sheet',revision:1};
 const labels=['a','b','c'].map((id,k)=>({id,box:[10+k*14,20,8,8]}));
 const check={view_id:'v',status:'CHAIN_FOR_REVIEW',chain:{direction:'horizontal',
  rows:labels.map((l,k)=>({label_id:l.id,anchors_px:[[k+10,30],[k+22,30]]}))}};
 const sheet={chains139:{checks:[check]}};
 const req={chain_view140:'v',unit_box140:[12,70,39,7]};
 const f=issueChain140(src,sheet,context,ref,labels,req);
 assert.equal(f.fragments.length,4);
 assert.equal(new Set(f.fragments.map(r=>r.frame_id)).size,4);
 const submit=(a,r=ref)=>submitChain140(context,r,{chain_id:f.chain_id,unit_frame_id:f.unit_frame_id,answers:[],...a},
  (proof,frames,answers,unit)=>({status:'checked',unit}));
 assert.equal(submit({unit_literal:'ALL DIMENSIONS ARE IN MILLIMITERS'}).status,'READ_CHAIN_UNIT');
 assert.equal(submit({unit_literal:'ALL DIMENSIONS ARE IN MILLIMITERS',unit_confirmed:'mm'}).unit,'mm');
 assert.equal(submit({unit_literal:'ALL DIMENSIONS ARE IN MILLIMETERS',unit_frame_id:f.frames[0].frame_id}).status,'READ_CHAIN_UNIT');
 assert.equal(submit({unit_literal:'SCALE 1:5',unit_confirmed:'mm'}).status,'READ_CHAIN_UNIT');
 assert.throws(()=>submit({}, {...ref,revision:2}),/UNKNOWN_CHAIN_FRAME_SET/);
 assert.equal(issueChain140(src,{},{},ref,labels,req).status,'READ_CHAIN_CONTEXT');
});
