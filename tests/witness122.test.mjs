import {boundary122} from '../mcp/vision/boundary122.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {witness122} from '../mcp/vision/witness122.mjs';
import {checkReadings} from '../mcp/vision/anchors111.mjs';

function fixture({gap=0,broken=false,interior=false,layer='outer',axis='X',ambiguous=false,other=false}={}){
 const width=200,height=150,data=new Uint8Array(width*height*4).fill(255);
 const y=interior?85:20;
 const boundaries=[30,170].map((x,i)=>{
   for(let j=20;j<120;j++){
     if(broken&&i===1&&j>=34&&j<=38||j>=60-gap&&j<60)continue;
     data.fill(0,4*(j*width+x),4*(j*width+x)+3);
   }
   return {id:'S'+i,coordinate_px:x,interval_px:[60,119],layer,axis:'y'};
 });
 const view={id:'P1',box:[30,60,141,60],boundaries,axes:['X','Z']};
 const link={label_id:'L1',axis,view_id:'P1',anchors:[[30,y],[170,y]],arrow_evidence:[true,true],
   span_px:140,kind:'overall',status:'candidate',supports:[{side:0},{side:1}]};
 const links=other?[link,{...link,label_id:'L2'}]:[link];
 const sheet={dimensions:{links,ambiguous:ambiguous?['L1']:[]},material:{views:[view]},roles:{views:[view]}};
 const src={width,height,data},labels=[{id:'L1',rotation:0,reading_box120:[87,10,26,20]}];
 return {src,sheet,labels,link};
}
const check=(s,value=70,unit='mm')=>checkReadings(s,[{label_id:'L1',kind:'linear',value,unit}],
  {ops:[['block',70,45,30]],size_mm:[70,45,30]}).checks[0];
test('both extremal edges and witness traces must survive, limited clearance only at the object',()=>{
 for(const [gap,allow,ok] of [[0,false,true],[9,false,false],[9,true,true],[14,true,false]]){
   const {sheet,src,labels,link}=fixture({gap});
   witness122(src,labels,sheet,allow);
   assert.equal(link.status,ok?'candidate':'review');
   assert.equal(check(sheet).status,ok?'matched':'review');
   if(ok)assert.deepEqual(link.supports.map(s=>s.edge),['S0','S1']);
 }
});
test('reject interior chords, wrong axis, hatch, broken witnesses, duplicate or ambiguous captions',()=>{
 for(const o of [{interior:true},{axis:'Z'},{broken:true},{other:true},{layer:'hatch'},{layer:'hidden'},{ambiguous:true}]){
   const {sheet,src,labels,link}=fixture(o);
   witness122(src,labels,sheet);
   assert.equal(link.status,'review',JSON.stringify(o));
   assert.notEqual(check(sheet).status,'matched');
 }
});
test('a confirmed trace cannot excuse a wrong unit or nominal',()=>{
 const {src,labels,sheet}=fixture();
 witness122(src,labels,sheet);
 assert.equal(check(sheet,70,'cm').status,'conflicts');
 assert.equal(check(sheet,7,'cm').status,'matched');
 assert.equal(check(sheet,70,'px').status,'review');
 assert.equal(check(sheet,0.1).status,'conflicts');
});

test('keep internal dimensions for inspection without treating an internal chord as stock size',()=>{
 const {sheet,link}=fixture({interior:true});
 boundary122(sheet);
 assert.equal(sheet.dimensions.links.length,0);
 assert.equal(sheet.dimensions.interior122[0].label_id,link.label_id);
 assert.equal(sheet.dimensions.interior122[0].status,'review');
 assert.notEqual(check(sheet).status,'matched');
});
test('changing a step to a possible overall requires both external edges',()=>{
 for(const layer of ['outer','inner','hatch']){
   const {sheet,link}=fixture({layer});
   link.origin='paired_shaft';link.kind='step';link.status='review';
   boundary122(sheet);
   assert.equal(link.kind,layer==='outer'?'overall':'step');
   assert.equal(link.status,'review');
 }
});
