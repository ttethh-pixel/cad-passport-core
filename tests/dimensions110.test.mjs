import test from 'node:test';
import assert from 'node:assert/strict';
import {dimensionLinks,dimensionMatch} from '../mcp/vision/dimensions110.mjs';

const v={id:'P0',box:[10,30,100,80],axes:['X','Y']},report={views:[v]};
const label={id:'label',box:[40,0,40,10]},labels=[label];
const m={kind:'linear',field:'value',unit:'mm',ref:'a',value:50,box:label.box};
const line={label_id:label.id,axis:'x',anchors:[[10,12],[110,12]],segment:'line',
 arrow_evidence:[true,true],extensions:['A','B'],score:4};
const witness=(id,x)=>({id,a:[x,10],b:[x,31],axis:'y',layer:'extension'});
const g={segments:[witness('A',10),witness('B',110)],links:[line]};

test('unread label locates the span but never invents a dimension or vetoes a draft',()=>{
 const ev=dimensionLinks({g,report,labels});
 assert.equal(ev.links[0].kind,'overall');
 assert.equal(ev.links[0].nominal_mm,null);
 const r=dimensionMatch([['block',90,40,5]],ev,{report,ppm:2});
 assert.equal(r.risk,false);
 assert.deepEqual(r.pixel_warnings,['label']);
 assert.equal(r.checks[0].pixel_mm,50);
});
test('only an unambiguous reading with the same source box is comparable',()=>{
 const ev=dimensionLinks({g,report,labels,marks:[m]});
 const match=x=>dimensionMatch([['block',x,40,5]],ev,{report});
 assert.equal(match(50).risk,false);
 assert.equal(match(50.3).risk,true);
 assert.equal(dimensionLinks({g,report,labels,marks:[m,m]}).links.length,0);
 assert.equal(dimensionLinks({g,report,labels,marks:[{...m,box:[0,0,40,10]}]}).links[0].nominal_mm,null);
});
test('step requires a matching physical edge and stays distinct from overall width',()=>{
 const shaft={...line,anchors:[[10,12],[60,12]]},local={links:[shaft],segments:[g.segments[0],witness('B',60)]};
 assert.equal(dimensionLinks({g:local,report,labels}).links.length,0);
 local.segments.push({id:'physical',a:[60,31],b:[60,80],axis:'y',layer:'inner'});
 const ev=dimensionLinks({g:local,report,labels,marks:[m]});
 assert.equal(ev.links[0].kind,'step');
 assert.equal(ev.links[0].supports[1].edge,'physical');
 assert.equal(dimensionMatch([['block',60,40,5]],ev,{report}).checks.length,0);
});
test('oblique arrow to unique circular rim preserves diameter or radius semantics',()=>{
 const local={segments:[],circles:[{center:[60,70],radius:20}],links:[{...line,axis:'oblique',
  anchors:[[72,54],[96,22]],arrow_evidence:[true,false],extensions:[null,null],score:-2.3}]};
 const ev=dimensionLinks({g:local,report,labels,marks:[{...m,kind:'radius',value:10}]});
 assert.equal(ev.links[0].span_px,20);
 const review=ops=>dimensionMatch(ops,ev,{report,ppm:2});
 assert.equal(review([['block',50,40,5],['hole',20,0,0]]).risk,false);
 assert.equal(review([['block',50,40,5],['hole',22,0,0]]).risk,true);
 assert.equal(review([['ring',50,20,5]]).checks.length,0);
});
test('shared or ambiguous witnesses cannot automatically contradict dimensions',()=>{
 const weak={...g,links:[{...line,arrow_evidence:[false,true]}]};
 assert.equal(dimensionLinks({g:weak,report,labels}).links[0].status,'review');
 const double={views:[v,{...v,id:'duplicate'}]};
 assert.equal(dimensionLinks({g,report:double,labels}).links.length,0);
});
test('actual raster shaft and two arrow tips preserve label coordinates',()=>{
 const src={width:122,height:120,data:Buffer.alloc(122*120*4,255)};
 for(const x of [10,110])for(let n=2;n<=8;n++)for(let y=10;y<=14;y++){
  const k=4*(src.width*y+x+(x===10?n:-n));src.data.fill(0,k,k+3);
 }
 const segments=[...g.segments.map(s=>({...s,length:21})),{a:[10,12],b:[110,12],axis:'x',id:'shaft',length:100}];
 const ev=dimensionLinks({src,g:{segments},labels,report});
 assert.equal(ev.links[0].status,'candidate');
 assert.equal(ev.links[0].segment,'shaft');
 assert.deepEqual(ev.links[0].box,label.box);
});
