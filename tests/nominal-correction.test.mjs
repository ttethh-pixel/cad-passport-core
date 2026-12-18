import test from 'node:test';
import assert from 'node:assert/strict';
import {stockNominalCorrections,correctedStockBody,stockNominalRecheck} from '../mcp/vision/nominal-correction.mjs';
import {compile} from '../mcp/vision/compiler.mjs';
import {managedReading} from '../mcp/vision/managed-reading.mjs';

function fixture(){
 const fronts={
  x:{value:66,unit:'mm',status:'confirmed',source_ref:'m1',candidate_ids:['m1']},
  y:{value:38,unit:'mm',status:'confirmed',source_ref:'m2',candidate_ids:['m2']},
  z:{value:38,unit:'mm',note:'38 мм',status:'confirmed',source_ref:'m3',source_box:[105,28,26,10],candidate_ids:['m3'],requirement_ids:['rZ']}
 };
 const feature={id:'f1',view_ids:['V1','V2','V3'],parameters:fronts};
 const record={drawing_id:'sheet',revision:7,source:{sha256:'a'.repeat(64)},
  ocr:{geometry_review:true,candidates:[{id:'m3',text:'18 мм',role:'size',box:[105,28,26,10]},
   {id:'m4',text:'18 mm',role:'size',box:[255,28,26,10]}]},
  body:{features:[feature],candidate_ids:['m1','m2','m3','m4'],passport:{
   views:['V1','V2','V3'].map(id=>({id,kind:'view',reviewed:true})),
   source_requirements:[{id:'rZ',feature_id:'f1',expected_value:38}],
   engineering:{coordinate_system:{origin:'центр блока',axes:'XYZ'},body_count:1,size_mm:[66,38,38],
    frames:[{view_id:'V1',axes:['X','Z']},{view_id:'V2',axes:['Y','Z']},{view_id:'V3',axes:['X','Y']}],
    construction:[{type:'block',feature_id:'f1',size:['f1.x','f1.y','f1.z']}]}
  }}};
 const layout={front:'P1',side:'P2',plan:'P3',extent_px:[396,228,108]};
 const options=['P1','P2'].map((projection_view_id,i)=>({ref:'m'+(i+3),view_id:'V'+(i+1),projection_view_id,
  axis:'Z',kind:'overall',status:'candidate',anchors_px:[[130+150*i,15],[130+150*i,123]],
  supports:[{side:0},{side:1}],extension_ids:['a'+i,'b'+i]}));
 const marks=record.ocr.candidates.map(c=>({ref:c.id,candidate_id:c.id,text:c.text,value:18,box:c.box,
  field:'value',kind:'linear',unit:'mm'}));
 return {record,marks,options,layout};
}

test('Two independent printed dimensions correct only the stale thickness, then compile with corrected bounds',()=>{
 const {record,marks,options,layout}=fixture();
 const corrections=stockNominalCorrections(record,options,layout,marks);
 assert.equal(corrections.length,1);
 assert.equal(corrections[0].parameter,'f1.z');
 assert.equal(corrections[0].old_value,38);
 assert.equal(corrections[0].new_value,18);
 assert.deepEqual(corrections[0].sources.map(s=>s.view_id),['V1','V2']);
 const body=correctedStockBody(record,corrections);
 assert.equal(record.body.features[0].parameters.z.value,38);
 assert.deepEqual(body.features[0].parameters.x,record.body.features[0].parameters.x);
 assert.equal(body.passport.source_requirements[0].expected_value,18);
 assert.equal(body.features[0].parameters.z.note,'18 мм');
 assert.equal(corrections[0].previous_note,'38 мм');
 assert.deepEqual(body.passport.engineering.size_mm,[66,38,18]);
 const updated={...record,body,revision:8};
 const compiled=compile(updated,body.passport.engineering);
 assert.equal(compiled.accepted,true);
 assert.deepEqual(compiled.checks[0].expected.size_mm,[66,38,18]);
 assert.deepEqual(stockNominalCorrections(updated,options,layout,marks),[]);
 assert.equal(correctedStockBody(updated,corrections),undefined);
 assert.equal(correctedStockBody({...record,source:{sha256:'b'.repeat(64)}},corrections),undefined);
 assert.deepEqual(updated.ocr.candidates,record.ocr.candidates);
});

test('A ratio, foreign witness, stale revision, ambiguous geometry or conflicting readout cannot correct a nominal',()=>{
 const {record,marks,options,layout}=fixture();
 const hint=stockNominalRecheck(record,layout);
 assert.equal(hint.parameter,'f1.z');
 assert.equal(hint.question_id,stockNominalRecheck({...record,revision:8},layout).question_id);
 assert.equal(hint.new_value,undefined);
 assert.deepEqual(stockNominalCorrections(record,[],layout,marks),[]);
 for(const change of [
  x=>{x.options.pop();},
  x=>{x.options[0].axis='Y';},
  x=>{x.options[1].supports=[{side:0},{edge:'step'}];},
  x=>{x.options[1].status='review';},
  x=>{x.marks[1].text='18';},
  x=>{x.marks[1].value=19;},
  x=>{x.record.ocr.candidates.push({id:'m5',role:'size',text:'38 мм',box:x.marks[1].box});},
  x=>{x.record.body.features[0].parameters.z.source_box=[1,1,10,10];},
  x=>{x.record.body.passport.engineering.frames=[];}
 ]){
  const item=fixture();
  change(item);
  assert.deepEqual(stockNominalCorrections(item.record,item.options,item.layout,item.marks),[]);
 }
});

