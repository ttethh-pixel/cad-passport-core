// Detect a straight shaft from two independently tapered heads. A thin
// stem may continue beyond the tip when the head is outside the interval.
function pair(src,label,strict,protect){
 const f=label.reading_box120;
 if(!f||label.review120||!label.box)return;
 const i=label.rotation%180?1:0,j=1-i;
 const h=f[j+2],w=f[i+2],m=f[i]+(w-1)/2;
 if(h<12||h>42||w<.4*h||w>5*h)return;
 const {data:d,width,height}=src;
 function ink(u,t){
  const x=i?t:u,y=i?u:t;
  if(x<0||y<0||x>=width||y>=height)return false;
  const k=4*(x+width*y);
  return (765-d[k]-d[k+1]-d[k+2])*d[k+3]>175*255;
 }
 const opt=[];
 const center=f[j]+(h-1)/2;
 const L=Math.round(Math.max(10,Math.min(22,h*.67)));
 for(let v=Math.round(center)-3;v<=center+3;v++){
   const side=dir=>{
     const cand=[];
     const bar=(u,r)=>ink(u,v-r)&&ink(u,v+r);
     const start=Math.round(m+dir*Math.max(4,.22*w));
     for(let u=start;Math.abs(u-m)<Math.min(9*h,300);u+=dir){
       if(!ink(u,v))continue;
       const witness=[u-1,u,u+1].some(x=>{
         let n=0;for(let r=-8;r<=8;r++)if(ink(x,v+r))n++;return n>=14;
       });
       if(!protect&&!witness&&ink(u+dir,v))continue;
       for(const sign of [1,-1]){
         if(sign<0&&!witness&&!strict)continue;
         const step=dir*sign;
         if(protect&&!witness&&(ink(u+step,v)||sign>0))continue;
         if(!ink(u-step,v)||!ink(u-step*2,v))continue;
         let best=0;
         for(let len=Math.max(8,Math.floor(L*.6));len<=Math.min(25,Math.ceil(L*1.8));len++){
           const tip=u-step*2,base=u-step*len;
           if(bar(tip,3)||!bar(base,3)||bar(base-step*3,3))continue;
           let main=0,wide=0,narrow=0;
           for(let r=2;r<=len;r++){
             const x=u-step*r;
             if(ink(x,v))main++;
             if(r>=len*.55&&bar(x,2))wide++;
             if(r<=len*.4&&!bar(x,3))narrow++;
           }
           if(main>=len-2&&wide>=.34*len&&narrow>=.22*len)best=len;
         }
         if(strict&&best){
           // Reject the thin tail mistaken for the tip of the opposite head.
           const broad=bar(u-step*Math.round(best*.85),3);
           if(!broad||bar(u-step*Math.round(best*.37),3))continue;
           if(!witness&&!(ink(u-step*(best+3),v)&&ink(u-step*(best+6),v)))continue;
         }
         if(protect&&best&&!bar(u-step*best,4))continue;
         if(best)cand.push({u,len:best,sign,witness});
       }
     }
     return cand;
   };
   const left=side(-1);
   if(!left.length)continue;
   const right=side(1);
   for(const a of left)for(const b of right){
     if(a.sign!==b.sign||Math.abs(a.len-b.len)>3||(!a.witness&&!b.witness&&(!strict||a.sign>0)))continue;
     const mid=(a.u+b.u)/2,span=b.u-a.u;
     if(span<(strict?8:12)||span<.7*w&&(!strict||a.sign>0)||a.sign>0&&span<1.5*(a.len+b.len))continue;
     if(Math.abs(mid-m)>Math.max(.5*h,w*.43))continue;
     opt.push({i,v,mid,span,a,b,cost:Math.abs(v-center)+Math.abs(a.len-b.len)+Math.abs(mid-m)*.1});
   }
 }
 if(!opt.length)return;
 const best=opt.sort((p,q)=>p.cost-q.cost)[0];
 if(opt.some(p=>Math.abs(best.a.u-p.a.u)>4||Math.abs(best.b.u-p.b.u)>4))return;
 return best;
}
export function tips126(src,labels,sheet,strict=true,protect=true){
 const d=sheet.dimensions;
 const denied=new Set([...d.links,...d.frame_review??[],...d.chain_review124??[],...d.alternate_review??[]].map(l=>l.label_id));
 const views=sheet.material.views.map(v=>({...v,axes:sheet.roles.views.find(r=>r.id===v.id)?.axes}));
 const result=[];
 for(const label of labels.slice(0,500)){
   if(denied.has(label.id))continue;
   const hit=pair(src,label,strict,protect);
   if(!hit)continue;
   const {i,v,span,a,b}=hit,j=1-i;
   const candidates=views.filter(t=>t.axes?.[i]&&a.u>=t.box[i]-3&&b.u<=t.box[i]+t.box[i+2]+3)
    .map(t=>({t,gap:Math.max(t.box[j]-v,v-t.box[j]-t.box[j+2],0)})).sort((x,y)=>x.gap-y.gap);
   if(!candidates.length||candidates[0].gap>8*label.reading_box120[j+2]||
     candidates[1]?.gap<=candidates[0].gap+8)continue;
   const t=candidates[0].t,axis=t.axes[i];
   const overall=Math.abs(a.u-t.box[i])<=4&&Math.abs(b.u-t.box[i]-t.box[i+2])<=4;
   const anchors=[a,b].map(p=>i?[v,p.u]:[p.u,v]);
   if([...d.links,...result].some(l=>l.view_id===t.id&&l.axis===axis&&l.anchors?.every(p=>anchors.some(q=>Math.hypot(p[0]-q[0],p[1]-q[1])<4))))continue;
   result.push({label_id:label.id,view_id:t.id,axis,anchors,kind:overall?'overall':'step',
    box:label.box,span_px:span,arrow_evidence:[true,true],heads:[a,b],status:'review',origin:'taper126',
    nominal_mm:null,ref:null,segment:'taper-'+label.id});
 }
 return result;
}
