import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {checkExteriorSupport,preparePassport,prepareCompletePassport,normalizeSourceObservation,sameSupportEvidence} from 'cad-passport-core';
const fixture=name=>JSON.parse(readFileSync(new URL('fixtures/'+name+'.json',import.meta.url),'utf8'));
function section(){
  const data=fixture('tflex-exterior-section');const {scope,sheet,views,reading,option,segments}=data;
  const row={id:reading.id,raw:reading.text,kind:reading.kind,role:reading.role,box:reading.box,sheet_id:sheet.id,scope,view_id:null};
  const support={id:'section-depth-support',ref:row.id,kind:'overall',axis:'Z',status:'candidate',view_id:data.confirmed_view_proof.view_id,
    sheet_id:sheet.id,scope,anchors_px:option.anchors,extension_ids:option.extensions,arrow_evidence:option.arrow_evidence,
    outer_support:option.outer_support,shaft_segments:option.shaft_segments,flags:[]};
  assert.deepEqual(support.anchors_px,data.confirmed_view_proof.anchors_px);
  const evidence={scope,sheet,views,readings:[row],support_options:[support],source_geometry:{scope,segments},
    required_parameters:[{parameter:'Stock.z',source_ref:row.id,view_id:support.view_id,axis:'Z',field:'nominal',proof:'overall'}],
    groups:[],contours:[],coverage_complete:false};
  return {data,evidence,support,row,proposal:{scope,parameters:[]}};
}

test('saved T-FLEX section A-A: both short extensions prove view ownership and the read 16 mm is bound',()=>{
  const {evidence,support,row,proposal,data}=section();
  const proof=checkExteriorSupport(evidence,support,row);
  assert.equal(proof.ok,true,JSON.stringify(proof));
  assert.deepEqual(proof.contacts_px,data.confirmed_view_proof.contacts_px);
  assert.deepEqual(proof.extension_gaps,[[10,10],[10,10]]);
  const result=preparePassport(evidence,proposal),p=result.body.features[0].parameters.z;
  assert.equal(p.value,16);assert.equal(p.source_ref,'m17');assert.equal(p.binding.source_view_proof.view_id,'V2');
  assert.equal(result.ready_for_passport,false);assert.equal(prepareCompletePassport(evidence,proposal).passport_admitted,false);
  const thread=normalizeSourceObservation({...data.thread_reading,raw:data.thread_reading.text});
  assert.equal(thread.status,'read');assert(thread.fields.some(f=>f.role==='through'&&f.value===true));
});

test('section proof fails closed on long gap, missing witness, conflicting view, stale or rejected support',()=>{
  const cases=[
    [({evidence})=>{evidence.source_geometry.segments.find(s=>s.id==='S141').a[0]+=25;},'EXTERIOR_GAP_TOO_LARGE'],
    [({evidence})=>{evidence.source_geometry.segments=evidence.source_geometry.segments.filter(s=>s.id!=='S142');},'EXTERIOR_EXTENSION_MISMATCH'],
    [({evidence})=>{evidence.views.push({...evidence.views[1],id:'other'});},'EXTERIOR_VIEW_AMBIGUOUS'],
    [({support})=>{support.operator_observation='does_not_apply';},'EXTERIOR_OPERATOR_CONFLICT'],
    [({support})=>{support.arrow_evidence=[true,false];},'EXTERIOR_SUPPORT_INCOMPLETE'],
    [({evidence})=>{evidence.source_geometry.scope={...evidence.scope,revision:11};},'EXTERIOR_PROOF_SCOPE_OR_SOURCE'],
    [({support})=>{support.outer_support.extension_gaps=[[0,0],[10,10]];},'EXTERIOR_GAP_EVIDENCE_CHANGED'],
    [({support})=>{support.extension_ids.reverse();},'EXTERIOR_EXTENSION_MISMATCH']];
  for(const [change,reason] of cases){
    const input=section();change(input);
    const checked=checkExteriorSupport(input.evidence,input.support,input.row);assert.equal(checked.reason,reason);
    const result=preparePassport(input.evidence,input.proposal);
    assert.equal(result.body.features[0].parameters.z.value,null,reason);
    assert(result.questions.some(q=>q.candidates.some(c=>c.reason===reason)),reason);
  }
});

test('same visible numbers from a changed source, coordinate target or face are not the same proof',()=>{
  const {support}=section();assert(sameSupportEvidence(support,structuredClone(support)));
  assert(!sameSupportEvidence(support,{...support,arrow_evidence:[true,false]}));
  const location={...support,kind:'coordinate',frame_id:'X',contour_ids:['hole1'],from:'min',base_profile_id:'plate',base_contact_px:[100,200]};
  assert(sameSupportEvidence(location,structuredClone(location)));
  for(const changed of [{frame_id:'Y'},{contour_ids:['other']},{from:'max'},{base_contact_px:[100,201]}])
    assert(!sameSupportEvidence(location,{...location,...changed}));
});


test('the same exterior attachment rule works along the horizontal raster axis and rejects an unexplained shaft break',()=>{
 const input=section(),{evidence,row,support}=input;
 const swap=p=>[p[1],p[0]],swapBox=b=>[b[1],b[0],b[3],b[2]];
 [evidence.sheet.width,evidence.sheet.height]=[evidence.sheet.height,evidence.sheet.width];
 for(const v of evidence.views)v.box=swapBox(v.box);
 row.box=swapBox(row.box);support.anchors_px=support.anchors_px.map(swap);support.outer_support.contacts=support.outer_support.contacts.map(swap);
 for(const segment of evidence.source_geometry.segments){segment.a=swap(segment.a);segment.b=swap(segment.b);}
 assert(checkExteriorSupport(evidence,support,row).ok);
 const shaft=evidence.source_geometry.segments.find(s=>s.id==='S98');
 shaft.b=[shaft.a[0]+8,shaft.a[1]];
 const end=support.anchors_px[1];evidence.source_geometry.segments.push({id:'shaft-tail',a:[end[0]-8,end[1]],b:end});
 support.shaft_segments.push('shaft-tail');
 assert.equal(checkExteriorSupport(evidence,support,row).reason,'EXTERIOR_SHAFT_GAP_UNPROVED');
});
