import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {normalizeReading,observationFor,readTypedObservation,normalizeSourceObservation,
  preparePassport,applyPreparationAnswer} from 'cad-passport-core';

const fixture=name=>JSON.parse(readFileSync(new URL('fixtures/'+name+'.json',import.meta.url),'utf8'));

function tflex(){
  const raw=fixture('tflex-preparation-observations');
  const sheet={id:'L1',...raw.sheet}; // T-FLEX has one sheet per drawing ID.
  const zones=new Map(raw.zones.map(z=>[z.id,z]));
  const views=raw.views.map(v=>({id:v.id,kind:'view',box:v.box,reviewed:raw.zones.some(z=>z.view_id===v.id&&z.status==='read')}));
  const support_options=raw.supports.map(s=>({...s,sheet_id:sheet.id,scope:raw.scope}));
  const readings=raw.candidates.map(r=>{
    const label=raw.labels.find(l=>JSON.stringify(l.box)===JSON.stringify(r.box));
    const options=support_options.filter(s=>s.ref===r.id);
    const view_id=options.length===1?options[0].view_id:zones.get(label?.zone)?.view_id??null;
    return {id:r.id,sheet_id:sheet.id,view_id,box:r.box,raw:r.text,role:r.role,kind:r.kind};
  });
  // Explicit requested stock parameters, supplied as test intent. No source
  // IDs or values from the later admitted passport are used.
  const required_parameters=[['Stock.x','X','V2'],['Stock.y','Y','V3'],['Stock.z','Z','V1']].map(([parameter,axis,view_id])=>
    ({parameter,field:'nominal',proof:'overall',axis,view_id}));
  const contours=raw.contours.map(c=>({id:c.id,sheet_id:sheet.id,view_id:zones.get(c.zone)?.view_id??null,
    kind:c.kind,box:c.box,status:'unresolved',original_status:c.status,original_reason:c.reason}));
  assert.equal(raw.source_feature_count,0);
  return {evidence:{scope:raw.scope,sheet,views,readings,support_options,required_parameters,groups:[],contours,coverage_complete:false},
    proposal:{scope:raw.scope,parameters:[]}};
}

function kompas(name='kompas-preparation-complete'){
  const {sheet,views,evidence:raw}=fixture(name);
  const pixels=region=>{
    assert.equal(region.sheet,sheet.id);
    const [l,t,r,b]=region.box;
    assert(l>=0&&t>=0&&r<=1000&&b<=1000&&r>l&&b>t);
    return [l*sheet.width/1000,t*sheet.height/1000,(r-l)*sheet.width/1000,(b-t)*sheet.height/1000];
  };
  const readings=raw.readings.map(r=>({id:r.id,sheet_id:sheet.id,view_id:r.view,box:pixels(r.region),
    raw:r.raw,role:'size',kind:r.fields.some(f=>f.role==='count')&&r.fields.some(f=>f.role==='nominal')?'diameter':'linear',
    fields:r.fields}));
  const groups=raw.required_groups.map(g=>({...g,box:pixels(g.region)}));
  const required_parameters=raw.required_parameters.map(r=>{
    const pair=raw.required_bindings.find(b=>b.parameter===r.parameter);
    const group=groups.find(g=>g.source===r.dimension);
    const reading=readings.find(x=>x.id===r.dimension);
    const base={parameter:r.parameter,field:r.role,source_ref:r.dimension,view_id:reading?.view_id};
    if(r.formula)return {...base,proof:'formula',from:r.from,formula:r.formula};
    if(pair)return {...base,proof:'overall',view_id:pair.view,axis:pair.axis};
    return {...base,proof:group?'group':'unresolved'};
  });
  const contours=raw.circles.map(c=>({id:c.id,sheet_id:sheet.id,feature_id:c.feature_id,view_id:c.view_id,
    kind:'circle',status:'observed',center:c.center_px,radius:c.radius_px,box:pixels(c.region)}));
  return {evidence:{scope:raw.scope,sheet,views:views.map(v=>({...v,box:pixels(v.region)})),readings,
    support_options:raw.support_options,required_parameters,groups,contours,coverage_complete:false},
    proposal:{scope:raw.scope,parameters:raw.bindings.map(b=>({parameter:b.parameter,ref:b.ref,support_id:b.support_id}))}};
}

