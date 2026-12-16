import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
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
 assert.equal((await submit([first])).status,'ZONE_REPORT_REQUIRED');
 assert.equal((await submit([{...first,visible:[]},{...first,visible:[]}])).status,'ZONE_REPORT_REQUIRED');
 assert.equal((await submit([{...first,outcome:'excluded',visible:[]}])).status,'ZONE_EXCLUSION_HAS_EVIDENCE');
 assert.equal((await submit([{...first,visible:[]},{...first,zone_id:'missing',visible:[]}])).status,'ZONE_REPORT_REQUIRED');
 assert.equal(writes,0);
 const response=await submit([{...first,visible:[]}]);
 assert.equal(response.remaining,1);assert.equal(writes,1);
 assert.equal(stored().zones[0].inspection.source_sha256,r.source.sha256);
 assert.equal((await submit([{...first,visible:[]}])).status,'COVERAGE_STALE');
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
 const r={revision:2};
 const opts={inspect:true,early:true,inspectionBox:offer.box};
 const report={zone_id:'z1',outcome:'read',visible:[],observation:'Осмотрена рамка'};
 const draft=structuredClone(m);
 assert.equal(applyZoneReports(r,draft,src,[report],offer.selected,opts),undefined);
 assert.equal(draft.zones[0].status,'read');
 assert.equal(m.zones[0].status,'pending');
 for(const bad of [{...report,outcome:'excluded'},{...report,visible:[{kind:'hole',box:[1000,200,30,10]}]}]){
  assert(applyZoneReports(r,structuredClone(m),src,[bad],offer.selected,opts));
  assert.equal(m.zones[0].status,'pending');
 }
 label.context=[140,100,160,90];
 assert.equal(earlyZoneFrame(src,m,[label]),null);
});
