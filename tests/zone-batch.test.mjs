import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {evidenceKey} from '../mcp/vision/human-review.mjs';
import {zones,coverageFrame,supportHint,earlyZoneFrame,applyZoneReports} from '../mcp/vision/coverage.mjs';
const {PNG}=createRequire(new URL('../mcp/package.json',import.meta.url))('pngjs');
test('Сохранённые строки не закрывают зоны. Подтверждение связано с выданным кадром',async()=>{
 const src=new PNG({width:320,height:200});
 for(let i=0;i<src.data.length;i++)src.data[i]=i%251;
 const label={id:'L5',box:[50,40,30,20],anchors:[[55,44],[55,52]],zone:'z1'};
 const coverage={sha256:'source',labels:[label],zones:[
  {id:'z1',status:'pending',box:[0,0,220,200]},
  {id:'z2',status:'pending',box:[100,0,220,200]}
 ],evidence:[],claims:[],retries:[]};
 let r={drawing_id:'drawing',revision:10,source:{sha256:'source'},body:{features:[],passport:{views:[]}},
  ocr:{candidates:[{id:'m5',box:label.box,text:'Ø13 THRU',role:'size'}],
   managed_reading:{token:'reading',coverage}}};
 const stored=()=>r.ocr.managed_reading.coverage;
 const frame=coverageFrame(src,stored().zones);
 assert.equal(frame.selected.length,2);
 assert.deepEqual(frame.box,[0,0,320,200]);
 assert(stored().zones.every(z=>z.status==='pending'));
 let writes=0;
 process.env.TFLEX_ZONE_BATCH='1';
 const store={get:async()=>r,addModelReadings:async(id,revision,_,{readingSession})=>{
  assert.equal(revision,r.revision);
  r={...r,revision:revision+1,ocr:{...r.ocr,managed_reading:readingSession}};
  writes++;return r;
 }};
 const go=a=>zones(store,r,a,{revision:r.revision},src,[],null);
 const q=await go({action:'coverage'});
 assert.equal(q.status,'ZONE_BATCH_REQUIRED');
 assert.equal(q.fragments.length,1);
 assert.deepEqual(PNG.sync.read(Buffer.from(q.fragments[0].png,'base64')).data,src.data);
 const first={zone_id:'z1',outcome:'read',observation:'Контроль фрагмента z1'};
 const submit=(reports,ticket=q.ticket)=>go({action:'zone_batch',ticket,reports});
 assert.equal((await submit([first])).status,'ZONE_VISIBLE_REQUIRED');
 assert.equal((await submit([{...first,visible:[]},{...first,visible:[]}])).status,'ZONE_REPORT_CONFLICT');
 assert.equal((await submit([{...first,outcome:'excluded',visible:[]}])).status,'ZONE_EXCLUSION_HAS_EVIDENCE');
 assert.equal((await submit([{...first,visible:[]},{...first,zone_id:'missing',visible:[]}])).status,'ZONE_VISIBLE_REQUIRED');
 assert.equal(writes,0);
 assert.equal((await submit([{...first,visible:[],empty:true}])).status,'ZONE_EMPTY_CONFLICT');
 const accepted={...first,visible:[{kind:'hole',box:[50,40,25,20]}]};
 const malformed={...first,zone_id:'z2',visible:[{kind:'hole',box:[15,15,2,2]}]};
 const response=await submit([accepted,malformed]);
 assert.deepEqual(response.zone_accepted,['z1']);
 assert.deepEqual(response.zone_errors,[{zone_id:'z2',index:1,code:'INVALID_FEATURE_REGION',field:'visible.box',item_index:0,box:[15,15,2,2],zone_box:[100,0,220,200]}]);

 assert.equal(response.remaining,1);assert.equal(writes,1);
 assert.equal(stored().zones[0].inspection.source_sha256,r.source.sha256);
 const stale=await submit([accepted,malformed]);
 assert.equal(stale.status,'COVERAGE_STALE');assert.equal(stale.ticket,response.ticket);
 assert.equal(writes,1);
 const duplicateAfter=await submit([accepted],response.ticket);
 assert.equal(duplicateAfter.status,'ZONE_NOT_OFFERED');assert.equal(writes,1);

 const mark=stored().labels.find(l=>l.id==='L5');
 assert.equal(supportHint(mark.box,mark).rejected_hint.reason,'BOTH_ENDPOINTS_IN_LABEL');
 assert.equal(stored().evidence.filter(e=>e.status==='linked').length,0);
 const next=await submit([{...first,zone_id:'z2',outcome:'unreadable',visible:[]}],response.ticket);
 assert.equal(next.status,'COVERAGE_RECORDED');assert(next.issues.some(i=>i.code==='ZONE_UNRESOLVED'));
 assert.equal(writes,2);
});

