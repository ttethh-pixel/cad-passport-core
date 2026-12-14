import assert from 'node:assert/strict';
import test from 'node:test';
import {createRequire} from 'node:module';
import {caption137} from '../mcp/vision/caption137.mjs';
const {PNG}=createRequire(new URL('../mcp/vision/caption137.mjs',import.meta.url))('pngjs');

function fixture(){
 const src=new PNG({width:200,height:140});
 src.data.fill(255);
 return {src,sheet:{drawing_id:'fresh',revision:1,roles:{views:[{id:'A',role:'unknown',shared:[{axis:'x',with:'B'}]}]},
  material:{views:[{id:'A',box:[20,10,120,70]}]},
  dimensions:{local122:{local_links:[{view_id:'A',label_id:'D'}]}},
  caption_review123:{requests:[{view_id:'A',caption_id:'C',local_ids:['D']}]},
  fragments:[{purpose:'view_caption',view_id:'A',label_id:'C',box:[60,95,35,12],crop:[51,92,56,19]}],
  caption_evidence124:{accepted:[],pending:[{view_id:'A',caption_id:'C',text:'BOTTON',reason:'UNKNOWN_CAPTION'}]}}};
}

test('literal and overview carry unique source-bound identifiers without changing the sheet',()=>{
 const {src,sheet}=fixture();
 const baseline=structuredClone(sheet);
 const summary=caption137(src,sheet);
 assert.equal(summary.fragments,undefined);
 assert.equal(summary.caption137.questions[0].candidates[0].frame_id,undefined);
 assert.equal(summary.caption137.questions[0].candidates[0].readings[0].literal,'BOTTON');
 const focused=caption137(src,sheet,{view_id:'A'});
 const [context,caption]=focused.fragments;
 assert.equal(context.frame_id,focused.caption137.context_frame_id);
 assert.equal(caption.frame_id,focused.caption137.questions[0].candidates[0].frame_id);
 assert.notEqual(context.frame_id,caption.frame_id);
 assert.equal(context.purpose,'caption_context137');
 assert.equal(caption.purpose,'caption_literal137');
 assert.deepEqual(caption137(src,sheet,{view_id:'A'}),focused);
 assert.deepEqual(sheet,baseline);
 assert.notEqual(caption137(src,{...sheet,revision:2},{view_id:'A'}).fragments[0].frame_id,context.frame_id);
 src.data[(97*src.width+65)*4]=0;
 const updated=caption137(src,sheet,{view_id:'A'});
 assert.notEqual(updated.fragments[0].frame_id,context.frame_id);
 assert.notEqual(updated.fragments[1].frame_id,caption.frame_id);
});

test('missing caption leaves geometry local and requests original detail',()=>{
 const {src,sheet}=fixture();
 delete sheet.caption_review123;
 delete sheet.fragments;
 const result=caption137(src,sheet,{view_id:'A'});
 assert.equal(result.caption137.questions[0].status,'REQUEST_SOURCE_DETAIL');
 assert.equal(result.fragments.length,1);
 assert.equal(result.fragments[0].purpose,'caption_context137');
 assert.deepEqual(result.caption137.questions[0].candidates,[]);
 assert.deepEqual(result.caption137.questions[0].local_ids,['D']);
 assert.equal(sheet.roles.views[0].role,'unknown');
 assert.throws(()=>caption137(src,sheet,{caption_id:'C'}),/Select one caption view/);
});

test('competing prompts preserve both literal observations without settling the conflict',()=>{
 const {src,sheet}=fixture();
 sheet.caption_review123.requests.push({view_id:'A',caption_id:'C2',local_ids:['D']});
 sheet.fragments.push({purpose:'view_caption',view_id:'A',label_id:'C2',box:[70,111,30,10],crop:[63,110,50,14]});
 sheet.caption_evidence124.pending.push({view_id:'A',caption_id:'C2',text:'FRONT',reason:'MULTIPLE_CAPTIONS'});
 const result=caption137(src,sheet,{view_id:'A',caption_id:'C2'});
 const question=result.caption137.questions[0];
 assert.equal(question.status,'COMPETING_CAPTIONS');
 assert.deepEqual(question.candidates.map(c=>c.readings[0].literal),['BOTTON','FRONT']);
 assert.deepEqual(result.fragments.map(f=>f.label_id),['view-A','C2']);
});

test('caption from unrelated view or out of bounds cannot give trusted literal crop',()=>{
 const {src,sheet}=fixture();
 sheet.fragments[0].crop=[170,92,56,19];
 assert.equal(caption137(src,sheet).caption137.questions[0].status,'REQUEST_SOURCE_DETAIL');
 assert.throws(()=>caption137(src,sheet,{view_id:'B',caption_id:'C'}),/Select one caption view/);
});
