import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {prepareCompletePassport,preparePassport,applyCompletePreparationAnswer,reconcileSourceReading} from 'cad-passport-core';
import {savedTflexReconciliation} from './fixtures/tflex-reconciliation.mjs';
const fixture=name=>JSON.parse(readFileSync(new URL('fixtures/'+name+'.json',import.meta.url),'utf8'));
const box=([x,y,r,b])=>[x,y,r-x,b-y];
const resultParameters=r=>Object.fromEntries(r.body.features.flatMap(f=>Object.entries(f.parameters).map(([k,p])=>[f.id+'.'+k,p.value])));
const profile=(id,feature_id,view_id,box,scope)=>({id,feature_id,view_id,box,scope,sheet_id:'L1',kind:'profile',status:'observed',form:'rectangle'});
const frame=(id,axis,pixel_axis,sign,view_id,profile_id,stock_parameter,scope)=>({id,axis,pixel_axis,sign,view_id,profile_id,stock_parameter,scope});
const requirement=(parameter,field,proof,view_id,source_ref,axis)=>({parameter,field,proof,view_id,source_ref,axis});
const formula=(parameter,from,formula,view_id)=>({parameter,from,formula,field:'nominal',proof:'formula',view_id});
function reviewed(evidence,features,zones){
  evidence.geometry_review={scope:evidence.scope,view_ids:evidence.views.map(v=>v.id),contour_ids:evidence.contours.map(c=>c.id),
    contours:structuredClone(evidence.contours),reading_ids:evidence.readings.map(r=>r.id),features,zones};
  evidence.coverage_complete=true;
  return {evidence,proposal:{scope:evidence.scope,parameters:[]}};
}
function kompas(){
  const {sheet,views,evidence:r}=fixture('kompas-preparation-complete');
  const v=fixture('kompas-coordinate-vectors');assert.equal(v.source_sha256,r.scope.source_sha256);assert(v.coverage.every(x=>x>=.99));
  const scope=r.scope,stock=['Stock.Width_nominal','Stock.Height_nominal','Stock.Thickness_nominal'];
  const readings=r.readings.map(x=>({id:x.id,raw:x.raw,kind:x.id==='Diameter'?'diameter':'linear',
    role:['XInset','YInset'].includes(x.id)?'location':'size',fields:x.fields,box:box(x.region.box),view_id:x.view,sheet_id:'L1',scope}));
  // Captions are explicitly drawn by the saved generator and are not sizes.
  readings.push(...[['title-top','TOP','Top',[440,688,40,20]],['title-front','FRONT','Front',[440,856,60,20]]].map(([id,raw,view_id,box])=>
    ({id,raw,view_id,box,kind:'note',role:'note',status:'excluded',exclusion_proof:'source generator view caption',sheet_id:'L1',scope})));
  const contours=[profile('TopStock','Stock','Top',box([180,180,820,660]),scope),profile('FrontStock','Stock','Front',box([180,790,820,838]),scope),
    ...r.circles.map(c=>({id:c.id,feature_id:c.feature_id,view_id:c.view_id,box:box(c.region.box),center:c.center_px,radius:c.radius_px,
      kind:'circle',status:'observed',scope,sheet_id:'L1'}))];
  const frames=[frame('K-X','X',0,1,'Top','TopStock',stock[0],scope),frame('K-Y','Y',1,-1,'Top','TopStock',stock[1],scope)];
  // The coordinate extensions come from the saved fixture-generator lines.
  // No derived numeric answers from a previous passport are imported.
  const support_options=[...r.support_options.map(s=>({...s,scope})),
    {id:'K-offset-X',ref:'XInset',axis:'X',view_id:'Top',frame_id:'K-X',anchors_px:[[180,155],[300,155]],
      extension_ids:['XInsetA','XInsetB'],base_contact_px:[180,180],base_profile_id:'TopStock',from:'min',contour_ids:['C1','C3']},
    {id:'K-offset-Y',ref:'YInset',axis:'Y',view_id:'Top',frame_id:'K-Y',anchors_px:[[145,660],[145,540]],
      extension_ids:['YInsetA','YInsetB'],base_contact_px:[180,660],base_profile_id:'TopStock',from:'min',contour_ids:['C3','C4']}].map(s=>({kind:'coordinate',sheet_id:'L1',status:'candidate',scope,...s}));
  const required_parameters=r.required_parameters.map(x=>{
    const b=r.required_bindings.find(b=>b.parameter===x.parameter);
    if(b)return requirement(x.parameter,x.role,'overall',b.view,x.dimension,b.axis);
    if(x.formula)return formula(x.parameter,x.from,x.formula,'Top');
    if(x.dimension==='Diameter')return requirement(x.parameter,x.role,'group','Top','Diameter');
    return requirement(x.parameter,x.role,'coordinate','Top',x.dimension,x.dimension==='XInset'?'X':'Y');
  });
  const locations=r.circles.flatMap(c=>[
    {contour_id:c.id,frame_id:'K-X',origin:'min',parameter:'Holes.'+(c.center_px[0]===300?'XInset':'XRight')+'_nominal'},
    {contour_id:c.id,frame_id:'K-Y',origin:'min',parameter:'Holes.'+(c.center_px[1]===540?'YInset':'YHigh')+'_nominal'}]);
  return reviewed({scope,sheet,views:views.map(v=>({...v,box:box(v.region.box)})),readings,support_options,frames,required_parameters,
    groups:r.required_groups.map(g=>({...g,box:box(g.region.box),leader:{scope,ref:'Diameter',view_id:'Top',segment_id:'source-leader',tip_px:[700,300],end_px:[775,240],contour_id:'C2'}})),contours},[
    {id:'Stock',kind:'stock',contour_ids:['TopStock','FrontStock'],dimensions:stock,projections:[
      {profile_id:'TopStock',view_id:'Top',dimensions:[{parameter:stock[0],pixel_axis:0,anchors_px:r.support_options[0].anchors_px},{parameter:stock[1],pixel_axis:1,anchors_px:r.support_options[1].anchors_px}]},
      {profile_id:'FrontStock',view_id:'Front',dimensions:[{parameter:stock[0],pixel_axis:0,anchors_px:[[180,790],[820,790]]},{parameter:stock[2],pixel_axis:1,anchors_px:r.support_options[2].anchors_px}]}]},
    {id:'Holes',kind:'hole',contour_ids:r.circles.map(c=>c.id),diameter_parameter:'Holes.Diameter_nominal',through_parameter:'Holes.through',locations}],
    [...views.map(v=>({id:'K-zone-'+v.id,box:box(v.region.box),view_id:v.id,scope,status:'reviewed',receipt:'saved reviewed synthetic view',
      reading_ids:readings.filter(r=>r.view_id===v.id).map(r=>r.id)})),
    {id:'K-sheet',box:[0,0,sheet.width,sheet.height],scope,status:'reviewed',receipt:'synthetic generator complete source inventory',reading_ids:readings.map(r=>r.id)}]);
}
function tflex(){
  const r=fixture('tflex-coordinate-review'),scope=r.scope,coverage=r.callouts;
  const location=r.coordinates,projection=r.projection.find(p=>p.kind==='stock_span').pair;
  const stock=['f1.x','f1.y','f1.z'];
  const x=r.dispositions.find(s=>s.source_ref==='r1'),y=r.dispositions.find(s=>s.source_ref==='r6'),z=r.dispositions.find(s=>s.source_ref==='r15');
  const support=(d,axis)=>({id:'pair-'+d.source_ref,ref:d.source_ref,view_id:d.view_id,axis,kind:'overall',status:'candidate',
    anchors_px:d.supports_px,extension_ids:d.extensions,scope,sheet_id:'L1'});
  const circle=r.observed[0];
  const top=profile('top-stock','f1','V1',[x.supports_px[0][0],y.supports_px[0][1],x.supports_px[1][0]-x.supports_px[0][0],y.supports_px[1][1]-y.supports_px[0][1]],scope);
  const front=profile('front-stock','f1','V2',[projection.second.origin[0],z.supports_px[0][1],projection.second.target[0]-projection.second.origin[0],z.supports_px[1][1]-z.supports_px[0][1]],scope);
  const contours=[top,front,{...circle,scope,sheet_id:'L1',view_id:'V1',kind:'circle',status:'observed'}];
  const frames=[frame('T-X','X',0,1,'V1',top.id,stock[0],scope),frame('T-Y','Y',1,-1,'V1',top.id,stock[1],scope)];
  const options=location.map((l,i)=>{
    const d=r.dispositions.find(s=>s.source_ref===l.candidate_id);
    assert.deepEqual(d.supports_px,l.supports.offset);
    return {...support(d,l.axis),kind:'coordinate',frame_id:frames[i].id,from:l.from,contour_ids:[circle.id],
      anchors_px:i===0?d.supports_px:[...d.supports_px].reverse(),extension_ids:i===0?d.extensions:[...d.extensions].reverse()};
  });
  const selectedReading=reconcileSourceReading(savedTflexReconciliation(r));
  assert.equal(selectedReading.ok,true);
  const readings=coverage.map(c=>{
    const selected=c.readings?.find(x=>x.status==='accepted_reading');
    if(selected){const item=r.candidates.find(x=>x.id===selected.source);assert(item);
      const effective=item.id===selectedReading.candidate.id?selectedReading.candidate.raw:item.text;
      return {id:item.id,raw:effective,role:item.role,
      kind:item.kind,box:item.box,view_id:item.id==='r15'?'V2':'V1',scope,sheet_id:'L1'};}
    const numeric=r.numeric_graphics.find(n=>n.label_id===c.id&&n.decision?.operator_confirmed);
    assert(c.status==='not_dimension'&&(c.disposition||numeric));
    return {id:c.id,raw:c.disposition?.literal??numeric?.reading??'',role:'note',kind:'note',box:c.box,
      view_id:c.disposition?.view_id??numeric?.view_id??null,scope,sheet_id:'L1',status:'excluded',
      exclusion_proof:c.disposition?.kind??'confirmed dimension arrow',original_disposition:c.disposition??numeric};
  });
  const required_parameters=[...stock.map((p,i)=>requirement(p,'nominal','overall',i===2?'V2':'V1',[x,y,z][i].source_ref,['X','Y','Z'][i])),
    requirement('f2.diameter','nominal','group','V1','r5'),requirement('f2.through','through','group','V1','r5'),
    ...location.map((l,i)=>requirement('f2.offset'+l.axis,'nominal','coordinate','V1',l.candidate_id,l.axis)),
    formula('f2.halfX',['f1.x'],'half','V1'),formula('f2.halfY',['f1.y'],'half','V1'),
    formula('f2.cx',['f2.offsetX','f2.halfX'],'sub','V1'),formula('f2.cy',['f2.offsetY','f2.halfY'],'sub','V1')];
  return reviewed({scope,sheet:r.sheet,views:r.views,readings,support_options:[support(x,'X'),support(y,'Y'),support(z,'Z'),...options],frames,
    required_parameters,groups:[{source:'r5',count:1,feature_ids:['f2'],view_ids:['V1'],box:circle.box,leader:{...r.leader,scope,ref:'r5',view_id:'V1',contour_id:circle.id}}],contours},[
    {id:'f1',kind:'stock',contour_ids:[top.id,front.id],dimensions:stock,projections:[
      {profile_id:top.id,view_id:'V1',dimensions:[{parameter:stock[0],pixel_axis:0,anchors_px:x.supports_px},{parameter:stock[1],pixel_axis:1,anchors_px:y.supports_px}]},
      {profile_id:front.id,view_id:'V2',dimensions:[{parameter:stock[0],pixel_axis:0,anchors_px:[projection.second.origin,projection.second.target]},{parameter:stock[2],pixel_axis:1,anchors_px:z.supports_px}]}]},
    {id:'f2',kind:'hole',contour_ids:[circle.id],diameter_parameter:'f2.diameter',through_parameter:'f2.through',locations:[
      {contour_id:circle.id,frame_id:'T-X',origin:'center',parameter:'f2.cx'},{contour_id:circle.id,frame_id:'T-Y',origin:'center',parameter:'f2.cy'}]}],
    r.zones.map(z=>({id:z.id,box:z.box,view_id:z.view_id,scope,status:z.status==='read'?'reviewed':'pending',
      receipt:z.inspection?.source_sha256===scope.source_sha256?z.reason:null,
      reading_ids:z.labels.map(id=>coverage.find(c=>c.id===id).readings.find(x=>x.status==='accepted_reading')?.source??id)})));
}