test('Managed verify saves one revision, records the sources, and reuses ordinary admission',async()=>{
 const {record,marks,options,layout}=fixture();
 Object.assign(record.source,{width:400,height:200});
 Object.assign(record.body.passport,{steps:[],gaps:[]});
 Object.assign(record.ocr,{reading_mode:'model_vision',sweep:{1:{more:false}},managed_reading:{
  token:'sheet/session',queue:[],coverage:{complete:true,zones:[],labels:[],evidence:[],claims:[]}
 }});
 record.audit={issues:[]};
 let current=record,saves=0;
 const calls=[];
 const store={
  get:async()=>current,
  save:async({drawing_id,expected_revision,...body},_ocr,{readingSession})=>{
   assert.equal(drawing_id,current.drawing_id);
   assert.equal(expected_revision,current.revision);
   saves++;
   current={...current,body,revision:current.revision+1,ocr:{...current.ocr,managed_reading:readingSession}};
   return current;
  }
 };
 const source=async()=>({});
 const run=async(name,args,proofRequested=false)=>{
  assert.equal(name,'tflex_verify_passport');
  calls.push([args.revision,proofRequested]);
  const compilation=compile(current,current.body.passport.engineering);
  return {issues:[{code:'NEED_PROJECTION'}],ready_for_construction:false,revision:current.revision,compilation,
   ...(proofRequested&&{nominal_corrections:stockNominalCorrections(current,options,layout,marks)})};
 };
 await managedReading(store,{action:'resume',resume_token:'sheet/session'},{run});
 const verify=revision=>managedReading(store,{action:'verify',revision,resume_token:'sheet/session'},{run,source});
 assert.equal((await verify(6)).applied_nominal_corrections,undefined);
 assert.equal(saves,0);
 const applied=await verify(7);
 assert.equal(applied.revision,8);
 assert.equal(applied.applied_nominal_corrections.length,1);
 assert.equal(applied.ready_for_construction,false);
 assert.equal(applied.compilation.accepted,true);
 assert.deepEqual(applied.compilation.checks[0].expected.size_mm,[66,38,18]);
 assert.deepEqual(current.ocr.managed_reading.nominal_correction_history,applied.applied_nominal_corrections);
 assert.deepEqual(current.ocr.candidates,record.ocr.candidates);
 assert.deepEqual(calls.slice(0,3),[[7,false],[7,true],[8,false]]);
 assert.equal((await verify(8)).applied_nominal_corrections,undefined);
 assert.equal(saves,1);
});

test('Bare numeric labels need the independently reviewed general unit note',()=>{
 const {record,options,layout,marks}=fixture();
 const plain=marks.map(mark=>({...mark,text:'18'}));
 assert.deepEqual(stockNominalCorrections(record,options,layout,plain),[]);
 const sheetUnit={unit:'mm',frame_id:'verified-note',literal:'Размеры в миллиметрах',crop:[5,5,50,15]};
 const [correction]=stockNominalCorrections(record,options,layout,plain,[],sheetUnit);
 assert.equal(correction.new_value,18);
 assert.equal(correction.sheet_unit.frame_id,'verified-note');
 assert.deepEqual(stockNominalCorrections(record,options,layout,marks,[],{...sheetUnit,unit:'in'}),[]);
});

test('Compact verification keeps nominal review on an available tool and does not retry a saved conflict',async()=>{
 const {record}=fixture();
 Object.assign(record.source,{width:400,height:200});
 Object.assign(record.body.passport,{steps:[],gaps:[]});
 record.audit={issues:[]};
 record.ocr.reading_mode='model_vision';
 record.ocr.sweep={1:{more:false}};
 const resume_token='sheet/resume';
 const coverage={complete:true,zones:[],labels:[],evidence:[],claims:[]};
 record.ocr.managed_reading={token:resume_token,coverage,queue:[]};
 const store={get:async()=>record};
 const issue={parameter:'f1.z',source_ref:'m3',box:[98,20,65,30]};
 const run=async()=>({issues:[{code:'CHECK_PROPORTIONS'}],ready_for_construction:false,nominal_recheck:issue});
 const call=args=>managedReading(store,args,{run,compactPrimary:true});
 await call({action:'resume',resume_token});
 const verify=()=>call({action:'verify',revision:record.revision,resume_token});
 const first=await verify();
 assert.deepEqual(first.continuation,{tool:'tflex_passport_reading',arguments:{
  drawing_id:record.drawing_id,revision:record.revision,action:'frame',view_box:issue.box}});
 coverage.addressed_readbacks={L1:[{label_id:'L1',ref:'m3',original:'18 мм',observed:'8',source_sha256:record.source.sha256,status:'READBACK_CONFLICT'}]};
 const repeated=await verify();
 assert.equal(repeated.reread,undefined);
 assert.equal(repeated.continuation.stop,'READBACK_CONFLICT');
 assert.equal(repeated.ready_for_construction,false);
});
