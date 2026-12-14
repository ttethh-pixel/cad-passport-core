import test from 'node:test';
import assert from 'node:assert/strict';
import {centers132,centerDatums132} from '../mcp/vision/centers132.mjs';
import {datums123} from '../mcp/vision/datums123.mjs';

function run({i=0,sign=1,r=9,distance=72,issue=''}={}){
 const span=distance+53,u=span+33,t=span+14,w=2*u+1;
 const data=new Uint8Array(w*w*4).fill(255);
 const pt=(a,b)=>i?[b,a]:[a,b];
 function paint(a,b,k){
  const [x,y]=pt(a,b),idx=4*(y*w+x);
  data.fill(Math.min(data[idx],255-k),idx,idx+3);
 }
 function ring(c,radius,partial=false){
  const a=u+c*sign;
  for(let x=-radius;x<=radius;x++)for(let y=-radius;y<=radius;y++)
   if(Math.abs(Math.hypot(x,y)-radius)<.65&&!(partial&&x<0&&y<0))paint(a+x,t+y,255);
 }
 const end=u+sign*distance;
 ring(0,19);
 if(issue!=='single')ring(0,27);
 if(issue!=='missing')ring(distance,r,issue==='partial');
 if(issue!=='asymmetric')ring(-distance,r);
 if(issue==='competitor'){
  ring(distance+32,r);ring(-distance-32,r);
 }
 for(let k=-span;k<=span;k++)if(issue!=='break'||k!==35)paint(u+sign*k,t,240);
 for(const [a,dir] of [[u,sign],[end,-sign]]){
  if(issue==='no_arrows'||issue==='one_arrow'&&a===end)continue;
  for(const s of [-1,1]){
   for(let k=2;k<=4;k++)paint(a+dir*k,t+s,28*k);
   if(issue==='cross')paint(a+dir*4,t+s*2,255);
  }
 }
 const src={data,width:w,height:w};
 const view_id='face',box=[...pt(u-span,t-span),2*span+1,2*span+1];
 const text=[...pt(u+(sign>0?37:-54),t-8),...pt(17,8)];
 const labels=[{id:'note',box:text,reading_box120:text,rotation:i*90}];
 if(issue==='duplicate')labels.push({...labels[0],id:'other'});
 const d={links:[],ambiguous:issue==='ambiguous'?['note']:[]};
 const sheet={dimensions:d,material:{views:[{id:view_id,box}]},roles:{views:[
  {id:view_id,role:issue==='unknown'?'unknown':'front',axes:['X','Z'],section:issue==='section'}
 ]}};
 centers132(src,sheet,labels);
 centers132(src,sheet,labels);
 d.datums123=datums123(src,sheet,{},true);
 if(issue==='conflict')d.datums123[0].evidence[0].source='competing_supports';
 centerDatums132(d);
 return {d,expected:[u,end].sort((a,b)=>a-b).map(a=>pt(a,t))};
}
test('centre-to-centre reading uses both circles with inward heads, across axes, offsets and sizes',()=>{
 for(const i of [0,1])for(const sign of [-1,1])for(const r of [7,10])for(const distance of [75,117]){
  const {d,expected}=run({i,sign,r,distance});
  assert.equal(d.links.length,1);
  const [l]=d.links;
  assert.deepEqual(l.anchors,expected);
  assert.equal(l.status,'review');
  assert.equal(l.nominal_mm,null);
  assert.equal(l.axis,i?'Z':'X');
  assert.equal(d.datums123[0].from,'axis');
  assert.equal(d.datums123[0].to,'axis');
 }
});
test('a circle pair alone, weak contour or conflicting evidence never establishes the interval',()=>{
 for(const issue of ['single','missing','partial','asymmetric','competitor','break','no_arrows','one_arrow','cross',
   'duplicate','ambiguous','unknown','section']){
  assert.equal(run({issue}).d.links.length,0,issue);
 }
 const {d}=run({issue:'conflict'});
 assert.equal(d.datums123[0].from,'unknown');
 assert.equal(d.datums123[0].to,'unknown');
});