test('extracted T-FLEX reader keeps the established normalization behavior',()=>{
  const source={text:'5× C 1',role:'count',kind:'count'};
  assert.deepEqual(normalizeReading(source),{text:source.text,role:'size',kind:'chamfer'});
  assert.deepEqual(observationFor(normalizeReading(source)),{kind:'chamfer',quantity:5,value_mm:1});
  assert.deepEqual(readTypedObservation('4×⌀6 ±0,05'),{kind:'diameter',quantity:4,value_mm:6,tolerance_mm:.05});
  assert.deepEqual(readTypedObservation('1×45°'),{kind:'chamfer',value_mm:1,angle_deg:45});
  assert.deepEqual(readTypedObservation('М6×1‑6H'),{kind:'thread',type:'metric',nominal_diameter_mm:6,pitch_mm:1,fit:'6H'});
  assert.equal(readTypedObservation('6?'),null);
});

test('canonical normalization reconciles typed Kompas fields with notation and units, with conflicts preserved',()=>{
  const source={id:'m',raw:'4 x D8',role:'size',kind:'diameter',fields:[
    {role:'nominal',value:8,unit:'mm'},{role:'count',value:4,unit:'count'}]};
  const normalized=normalizeSourceObservation(source);
  assert.equal(normalized.status,'read');
  assert.deepEqual(normalized.fields,[{role:'nominal',value:8,unit:'mm'},{role:'count',value:4,unit:'pcs'}]);
  assert.deepEqual(normalized.original,source);
  const conflicting={...source,fields:[{role:'nominal',value:9,unit:'mm'}]};
  assert.equal(normalizeSourceObservation(conflicting).status,'conflict');
  assert.equal(normalizeSourceObservation({...source,raw:'2x99'}).status,'unsupported');
  assert.deepEqual(normalizeSourceObservation({id:'n',raw:'1,5 cm',role:'size',kind:'linear',
    fields:[{role:'nominal',value:1.5,unit:'cm'}]}).fields,[{role:'nominal',value:15,unit:'mm'}]);
  const thread=normalizeSourceObservation({id:'thread',raw:'М6×1‑6H',role:'size',kind:'thread'});
  assert(thread.fields.some(f=>f.role==='fit'&&f.value==='6H'));
  assert.equal(normalizeSourceObservation({id:'n',raw:'?',role:'note'}).status,'unreadable');
});

test('T-FLEX before the first passport: prepare stock nominal values from both verified supports',()=>{
  const {evidence,proposal}=tflex();
  const result=preparePassport(evidence,proposal);
  const p=result.body.features[0].parameters;
  assert.deepEqual([p.x.value,p.y.value,p.z.value],[66,38,18]);
  assert.deepEqual([p.x.source_ref,p.y.source_ref,p.z.source_ref],['m4','m8','m2']);
  assert.equal(p.x.binding.support_id,'c42aaa22bd4cd6a7');
  assert.equal(result.readings.length,9);
  assert(result.issues.some(i=>i.code==='READING_UNRESOLVED'));
  assert(result.issues.some(i=>i.code==='CONTOUR_UNRESOLVED'));
  assert.equal(result.ready_for_passport,false);
  assert.equal(result.ready_for_construction,false);
});

