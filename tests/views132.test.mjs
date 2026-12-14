import test from 'node:test';
import assert from 'node:assert/strict';
import {views132} from '../mcp/vision/views132.mjs';
import {local131} from '../mcp/vision/local131.mjs';
import {local127} from '../mcp/vision/local127.mjs';
import {localTasks125} from '../mcp/vision/localTasks125.mjs';
import {checkLocal126} from '../mcp/vision/local126.mjs';
import {reconcile128} from '../mcp/vision/local128.mjs';
import {captionAnswers124} from '../mcp/vision/caption124.mjs';

function fixture(vertical=false,side=1,scale=1){
 const src={width:420,height:420,data:new Uint8Array(420*420*4).fill(255)};
 const point=(u,v)=>vertical?[v,u]:[u,v];
 const set=(u,v,n)=>{const [x,y]=point(u,v),k=4*(src.width*y+x);src.data.fill(n,k,k+3)};
 const id='projection',caption_id='cap',start=25,edge=side===1?230:150;
 const pos=x=>start+x*scale;
 const answers=[],labels=[];
 const local_links=[[0,90],[0,34],[34,90]].map(([a,b],n)=>{
  const row=edge+side*scale*(n?20:42),label_id='mark'+n;
  labels.push({id:label_id,rotation:vertical?90:0,box:[...point(pos(a),row-12),...point(11,9)]});
  answers.push({view_id:id,caption_id,label_id,kind:'linear',role:'front',axis:vertical?'Z':'X',
    text:String(b-a),unit:'mm',from:'face'+a,to:'face'+b});
  return {view_id:id,label_id,status:'review',anchors:[point(pos(a),row),point(pos(b),row)],span_px:(b-a)*scale};
 });
 const boundaries=[0,34,90].map((a,k)=>{
  for(let t=0;t<=(k===1?20:42)*scale;t++)set(pos(a),edge+side*t,t%2?0:170);
  return {id:'wall'+k,layer:k===1?'inner':'outer',coordinate_px:pos(a),interval_px:[150,230],axis:vertical?'x':'y'};
 });
 const dimensions={links:[],ambiguous:[],local122:{local_links}};
 dimensions.local127=local127(dimensions);
 const requests=[{caption_id,view_id:id,local_ids:labels.map(l=>l.id)}];
 const s={dimensions,caption_review123:{requests},roles:{views:[{id,role:'unknown',axes:null}]},
  material:{views:[{id,box:[...point(start,150),...point(90*scale+1,81)],boundaries}]}};
 const cap=captionAnswers124(requests,[{caption_id,view_id:id,text:'FRONT'}]);
 function run(rows=answers,change=()=>{}){
  const local_review126=checkLocal126(localTasks125(s,cap),rows);
  const local_review128=reconcile128(dimensions.local127,local_review126);
  const before=local131(src,{...s,caption_evidence124:structuredClone(cap),local_review126,local_review128},labels);
  change(before);
  const snapshot=structuredClone(before),result=views132(src,before,labels);
  assert.deepEqual(before,snapshot);
  return {result,...result.views132.chains[0]};
 }
 return {run,answers,erase:(a,lo,hi)=>{for(let t=lo;t<=hi;t++)set(pos(a),edge+t*side,255)}};
}

test('trace chains across scales, above, below and on both sides',()=>{
 for(const v of [true,false])for(const sign of [-1,1])for(const k of [1,2,3]){
  const {run,erase}=fixture(v,sign,k);
  erase(34,4,5);
  const ok=run();
  assert.equal(ok.code,'REVIEW');
  assert.equal(ok.axis,v?'Z':'X');
  assert.equal(ok.result.dimensions.links.length,3);
  assert(ok.result.dimensions.links.every(l=>l.status==='review'&&l.nominal_mm===null));
  erase(34,4,9);
  const bad=run();
  assert.equal(bad.code,'CHECK_WITNESS');
  assert.equal(bad.traces[1].max_gap_px,6);
  assert.equal(bad.result.dimensions.links.length,0);
  assert.equal(bad.result.roles.views[0].role,'unknown');
  assert.equal(bad.result.dimensions.local122.local_links.length,3);
 }
});

test('a gap between total and parts is not hidden by a complete inner row',()=>{
 const {run,erase}=fixture();
 erase(0,25,34);
 const r=run();
 assert.equal(r.code,'CHECK_WITNESS');
 assert.equal(r.traces[0].max_gap_px,10);
});

test('diagnostics separate missing values, wrong axes, captions and conflicting projections',()=>{
 const {run,answers}=fixture();
 assert.equal(run([]).code,'READ_CHAIN');
 const partial=run(answers.slice(1));
 assert.equal(partial.code,'PARTIAL_CHAIN');
 assert.deepEqual(partial.missing_ids,['mark0']);
 assert.equal(run(answers.map((r,i)=>i?{...r,axis:'Y'}:r)).code,'CHECK_AXIS');
 assert.equal(run(answers.map((r,i)=>({...r,text:['90','60','30'][i]}))).code,'CHECK_PROPORTIONS');
 const bad=run(answers,s=>{s.caption_evidence124.accepted[0].text='RIGHT'});
 assert.equal(bad.code,'CHECK_CAPTION');
 assert.equal(bad.result.dimensions.links.length,0);
 const conflict=run(answers,s=>{
  s.dimensions={...s.dimensions,alignment129:{pairs:[{mapping:'reflected',direction:'horizontal',views:['projection','other']}]}};
  s.caption_evidence124.accepted.push({view_id:'other',role:'right',axes:['Y','Z']});
 });
 assert.equal(conflict.code,'CHECK_PROJECTION_AXIS');
 assert.equal(conflict.result.dimensions.links.length,0);
});
