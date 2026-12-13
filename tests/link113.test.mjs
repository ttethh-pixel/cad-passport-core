import test from 'node:test';
import assert from 'node:assert/strict';
import {link113} from '../mcp/vision/link113.mjs';

const base={label_id:'L1',view_id:'P1',kind:'overall',axis:'X',status:'candidate',span_px:100,
 anchors:[[30,20],[130,20]],arrow_evidence:[true,true],extensions:['a','b'],segment:'s',
 supports:[{side:0},{side:1}],box:[65,12,30,16]};
const sheet=(...links)=>({dimensions:{links},roles:{views:[{id:'P1',axes:['X','Y']}]},
 material:{views:[{id:'P1',box:[30,40,100,60],boundaries:[{id:'c',axis:'y',coordinate_px:90}]}]}});
const read={label_id:'L1',value:2,unit:'cm',kind:'linear'};

test('a projected step between two real supports is not the envelope',()=>{
 const step={...base,kind:'step',supports:[{side:0},{edge:'c'}],anchors:[[30,20],[90,20]],span_px:60};
 const s=sheet(step),copy=structuredClone(s);
 const ok=link113(s,[read]);
 assert.equal(ok.links[0].nominal_mm,20);
 assert.equal(ok.links[0].kind,'step');
 assert.deepEqual(s,copy);
 assert.equal(link113(s,[{...read,kind:'overall'}]).links.length,0);
 step.supports[1].edge='missing';
 assert.equal(link113(s,[read]).links.length,0);
});

test('distinct extensions, arrowheads and unique evidence are required',()=>{
 for(const entry of [{extensions:['x','x']},{arrow_evidence:[true,false]},{status:'review'},
  {supports:[{side:0},{side:0}]},{segment:'c'},{nominal_mm:14}]){
  const result=link113(sheet({...base,...entry}),[read]);
  assert.equal(result.links.length,0);
  assert.doesNotMatch(result.advice,/20/);
 }
 assert.equal(link113(sheet(base),[read,read]).links.length,0);
 assert.equal(link113(sheet(base,base),[read]).links.length,0);
 assert.deepEqual(link113({}),{links:[],review:[],advice:''});
});

test('a leader must point at the specified rim and be radial',()=>{
 const l={...base,kind:'circle_leader',center_px:[80,70],span_px:30,
  anchors:[[95,70],[140,70]],arrow_evidence:[true,false]};
 const r={...read,kind:'radius',quantity:3,depth_mm:7,pitch_diameter_mm:110};
 const [hit]=link113(sheet(l),[r]).links;
 assert.equal(hit.diameter_mm,40);
 assert.equal(hit.quantity,3);
 assert.equal(hit.depth_mm,7);
 assert.equal(hit.pitch_diameter_mm,110);
 assert.equal(link113(sheet({...l,anchors:[[95,70],[95,90]]}),[r]).links.length,0);
 assert.equal(link113(sheet(l),[{...r,quantity:2.5}]).links.length,0);
});

test('conflicting scales on one view require review of both labels',()=>{
 const s=sheet(base,{...base,label_id:'L2',axis:'Y',span_px:60,anchors:[[10,40],[10,100]]});
 const out=link113(s,[read,{...read,label_id:'L2'}]);
 assert.equal(out.links.length,0);
 assert.deepEqual(out.review.map(x=>x.code),['SCALE_CONFLICT','SCALE_CONFLICT']);
});

test('separate shafts either side of the text may restore a false contour link',()=>{
 for(const outside of [false,true]){
  const src={width:170,height:120,data:Buffer.alloc(170*120*4,255)};
  const ink=(x,y)=>src.data.fill(0,(170*y+x)*4,(170*y+x)*4+3);
  const s=sheet({...base,segment:'c',kind:'step',box:outside?[50,12,60,16]:base.box});
  for(const x of [30,130]){
   const sign=(x===30?1:-1)*(outside?-1:1);
   for(let y=10;y<=40;y++)ink(x,y);
   for(let t=0;t<=(outside?24:35);t++)ink(x+t*sign,20);
  }
  assert.equal(link113(s,[read],src).links.length,0);
  for(const x of [30,130]){
   const sign=(x===30?1:-1)*(outside?-1:1);
   for(let t=1;t<=12;t++)for(let d=-Math.floor(t/3);d<=Math.floor(t/3);d++)ink(x+t*sign,20+d);
  }
  const [hit]=link113(s,[read],src).links;
  assert.equal(hit.source,'split_shaft');
  assert.equal(hit.kind,'overall');
  assert.equal(hit.span_px,100);
 }
});
