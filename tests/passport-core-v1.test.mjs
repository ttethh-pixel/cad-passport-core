import assert from 'node:assert/strict';
import test from 'node:test';
import {version,checkRevision,checkSupportId,checkClarification} from '../mcp/vision/passport-core/v1.mjs';

const current={drawing_id:'sheet',source_sha256:'image',revision:20};
const selected={support_id:'support-x',ref:'m4',view:'V2',axis:'X'};
const support={id:selected.support_id,ref:selected.ref,view_id:selected.view,axis:selected.axis,kind:'overall',status:'candidate',
 anchors_px:[[110,274],[507,274]],extension_ids:['S90','S89']};
const question={id:'decision-1',drawing_id:'sheet',source_sha256:'image',issued_revision:12,evidence_key:'scoped-evidence'};

test('the pure module checks the current sheet and selects the exact pair',()=>{
 assert.equal(version,'1.0.0');
 assert.deepEqual(checkRevision(current,{...current}),{ok:true});
 assert.deepEqual(checkSupportId([support],selected,{overallPair:true}),{ok:true,support});
 assert.equal(checkRevision(current,{...current,drawing_id:'other'}).reason,'DRAWING_MISMATCH');
 assert.equal(checkRevision(current,{...current,source_sha256:'other'}).reason,'SOURCE_MISMATCH');
 assert.equal(checkRevision(current,{...current,revision:19}).reason,'REVISION_STALE');
});

test('the correct number does not establish a foreign, ambiguous or incomplete pair',()=>{
 for(const [request,reason] of [
  [{support_id:'other'},'SUPPORT_NOT_FOUND'],[{ref:'same-number-other-label'},'SUPPORT_SOURCE_MISMATCH'],
  [{view:'V1'},'SUPPORT_VIEW_MISMATCH'],[{axis:'Z'},'SUPPORT_AXIS_MISMATCH'],
  [{axis:undefined},'SUPPORT_AXIS_MISMATCH'],
 ])assert.deepEqual(checkSupportId([support],{...selected,...request},{overallPair:true}),{ok:false,reason});
 for(const [options,reason] of [
  [[{...support,status:'review'}],'SUPPORT_UNCONFIRMED'],[[{...support,kind:'step'}],'SUPPORT_KIND_MISMATCH'],
  [[{...support,extension_ids:['S90','S90']}],'SUPPORT_PAIR_INCOMPLETE'],
  [[support,{...support,id:'competing'}],'SUPPORT_AMBIGUOUS'],
 ])assert.deepEqual(checkSupportId(options,selected,{overallPair:true}),{ok:false,reason});
});

test('an old issued question can survive if the answer and the evidence are current',()=>{
 const request={...current,question_id:question.id};
 assert.equal(checkClarification(current,request,question,'scoped-evidence').ok,true);
 assert.equal(checkClarification(current,{...request,revision:12},question,'scoped-evidence').reason,'REVISION_STALE');
 assert.equal(checkClarification(current,request,question,'changed-evidence').reason,'QUESTION_EVIDENCE_CHANGED');
 assert.equal(checkClarification(current,request,{...question,source_sha256:'other'},'scoped-evidence').reason,'QUESTION_SCOPE_MISMATCH');
 assert.equal(checkClarification(current,request,null,'scoped-evidence').reason,'QUESTION_NOT_FOUND');
});
