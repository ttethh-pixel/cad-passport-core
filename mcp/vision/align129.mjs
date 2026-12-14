// Geometric correspondence is evidence for the reader. Two aligned views
// can show different features in projection. Never copy a nominal or role.
export function align129(sheet,symmetric=false){
 const items=sheet.dimensions.local122?.local_links;
 if(!items?.length||items.length>256)return;
 const views=new Map(sheet.material.views.map(v=>[v.id,v]));
 const segments=[];
 for(const l of items){
   if(symmetric&&(!l.label_id||!l.view_id||items.some(other=>other!==l&&other.label_id===l.label_id)))continue;
   const v=views.get(l.view_id);
   if(!v||l.anchors?.length!==2||!l.anchors.every(p=>p.length===2&&p.every(Number.isFinite)))continue;
   const [p,q]=l.anchors,i=Math.abs(p[0]-q[0])>Math.abs(p[1]-q[1])?0:1,j=1-i;
   const limits=[p[i],q[i]].sort((a,b)=>a-b);
   const b=v.box;
   if(limits[1]-limits[0]<6||Math.abs(p[j]-q[j])>2||limits[0]<b[i]-3||limits[1]>b[i]+b[2+i]+2)continue;
   segments.push({id:l.label_id,view:v.id,b,i,j,limits,descending:p[i]>q[i]});
 }
 const possible=[],count=new Map();
 for(const [k,a] of segments.entries())for(const b of segments.slice(k+1)){
   const {i,j}=a;
   if(b.i!==i||a.view===b.view||a.id===b.id)continue;
   const left=a.b[i],right=left+a.b[i+2];
   if(Math.abs(left-b.b[i])>3||Math.abs(right-b.b[i]-b.b[i+2])>3||
     Math.max(a.b[j],b.b[j])<Math.min(a.b[j]+a.b[j+2],b.b[j]+b.b[j+2])+4)continue;
   const agrees=ends=>ends.every((v,n)=>Math.abs(v-a.limits[n])<=2);
   // Pixel centres run from left to right-1. For reflected coordinates
   // use both view centres so swapping the inputs cannot change the match.
   const pivot=symmetric?(left+right-1+2*b.b[i]+b.b[i+2]-1)/2:left+right-1;
   const direct=agrees(b.limits),reverse=agrees(b.limits.map(u=>pivot-u).reverse());
   if(!direct&&!reverse)continue;
   const labels=[a.id,b.id];
   possible.push({labels,views:[a.view,b.view],direction:i?'vertical':'horizontal',
     mapping:direct&&reverse?'undetermined':direct?'same':'reflected',limits_px:[a.limits,b.limits],...(symmetric&&{descending:[a.descending,b.descending]})});
   for(const id of labels)count.set(id,(count.get(id)??0)+1);
 }
 const pairs=possible.filter(p=>p.labels.every(id=>count.get(id)===1));
 if(!pairs.length)return;
 return {review_only:true,pairs,instruction:'Возможное совпадение интервалов на разных видах. Проверь подписи, направление взгляда и поверхности. Не переноси номинал и ось по одному совпадению.'};
}

export function compare129(alignment,review){
 const pairs=alignment.pairs.map(p=>{
   const matches=p.labels.map(id=>review.rows.filter(r=>r.label_id===id));
   if(matches.some(m=>m.length!==1))return {...p,result:'CHECK_READINGS'};
   const [a,b]=matches.map(m=>m[0]);
   if(p.mapping==='undetermined'||a.codes.length||b.codes.length||a.possible_axis!==b.possible_axis||
      a.kind!=='linear'||b.kind!=='linear')return {...p,result:'CHECK_DIRECTION_OR_KIND'};
   const ends=p.mapping==='same'?b.bases:[...b.bases].reverse();
   if(a.bases.some((v,k)=>ends[k]!==v))return {...p,result:'CHECK_BASES'};
   return {...p,result:Math.abs(a.reported_mm-b.reported_mm)<=1e-6?'CONSISTENT':'VALUE_CONFLICT'};
 });
 return {review_only:true,pairs};
}