test('T-FLEX wrong or stale source produces concrete scoped questions and only the affected parameter changes',()=>{
  const {evidence,proposal}=tflex();
  proposal.parameters.push({parameter:'Stock.x',ref:'m2',support_id:'b68bae0a819a5f55'});
  const initial=preparePassport(evidence,proposal);
  const stock=initial.body.features[0].parameters;
  assert.equal(stock.x.value,null);
  assert.equal(stock.y.value,38);
  const q=initial.questions.find(q=>q.parameter==='Stock.x');
  assert(q.candidates.some(c=>c.ref==='m4'&&c.selectable));
  const answer={scope:evidence.scope,question_id:q.id,evidence_key:q.evidence_key,operator_confirmed:true,choice:'select',ref:'m4',support_id:'c42aaa22bd4cd6a7'};
  assert.equal(applyPreparationAnswer(evidence,proposal,initial,{...answer,operator_confirmed:false}).reason,'OPERATOR_CONFIRMATION_REQUIRED');
  assert.equal(applyPreparationAnswer(evidence,proposal,initial,{...answer,scope:{...evidence.scope,revision:12}}).reason,'REVISION_STALE');
  const unknown=applyPreparationAnswer(evidence,proposal,initial,{...answer,choice:'unknown'});
  assert.equal(unknown.result.body.features[0].parameters.x.value,null);
  const answered=applyPreparationAnswer(evidence,proposal,initial,answer);
  assert.equal(answered.ok,true);
  assert.equal(answered.result.body.features[0].parameters.x.value,66);
  assert.deepEqual(answered.result.body.features[0].parameters.y,stock.y);
  assert.equal(answered.result.ready_for_passport,false);
});

test('Kompas pre-save source catalogue prepares stock and four-hole values, keeps unproved coordinates unresolved',()=>{
  const {evidence,proposal}=kompas();
  const result=preparePassport(evidence,proposal);
  const [stock,holes]=result.body.features;
  assert.deepEqual(Object.values(stock.parameters).map(p=>p.value),[80,60,6]);
  assert.equal(holes.parameters.Diameter_nominal.value,8);
  assert.equal(holes.parameters.Diameter_count.value,4);
  assert.equal(holes.parameters.XInset_nominal.value,null);
  assert.equal(holes.parameters.XRight_nominal.value,null);
  assert(result.questions.some(q=>q.parameter==='Holes.XInset_nominal'));
  assert(result.issues.some(i=>i.code==='DEPENDENCY_UNPROVED'));
  assert(!result.issues.some(i=>i.code==='CONTOUR_VIEW_COUNT'));
  assert.equal(result.ready_for_passport,false);
});

test('Kompas saved missing-contour input blocks the diameter group without losing independent dimensions',()=>{
  const {evidence,proposal}=kompas('kompas-preparation-missing-contour');
  const result=preparePassport(evidence,proposal);
  assert(result.issues.some(i=>i.code==='CONTOUR_VIEW_COUNT'&&i.expected===4&&i.actual===3));
  assert.equal(result.body.features[1].parameters.Diameter_nominal.value,null);
  assert.equal(result.body.features[0].parameters.Width_nominal.value,80);
  assert.equal(result.ready_for_passport,false);
  assert.equal(result.ready_for_construction,false);
});

function completeControl(){
  const {evidence,proposal}=tflex();
  // Isolated one-parameter synthetic contract, not a claim about the saved sheet's
  // unreviewed geometry. Every item in this control is independently specified.
  evidence.required_parameters=[evidence.required_parameters[0]];
  evidence.readings=evidence.readings.filter(r=>r.id==='m4');
  evidence.views=evidence.views.filter(v=>v.id==='V2');
  evidence.support_options=evidence.support_options.filter(r=>r.ref==='m4');
  evidence.contours=[];
  evidence.coverage_complete=true;
  return {evidence,proposal};
}

test('a complete supported preparation returns a ready engineering draft, never CAD permission',()=>{
  const {evidence,proposal}=completeControl();
  const result=preparePassport(evidence,proposal);
  assert.equal(result.state,'ready_for_passport');
  assert.equal(result.ready_for_passport,true);
  assert.equal(result.ready_for_construction,false);
  assert.deepEqual(result.issues,[]);
  evidence.required_parameters.push({parameter:'Stock.half',field:'nominal',proof:'formula',from:['Stock.x'],formula:'half'});
  assert.equal(preparePassport(evidence,proposal).body.features[0].parameters.half.value,33);
  proposal.parameters=[{parameter:'Stock.x',ref:'m4',support_id:evidence.support_options[0].id,value:999}];
  assert.equal(preparePassport(evidence,proposal).ready_for_passport,false);
});