test('saved assisted T-FLEX proof produces a complete engineering passport in Core',()=>{
  const {evidence,proposal}=tflex();const r=prepareCompletePassport(evidence,proposal);
  assert.deepEqual(r.issues,[]);assert.deepEqual(r.questions,[]);assert.equal(r.passport_admitted,true);
  const p=resultParameters(r);assert.deepEqual([p['f1.x'],p['f1.y'],p['f1.z'],p['f2.diameter'],p['f2.through'],p['f2.cx'],p['f2.cy']],[84,54,11,13,true,-22,-10]);
  assert.equal(r.ready_for_construction,false);
});
test('saved Kompas source yields all nine numerical parameters but only a drawing with explicit through evidence may pass',()=>{
  const {evidence,proposal}=kompas();const r=prepareCompletePassport(evidence,proposal);
  assert.deepEqual(r.issues,[{code:'HOLE_EXTENT_UNPROVED',feature_id:'Holes'}]);assert.equal(r.passport_admitted,false);
  const p=resultParameters(r);assert.deepEqual(Object.values(p).sort((a,b)=>a-b),[4,6,8,15,15,45,60,65,80]);
  // Positive independent complete-input control, deliberately not the saved drawing.
  evidence.readings.find(x=>x.id==='Diameter').raw+=' THRU';
  evidence.required_parameters.push(requirement('Holes.through','through','group','Top','Diameter'));
  const complete=prepareCompletePassport(evidence,proposal);assert.deepEqual(complete.issues,[]);assert.equal(complete.passport_admitted,true);
});
test('same numeric value on wrong axis or datum cannot replace the saved coordinate',()=>{
  const {evidence,proposal}=kompas();const baseline=prepareCompletePassport(evidence,proposal);
  proposal.parameters.push({parameter:'Holes.XInset_nominal',ref:'YInset',support_id:'K-offset-Y'});
  const wrong=prepareCompletePassport(evidence,proposal);assert.equal(resultParameters(wrong)['Holes.XInset_nominal'],null);
  assert.equal(resultParameters(wrong)['Holes.YInset_nominal'],resultParameters(baseline)['Holes.YInset_nominal']);
  assert.equal(resultParameters(wrong)['Holes.XRight_nominal'],null);
  proposal.parameters=[];evidence.support_options.find(s=>s.id==='K-offset-X').base_contact_px=[190,180];
  assert(prepareCompletePassport(evidence,proposal).questions.some(q=>q.candidates.some(c=>c.reason==='COORDINATE_BASE_EXTENSION_MISMATCH')));
});
test('missing geometry, changed inventory, stale frame or source reading cannot be admitted',()=>{
  for(const build of [tflex,kompas]){
    const input=build();const positive=prepareCompletePassport(input.evidence,input.proposal);
    const circle=input.evidence.contours.find(c=>c.kind==='circle');
    const missing=structuredClone(input);missing.evidence.contours=missing.evidence.contours.filter(c=>c.id!==circle.id);
    assert(prepareCompletePassport(missing.evidence,missing.proposal).issues.some(i=>i.code==='GEOMETRY_CONTOUR_MISSING'));
    const changed=structuredClone(input);changed.evidence.contours.find(c=>c.id===circle.id).center[0]+=20;
    assert(prepareCompletePassport(changed.evidence,changed.proposal).issues.some(i=>i.code==='GEOMETRY_CONTOUR_CHANGED'));
    const stale=structuredClone(input);stale.evidence.frames[0].scope={...stale.evidence.frames[0].scope,revision:stale.evidence.scope.revision-1};
    assert(prepareCompletePassport(stale.evidence,stale.proposal).questions.some(q=>q.candidates.some(c=>c.reason==='COORDINATE_FRAME_UNPROVED')));
    const noReview=structuredClone(input);delete noReview.evidence.geometry_review;
    assert.equal(prepareCompletePassport(noReview.evidence,noReview.proposal).passport_admitted,false);
    const noReading=structuredClone(input);const reading=noReading.evidence.readings.find(r=>r.status==='excluded')??noReading.evidence.readings[0];
    noReading.evidence.readings=noReading.evidence.readings.filter(r=>r.id!==reading.id);noReading.evidence.support_options=noReading.evidence.support_options.filter(s=>s.ref!==reading.id);
    assert(prepareCompletePassport(noReading.evidence,noReading.proposal).issues.some(i=>i.code==='GEOMETRY_READING_MISSING'));
    assert.deepEqual(prepareCompletePassport(input.evidence,input.proposal),positive);
  }
});


