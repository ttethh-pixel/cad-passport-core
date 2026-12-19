import test from 'node:test';
import assert from 'node:assert/strict';
import {semantic} from '../mcp/vision/coverage.mjs';

function plate(){
 const view={id:'V1',kind:'view',reviewed:true,box:[0,0,240,180]},source={sha256:'geometry-fixture',width:240,height:180};
 const candidate={id:'m1',role:'size',kind:'diameter',text:'4×Ø6',box:[170,20,45,15]};
 const features=[{id:'stock',view_ids:['V1'],parameters:{}},{id:'holes',view_ids:['V1'],parameters:{diameter:{status:'confirmed',value:6,source_ref:'m1',candidate_ids:['m1']},count:{status:'confirmed',value:4,source_ref:'m1.count',candidate_ids:['m1']}}}];
 const zone={id:'z',view_id:'V1',kind:'view',raw_box:view.box,box:view.box,status:'read',inspection:{source_sha256:source.sha256}};
 const evidence=[[30,30],[70,30],[30,100],[70,100]].map(([x,y],i)=>({id:'circle'+i,zone:'z',kind:'circle_candidate',status:'linked',feature_id:'holes',center:[x,y],radius:8,box:[x-8,y-8,17,17]}));
 const r={drawing_id:'plate',revision:1,source,body:{features,ignored_ids:[],candidate_ids:['m1'],passport:{views:[view],engineering:{construction:[{type:'profile',feature_id:'stock'},{type:'pattern',feature_id:'holes',diameter:'holes.diameter',count:'holes.count'}]}}},ocr:{candidates:[candidate]}};
 const m={sha256:source.sha256,complete:true,zones:[zone],labels:[{id:'L1',zone:'z',box:candidate.box}],evidence,claims:[]};r.ocr.managed_reading={coverage:m};return {r,m};
}
test('four linked bore contours required for a 4×Ø6 callout',()=>{
 const {r,m}=plate();assert.deepEqual(semantic(r,m),[]);
 m.evidence.pop();const missing=semantic(r,m);assert(missing.some(i=>i.code==='CONTOUR_VIEW_COUNT'&&i.actual===3&&i.expected===4));
});
test('conflicting face-view count and unknown observations stay blocked',()=>{
 const {r,m}=plate();const view={id:'V2',kind:'view',reviewed:true,box:[100,0,140,180]};r.body.passport.views.push(view);r.body.features[1].view_ids.push('V2');
 m.zones.push({id:'z2',view_id:'V2',kind:'view',status:'read',box:view.box,raw_box:view.box,inspection:{source_sha256:r.source.sha256}});
 m.evidence.push(...[[120,100],[150,100],[180,100]].map(([x,y],i)=>({id:'other'+i,zone:'z2',kind:'circle_candidate',status:'linked',feature_id:'holes',center:[x,y],radius:8,box:[x-8,y-8,17,17]})));
 assert(semantic(r,m).some(i=>i.code==='CONTOUR_VIEW_COUNT'&&i.view_id==='V2'&&i.actual===3));
 m.evidence=m.evidence.filter(e=>e.zone==='z');m.evidence[3].radius=17;assert(semantic(r,m).some(i=>i.code==='CONTOUR_FORM_CONFLICT'));
 m.evidence[3].kind='other';assert(semantic(r,m).some(i=>i.code==='CONTOUR_VIEW_COUNT'&&i.actual===3));
 m.evidence=[];assert(semantic(r,m).some(i=>i.code==='CONTOUR_GROUP_UNKNOWN'));
});
test('group count cannot be covered by unrelated stock or other view',()=>{
 const {r,m}=plate();m.evidence[3].feature_id='stock';assert(semantic(r,m).some(i=>i.code==='CONTOUR_VIEW_COUNT'&&i.actual===3));
 m.evidence[3].feature_id='holes';m.evidence[3].kind='hole';m.evidence[3].feature_id='stock';assert(semantic(r,m).some(i=>i.code==='CONTOUR_FEATURE_KIND_MISMATCH'));
});
import {provenanceIssues,invalidateDependentFacts} from '../mcp/vision/passport-core/geometry.mjs';
import {auditPassport} from '../mcp/drawing-passport.mjs';
import {compile} from '../mcp/vision/compiler.mjs';
import {checkRevision,checkSupportId} from '../mcp/vision/passport-core/v1.mjs';

