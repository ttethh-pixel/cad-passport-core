import {labelCrop} from './regions.mjs';

// Ask about the actual witness and the conflicting contour on the same image.
export function conflict125(src,sheet,extra){
 const requests=[];
 const frames=extra.fragments??[];
 for(const a of sheet.dimensions.datums123??[]){
   if(frames.length>=8)break;
   const view=sheet.material.views.find(v=>v.id===a.view_id);
   if(!view)continue;
   for(const [side,e] of a.evidence.entries()){
     if(frames.length>=8||e.source!=='competing_supports'||!e.projections?.length)continue;
     const [p,q]=a.evidence.map(d=>d.point_px),i=Math.abs(p[0]-q[0])>Math.abs(p[1]-q[1])?0:1,j=1-i;
     const pad=Math.max(22,Math.min(70,Math.ceil(view.box[2+i]*.08)));
     const lo=e.point_px.map((x,k)=>Math.max(0,x-pad));
     const hi=e.point_px.map((x,k)=>Math.min([src.width,src.height][k],x+pad));
     lo[j]=Math.max(0,Math.min(lo[j],view.box[j]-10));
     hi[j]=Math.min(j?src.height:src.width,Math.max(hi[j],view.box[j]+view.box[j+2]+10));
     const box=[...lo,hi[0]-lo[0],hi[1]-lo[1]];
     if(box[2]*box[3]>150000||box[2]<1||box[3]<1)continue;
     frames.push({...labelCrop(src,{id:a.label_id,box,reading_box120:box,turn120:0}),
       purpose:'datum_conflict',view_id:a.view_id,side});
     requests.push({view_id:a.view_id,label_id:a.label_id,side,point_px:e.point_px,
       question:'Куда приходит выносная линия, к стенке или к оси? Сопоставь угол контура и центры на соседней проекции. Если это неясно, оставь опору открытой.'});
   }
 }
 if(requests.length){extra.fragments=frames;extra.support_review125={review_only:true,requests}}
}
