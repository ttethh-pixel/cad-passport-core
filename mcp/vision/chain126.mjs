import {external125} from './external125.mjs';

// A candidate row must have an independently detected centre segment
// crossing the shaft, not merely an evenly spaced pair of circles.
export function rowLinks126(rows,labels,sheet,g){
 const d=sheet.dimensions,added=[];
 const blocked=new Set([...d.links,...d.frame_review??[],...d.alternate_review??[],...d.chain_review124??[]].map(l=>l.label_id));
 for(const row of rows){
   const {direction:i,points_px:pts,view_id,label_ids}=row,j=1-i;
   const v=sheet.material.views.find(v=>v.id===view_id);
   const axis=sheet.roles.views.find(v=>v.id===view_id)?.axes?.[i];
   if(!v||!axis||new Set(label_ids).size!==2||label_ids.some(id=>blocked.has(id)))continue;
   const mid=pts[1][i],at=pts[1][j];
   const centers=g.segments.filter(s=>s.layer==='axis'&&s.axis===(i?'x':'y')&&
     Math.max(Math.abs(s.a[i]-mid),Math.abs(s.b[i]-mid))<=2&&
     Math.min(s.a[j],s.b[j])<=at+2&&Math.max(s.a[j],s.b[j])>=at-2&&
     Math.abs(s.a[j]-s.b[j])>=8);
   if(!centers.length)continue;
   const pair=label_ids.map(id=>labels.find(l=>l.id===id));
   if(!pair.every((l,k)=>{
     const b=l?.reading_box120;
     return b&&Number(l.rotation%180!==0)===i&&Math.abs(b[j]+b[j+2]-1-at)<=3&&
       (k?b[i]>=v.box[i]+v.box[i+2]:b[i]+b[i+2]<=v.box[i]);
   }))continue;
   const candidates=pair.map((l,k)=>({view_id,axis,kind:'step',label_id:l.id,box:l.box,
     origin:'external_row126',status:'review',anchors:pts.slice(k,k+2),
     span_px:pts[k+1][i]-pts[k][i],segment:'row-'+l.id,center_segment:centers[0].id,
     ring_px:pts[2*k],radius_px:row.radii_px[k],nominal_mm:null,ref:null}));
   if(candidates.some(c=>c.span_px<2*c.radius_px||[...d.links,...added].some(l=>l.view_id===view_id&&l.axis===axis&&
     l.anchors?.every(p=>c.anchors.some(t=>Math.hypot(p[0]-t[0],p[1]-t[1])<=4)))))continue;
   added.push(...candidates);label_ids.forEach(id=>blocked.add(id));
 }
 return added;
}
export function addRows126(src,labels,sheet,g){
 const rows=external125(src,labels,sheet);
 if(rows.length){
   sheet.dimensions.external125=rows;
   sheet.dimensions.links.push(...rowLinks126(rows,labels,sheet,g));
 }
}