test('Первый кадр доступен только при полном охвате вырезок; отказ не затрагивает исходную карту',()=>{
 const src=new PNG({width:320,height:200});
 const label={id:'L1',box:[30,40,24,20],context:[0,0,160,150]};
 const m={sha256:'sheet',zones:[{id:'z1',status:'pending',box:[0,0,180,180]}],labels:[label],evidence:[]};
 const offer=earlyZoneFrame(src,m,[label]);
 assert(offer);
 assert.equal(offer.images()[0].purpose,'reading_and_zone_overview');
 assert.equal(m.zones[0].status,'pending');
 const r={revision:2,ocr:{candidates:[]}};
 const opts={inspect:true,early:true,inspectionBox:offer.box};
 const report={zone_id:'z1',outcome:'read',visible:[],observation:'Осмотрена рамка'};
 const draft=structuredClone(m);
 assert.deepEqual(applyZoneReports(r,draft,src,[{...report,empty:true}],offer.selected,opts).accepted,['z1']);
 assert.equal(draft.zones[0].status,'read');
 assert.equal(m.zones[0].status,'pending');
 for(const bad of [{...report,outcome:'excluded'},{...report,visible:[{kind:'hole',box:[1000,200,30,10]}]}]){
  assert.equal(applyZoneReports(r,structuredClone(m),src,[bad],offer.selected,opts).errors.length,1);
  assert.equal(m.zones[0].status,'pending');
 }
 label.context=[140,100,160,90];
 assert.equal(earlyZoneFrame(src,m,[label]),null);
});

test('При параллельном сохранении ответ использует ключ последней ревизии',async()=>{
 const src=new PNG({width:100,height:80});
 const box=[0,0,100,80];
 let r={source:{sha256:'new'},drawing_id:'drawing',revision:7,body:{features:[],passport:{views:[]}},
  ocr:{candidates:[],managed_reading:{token:'review',coverage:{sha256:'new',zones:[
   {id:'z',box,status:'pending'}
  ],labels:[],evidence:[],claims:[],retries:[],complete:false}}}};
 const store={get:async()=>r,addModelReadings:async(id,revision,rows,{readingSession})=>{
  r={...r,revision:revision+2,ocr:{...r.ocr,managed_reading:readingSession}};
  return {revision:revision+1};
 }};
 const go=a=>zones(store,r,a,{revision:r.revision},src,[],null);
 const q=await go({action:'coverage'});
 const result=await go({action:'zone_batch',ticket:q.ticket,reports:[{zone_id:'z',outcome:'read',
  observation:'Пустой участок листа осмотрен',visible:[],empty:true}]});
 assert.equal(result.status,'COVERAGE_STALE');
 assert.equal(result.next_status,'COVERAGE_RECORDED');
 assert.equal(result.revision,9);
 assert.equal(result.ticket,(await go({action:'coverage'})).ticket);
});


