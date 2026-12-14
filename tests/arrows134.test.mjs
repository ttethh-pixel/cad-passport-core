import test from 'node:test';
import assert from 'node:assert/strict';
import {held133,context133} from '../mcp/vision/held133.mjs';
import {arrows134} from '../mcp/vision/arrows134.mjs';

function fixture(vertical=false){
 const width=300,height=300,data=Buffer.alloc(width*height*4,255),src={width,height,data};
 const p=(x,y)=>vertical?[y,x]:[x,y];
 const mark=(u,v,ink=true)=>{
  const [x,y]=p(u,v),k=4*(y*width+x);
  data.fill(ink?0:255,k,k+3);
 };
 for(let u=30;u<=230;u++){
  const d=Math.min(u-30,230-u);
  if(d<80)mark(u,80);
  for(let j=-1;j<=1;j++)mark(u,110+j);
  if(d>=3&&d<=12)for(const sign of [1,-1]){
   mark(u,80+sign);
   if(d>=6)mark(u,80+2*sign);
  }
 }
 for(let v=72;v<89;v++)for(const u of [122,123,132,133])mark(u,v);
 const box=[...p(116,70),...p(28,20)],label_id='A',axis=vertical?'Z':'X';
 const l={label_id,kind:'step',view_id:'front',axis,origin:'paired_shaft',status:'review',
  box,arrow_evidence:[true,true],anchors:[p(30,80),p(230,80)],nominal_mm:null};
 const rival={...l,anchors:[p(30,110),p(230,110)]};
 const g={label_id,reason:'shared_arrows',hits:[rival,{...rival,label_id:'B'}]};
 const d={links:[l],ambiguous:[label_id],alternatives126:[g]};
 const sheet={dimensions:d,roles:{views:[{id:'front',axes:['X','Z']}]}};
 const labels=[{id:'A',reading_box120:box,rotation:vertical?90:0},{id:'B',box:[...p(30,70),...p(18,20)]}];
 const run=()=>{held133(src,sheet,labels);arrows134(src,sheet,labels);return d.held133};
 return {src,sheet,d,l,labels,g,run,mark};
}

for(const vertical of [false,true])test('release only the unique paired shaft, vertical='+vertical,()=>{
 const {run,d,l}=fixture(vertical),original=structuredClone(l);
 assert.equal(run().released[0].code,'PAIRED_VS_CONTOUR');
 assert.equal(run().released.length,1);
 assert.deepEqual(d.ambiguous,[]);
 assert.deepEqual(l,original);
});

for(const [name,change] of Object.entries({
 diameter:({g})=>{g.hits[1].kind='diameter'},
 leader:({mark})=>{for(let n=1;n<=12;n++)for(let j=-2;j<=2;j++)mark(230-n,80+j,false)},
 neighbor:({labels})=>{labels.push({id:'C',box:[67,72,16,19]})},
 frame:({mark})=>{for(const v of [66,94])for(let u=110;u<=150;u++)mark(u,v)},
 gap:({mark})=>{mark(65,80,false)},
 thin:({mark})=>{for(let u=30;u<=230;u++)for(const v of [109,111])mark(u,v,false)},
 competing:({d,l})=>{d.links.push({...l,label_id:'C',anchors:[...l.anchors].reverse()})},
 truncated:({g})=>{g.truncated=true},
 missing:({labels})=>{labels.pop()},
 direction:({g})=>{g.hits[1].view_id='side';g.hits[1].axis='Y'}
}))test('hold '+name,()=>{
 const f=fixture();change(f);
 const h=f.run();
 assert.equal(h.released.length,0);
 assert.deepEqual(f.d.ambiguous,['A']);
 const ctx=context133(f.src,f.sheet,'A');
 assert.match(ctx.question,/front\/X/);
 if(name==='direction')assert.match(ctx.question,/side\/Y/);
});

test('an independent orthogonal span keeps its own label',()=>{
 const {run,d,l}=fixture();
 d.links.push({...l,label_id:'C',axis:'Z',anchors:[[75,30],[75,180]]});
 d.ambiguous.push('C');
 assert.deepEqual(run().released.map(t=>t.label_id),['A']);
 assert.deepEqual(d.ambiguous,['C']);
});