test('equally plausible distinct pairs cannot be selected automatically by a model proposal',()=>{
  const {evidence,proposal}=completeControl();
  evidence.readings.push({...evidence.readings[0],id:'second',raw:'65'});
  evidence.support_options.push({...evidence.support_options[0],id:'second-support',ref:'second',extension_ids:['otherA','otherB']});
  proposal.parameters.push({parameter:'Stock.x',ref:'m4',support_id:evidence.support_options[0].id});
  const first=preparePassport(evidence,proposal);
  assert.equal(first.ready_for_passport,false);
  const q=first.questions[0];
  assert.equal(q.candidates.length,2);
  const reordered=structuredClone(evidence);reordered.support_options.reverse();
  assert.equal(preparePassport(reordered,proposal).questions[0].evidence_key,q.evidence_key);
  const answer={scope:evidence.scope,question_id:q.id,evidence_key:q.evidence_key,choice:'select',ref:'m4',support_id:evidence.support_options[0].id,operator_confirmed:true};
  const accepted=applyPreparationAnswer(evidence,proposal,first,answer);
  assert.equal(accepted.result.ready_for_passport,false); // the alternate reading still needs disposition
  assert.equal(accepted.result.body.features[0].parameters.x.value,66);
  assert.equal(preparePassport(reordered,accepted.proposal,accepted.result.operatorSelections).body.features[0].parameters.x.value,66);
  const altered=structuredClone(evidence);altered.support_options[0].anchors_px[0][0]++;
  assert.equal(preparePassport(altered,accepted.proposal,accepted.result.operatorSelections).body.features[0].parameters.x.value,null);
});

test('an identical nominal on a different axis does not satisfy the width requirement',()=>{
  const {evidence,proposal}=completeControl();
  evidence.readings.push({...evidence.readings[0],id:'same-number'});
  evidence.support_options.push({...evidence.support_options[0],id:'wrong-axis',ref:'same-number',axis:'Z'});
  proposal.parameters.push({parameter:'Stock.x',ref:'same-number',support_id:'wrong-axis'});
  const result=preparePassport(evidence,proposal);
  assert.equal(result.body.features[0].parameters.x.value,null);
  assert.equal(result.ready_for_passport,false);
  assert.equal(result.questions[0].reason,'SUPPORT_NOT_PROVED');
});

test('two competing support pairs for the same reading stay non-selectable until evidence changes',()=>{
  const {evidence,proposal}=completeControl();
  evidence.support_options.push({...evidence.support_options[0],id:'competing-pair',extension_ids:['other-left','other-right']});
  const result=preparePassport(evidence,proposal),q=result.questions[0];
  assert.equal(result.ready_for_passport,false);
  assert.deepEqual(q.choices,['unknown']);
  assert(q.candidates.every(c=>!c.selectable&&c.reason==='SUPPORT_AMBIGUOUS'));
  const answer={scope:evidence.scope,question_id:q.id,evidence_key:q.evidence_key,operator_confirmed:true,choice:'select',
    ref:'m4',support_id:evidence.support_options[0].id};
  assert.equal(applyPreparationAnswer(evidence,proposal,result,answer).reason,'SUPPORT_NOT_PROVED');
});

test('removing a parameter requirement or a reading assignment cannot hide a compound hole group',()=>{
  const {evidence,proposal}=kompas();
  evidence.required_parameters=evidence.required_parameters.filter(r=>r.parameter!=='Holes.Diameter_count');
  const result=preparePassport(evidence,proposal);
  assert(result.issues.some(i=>i.code==='CONTOUR_PARAMETER_CATALOGUE_REQUIRED'));
  assert(result.issues.some(i=>i.code==='READING_FIELD_UNASSIGNED'&&i.ref==='Diameter'&&i.field==='count'));
  assert.equal(result.body.features[1].parameters.Diameter_nominal.value,null);
  assert.equal(result.ready_for_passport,false);
});
