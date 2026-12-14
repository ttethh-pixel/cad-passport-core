import assert from 'node:assert/strict';
import test from 'node:test';
import {contour130,step130} from '../mcp/vision/contour130.mjs';

function fixture({transpose=false,side=0,inset=9,gap=2,reverse=false,offset=0}={}){
 const src={width:220,height:220,data:new Uint8Array(220*220*4).fill(255)};
 const x=56+offset,y=59+offset;
 const pt=(a,b)=>transpose?[b,a]:[a,b];
 function put(a,b,black=true){
   const [u,t]=pt(a,b),n=4*(u+t*src.width);
   src.data.fill(black?0:255,n,n+3);
 }
 const view={id:'v',box:[...pt(x,y),...pt(92,85)],boundaries:[]};
 const h=side?y+84:y,dir=side?-1:1,near=reverse?x+91:x,walk=reverse?-1:1;
 const p=pt(near-30*walk,h),i=Number(!transpose);
 const paint=(u,t,black)=>put(near+walk*t,h+dir*u,black);
 for(let t=-30;t<inset-gap;t++)paint(0,t);
 for(let t=inset;t<=inset+28;t++)for(let u=0;u<=1;u++)paint(u,t);
 for(let u=0;u<=23;u++)paint(u,inset);
 const end={length:30,gap:0,reason:'NO_OUTER_EDGE'};
 return {src,view,p,i,paint,end,probe:()=>step130(src,view,p,i,side,end)};
}

test('130 isolate a contiguous witness to a recessed shoulder on either axis',()=>{
 for(const transpose of [false,true])for(const side of [0,1])for(const reverse of [true,false])
 for(const inset of [5,11,21]){
   const f=fixture({transpose,side,reverse,inset,offset:inset});
   const r=f.probe();
   assert.equal(r?.side,side);assert.equal(r.gap,2);assert.equal(r.length,30+inset);
 }
});
test('130 reject interruptions, ambiguous returns, hatching, hidden edges and axes',()=>{
 assert(!fixture({gap:15}).probe());
 for(const layer of ['axis','hidden','hatch']){
   const f=fixture();
   f.view.boundaries.push({axis:'y',coordinate_px:65,layer,interval_px:[59,82]});
   assert(!f.probe(),layer);
 }
 const a=fixture();a.paint(0,-11,false);assert(!a.probe());
 const b=fixture();for(let k=-10;k<0;k++)b.paint(k,9);assert(!b.probe());
 const c=fixture();for(let k=4;k<=14;k++)c.paint(-4,k);assert(!c.probe());
 const d=fixture();for(let t=35;t<=50;t++){d.paint(0,t);d.paint(1,t)}for(let k=4;k<=16;k++)d.paint(k,22);assert(!d.probe());
});
test('130 require paired heads and preserve the unresolved status on ambiguity',()=>{
 const {src,view,p,end}=fixture();
 const l={kind:'overall',view_id:'v',label_id:'dim',status:'review',arrow_evidence:[true,false],
   anchors:[p,[p[0],p[1]+84]],witness122:{verified:false,ends:[end,{edge:'far',side:1}]}};
 const sheet={material:{views:[view]},dimensions:{links:[l],ambiguous:[]}};
 const run=()=>contour130(src,sheet,[{id:'dim',reading_box120:[15,87,19,23]}]);
 run();assert.equal(l.status,'review');
 l.arrow_evidence[1]=true;sheet.dimensions.ambiguous=['dim'];run();assert.equal(l.status,'review');
 sheet.dimensions.ambiguous=[];run();assert.equal(l.status,'candidate');assert(l.witness122.verified);
 assert.equal(l.supports[1].edge,'far');assert.equal(l.nominal_mm,undefined);
});
