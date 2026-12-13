import test from 'node:test';
import assert from 'node:assert/strict';
import {ring124} from '../mcp/vision/ring124.mjs';
import {axis124} from '../mcp/vision/axis124.mjs';
import {chain124,focus124} from '../mcp/vision/chain124.mjs';

function draw(fn){
 const data=Buffer.alloc(100*100*4,255);
 for(let y=0;y<100;y++)for(let x=0;x<100;x++)if(fn(x-50,y-50))data.fill(0,4*(100*y+x),4*(100*y+x)+3);
 return {width:100,height:100,data};
}
test('radial support rejects hatches, rectangular slot, equally dashed hidden lines and solid fill',()=>{
 const scan=fn=>ring124(draw(fn),[0,0,100,100],0,50);
 for(const fn of [(x,y)=>(x+y)%6===0,(x,y)=>Math.max(Math.abs(x),Math.abs(y))===20,
   (x,y)=>Math.abs(x)===3&&y%10<6,(x,y)=>Math.hypot(x,y)<30])assert.equal(scan(fn).length,0);
 const rings=scan((x,y)=>Math.abs(Math.hypot(x,y)-20)<.75);
 assert(rings.some(r=>Math.abs(r.radius-20)<1&&r.clear>=18));
});

function scene(){
 const anchors=[[30,80],[70,80]];
 const a={label_id:'D',view_id:'S',from:'unknown',to:'unknown',
  evidence:anchors.map(point_px=>({kind:'unknown',point_px,source:'unverified_support'}))};
 const s={roles:{views:[{id:'S',axes:['Y','Z']},{id:'P',axes:['X','Y']}]},
  material:{views:[{id:'S',box:[0,0,100,60]},{id:'P',box:[150,100,200,100]}]},
  dimensions:{datums123:[a],links:[{label_id:'D',axis:'Y',view_id:'S',kind:'step',anchors}]}};
 const g={circles:[{center:[200,130],radius:10}]};
 return {s,g,a};
}
test('a folded coordinate needs both reflection alternatives and matching radii',()=>{
 const {s,g,a}=scene();
 axis124(null,s,g,'vector');
 assert.equal(a.from,'unknown');
 g.circles.push({center:[200,170],radius:20});
 axis124(null,s,g,'vector');
 assert.equal(a.to,'unknown');
 g.circles[1].radius=10;
 axis124(null,s,g,'vector');
 assert.deepEqual([a.from,a.to],['axis','axis']);
 assert.equal(a.evidence[0].projections[0].transfer,'folded');
});
test('wrong scale, ambiguous binding or absent direction cannot establish an axis',()=>{
 for(const setup of [({s})=>s.material.views[1].box[3]=160,({s})=>s.roles.views[1].axes=null,
    ({a})=>a.evidence[0].source='ambiguous_binding']){
   const t=scene();setup(t);t.g.circles.push({center:[200,170],radius:10});
   axis124(null,t.s,t.g,'vector');assert.equal(t.a.from,'unknown');
 }
});
const link=(id,x,b,y=50)=>({label_id:id,view_id:'V',axis:'X',kind:'step',anchors:[[x,y],[b,y]],
 span_px:b-x,status:'review',arrow_evidence:[true,true]});
test('only competing aggregates on the same shaft leave the active list',()=>{
 const d={links:[link('a',10,30),link('b',30,50),link('c',10,50),link('d',10,50),link('overall',10,50,70)]};
 chain124(d);
 assert.deepEqual(d.links.map(l=>l.label_id),['a','b','overall']);
 assert.deepEqual(d.chain_review124.map(l=>l.parts),[['a','b'],['a','b']]);
});
test('incomplete chain cannot veto an independent size',()=>{
 const d={links:[link('a',10,20),link('b',30,50),link('c',10,50),link('d',10,50)]};
 chain124(d);assert.equal(d.links.length,4);
});
test('small labels without previous crop retain source geometry',()=>{
 const labels=[{id:'D',rotation:0,box:[15,42,10,8]}];
 const before=structuredClone(labels);
 const d={links:[{...link('D',10,30),origin:'colour_shaft'}]};
 const focus=focus124({width:90,height:90},labels,d);
 assert.deepEqual(focus.get('D'),[10,39,20,14]);
 assert.deepEqual(labels,before);
});
