import test from 'node:test';
import assert from 'node:assert/strict';
import {local131} from '../mcp/vision/local131.mjs';
import {local127} from '../mcp/vision/local127.mjs';
import {localTasks125} from '../mcp/vision/localTasks125.mjs';
import {checkLocal126} from '../mcp/vision/local126.mjs';
import {reconcile128} from '../mcp/vision/local128.mjs';
import {captionAnswers124} from '../mcp/vision/caption124.mjs';

const src={width:1024,height:1024};
function sample(vertical=false,reflect=false,scale=1){
 const id='projection',caption_id='caption',point=(x,y)=>vertical?[y,x]:[x,y];
 const joint=reflect?70:30;
 const at=x=>44+x*scale;
 const labels=[],answers=[];
 const local_links=[[0,100],[0,joint],[joint,100]].map(([a,b],n)=>{
   const row=n?158:185,label_id='number'+n;
   labels.push({id:label_id,box:[...point(at(a),row-13),...point(13,10)],rotation:vertical?90:0});
   answers.push({view_id:id,label_id,caption_id,role:'front',axis:vertical?'Z':'X',unit:'mm',
     kind:'linear',text:String(b-a),from:'surface-'+a,to:'surface-'+b});
   return {label_id,view_id:id,status:'review',anchors:[point(at(a),row),point(at(b),row)],span_px:scale*(b-a)};
 });
 const boundaries=[0,joint,100].map((x,n)=>({id:'wall'+n,layer:n===1?'inner':'outer',axis:vertical?'x':'y',
   coordinate_px:at(x),interval_px:[40,134]}));
 const dimensions={local122:{local_links},links:[],ambiguous:[]};
 dimensions.local127=local127(dimensions);
 const sheet={dimensions,material:{views:[{id,box:[...point(at(0),40),...point(100*scale+1,95)],boundaries}]},
    roles:{views:[{id,role:'unknown',axes:null}]}};
 const requests=[{view_id:id,caption_id,local_ids:labels.map(l=>l.id)}];
 const caption_evidence124=captionAnswers124(requests,[{view_id:id,caption_id,text:'FRONT'}]);
 function run(readings=answers){
   const local_review126=checkLocal126(localTasks125(sheet,caption_evidence124),readings);
   const local_review128=reconcile128(dimensions.local127,local_review126);
   return local131(src,{...sheet,caption_evidence124,local_review126,local_review128},labels);
 }
 return {run,sheet,labels,answers};
}

test('closed rows require literal readings and do not mutate cached interpretation',()=>{
 for(const vertical of [false,true])for(const reflect of [false,true])for(const scale of [1,2,4]){
   const {run,sheet,labels}=sample(vertical,reflect,scale);
   const before=structuredClone(sheet),result=run();
   assert.equal(result.local131.chains[0].code,'REVIEW');
   assert.equal(result.local131.chains[0].walls.length,3);
   assert.deepEqual(result.dimensions.links.map(l=>l.kind),['overall','step','step']);
   assert(result.dimensions.links.every(l=>l.nominal_mm===null&&l.status==='review'&&l.axis===(vertical?'Z':'X')));
   assert.deepEqual(sheet,before);
   const raw=local131(src,{...sheet},labels);
   assert.equal(raw.local131.chains[0].code,'READ_CAPTION');
   assert.equal(raw.dimensions.links.length,0);
   assert.equal(raw.roles.views[0].role,'unknown');
 }
});

test('reject conflicting surfaces, unit, orientation, projections, duplicate and cancelling errors',()=>{
 const {run,answers,sheet}=sample();
 for(const patch of [{axis:'Z'},{from:'wrong'},{unit:'inch'},{text:'31'},{kind:'diameter',text:'Ø30'}])
   assert.equal(run(answers.map((r,k)=>k===1?{...r,...patch}:r)).dimensions.links.length,0);
 assert.equal(run([...answers,answers[0]]).dimensions.links.length,0);
 const cancellation=run(answers.map((r,k)=>({...r,text:['100','60','40'][k]})));
 assert.equal(cancellation.local131.chains[0].code,'CHECK_PROPORTIONS');
 sheet.local_review129={pairs:[{labels:['number1','elsewhere'],result:'VALUE_CONFLICT'}]};
 assert.equal(run().local131.chains[0].code,'CHECK_PROJECTION');
});

test('missing boundary, duplicate label, ambiguous or weak match, section and wrong rotation stay local',()=>{
 for(const mutate of [
   ({sheet:s})=>s.material.views[0].boundaries.splice(1,1),
   ({labels})=>labels.push(labels[0]),
   ({sheet:s})=>s.dimensions.ambiguous.push('number2'),
   ({sheet:s})=>s.dimensions.local122.local_links[1].raster131={review_only:true},
   ({sheet:s})=>s.roles.views[0].section=true,
   ({labels})=>labels[0].rotation=90
 ]){
   const f=sample();mutate(f);
   assert.equal(f.run().dimensions.links.length,0);
 }
});
