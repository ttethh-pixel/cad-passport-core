import test from 'node:test';
import assert from 'node:assert/strict';
import {path125,supports125,hasDetail125} from '../mcp/vision/supports125.mjs';
import {localTasks125} from '../mcp/vision/localTasks125.mjs';
import {raster125} from '../mcp/vision/raster125.mjs';

const blank=()=>({width:150,height:120,data:Buffer.alloc(150*120*4,255)});
function stroke(s,x,y,w,h){
 for(let v=y;v<y+h;v++)for(let u=x;u<x+w;u++){
   const n=4*(v*s.width+u);s.data.fill(0,n,n+3);
 }
}
const box=[10,40,100,70];
test('allow a terminal gap only, no resumed, internal or transparent witness',()=>{
 const s=blank();
 stroke(s,35,10,1,23);
 assert.equal(path125(s,box,[35,10],0,8).gap,8);
 assert(!path125(s,box,[35,10],0,7));
 assert(!path125(s,box,[35,65],0,12));
 for(let y=21;y<26;y++)s.data[4*(y*s.width+35)+3]=0;
 assert(!path125(s,box,[35,10],0,12));
});
test('blank view, frame and ruled grid do not establish material',()=>{
 const s=blank();
 assert(!hasDetail125(s,box));
 for(const x of [10,30,60,108])stroke(s,x,40,2,70);
 for(const y of [40,55,80,108])stroke(s,10,y,100,2);
 assert(!hasDetail125(s,box));
 stroke(s,39,62,16,2);
 assert(hasDetail125(s,box));
});
function sample(){
 const s=blank();
 stroke(s,35,10,1,23);stroke(s,35,40,2,45);stroke(s,35,40,40,2);
 const anchors=[[35,10],[72,10]];
 const v={id:'V',box,boundaries:[
   {id:'A',axis:'y',coordinate_px:35,interval_px:[40,84],layer:'inner'},
   {id:'B',axis:'x',coordinate_px:40,interval_px:[35,74],layer:'outer'}]};
 const l={label_id:'D',view_id:'V',kind:'step',axis:'X',anchors,box:[40,5,28,19],
  status:'review',arrow_evidence:[true,true]};
 const a={label_id:'D',view_id:'V',from:'unknown',to:'unknown',status:'review',
  evidence:anchors.map(point_px=>({point_px,kind:'unknown',source:'unverified_support'}))};
 return {s,v,l,a,sheet:{material:{views:[v]},dimensions:{links:[l],datums123:[a]}}};
}
test('one corner determines only its own end and does not promote the link',()=>{
 const {s,sheet,l,a}=sample(),original=structuredClone(l);
 supports125(s,sheet,'inner');
 assert.equal(a.from,'edge');assert.equal(a.to,'unknown');
 assert.equal(a.evidence[0].return_edge,'B');
 assert.deepEqual(l,original);
});
test('hatching, cross lines, mixed hidden and visible strokes or disputed evidence stay unresolved',()=>{
 for(const setup of [q=>q.v.boundaries[1].layer='hatch',q=>q.v.boundaries[1].interval_px=[15,74],
    q=>q.v.boundaries[0].layer='hidden',q=>q.a.evidence[0].source='competing_supports']){
   const t=sample();setup(t);supports125(t.s,t.sheet,'inner');assert.equal(t.a.from,'unknown');
 }
});
test('raster needs both a wall and return, rejects an isolated rule',()=>{
 const {s,v}=sample();
 assert.equal(raster125(s,v,[35,10],0,25).kind,'edge');
 const empty=blank();stroke(empty,35,40,2,45);
 assert(!raster125(empty,v,[35,10],0,25));
});
test('local readings are batched, only with explicit orientation, never assigned nominal values',()=>{
 const local_links=Array.from({length:10},(_,i)=>({label_id:'D'+i,view_id:'P',anchors:[[1,4],[30,4]]}));
 const sheet={dimensions:{local122:{local_links}}},before=structuredClone(sheet);
 const q={view_id:'P',caption_id:'L',local_ids:local_links.map(l=>l.label_id),axes:['X','Y'],role:'bottom'};
 const r=localTasks125(sheet,{accepted:[q],pending:[]});
 assert.deepEqual(r.batches.map(b=>b.label_ids.length),[8,2]);
 assert(r.items.every(l=>l.possible_axis==='X'&&!l.axis&&!l.nominal_mm&&l.status==='review'));
 assert.equal(localTasks125(sheet,{accepted:[q],pending:[q]}).items.length,0);
 assert.equal(localTasks125(sheet,{accepted:[{...q,axes:null}],pending:[]}).items.length,0);
 assert.deepEqual(sheet,before);
});
