import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {calloutDispositions,detectArrowDispositions} from '../mcp/vision/callout-dispositions.mjs';
import {ledger,semantic} from '../mcp/vision/coverage.mjs';
import {applyInventory} from '../mcp/vision/feature-inventory.mjs';
import {repeatedObservations} from '../mcp/vision/evidence-identity.mjs';
import {dimensionArrowEvidence} from '../mcp/vision/service-review144.mjs';
const {PNG}=createRequire(new URL('../mcp/package.json',import.meta.url))('pngjs');

test('open dimension arrow needs two diverging wings and a clean continuation of the shaft',()=>{
 for(const transpose of [false,true]){
  const src=new PNG({width:120,height:120});src.data.fill(255);
  const point=(t,k)=>transpose?[30+k,30+t]:[30+t,30+k];
  const draw=(t,k,value=0)=>{const [x,y]=point(t,k);src.data.fill(value,(y*src.width+x)*4,(y*src.width+x)*4+3);};
  for(let t=0;t<80;t++)draw(t,0);
  for(let t=3;t<=14;t++){const wing=Math.floor(t*.45);draw(t,wing);draw(t,-wing);}
  const label=transpose?[22,34,17,10]:[34,22,10,17];
  const edge={id:'m1',kind:'linear',box:[60,55,40,40],view_id:'V1',flags:[],line:{axis:transpose?'y':'x',length:80,
   anchors:[point(0,0),point(80,0)],extensions:['first','second'],arrow_evidence:[true,true]}};
  assert.equal(dimensionArrowEvidence(src,label,[edge])?.source_ref,'m1');
  draw(9,8);assert.equal(dimensionArrowEvidence(src,label,[edge]),null);
  draw(9,8,255);for(let t=6;t<=14;t++)draw(t,Math.floor(t*.45),255);
  assert.equal(dimensionArrowEvidence(src,label,[edge]),null);
 }
});

test('a wider endpoint frame may contain the extension, shaft and open wings, but no extra numeral',()=>{
 const src=new PNG({width:160,height:160});src.data.fill(255);
 const draw=(x,y)=>src.data.fill(0,(y*src.width+x)*4,(y*src.width+x)*4+3);
 for(let x=15;x<=65;x++)draw(x,100);
 for(let y=10;y<=100;y++)draw(40,y);
 for(let t=3;t<=14;t++){const k=Math.floor(t*.45);draw(40-k,100-t);draw(40+k,100-t);}
 const edge={id:'m1',kind:'linear',box:[60,55,42,40],view_id:'V1',flags:[],line:{axis:'y',length:90,
  anchors:[[40,10],[40,100]],extensions:['first','second'],arrow_evidence:[true,true]}};
 const label=[27,76,27,28];
 assert.equal(dimensionArrowEvidence(src,label,[edge])?.source_ref,'m1');
 for(let y=78;y<=83;y++)draw(49,y);
 assert.equal(dimensionArrowEvidence(src,label,[edge]),null);
});

function drawing(){
 const src=new PNG({width:150,height:130});
 src.data.fill(255);
 const ink=(x,y)=>{src.data.fill(0,(y*src.width+x)*4,(y*src.width+x)*4+3)};
 for(const y of [30,70])for(let t=0;t<80;t++){
  const half=t>=5&&t<=9?3:0;
  for(let d=-half;d<=half;d++)ink(30+t,y+d);
 }
 // A separate small dimension near an endpoint, and a callout outside the view.
 for(let x=45;x<50;x++)ink(x,63);
 for(let i=0;i<7;i++)ink(49-(i>>1),64+i);
 const label1={id:'arrow',zone:'z',box:[28,23,14,14]};
 const label2={id:'other-arrow',zone:'z',box:[28,63,14,14]};
 const label3={id:'small-number',zone:'z',box:[45,63,6,8]};
 const label4={id:'external-leader',zone:'z',box:[118,22,28,12]};
 const main={id:'m1',text:'7',kind:'linear',role:'size',box:[55,3,26,26]};
 const different={id:'m2',text:'7',kind:'linear',role:'size',box:[55,42,26,26]};
 const edge=(r,y)=>({id:r.id,box:r.box,kind:'linear',view_id:'V1',flags:[],
  line:{axis:'x',length:80,anchors:[[30,y],[110,y]],extensions:[r.id+'start',r.id+'end']}});
 const graph={edges:[edge(main,30),edge(different,70)]};
 const m={sha256:'sheet',complete:true,zones:[{id:'z',status:'read'}],labels:[label1,label2,label3,label4],evidence:[],claims:[]};
 const param=r=>({status:'confirmed',value:7,candidate_ids:[r.id],source_box:r.box});
 const record={revision:4,source:{sha256:'sheet'},body:{features:[
  {id:'f1',view_ids:['V1'],parameters:{a:param(main)}},
  {id:'f2',view_ids:['V1'],parameters:{b:param(different)}},
 ],passport:{views:[{id:'V1',kind:'view',reviewed:true,box:[0,0,115,100]}]}},
 ocr:{managed_reading:{coverage:m},candidates:[main,different,
  {id:'raw-arrow',text:'?',role:'note',kind:'note',box:label1.box},
  {id:'m3',text:'7',role:'location',kind:'linear',box:label3.box},
  {id:'m4',text:'Ø7',role:'size',kind:'diameter',box:label4.box}]}};
 return {record,src,m,graph,label1,label3};
}