test('geometry cannot be completed by a coverage flag, changed projection or moved diameter leader',()=>{
  const {evidence,proposal}=tflex();
  const zone=structuredClone(evidence);zone.geometry_review.zones=zone.geometry_review.zones.filter(z=>z.id!=='z4'&&z.id!=='z6');
  assert(prepareCompletePassport(zone,proposal).issues.some(i=>i.code==='GEOMETRY_SHEET_NOT_COVERED'));
  const projection=structuredClone(evidence);projection.geometry_review.features[0].projections[1].dimensions[0].anchors_px[1][0]+=40;
  assert(prepareCompletePassport(projection,proposal).issues.some(i=>i.code==='GEOMETRY_STOCK_PROJECTION_CONFLICT'));
  const leader=structuredClone(evidence);leader.groups[0].leader.tip_px=[700,500];
  assert(prepareCompletePassport(leader,proposal).issues.some(i=>i.code==='GEOMETRY_DIAMETER_LEADER_UNPROVED'));
  const wrongFormula=structuredClone(evidence);wrongFormula.required_parameters.find(r=>r.parameter==='f2.cx').from.reverse();
  assert(prepareCompletePassport(wrongFormula,proposal).issues.some(i=>i.code==='GEOMETRY_LOCATION_OR_DIAMETER_CONFLICT'));
});

