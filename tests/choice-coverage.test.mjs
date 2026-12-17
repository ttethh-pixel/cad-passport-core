import test from 'node:test';
import assert from 'node:assert/strict';
import {choices,decode,annotate} from '../mcp/vision/choice-labels.mjs';
import {statement,semantic} from '../mcp/vision/coverage.mjs';
import {humanReview,evidenceKey} from '../mcp/vision/human-review.mjs';
const box=[0,0,400,200];
function fixture(){
 const candidates=[9,10,10].map((value,i)=>({id:'m'+i,box:[60+i*100,80,25,20],text:String(value),role:'size',kind:'linear'}));
 const q={id:'prompt',parameter:'f1.z',unit:'mm',source_sha256:'fixture',box,issued_revision:4,expected_refs:[],decisions:[],
  options:candidates.map(c=>({...c,ref:c.id,value:Number(c.text),unit:'mm'}))};
 const r={source:{width:400,height:200,sha256:'fixture'},revision:4,drawing_id:'t',body:{features:[{id:'f1',view_ids:[],parameters:{}}],passport:{views:[],steps:[]}},
  ocr:{candidates,sweep:{1:{more:false}},managed_reading:{questions:[q]}}};
 q.evidence_key=evidenceKey(r,q);
 return {r,q};
}
test('Буквы адресуют источник, вопрос и ревизию, одинаковое число не разрешает опору',()=>{
 const {q}=fixture();
 assert.equal(choices(q)[2].candidate_id,'m2');assert.equal(choices(q)[2].issued_revision,4);
 assert.equal(choices(q)[2].feature_id,'f1');
 assert.equal(decode(q,'б').ref,'m1');
 assert.equal(decode(q,'А,Б'),null);assert.equal(decode(q,'Г'),null);
 assert.equal(decode(q,'По чертежу не определить').decision,'unknown');
 assert.deepEqual(decode(q,'Б, В').observations,['m1','m2']);
 assert.equal(decode(q,'Б, В').ref,undefined);
 q.options.shift();assert.deepEqual(decode(q,'оба').observations,['m1','m2']);
 const img={width:400,height:200,data:Buffer.alloc(400*200*4,255)};
 assert(annotate(img,q));assert(img.data.some(n=>n!==255));
});
test('Старая ревизия и неоднозначность не меняют паспорт и не вызывают полный verify',async()=>{
 const {q,r}=fixture();
 const store={get:async()=>r,addModelReadings:async(id,rev,rows,{readingSession})=>{
  r.ocr.managed_reading=readingSession;return {revision:++r.revision};
 }};
 const run=()=>assert.fail('whole passport check');
 const answer=(revision,choice)=>humanReview(store,r,{action:'answer_dimension',question_id:q.id,revision,choice},{revision},{run});
 assert.equal((await answer(3,'Б')).status,'QUESTION_STALE');
 assert.equal((await answer(4,'А,Б')).status,'CHOICE_INVALID');
 assert.equal(r.revision,4);
 const a=await answer(4,'Б,В');assert.equal(a.ready_for_construction,false);
 assert.equal(a.decision.check,'VALUE_ONLY');assert.equal(r.revision,5);
 assert((await answer(5,'Б,В')).cached);assert.equal(r.revision,5);
});
test('Покрытие, пропуск признака и вычисленный радиус проверяются раздельно',()=>{
 const {r}=fixture();
 const m={zones:[{id:'z',status:'pending'}],labels:[],complete:false,evidence:[],claims:[]};
 const codes=()=>semantic(r,m).map(i=>i.code);
 assert.deepEqual(codes(),['ZONE_SWEEP_PENDING']);
 m.zones[0].status='read';m.complete=true;
 m.claims.push({refs:['m1','m0'],value:1,kind:'scalar',origin:'computed',formula:'sub'});
 assert.deepEqual(codes(),[]);
 m.evidence.push({id:'v',kind:'cavity',status:'unsupported'});
 m.claims[0].kind='radius';
 assert.deepEqual(codes(),['UNACCOUNTED_FEATURE','UNPROVED_GEOMETRIC_MEANING']);
 const a=statement({text:'3×Ø12±0,2 THRU ON Ø50 PCD',role:'size'});
 assert.equal(a.mark.pitch_diameter_mm,50);assert.equal(a.mark.quantity,3);
 assert.equal(a.mark.value_mm,12);assert(a.mark.through);assert.equal(a.mark.tolerance_mm,.2);
});

test('Смена назначения, оси или масштаба аннулирует вопрос, посторонняя правка нет',async()=>{
 const {r,q}=fixture();
 r.body.features[0].view_ids=['v'];
 r.body.passport.views=[{id:'v',kind:'view',reviewed:true,box}];
 const op={feature_id:'f1',type:'ring',inner:q.parameter,diameter:'f1.outer',axis:'Z'};
 const frame={view_id:'v',axes:['X','Y'],px_per_mm:5};
 r.body.passport.engineering={construction:[op],frames:[frame]};
 q.evidence_key=evidenceKey(r,q);
 r.revision++;op.height='f1.h';
 assert.equal(evidenceKey(r,q),q.evidence_key);
 const check=async()=>{
  const v=await humanReview({},r,{action:'answer_dimension',question_id:q.id,revision:r.revision,choice:'А'},{},{});
  assert.equal(v.status,'QUESTION_STALE');
 };
 op.axis='Y';await check();op.axis='Z';
 frame.px_per_mm=6;await check();frame.px_per_mm=5;
 op.inner='f1.outer';await check();
});
