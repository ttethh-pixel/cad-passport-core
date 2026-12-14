// Search in a coordinate system whose first axis follows the text.
export function paired121(src,label,views,faint=false){
 const box=label.reading_box120;
 if(!box||label.review120==='frame_context')return;
 const i=label.rotation%180?1:0,j=1-i;
 const a=box[i],b=box[j],w=box[i+2],h=box[j+2];
 if(h<9||h>55||w>6*h||w<.32*h)return;
 const point=(u,v)=>i?[v,u]:[u,v];
 const W=i?src.height:src.width,H=i?src.width:src.height;
 function ink(u,v){
   if(u<0||v<0||u>=W||v>=H)return false;
   const k=(i?u*src.width+v:v*src.width+u)*4,d=src.data;
   return (765-d[k]-d[k+1]-d[k+2])*d[k+3]>(faint?135:225)*255;
 }
 function ray(v,d){
   const start=d<0?a:a+w-1;
   let run=0;
   for(let k=1;k<Math.min(W,90*h);k++){
     const u=start+k*d;
     if(!run&&k>1.6*h)return;
     if(ink(u,v)){run++;continue}
     if(run>=.65*h){
       const tip=u-d;
       // A filled head broadens inward and meets a transverse witness.
       let witness=false,wide=0;
       for(let m=-2;m<=2;m++){
         let n=0;
         for(let q=-5;q<=5;q++)if(ink(tip+m,v+q))n++;
         if(n>=9)witness=true;
       }
       if(!witness)return;
       for(let m=3;m<Math.min(h,run);m++){
         if(ink(tip-m*d,v-2)&&ink(tip-m*d,v+2))wide++;
       }
       if(wide<Math.max(2,h*.16))return;
       return {tip,run};
     }
     run=0;
   }
 }
 let best;
 for(let v=Math.round(b+h*.35);v<=b+h*.65;v++){
   const l=ray(v,-1);
   if(!l)continue;
   const r=ray(v,1);
   if(!r||Math.abs(l.tip+r.tip+1-2*a-w)>.48*h)continue;
   const span=r.tip-l.tip;
   if(!best||span>best.span)best={v,l:l.tip,r:r.tip,span};
 }
 if(!best)return;
 const {v,l,r,span}=best;
 const choices=[];
 for(const view of views){
   if(!view.axes?.[i]||!view.box)continue;
   const x=view.box[i],y=view.box[j],u=x+view.box[i+2],z=y+view.box[j+2];
   const tol=Math.max(4,Math.min(8,.3*h));
   if(l<x-tol||r>u+tol)continue;
   const gap=Math.max(0,y-v,v-z);
   if(gap>15*h)continue;
   const overall=Math.abs(l-x)<=tol&&Math.abs(r-u)<=tol;
   choices.push({gap,view_id:view.id,axis:view.axes[i],kind:overall?'overall':'step'});
 }
 choices.sort((a,b)=>a.gap-b.gap);
 if(!choices.length||choices[1]?.gap<=choices[0].gap+h*.5)return;
 const {view_id,axis,kind}=choices[0];
 return {view_id,axis,kind,box:label.box,label_id:label.id,span_px:span,
   segment:'paired-'+label.id,anchors:[point(l,v),point(r,v)],arrow_evidence:[true,true],
   status:'review',score:1,nominal_mm:null,ref:null,origin:'paired_shaft'};
}

export function revise121(src,labels,sheet,mode){
 if(!['paired','reject','combined','faint','recover','focused','thinOnly'].includes(mode))return;
 const dims=sheet.dimensions;
 const views=sheet.material.views.map(v=>({...v,axes:sheet.roles.views.find(r=>r.id===v.id)?.axes}));
 const blocked=new Set((dims.frame_review??[]).map(l=>l.label_id));
 const alternates=new Map((dims.alternate_review??[]).map(l=>[l.label_id,l]));
 const fresh=new Map(),held=[];
 if(mode!=='reject')for(const label of labels){
   if(blocked.has(label.id))continue;
   const l=paired121(src,label,views,mode!=='paired');
   const previous=alternates.get(label.id);
   if(previous&&(!['recover','combined','focused'].includes(mode)||l?.kind!=='step'||l.span_px>.8*previous.span_px))continue;
   if(l)fresh.set(l.label_id,l);
 }
 const original=new Map(labels.map(l=>[l.id,l]));
 const links=[];
 for(const l of dims.links){
   const label=original.get(l.label_id);
   if(l.ref||l.nominal_mm!=null||!['overall','step'].includes(l.kind)){
     fresh.delete(l.label_id);links.push(l);continue;
   }
   if(fresh.has(l.label_id)){held.push(l);continue}
   if(mode==='focused'&&!label?.reading_box120){
     held.push(l);continue;
   }
   if(mode!=='paired'&&mode!=='thinOnly'&&label?.reading_box120&&l.anchors?.length===2){
     const [a,b]=l.anchors,i=a[0]===b[0]?1:0,j=1-i;
     const box=label.reading_box120,h=box[j+2],mid=box[i]+box[i+2]/2;
     const offset=Math.abs(box[j]+h/2-a[j]);
     if(offset>1.4*h||Math.abs(mid-(a[i]+b[i])/2)>Math.max(h*.85,l.span_px*.16)||
       i!==Number(!!(label.rotation%180))){
       held.push(l);continue;
     }
   }
   links.push(l);
 }
 for(const l of fresh.values())links.push(l);
 sheet.dimensions={...dims,links,review121:held};
}
