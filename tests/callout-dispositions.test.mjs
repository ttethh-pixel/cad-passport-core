import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {calloutDispositions,detectArrowDispositions} from '../mcp/vision/callout-dispositions.mjs';
import {ledger,semantic} from '../mcp/vision/coverage.mjs';
const {PNG}=createRequire(new URL('../mcp/package.json',import.meta.url))('pngjs');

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
