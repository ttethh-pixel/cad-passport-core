// Experimental external captions. Opposite labels alone never establish
// an equal pitch. Inspect both circular marks and an actual middle stroke.
export function external125(src,labels,sheet){
 const out=[],d=sheet.dimensions;
 const taken=new Set([...d.links,...d.frame_review??[],...d.alternate_review??[],...d.chain_review124??[]].map(l=>l.label_id));
 const views=sheet.material.views.filter(v=>sheet.roles.views.find(r=>r.id===v.id)?.axes?.length===2);
 const sample=(x,y)=>{
   x=Math.round(x);y=Math.round(y);
   if(x<0||y<0||x>=src.width||y>=src.height)return 0;
   const n=4*(x+src.width*y),b=src.data;
   if(Math.max(b[n],b[n+1],b[n+2])-Math.min(b[n],b[n+1],b[n+2])>32)return 0;
   return (765-b[n]-b[n+1]-b[n+2])*b[n+3]/195075;
 };
 for(const view of views)for(let i=0;i<2;i++){
   if(out.length>=8)return out;
   const j=1-i,[a,b,w,h]=[view.box[i],view.box[j],view.box[i+2],view.box[j+2]];
   if(w<32||w>500||h<32)continue;
   const ink=(u,t)=>i?sample(t,u):sample(u,t);
   const list=labels.filter(l=>!taken.has(l.id)&&Number(l.rotation%180!==0)===i&&l.reading_box120)
    .map(l=>{const box=l.reading_box120;return {id:l.id,u:box[i]+box[i+2]/2,t:box[j]+box[j+2]-1,
     size:box[j+2],len:box[i+2]}})
    .filter(q=>q.size>=5&&q.size<=20&&q.len>=q.size&&q.t>b&&q.t<b+h&&q.u>a-w&&q.u<a+2*w);
   const left=list.filter(q=>q.u<a),right=list.filter(q=>q.u>a+w);
   if(!left.length||!right.length||left.length*right.length>64)continue;
   const ring=(x,y)=>{
     for(let r=4;r<=Math.min(16,w/6);r++){
       let hits=0,empty=0;
       for(let n=0;n<20;n++){
         const t=(n+.5)*Math.PI/10;
         const at=l=>ink(x+Math.cos(t)*l,y+Math.sin(t)*l);
         if(Math.max(at(r-.6),at(r),at(r+.6))>.28)hits++;
         if(at(r+2.5)<.2)empty++;
       }
       if(hits>=18&&empty>=10)return r;
     }
   };
   for(const l of left)for(const r of right){
     if(Math.abs(l.t-r.t)>2||Math.abs(l.size-r.size)>2)continue;
     const mid=Math.round(a+w/2),y=Math.round((l.t+r.t)/2);
     if(out.some(q=>q.view_id===view.id&&q.direction===i&&Math.abs(q.shaft-y)<4))continue;
     let votes=0;
     for(let t=-8;t<=8;t++)if(Math.max(ink(mid-1,y+t),ink(mid,y+t),ink(mid+1,y+t))>.27)votes++;
     if(votes<13)continue;
     let best;
     for(let t=y-2;t<=y+2;t++){
       let n=0;
       for(let x=Math.round(l.u);x<=r.u;x++)if(ink(x,t)>.23)n++;
       if(!best||n>best.n)best={n,t};
     }
     if(best.n<.8*(r.u-l.u))continue;
     const marks=[];
     for(let x=a+5;x<a+w-5;x++){
       if(Math.abs(x-mid)<6)continue;
       const radius=ring(x,best.t);
       if(radius)marks.push({x,radius});
     }
     const pairs=marks.flatMap(m=>marks.filter(n=>m.x<mid&&n.x>mid&&Math.abs(m.x+n.x-2*mid)<4&&Math.abs(m.radius-n.radius)<2).map(n=>[m,n]));
     if(!pairs.length||pairs.some(([p,q])=>Math.abs(p.x-pairs[0][0].x)>3||Math.abs(q.x-pairs[0][1].x)>3))continue;
     const [m,n]=pairs.sort(([p,q],[r,s])=>Math.abs(p.x+q.x-2*mid)-Math.abs(r.x+s.x-2*mid))[0];
     const point=u=>i?[best.t,u]:[u,best.t];
     out.push({view_id:view.id,direction:i,shaft:best.t,status:'review',label_ids:[l.id,r.id],
      points_px:[point(m.x),point(mid),point(n.x)],radii_px:[m.radius,n.radius],
      question:'Проверь, что стрелки указывают на центры окружностей и среднюю ось. Разбери обе надписи по отдельности.'});
   }
 }
 return out;
}
