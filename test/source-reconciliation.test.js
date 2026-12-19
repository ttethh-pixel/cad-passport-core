import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {reconcileSourceReading,normalizeSourceObservation} from 'cad-passport-core';
const fixture=name=>JSON.parse(readFileSync(new URL('fixtures/'+name+'.json',import.meta.url),'utf8'));
import {savedTflexReconciliation} from './fixtures/tflex-reconciliation.mjs';
const tflex=()=>savedTflexReconciliation(fixture('tflex-coordinate-review'));

test('saved assisted T-FLEX reading conflict 20→17 is reconciled with both source observations and current proof',()=>{
 const input=tflex(),result=reconcileSourceReading(input);
 assert.equal(result.ok,true,JSON.stringify(result));assert.equal(result.original.raw,'20');assert.equal(result.candidate.raw,'17');
 assert.equal(result.candidate.supersedes,input.original.id);assert.equal(input.original.raw,'20');
 assert.equal(normalizeSourceObservation(result.candidate).fields[0].value,17);
 assert.equal(result.ready_for_passport,false);assert.equal(result.ready_for_construction,false);
 assert.deepEqual(reconcileSourceReading(input),result);
 assert.equal(reconcileSourceReading({...input,candidate_id:'another-id'}).reason,'READING_SOURCE_MISMATCH');
});

test('same text on another support, repeated model observations, stale or disagreeing receipts cannot reconcile',()=>{
 const cases=[
  [r=>{r.readback.anchors_px=[[186,700],[186,560]];},'READING_SUPPORT_MISMATCH'],
  [r=>{r.readback.view_id='V2';},'INDEPENDENT_READING_REQUIRED'],
  [r=>{r.readback.axis='X';},'READING_SUPPORT_MISMATCH'],
  [r=>{r.readback.raw='20';},'READING_SOURCES_CONFLICT'],
  [r=>{r.operator.actor='addressed_reader';},'OPERATOR_READING_REQUIRED'],
  [r=>{r.operator.decision='unknown';},'OPERATOR_READING_REQUIRED'],
  [r=>{r.support.scope={...r.scope,revision:r.scope.revision-1};},'READING_SELECTION_STALE'],
  [r=>{r.readback.scope={...r.scope,source_sha256:'foreign'};},'READING_SELECTION_STALE'],
  [r=>{r.operator.value=20;r.readback.raw='20';},'READING_SCALE_CONFLICT']];
 for(const [change,reason] of cases){const input=tflex();change(input);assert.equal(reconcileSourceReading(input).reason,reason);}
});

test('Kompas pre-save XInset is compatible with typed source reconciliation, and a false matching value is rejected',()=>{
 const raw=fixture('kompas-preparation-complete').evidence,r=raw.readings.find(x=>x.id==='XInset');
 const scope={...raw.scope,revision:3},oldScope={...scope,revision:1};
 const [x,y,right,bottom]=r.region.box,box=[x,y,right-x,bottom-y];
 // Independent synthetic mutation of the saved source mark. No prior answer
 // existed in the Kompas saved data; source 15 remains its original observation.
 const original={id:r.id,raw:'14',kind:'linear',role:'location',view_id:r.view,box,scope:oldScope};
 const common={question_id:'kompas-x',view_id:r.view,ref:r.id,box,axis:'X',anchors_px:[[180,155],[300,155]],extension_ids:['left','center']};
 const operator={...common,scope:oldScope,actor:'operator',operator_confirmed:true,decision:'observation',unit:'mm',value:15};
 const readback={...common,scope:{...scope,revision:2},actor:'addressed_reader',review_only:true,raw:r.raw,kind:'linear',role:'location'};
 const support={...common,scope,axis:'X',scale_px_per_mm:8,scale_sources:['Width','Height']};
 const input={scope,original,operator,readback,support,question_id:common.question_id,candidate_id:'reading-kompas-x'};
 assert.equal(reconcileSourceReading(input).candidate.raw,r.raw);
 assert.equal(reconcileSourceReading({...input,operator:{...operator,value:14},readback:{...readback,raw:'14'}}).reason,'READING_SCALE_CONFLICT');
});
