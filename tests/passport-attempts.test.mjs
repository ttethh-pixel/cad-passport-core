import assert from 'node:assert/strict';
import test from 'node:test';
import {resumePassportAttempt,runPassportAttempt} from '../mcp/vision/passport-attempts.mjs';

const issues=[{code:'CHECK_ANCHOR',detail:{parameter:'f1.x',reason:'MISSING_LOCATOR',value:'m1'}},
 {code:'CHECK_ANCHOR',detail:{parameter:'f1.z',reason:'MISSING_LOCATOR',value:'m2'}}];
const evidence=(parameter,ref,view,support_id)=>({op:1,parameter,ref,view,support_id,checked:true});
const support=(id,ref,view_id,axis)=>({id,ref,view_id,axis,kind:'overall',status:'candidate',anchors_px:[[10,20],[30,40]]});

test('one new geometric proof reopens its field without spending another field’s attempt',async()=>{
 const store={};
 const r={drawing_id:'sheet',revision:7,source:{sha256:'hash'},body:{features:[]},ocr:{managed_reading:{questions:[]}}};
 const draft={ops:[['block','m1','m3','m2']],evidence:[]};
 let runs=0;
 let supports=[support('z7','m2','V2','Z'),support('x7','m1','V1','X')];
 const run=async()=>{runs++;return {status:'succeeded',problems:issues};};
 const call=()=>runPassportAttempt(store,r,'assess',{draft},run,async()=>({revision:r.revision,support_options:supports}),async result=>result);
 assert.deepEqual((await call()).attempt_blockers.map(row=>row.attempts),[1,1]);
 draft.evidence=[{...evidence('z','m2','V2','wrong'),locator:['прочитано иначе','вторая плоскость']}];
 assert.equal((await call()).terminal,true);
 assert.equal(runs,1);
 assert.deepEqual((await resumePassportAttempt(store,r)).draft.evidence,[]);
 draft.evidence=[evidence('z','m2','V2','z7')];
 assert.deepEqual((await call()).attempt_blockers.map(row=>row.attempts),[1,2]);
 r.revision++;
 supports=[support('z8','m2','V2','Z'),support('x8','m1','V1','X'),support('new','m2','V3','Z')];
 draft.evidence=[evidence('z','m2','V2','z8')];
 assert.equal((await call()).status,'PASSPORT_EVIDENCE_REQUIRED');
 draft.evidence=[evidence('z','m2','V3','new')];
 assert.equal((await call()).status,'PASSPORT_EVIDENCE_REQUIRED');
 assert.equal(runs,2);
 draft.evidence=[evidence('x','m1','V1','x8')];
 assert.deepEqual((await call()).blockers.map(row=>row.attempts),[2,2]);
 assert.equal(runs,3);
 r.ocr.managed_reading.questions.push({drawing_id:'sheet',source_sha256:'hash',parameter:'f1.z',view_id:'V3',
  decisions:[{actor:'human',scope:'unknown'}]});
 draft.evidence=[];
 assert.equal((await call()).terminal,true);
 assert.equal(runs,3);
 r.ocr.managed_reading.questions[0].decisions.push({actor:'human',scope:'binding',ref:'m2',value:18,unit:'mm'});
 draft.evidence=[];
 assert.deepEqual((await call()).attempt_blockers.map(row=>row.attempts),[2,1]);
 assert.equal(runs,4);
 assert.equal((await call()).terminal,true);
});

test('verification recognises an unconfirmed parameter in the current passport without counting revisions as progress',async()=>{
 const store={};
 const r={drawing_id:'sheet',revision:7,source:{sha256:'hash'},body:{features:[{id:'f1',label:'stock',parameters:{z:{source_ref:'m2'}}}]},
  ocr:{managed_reading:{questions:[]}}};
 let count=0;
 const call=()=>runPassportAttempt(store,r,'verify',{},async()=>{count++;return {status:'succeeded',issues:[{code:'UNCONFIRMED',detail:'f1.z'}]};},
  async()=>{throw Error('Unexpected geometry lookup');},async result=>result);
 assert.deepEqual((await call()).attempt_blockers[0].candidate_ids,['m2']);
 r.revision++;
 const stopped=await call();
 assert.equal(stopped.terminal,true);
 assert.equal(stopped.revision,8);
 assert.equal(count,1);
});

test('a verified datum decision reopens a relevant verification once, even after a stopped checkpoint',async()=>{
 const store={},coordinate_system={origin:'centre',axes:'XYZ'};
 const r={drawing_id:'sheet',revision:7,source:{sha256:'hash'},body:{passport:{engineering:{coordinate_system}},
  features:[{id:'f1',label:'stock',parameters:{z:{source_ref:'m2'}}}]},ocr:{managed_reading:{questions:[]}}};
 let count=0;
 const call=()=>runPassportAttempt(store,r,'verify',{},async()=>{count++;return {status:'succeeded',issues:[{code:'UNCONFIRMED',detail:'f1.z'}]};},
  async()=>{throw Error('Unexpected geometry lookup');},async result=>result);
 await call();assert.equal((await call()).terminal,true);
 const proposal={coordinate_system,sources:['m2']};
 r.ocr.managed_reading.datum_review={id:'datum',proposal,decision:{question_id:'datum',source_sha256:'wrong',choice:'confirmed',actor:'human'}};
 assert.equal((await call()).terminal,true);assert.equal(count,1);
 r.ocr.managed_reading.datum_review.decision.source_sha256='hash';
 await call();assert.equal(count,2);
 r.revision++;assert.equal((await call()).terminal,true);assert.equal(count,2);
});

test('new exterior source geometry refreshes an OUTSIDE_VIEW checkpoint once for that exact source',async()=>{
 const store={},r={drawing_id:'sheet',revision:7,source:{sha256:'hash'},body:{features:[]},ocr:{managed_reading:{questions:[]}}};
 const draft={ops:[['block','m1','m2','m3']],evidence:[]};
 let count=0,proofs=[];
 const run=async()=>{count++;return {status:'succeeded',problems:[{code:'CHECK_ANCHOR',detail:{parameter:'f1.z',reason:'OUTSIDE_VIEW',value:'m3'}}]};};
 const call=()=>runPassportAttempt(store,r,'assess',{draft},run,async()=>({revision:r.revision,support_options:[]}),async result=>result,async()=>proofs);
 await call();assert.equal((await call()).terminal,true);assert.equal(count,1);
 proofs=[{scope:'gapped_extension_observation',source_sha256:'hash',parameter:'f1.z',ref:'foreign',view_id:'V2',anchors_px:[[1,2],[1,10]],contacts_px:[[3,2],[3,10]]}];
 assert.equal((await call()).terminal,true);assert.equal(count,1);
 proofs[0].ref='m3';await call();assert.equal(count,2);
 r.revision++;assert.equal((await call()).terminal,true);assert.equal(count,2);
});
