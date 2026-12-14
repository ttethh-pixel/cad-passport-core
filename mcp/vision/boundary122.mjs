import {offsetEnds121} from './upright120.mjs';
// Projection boxes can include stroke overshoot. A nearly full dimension
// needs distinct aligned material edges before it can be called overall.
export function boundary122(sheet,src,labels){
 const d=sheet.dimensions;
 const interior=[];
 d.links=d.links.filter(l=>{
   if(l.ref||l.nominal_mm!=null||!['overall','step'].includes(l.kind)||!l.anchors)return true;
   const v=sheet.material.views.find(v=>v.id===l.view_id);
   if(!v)return true;
   const [p,q]=l.anchors,i=Math.abs(p[0]-q[0])>Math.abs(p[1]-q[1])?0:1,j=1-i;
   const lo=v.box[j],hi=lo+v.box[j+2]-1;
   const label=labels?.find(a=>a.id===l.label_id);
   const offset=label?.reading_box120&&offsetEnds121(src,label.reading_box120,!!i);
   if(offset&&offset.ends.every((a,k)=>Math.hypot(a[0]-l.anchors[k][0],a[1]-l.anchors[k][1])<=4)){
     l.arrow_evidence=[true,true];
     l.offset_pair122=true;
   }
   if(p[j]>=lo&&p[j]<=hi&&q[j]>=lo&&q[j]<=hi&&
      (l.kind==='overall'||(!l.origin&&!l.offset_pair122))){
     interior.push({...l,status:'review',reason:'SHAFT_INSIDE_PROJECTION'});
     return false;
   }
   if(l.kind!=='step'||l.origin!=='paired_shaft'||p[j]>=lo&&p[j]<=hi)return true;
   const margin=Math.min(8,v.box[i+2]*.02);
   const edges=[p,q].map((a,k)=>{
     if(Math.abs(a[i]-v.box[i]-k*(v.box[i+2]-1))>margin)return;
     return v.boundaries?.find(e=>e.axis===['x','y'][j]&&e.layer==='outer'&&
       Math.abs(e.coordinate_px-a[i])<=2&&e.interval_px[1]-e.interval_px[0]>=Math.max(12,v.box[j+2]*.12));
   });
   if(edges.every(Boolean)&&edges[0].id!==edges[1].id){
     l.kind='overall';l.status='review';l.outer_evidence=edges.map(e=>e.id);
   }
   return true;
 });
 d.interior122=interior;
}
