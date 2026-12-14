import test from 'node:test';
import assert from 'node:assert/strict';
import {issueCaptionContext137,transfer137} from '../mcp/vision/transfer137.mjs';

function setup(){
 const ref={drawing_id:'drawing-1',revision:1};
 const context={};
 const view_id='v',caption_id='title';
 const frame_id=issueCaptionContext137(context,ref,{frame_id:'issued',purpose:'caption_context137',view_id,png:'pixels'},view_id,caption_id);
 const caption={view_id,caption_id,text:'FRONT',role:'front',axes:['X','Z']};
 const ids=['size','one','two'];
 const sheet={
  caption_evidence124:{accepted:[caption],pending:[]},
  caption_review123:{requests:[{view_id,caption_id}]},
  dimensions:{links:[]},
  roles:{views:[{id:view_id,role:'unknown',axes:null}]},
  local136:{views:[{view_id,caption_id,chains:[{total_id:ids[0],part_ids:ids.slice(1),direction:'horizontal'}],
   items:ids.map(label_id=>({label_id,anchors_px:[[1,2],[3,2]],status:'CONTINUOUS_WITNESSES',rotation_matches:true}))}]}
 };
 const answer={view_id,caption_id,frame_id,text:'Front'};
 const run=(answers=[answer],geometry=()=>({orientation:'unresolved',peer_view_id:'peer',view_extent_px:[1,3],stations:[]}),revision=1)=>
  transfer137(sheet,context,{...ref,revision},answers,geometry);
 return {run,sheet,answer};
}

test('registered literal and compatible projection produce only review links',()=>{
 const {run,sheet}=setup();
 const result=run();
 assert.equal(sheet.dimensions.links.length,0);
 assert.equal(sheet.roles.views[0].role,'unknown');
 assert.equal(result.dimensions.links.length,3);
 assert(result.dimensions.links.every(l=>l.axis==='X'&&l.status==='review'&&l.nominal_mm===null));
 assert.equal(run([]).dimensions.links.length,0);
});

test('wrong context, revision, mismatching literal and competing role remain blocked',()=>{
 const {run,sheet,answer}=setup();
 assert.throws(()=>run([{...answer,frame_id:'foreign'}]),/UNKNOWN_CAPTION_CONTEXT/);
 assert.throws(()=>run([answer],undefined,2),/UNKNOWN_CAPTION_CONTEXT/);
 for(const text of ['BACK','LEFT','FR0NT'])assert.equal(run([{...answer,text}]).dimensions.links.length,0);
 sheet.caption_evidence124.accepted.push({...sheet.caption_evidence124.accepted[0],view_id:'peer'});
 assert.equal(run().dimensions.links.length,0);
});

test('ambiguous projection and a broken witness cannot move a complete chain',()=>{
 const {run,sheet}=setup();
 assert.equal(run(undefined,()=>null).dimensions.links.length,0);
 sheet.local136.views[0].items[1].status='CHECK_LOCAL_ASSOCIATION';
 assert.equal(run().dimensions.links.length,0);
});
