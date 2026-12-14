import {test} from 'node:test';
import assert from 'node:assert/strict';
import {tips130} from '../mcp/vision/tips130.mjs';
function scene(vertical,span,scale,phase,shift,reversed=false,slope=1/3){
 const width=80,src={width,height:width,data:new Uint8Array(width*width*4).fill(255)};
 const point=(u,v)=>vertical?[v,u]:[u,v];
 const first=22,last=first+span,axis=34;
 const truth=[point(first+phase,axis+shift),point(last-phase,axis+shift)];
 const pixel=(u,v,ink)=>{
   const [x,y]=point(u,v),n=4*(x+y*width);
   src.data.fill(Math.round(255*(1-ink)),n,n+3);
 };
 for(const side of [0,1]){
   const sign=side?1:-1;
   for(let z=-2;z<=16;z++)for(let t=-6;t<=6;t++){
     let count=0;
     for(let a=0;a<16;a++)for(let b=0;b<16;b++){
       const d=(z+phase+(a+.5)/16-.5)/scale;
       const h=Math.abs(t+(b+.5)/16-.5-shift);
       if(d>=0&&d<15&&h<d*scale*slope)count++;
     }
     pixel((side?last:first)+sign*z,axis+t,count/256);
   }
 }
 const anchors=[point(first,axis),point(last,axis)];
 if(reversed){anchors.reverse();truth.reverse()}
 const link={anchors,span_px:span,origin:'opposing128',status:'review',nominal_mm:null};
 const run=()=>{tips130(src,{links:[link]});return link.tips130};
 const error=points=>Math.max(...points.map(([x,y],k)=>Math.hypot(x-truth[k][0],y-truth[k][1])));
 return {run,link,error,pixel};
}

test('130 paired apex estimate alone with known seeds at multiple scales, slopes and phases',()=>{
 for(const scale of [.5,.75,1]){
 let total=0,found=0,worse=0,worst=0,strict=0,gain=0,old=0;
 for(const slope of [.225,.3,.375])for(const vertical of [false,true])for(const span of [8,10,14,18])for(const phase of [.25,.5,.75])for(const shift of [-.25,0,.25])for(const rev of [true,false]){
  const {link,run,error}=scene(vertical,span,scale,phase,shift,rev,slope);
  total++;
  const r=run();
  if(!r)continue;
  const before=error(link.anchors),after=error(r.anchors_px);
  old+=before<=(span-2*phase)*.1;
  found++;worst=Math.max(worst,after);worse+=after>before;strict+=after<=(span-2*phase)*.1;gain+=before-after;
 }
 assert.equal(total,432);
 assert.equal(found,total);assert.equal(worse,0);
 assert.equal(strict,total);assert.equal(old,396);assert(gain>0&&worst<.04);
}
});
test('130 never promote or silently replace the drawing evidence',()=>{
 const {run,link}=scene(false,10,.5,.5,0);
 const before=structuredClone(link),r=run();
 assert.equal(r.review_only,true);
 const {tips130:ignored,...after}=link;
 assert.deepEqual(after,before);
 for(const changes of [{origin:'other'},{status:'candidate'},{nominal_mm:12},{apex129:{}},{anchors:[[10,0],[20,0]]}]){
   const trial=scene(true,10,.75,.5,0);
   Object.assign(trial.link,changes);assert.equal(trial.run(),undefined);
 }
});
test('130 reject interfering text, shaft crossings, truncated or asymmetric heads',()=>{
 for(const vertical of [true,false])for(const issue of ['glyph','cross','cut','skew','tiny']){
   const {run,pixel}=scene(vertical,issue==='tiny'?6:14,.5,.5,0);
   if(issue==='glyph')pixel(23,34,1);
   if(issue==='cross')for(let v=30;v<39;v++)pixel(22,v,1);
   if(issue==='cut')for(let v=30;v<39;v++)pixel(20,v,0);
   if(issue==='skew')pixel(21,36,1);
   assert.equal(run(),undefined,issue);
 }
});