function dependentBody(){
 const read=(value,id)=>({status:'confirmed',unit:'mm',value,candidate_ids:[id],source_ref:id,provenance:{kind:'read'}});
 const computed=(value,from,formula)=>({status:'derived',unit:'mm',value,note:'explicit formula',provenance:{kind:'calculated',from,formula}});
 const feature=(id,parameters)=>({id,label:id,view_ids:['V1'],required:Object.keys(parameters),parameters});
 return {candidate_ids:['a','b'],ignored_ids:[],features:[feature('stock',{x:read(40,'a'),half:computed(20,['stock.x'],'half')}),
  feature('holes',{offset:computed(20,['stock.half'],'identity'),diameter:read(6,'b')})],passport:{views:[{id:'V1',kind:'view',reviewed:true,box:[0,0,240,180]}],steps:[{id:'stock-step',operation:'stock',feature_ids:['stock'],check:'check'},{id:'holes-step',operation:'bore',feature_ids:['holes'],check:'check'}],gaps:[],engineering:{construction:[{feature_id:'holes',center:['holes.offset',0]}]}}};
}
test('dependency changes invalidate only their transitive dimensions and downstream operations',()=>{
 const before=dependentBody(),body=structuredClone(before);
 assert.deepEqual(provenanceIssues(before),[]);
 const oldReadings=[{id:'a',text:'40',role:'size'},{id:'b',text:'Ø6',role:'size'}],readings=[{...oldReadings[0],text:'44'},oldReadings[1]];
 body.features[0].parameters.x.value=44;
 const result=invalidateDependentFacts(before,body,{oldReadings,readings,revision:2});
 assert.deepEqual(result.invalidated.sort(),['holes.offset','stock.half']);assert.deepEqual(result.steps,['stock-step','holes-step']);
 assert.equal(body.features[1].parameters.diameter.status,'confirmed');assert.deepEqual(body.features[1].parameters.diameter,before.features[1].parameters.diameter);
 assert.equal(body.features[0].parameters.half.status,'estimated');assert.equal(body.features[1].parameters.offset.status,'estimated');
 assert.deepEqual(provenanceIssues(body).map(i=>i.reason),['SOURCE_CHANGED','SOURCE_CHANGED']);
 assert.deepEqual(compile({body},body.passport.engineering).steps,[]);
 const retry=invalidateDependentFacts(body,structuredClone(body),{oldReadings:readings,readings,revision:3});assert.deepEqual(retry.invalidated,[]);
 const repaired=structuredClone(body);for(const [f,k] of [[0,'half'],[1,'offset']]){const p=repaired.features[f].parameters[k];p.value=22;p.status='derived';delete p.provenance.invalidated_by;delete p.provenance.invalidated_revision;}
 assert.deepEqual(provenanceIssues(repaired),[]);
 const changedView=structuredClone(before);changedView.passport.views[0].box[2]=230;const review=invalidateDependentFacts(before,changedView,{oldReadings,readings:oldReadings,revision:3});assert(review.invalidated.includes('holes.offset'));
});
test('cycles, foreign and missing source, and fabricated confirmation are rejected at audit/compile',()=>{
 const body=dependentBody();body.features[0].parameters.half.provenance.from=['holes.offset'];
 assert(provenanceIssues(body).some(i=>i.reason==='CYCLIC_DEPENDENCY'));
 body.features[0].parameters.half.provenance.from=['foreign.x'];assert(provenanceIssues(body).some(i=>i.reason==='UNKNOWN_DEPENDENCY'));
 const audit=auditPassport({width:240,height:180,points:[]},body,{candidates:[{id:'a',text:'40',role:'size'},{id:'b',text:'Ø6',role:'size'}]},'plate');
 assert(audit.issues.some(i=>i.code==='DIMENSION_PROVENANCE'));assert.equal(compile({body},body.passport.engineering).accepted,false);
 const body2=dependentBody();body2.features[0].parameters.x.provenance={kind:'confirmed'};assert(provenanceIssues(body2).some(i=>i.reason==='CONFIRMATION_UNPROVED'));
 const legacy=dependentBody();delete legacy.features[0].parameters.half.provenance;assert(provenanceIssues(legacy).some(i=>i.ref==='holes.offset'&&i.reason==='FORMULA_OR_SOURCE_UNPROVED'));
 const scope={drawing_id:'plate',source_sha256:'drawing',revision:2};assert.equal(checkRevision(scope,{...scope,revision:1}).reason,'REVISION_STALE');
 assert.equal(checkSupportId([{id:'support',ref:'a',view_id:'V1',axis:'X',kind:'overall',status:'candidate'}],{support_id:'support',ref:'b',view:'V1',axis:'X'}).reason,'SUPPORT_SOURCE_MISMATCH');
});
import {DrawingPassports} from '../mcp/drawing-passport.mjs';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
test('normal store preserves the revision and invalidates dependent facts on a changed source',async t=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'passport-dependencies-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const image=path.join(dir,'sheet.png');await writeFile(image,Buffer.from('synthetic input; worker is stubbed'));
 const body=dependentBody(),ocr={candidates:[{id:'a',text:'40',role:'size',kind:'linear',box:[10,10,20,12]},{id:'b',text:'Ø6',role:'size',kind:'diameter',box:[10,30,20,12]}]};
 const store=new DrawingPassports(dir,undefined,undefined,undefined,{worker:async()=>JSON.stringify({width:240,height:180,points:[]})});
 const first=await store.save({...body,image_path:image},ocr);assert.equal(first.revision,1);assert(!first.audit.issues.some(i=>i.code==='DIMENSION_PROVENANCE'));
 const revised=structuredClone(first.body);revised.features[0].parameters.x.value=44;
 const second=await store.save({...revised,drawing_id:first.drawing_id,expected_revision:1});assert.equal(second.revision,2);
 assert.deepEqual(second.audit.dependency_review.invalidated.sort(),['holes.offset','stock.half']);
 const saved=await store.get(first.drawing_id);assert.equal(saved.body.features[1].parameters.offset.status,'estimated');
 assert.deepEqual(saved.body.features[1].parameters.diameter,first.body.features[1].parameters.diameter);
 assert.deepEqual(saved.ocr,first.ocr);
 await assert.rejects(store.save({...revised,drawing_id:first.drawing_id,expected_revision:1}),e=>e.code==='PASSPORT_REVISION_MISMATCH');
});
test('complete L-profile and four individual Ø6 bores pass targeted inventory and compiler checks',()=>{
 const {r,m}=plate();const features=[],construction=[],candidates=[r.ocr.candidates[0]];
 const number=(value,id,unit='mm')=>({value,status:'confirmed',unit,candidate_ids:[id],source_ref:id,provenance:{kind:'read'}});
 const add=(id,label,values)=>{const parameters={};for(const [k,value] of Object.entries(values)){const ref=id+'_'+k;candidates.push({id:ref,text:String(value),role:'size',kind:'linear',box:[5,5,10,10]});parameters[k]=number(value,ref);}
  features.push({id,label,required:Object.keys(parameters),view_ids:['V1'],parameters});return parameters;};
 add('stock','L профиль',{x:80,y:60,arm:25,z:8});construction.push({feature_id:'stock',type:'profile',profile:'L',height:'stock.z'});
 const positions=[[12,12],[35,12],[65,12],[12,45]];
 for(const [i,[x,y]] of positions.entries()){const id='hole'+i,p=add(id,'Сквозное отверстие',{x,y});p.diameter=number(6,'m1');features.at(-1).required.push('diameter');construction.push({feature_id:id,type:'hole',diameter:id+'.diameter',axis:'Z',through:true,center:[id+'.x',id+'.y']});Object.assign(m.evidence[i],{feature_id:id,center:[x*2,y*2],box:[x*2-6,y*2-6,13,13],radius:6});}
 r.body.features=features;r.body.candidate_ids=candidates.map(c=>c.id);r.ocr.candidates=candidates;
 const ir={coordinate_system:{origin:'lower left',axes:'XYZ'},body_count:1,size_mm:[80,60,8],profiles:[{id:'L',points:[[0,0],['stock.x',0],['stock.x','stock.arm'],['stock.arm','stock.arm'],['stock.arm','stock.y'],[0,'stock.y']]}],construction};r.body.passport.engineering=ir;
 r.body.passport.steps=features.map(f=>({id:'step_'+f.id,feature_ids:[f.id],operation:f.label,check:'check'}));r.body.passport.gaps=[];
 assert.deepEqual(semantic(r,m),[]);const plan=compile(r,ir);assert.equal(plan.accepted,true,JSON.stringify(plan.issues));assert.equal(plan.hole_count,4);
 const missing=structuredClone(r);missing.ocr.managed_reading.coverage.evidence.pop();assert(semantic(missing).some(i=>i.code==='CONTOUR_VIEW_COUNT'&&i.actual===3));
 const omitted=structuredClone(r);omitted.body.passport.engineering.construction.pop();assert(semantic(omitted).some(i=>i.code==='CONTOUR_PLANNED_COUNT'&&i.actual===3));
});
test('explicit feature dependencies propagate to steps and reject foreign or cyclic features',()=>{
 const before=dependentBody();before.features[1].depends_on=['stock'];
 before.features.push({id:'finish',label:'finish',parameters:{},view_ids:['V1'],required:[],depends_on:['holes']},{id:'independent',label:'independent',parameters:{},view_ids:[],required:[]});
 before.passport.steps.push({id:'finish-step',feature_ids:['finish']},{id:'independent-step',feature_ids:['independent']});
 const next=structuredClone(before);next.features[0].parameters.x.value=42;
 const report=invalidateDependentFacts(before,next,{revision:2});assert(report.features.includes('finish'));assert(report.steps.includes('finish-step'));assert(!report.steps.includes('independent-step'));
 next.features[0].depends_on=['finish'];assert(provenanceIssues(next).some(i=>i.code==='GEOMETRY_FEATURE_DEPENDENCY'));
 next.features[0].depends_on=['other-sheet'];assert(provenanceIssues(next).some(i=>i.code==='GEOMETRY_FEATURE_DEPENDENCY'));
});
