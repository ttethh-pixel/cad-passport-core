import test from 'node:test';
import assert from 'node:assert/strict';
import {radial131,radialDatums131,radialCrops131} from '../mcp/vision/radial131.mjs';

function fixture(i,sign,R,r,issue=''){
 const j=1-i,u=R+85,t=R+59,w=2*R+170;
 const data=new Uint8Array(4*w*w).fill(255);
 const pt=(a,b)=>i?[b,a]:[a,b];
 const rowCenter=u+sign*15,axial=u-sign*31;
 for(let a=0;a<w;a++)for(let b=0;b<w;b++){
  const [x,y]=pt(a,b);
  const circle=(x,y,r)=>Math.abs(Math.hypot(a-x,b-y)-r)<.7;
  if(issue!=='frame'&&circle(u,t,R)||
   issue!=='absent'&&circle(axial,t,r)||
   issue==='competing'&&circle(u-sign*49,t,r)||
   issue!=='mark'&&a===u&&Math.abs(b-t)>=3&&Math.abs(b-t)<=6||
   b===t&&Math.abs(a-u)<R+34&&(issue!=='gap'||Math.abs(a-u-8)>3)||
   [-24,24].some(h=>circle(rowCenter,t+h,r))){
    const k=4*(y*w+x);data.fill(0,k,k+3);
  }
 }
 const label_ids=['a','b'];
 const view_id='end',axis='Z';
 const row={view_id,direction:j,points_px:[-24,0,24].map(h=>pt(rowCenter,t+h)),label_ids,
  radii_px:[r,r],shaft:rowCenter};
 const d={external125:[row],links:label_ids.map(label_id=>({view_id,label_id,origin:'external_row126',axis:'Y'})),ambiguous:[]};
 const sheet={dimensions:d,roles:{views:[{id:view_id,axes:pt(axis,'Y')}]},
  material:{views:[{id:view_id,box:[...pt(u-R,t-R),2*R+1,2*R+1]}]}};
 const labels=[u-R-30,u+R+12].map((a,k)=>{
  const box=[...pt(a,t-8),...pt(18,9)];
  return {id:'note'+k,box,reading_box120:box,rotation:i*90};
 });
 if(issue==='clipped'){
  const outer=labels[0].reading_box120;
  labels.push({...labels[0],id:'other',reading_box120:[...pt(u-R-31,t-7),...pt(17,8)]});
  assert.equal(outer[i],u-R-30);
 }
 if(issue==='duplicate')labels.push({...labels[0],id:'new',reading_box120:[...pt(u-R-41,t-8),...pt(18,9)]});
 if(issue==='missing')labels.pop();
 if(issue==='axis')sheet.roles.views[0].axes=[];
 const src={width:w,height:w,data};
 radial131(src,sheet,labels);
 radial131(src,sheet,labels);
 const links=d.links.slice(2);
 d.datums123=links.map(l=>({label_id:l.label_id,evidence:l.anchors.map(point_px=>({kind:'unknown',point_px}))}));
 radialDatums131(d);
 const crops=new Map();
 radialCrops131(d,crops);
 return {links,datums:d.datums123,crops};

}
test('radial chain follows both coordinate directions and keeps readings open',()=>{
 for(const i of [0,1])for(const s of [-1,1])for(const R of [63,89])for(const r of [4,6]){
  const {links,datums}=fixture(i,s,R,r);
  assert.equal(links.length,2);
  assert.deepEqual(links.map(l=>l.span_px),s>0?[31,15]:[15,31]);
  assert(links.every(l=>l.status==='review'&&l.nominal_mm===null&&l.axis==='Z'));
  assert(datums.every(a=>a.from==='axis'&&a.to==='axis'));
 }
});
test('no inferred dimension if any independent support or assignment fails',()=>{
 for(const issue of ['absent','frame','competing','mark','gap','duplicate','missing','axis'])
   assert.equal(fixture(0,1,70,5,issue).links.length,0,issue);
});

test('overlapping detections preserve the outside digits of both text regions',()=>{
 for(const i of [0,1]){
  const {links,crops}=fixture(i,1,70,5,'clipped');
  assert.equal(links.length,2);
  const b=crops.get(links[0].label_id);
  assert.deepEqual([b[i],b[1-i],b[i+2],b[3-i]],[54,121,19,9]);
 }
});