test('raster arrow dispositions keep distinct same-value dimensions, small numbers and external callouts',()=>{
 const {record,src,m,graph}=drawing();
 const raw=structuredClone(record.ocr.candidates),zones=structuredClone(m.zones);
 const proof=detectArrowDispositions(record,m,src,graph);
 assert.deepEqual(proof.map(p=>[p.label_id,p.source_ref,p.extensions]),[
  ['arrow','m1',['m1start','m1end']],['other-arrow','m2',['m2start','m2end']],
 ]);
 m.graphics_dispositions=proof;
 assert.equal(semantic(record).length,0);
 assert.deepEqual(ledger(record,m).map(l=>l.status),['not_dimension','not_dimension','accepted_reading','accepted_reading']);
 assert.deepEqual(record.ocr.candidates,raw);
 assert.deepEqual(m.zones,zones);
 assert.deepEqual(detectArrowDispositions(record,m,src,graph),[]);
});

test('no active disposition when number, source view, or source reading changes',()=>{
 const {record,src,m,graph,label1}=drawing();
 m.graphics_dispositions=detectArrowDispositions(record,m,src,graph);
 assert.equal(calloutDispositions(record).size,2);
 const changed=structuredClone(record);
 changed.ocr.candidates.push({id:'new-small-number',text:'5',role:'location',kind:'linear',box:label1.box});
 assert(!calloutDispositions(changed).has('arrow'));
 assert(semantic(changed).some(i=>i.id==='arrow'&&i.code==='UNRESOLVED_CALLOUT'));
 const other=structuredClone(record);
 other.ocr.candidates[0].text='8';
 assert(!calloutDispositions(other).has('arrow'));
 record.body.passport.views[0].reviewed=false;
 assert.equal(calloutDispositions(record).size,0);
});

test('a shared box margin may contain the shaft but never an extra glyph stroke',()=>{
 const {record,src,m,graph}=drawing();
 const box=[41,28,26,26];
 record.ocr.candidates[0].box=box;
 record.body.features[0].parameters.a.source_box=box;
 graph.edges[0].box=box;
 m.graphics_dispositions=detectArrowDispositions(record,m,src,graph,'arrow');
 assert.equal(calloutDispositions(record).get('arrow')?.adjacent_source_id,'m1');
 const offset=(41+35*src.width)*4;
 src.data.fill(0,offset,offset+3);
 m.graphics_dispositions=[];
 assert.equal(detectArrowDispositions(record,m,src,graph,'arrow').length,0);
});

test('a circle candidate may be excluded within a bound exterior annotation on its own view',()=>{
 const {record,m}=drawing();
 const inspection={source_sha256:'sheet'};
 Object.assign(m.zones[0],{view_id:'V1',inspection});
 m.zones.push({id:'second',view_id:'V2',status:'read',inspection});
 Object.assign(record.body.features[0].parameters.a,{source_ref:'m1',note:'7'});
 record.ocr.managed_reading.support_applications=[{parameter:'f1.a',ref:'m1',kind:'overall',source_sha256:'sheet',view_id:'V1',
  anchors_px:[[30,30],[110,30]],outer_support:{contacts:[[30,0],[110,0]]}}];
 m.evidence=[{id:'glyph',zone:'z',kind:'circle_candidate',box:[60,10,9,9]},
  {id:'partial',zone:'z',kind:'circle_candidate',box:[60,28,9,9]},
  {id:'other-view',zone:'second',kind:'circle_candidate',box:[60,10,9,9]}];
 const entries=m.evidence.map(({id})=>({id,status:'excluded',reason:'Контроль графики надписи'}));
 assert.deepEqual(applyInventory(record,m,{entries}).entries,['glyph']);
 record.ocr.candidates[0].text='8';
 assert.deepEqual(applyInventory(record,m,{entries}).entries,[]);
});

test('inventory ignores only proved arrows and unambiguous repetitions of a physical observation',()=>{
 const {record,src,m,graph,label1,label3}=drawing();
 const inspection={source_sha256:'sheet'};
 Object.assign(m.zones[0],{view_id:'V1',raw_box:[0,0,115,100],inspection});
 m.zones.push({id:'fallback',kind:'fallback',status:'read',inspection},
  {id:'second',view_id:'V2',status:'read',raw_box:[0,0,115,100],inspection});
 m.evidence=[{id:'tip',zone:'z',kind:'other',box:label1.box,status:'unresolved'},
  {id:'small',zone:'z',kind:'other',box:label3.box,status:'unresolved'},
  {id:'hole',zone:'z',kind:'hole',box:[52,50,6,6],status:'unresolved'},
  {id:'repeat',zone:'fallback',kind:'other',box:[52,50,6,6],status:'unresolved'},
  {id:'close',zone:'fallback',kind:'other',box:[53,50,6,6],status:'unresolved'}];
 m.graphics_dispositions=detectArrowDispositions(record,m,src,graph);
 const exclude=id=>({id,status:'excluded',reason:'Вспомогательная графика'});
 const mixed=applyInventory(record,m,{entries:[exclude('tip'),exclude('small'),exclude('hole')]});
 assert.deepEqual(mixed.entries,['tip']);
 assert.deepEqual(mixed.errors.map(e=>e.reason),['EXCLUSION_PROOF_REQUIRED','EXCLUSION_PROOF_REQUIRED']);
 assert.deepEqual(repeatedObservations(record,m).map(x=>[x.id,x.duplicate_of]),[['repeat','hole']]);
 assert.deepEqual(semantic(record).filter(x=>x.code==='UNACCOUNTED_FEATURE').map(x=>x.id),['small','hole','close']);
 m.evidence.push({...m.evidence[2],id:'other-view',zone:'second'});
 assert.equal(repeatedObservations(record,m).length,0);
 record.ocr.candidates[0].text='8';
 assert(semantic(record).some(x=>x.id==='tip'&&x.reason==='EXCLUSION_PROOF_REQUIRED'));
});
