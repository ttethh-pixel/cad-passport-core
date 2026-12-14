import test from 'node:test';
import assert from 'node:assert/strict';
import {arrows135} from '../mcp/vision/arrows135.mjs';

function setup({vertical=false,external=false,h=24,heavy=3}={}){
 const width=500,height=500,data=Buffer.alloc(width*height*4,255),src={width,height,data};
 const p=(u,v)=>vertical?[v,u]:[u,v];
 const mark=(u,v,on=true)=>{
  const [x,y]=p(u,v),k=(y*width+x)*4;
  data.fill(on?0:255,k,k+3);
 };
 const center=220,half=external?h:3*h,lo=center-half,hi=center+half,v=200;
 const len=Math.round(.65*h);
 for(let x=lo;x<=hi;x++)for(let j=0;j<heavy;j++)mark(x,v+2*h+j-1);
 for(const sign of [-1,1]){
  const tip=center+sign*half,dir=external?sign:-sign;
  for(let n=-h;n<h;n++)mark(tip,v+n);
  for(let d=1;d<=half-h*.8||d<=len+h*.25;d++){
   const r=d<=len?Math.floor(d*.33):0;
   for(let j=-r;j<=r;j++)mark(tip+dir*d,v+j);
  }
 }
 const w=Math.round(.35*h);
 for(let j=-w;j<=w;j++)for(const x of [-w,-1,0,w])mark(center+x,v+j);
 const label_id='A',axis=vertical?'Z':'X',box=[...p(center-h/2,v-h/2),...p(h,h)];
 const l={label_id,axis,view_id:'v',status:'review',origin:external?'short_external':'paired_shaft',
  kind:'step',anchors:[p(lo,v),p(hi,v)],arrow_evidence:[true,true],nominal_mm:null};
 const rival={...l,anchors:[p(lo,v+2*h),p(hi,v+2*h)],labels:['A','B']};
 const t={label_id,box,candidates:[{...l,labels:['A']},rival],code:'SHARED_ARROWS'};
 const g={label_id,reason:'shared_arrows',hits:[rival,{...rival,label_id:'B'}]};
 const d={links:[l],alternatives126:[g],ambiguous:[label_id],datums123:[{label_id,conditional126:'ALTERNATE_SHAFT_REVIEW'}],
  held133:{items:[t],released:[]}};
 const sheet={dimensions:d,roles:{views:[{id:'v',axes:['X','Z']}]}};
 const labels=[{id:'A',reading_box120:box,rotation:vertical?90:0},
  {id:'B',box:[...p(lo-4,v-8),...p(9,16)]}];
 const run=()=>{arrows135(src,sheet,labels);return d.held133};
 return {sheet,d,l,labels,t,g,rival,mark,run,lo,hi,v,h,center};
}

for(const external of [true,false])for(const vertical of [false,true])for(const h of [18,24,36])
 test('paired heads '+JSON.stringify({external,vertical,h}),()=>{
  const {run,d}=setup({external,vertical,h});
  const before=structuredClone([d.links,d.datums123]);
  const {released}=run();
  assert.equal(released.length,1);
  assert.equal(released[0].code,'ARROWS_135');
  assert.equal(released[0].evidence.orientation,external?'external':'internal');
  assert.deepEqual([d.links,d.datums123],before);
  assert.deepEqual(d.ambiguous,[]);
  assert.equal(run().released.length,1);
 });

for(const [name,change] of Object.entries({
 'wrong direction':({rival})=>{rival.axis='Z'},
 'diameter':({l})=>{l.kind='diameter'},
 'neighboring view':({rival})=>{rival.view_id='v2'},
 'truncated':({g})=>{g.truncated=true},
 'duplicate pair':({l,d})=>{d.links.push({...l,label_id:'B',anchors:l.anchors.slice().reverse()})},
 'lost endpoint':({lo,v,mark})=>{for(let j=-24;j<24;j++)mark(lo,v+j,false)},
 'leader':({hi,v,mark})=>{for(let j=-7;j<=7;j++)for(let k=1;k<=18;k++)mark(hi-k,v+j,false)},
 'frame':({v,center,mark})=>{for(let x=center-20;x<=center+20;x++)mark(x,v-13)},
 'interrupted shaft':({v,lo,mark})=>{mark(lo+28,v,false)},
 'second reading':({labels,v,center})=>{labels.push({id:'C',box:[center-18,v-8,12,18]})},
 'empty text':({center,v,mark})=>{for(let x=-12;x<=12;x++)for(let y=-10;y<=10;y++)mark(center+x,v+y,false)},
 'thin competitor':({lo,hi,h,mark,v})=>{for(let u=lo;u<=hi;u++)for(const s of [-1,1])mark(u,v+2*h+s,false)},
 'missing competitor':({labels})=>{labels.pop()},
 'mixed arrows':({hi,v,mark})=>{
   for(let k=1;k<20;k++)for(let j=-7;j<=7;j++){
    mark(hi-k,v+j,false);mark(hi+k,v+j,Math.abs(j)<k/3);
   }
 }
}))test('refuse '+name,()=>{
 const f=setup();
 change(f);
 assert.equal(f.run().released.length,0);
 assert.deepEqual(f.d.ambiguous,['A']);
});

for(const [name,change] of Object.entries({
 'missing outside head':({lo,v,mark})=>{
  for(let k=1;k<20;k++)for(let n=-6;n<=6;n++)mark(lo-k,v+n,false);
 },
 'interrupted outside line':({hi,v,mark})=>mark(hi+18,v,false),
 'text shifted to adjacent pair':({t})=>{t.box[0]+=15},
 'missing one witness':({hi,v,mark})=>{for(let n=-24;n<24;n++)mark(hi,v+n,false)}
}))test('refuse external '+name,()=>{
 const f=setup({external:true});
 change(f);
 assert.equal(f.run().released.length,0);
 assert.deepEqual(f.d.ambiguous,['A']);
});

test('an orthogonal crossing does not share the pair',()=>{
 const {d,l,run}=setup({heavy:4});
 d.links.push({...l,label_id:'C',axis:'Z',anchors:[[150,160],[150,310]]});
 d.ambiguous.push('C');
 assert.equal(run().released.length,1);
 assert.deepEqual(d.ambiguous,['C']);
});