test('coordinate selection uses the same scoped answer and strict admission: stale, unknown, correct, duplicate evidence',()=>{
  const {evidence,proposal}=tflex();
  const offset=evidence.support_options.find(o=>o.axis==='X'&&o.kind==='coordinate');
  proposal.parameters.push({parameter:'f2.offsetX',ref:'r15',support_id:'pair-r15'});
  const initial=prepareCompletePassport(evidence,proposal);assert.equal(initial.passport_admitted,false);
  const q=initial.questions.find(q=>q.parameter==='f2.offsetX');
  const answer={scope:evidence.scope,question_id:q.id,evidence_key:q.evidence_key,operator_confirmed:true,choice:'select',ref:offset.ref,support_id:offset.id};
  assert.equal(applyCompletePreparationAnswer(evidence,proposal,initial,{...answer,scope:{...answer.scope,revision:26}}).reason,'REVISION_STALE');
  assert.equal(applyCompletePreparationAnswer(evidence,proposal,initial,{...answer,choice:'unknown'}).result.passport_admitted,false);
  const resumed=applyCompletePreparationAnswer(evidence,proposal,initial,answer);
  assert.equal(resumed.result.passport_admitted,true);
  assert.equal(resultParameters(resumed.result)['f2.cy'],-10);
  assert.equal(applyCompletePreparationAnswer(evidence,resumed.proposal,resumed.result,answer).reason,'QUESTION_EVIDENCE_CHANGED');
  const ambiguous=structuredClone(evidence);ambiguous.support_options.push({...offset,id:'competing'});
  assert(prepareCompletePassport(ambiguous,{scope:evidence.scope,parameters:[]}).questions.some(q=>q.candidates.some(c=>c.reason==='COORDINATE_SUPPORT_AMBIGUOUS')));
});