test('Адресная досверка принятого чтения сохраняется отдельно при активном конфликте опор',async()=>{
 const src=new PNG({width:160,height:120});
 const box=[40,70,24,12], zoneBox=[0,0,150,110];
 const label={id:'L1',box,zone:'z1',context:zoneBox};
 const candidate={id:'m1',box,text:'17',kind:'linear',role:'location'};
 const coverage={sha256:'sheet',complete:true,labels:[label],zones:[{id:'z1',view_id:'V1',status:'read',box:zoneBox}],evidence:[],claims:[],retries:[]};
 const q={id:'q',drawing_id:'drawing',source_sha256:'sheet',parameter:'draft.offset.m1',box:zoneBox,view_id:'V1',unit:'mm',
  operator_review:{ref:'m1',source_box:box},options:[{id:'m1'}],decisions:[{scope:'source_observation',ref:'m1',value:14}]};
 let r={drawing_id:'drawing',revision:7,source:{sha256:'sheet'},body:{features:[],passport:{views:[]}},
  ocr:{candidates:[candidate],managed_reading:{coverage,token:'reading',questions:[q]}}};
 q.evidence_key=evidenceKey(r,q);
 const store={get:async()=>r,addModelReadings:async(id,revision,rows,{readingSession})=>{
  assert.equal(id,r.drawing_id);
  assert.equal(revision,r.revision);
  assert.deepEqual(rows,[]);
  r={...r,revision:revision+1,ocr:{...r.ocr,managed_reading:readingSession}};
  return r;
 }};
 const go=a=>zones(store,r,a,{revision:r.revision},src,[label],null);
 const opened=await go({action:'coverage'});
 assert.deepEqual(opened.disputed,[label.id]);
 const detail=await go({action:'zone_detail',ticket:opened.ticket,label_id:label.id});
 assert.equal(detail.status,'ZONE_DETAIL');
 assert.equal(detail.fragments[0].purpose,'detail');
 const submit=ticket=>go({action:'zone_resolve',ticket,label_id:label.id,rows:[{text:'14',kind:'linear',role:'location'}]});
 assert.equal((await submit(opened.ticket)).status,'COVERAGE_STALE');
 const saved=await submit(detail.ticket);
 const state=r.ocr.managed_reading;
 assert.equal(state.coverage.responses.L1.source_ref,'m1');
 assert.equal(state.coverage.responses.L1.question_id,'q');
 assert.equal(state.coverage.responses.L1.review_only,true);
 assert.equal(state.coverage.responses.L1.text,'14');
 assert.deepEqual(r.ocr.candidates,[candidate]);
 assert.equal(state.questions[0].resolved,undefined);
 assert.equal((await submit(saved.ticket)).status,'RECHECK_NOT_REQUIRED');
 assert.equal(r.revision,9);
});

test('Подозрительная рамка конца линии не получает текст соседней надписи',async()=>{
 const src=new PNG({width:220,height:210});
 const context=[0,0,220,210];
 const labels=[[89,40,19,21],[55,62,72,47],[91,137,15,15]]
  .map((box,i)=>({id:`L${i+1}`,box,context,zone:'z'}));
 const coverage={sha256:'sheet',complete:true,labels,zones:[{id:'z',status:'read',box:context}],
  evidence:[],claims:[],retries:['L1'],detail_frames:{L1:{revision:7,source_sha256:'sheet',box:labels[0].box}}};
 const candidates=labels.map(({box},i)=>({id:`m${i+1}`,box,text:'?',kind:'note',role:'unknown',source:'model_vision'}));
 let r={drawing_id:'drawing',revision:7,source:{sha256:'sheet'},body:{features:[],passport:{views:[]}},
  ocr:{candidates,managed_reading:{coverage,token:'reading'}}};
 const store={get:async()=>r,addModelReadings:async(id,revision,rows,{readingSession})=>{
  assert.equal(revision,r.revision);
  r={...r,revision:revision+1,ocr:{...r.ocr,managed_reading:readingSession,
   candidates:r.ocr.candidates.map(row=>({...row,...rows.find(change=>String(change.box)===String(row.box))}))}};
  return r;
 }};
 const go=a=>zones(store,r,a,{revision:r.revision},src,labels,null);
 const {ticket}=await go({action:'coverage'});
 const hint=await go({action:'zone_resolve',ticket,label_id:'L1',rows:[['L1','18','size']]});
 assert.equal(hint.status,'DETAIL_TARGET_REQUIRED');
 assert.equal(hint.next.label_id,'L2');
 assert.equal(hint.fragments[0].purpose,'detail');
 assert.equal(r.revision,7);
 const frame=await go(hint.next);
 const mismatch=await go({...frame.next,readings:[['L1','18']]});
 assert.equal(mismatch.status,'INVALID_DETAIL_ROW');
 assert.equal(r.revision,8);
 await go({...frame.next,text:'18'});
 assert.deepEqual(r.ocr.candidates.map(row=>row.text),['?','18','?']);
 assert.equal((await go({...frame.next,text:'18'})).status,'COVERAGE_STALE');
 assert.equal(r.revision,9);
});
