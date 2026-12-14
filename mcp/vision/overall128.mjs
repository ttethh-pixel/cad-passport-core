import {witness122} from './witness122.mjs';
import {hasDetail125} from './supports125.mjs';

// For antialiased heads thinner than two dark pixels, integrate optical
// density across the shaft. Require growth then a narrower, stable stem.
export function fineHeads128(src,anchors){
 const [p,q]=anchors;
 const i=Math.abs(p[0]-q[0])>Math.abs(p[1]-q[1])?0:1,j=1-i;
 if(!p.concat(q).every(Number.isSafeInteger)||Math.abs(p[i]-q[i])<36||Math.abs(p[j]-q[j])>1)return;
 const profiles=[];
 for(const t of anchors){
   const dir=t[i]===Math.min(p[i],q[i])?1:-1;
   const m=[];
   for(let n=0;n<=14;n++){
     let mass=0;
     for(let k=-2;k<=2;k++){
       const h=t[i]+dir*n,v=t[j]+k,x=i?v:h,y=i?h:v;
       if(x<0||x>=src.width||y<0||y>=src.height)return;
       const a=(y*src.width+x)*4,d=src.data;
       mass+=(765-d[a]-d[a+1]-d[a+2])*d[a+3]/195075;
     }
     m.push(mass);
   }
   const stem=m.slice(9),base=Math.max(...stem);
   const peak=m.indexOf(Math.max(...m.slice(3,9)),3);
   if(Math.max(m[0],m[1])<3||base<.55||base>2||base-Math.min(...stem)>.28||
      peak<5||m[peak]<base+.28||m[peak]>2.7||m[2]>base-.18||m[2]<.2||
      m.slice(3,peak+1).some((x,n)=>x-m[n+2]<.10&&!(n+3===peak&&peak>=6&&x>=m[n+2])))return;
   profiles.push({peak,stem:base,height:m[peak],tip:m[2]});
 }
 const [a,b]=profiles;
 if(Math.abs(a.peak-b.peak)>1||Math.abs(a.stem-b.stem)>.22||Math.abs(a.height-b.height)>.32)return;
 return profiles;
}

export function crossing128(src,anchors,caption){
 const [p,q]=anchors;
 const i=Math.abs(p[0]-q[0])>Math.abs(p[1]-q[1])?0:1,j=1-i;
 const lo=Math.min(p[i],q[i]),hi=Math.max(p[i],q[i]);
 if(hi-lo>8192)return true;
 for(let u=lo+4;u<=hi-4;u++){
   // A digit can span the entire short probe. Inside the caption
   // insist that the transverse stroke continues beyond both sides.
   const text=caption&&u>=caption[i]&&u<caption[i]+caption[2+i];
   const radius=text?Math.max(7,Math.ceil(caption[2+j]/2)+4):7;
   if(radius>64)return true;
   let strong=0;
   for(let k=-radius;k<=radius;k++){
     const t=p[j]+k,x=i?t:u,y=i?u:t;
     if(x<0||x>=src.width||y<0||y>=src.height)continue;
     const a=(y*src.width+x)*4,d=src.data;
     if((765-d[a]-d[a+1]-d[a+2])*d[a+3]>135*255)strong++;
   }
   if(strong>=2*radius)return true;
 }
 return false;
}

export function overall128(src,labels,sheet,mode){
 const d=sheet.dimensions;
 for(const l of d.links){
   if(l.kind!=='overall'||l.witness122?.verified||d.ambiguous?.includes(l.label_id))continue;
   const late=l.origin==='taper126'&&!l.witness122&&l.heads?.every(h=>h.witness);
   if(late?mode==='fine':mode==='late'||l.witness122?.reason!=='UNPAIRED_ARROWS')continue;
   const v=sheet.material.views.find(v=>v.id===l.view_id);
   if(!v||!hasDetail125(src,v.box))continue;
   const profiles=late?null:fineHeads128(src,l.anchors);
   if(!late&&!profiles)continue;
   if(crossing128(src,l.anchors,labels.find(x=>x.id===l.label_id)?.reading_box120)){l.check128={reason:'CROSSING_SHAFT'};continue}
   const trial={...l,arrow_evidence:[true,true]};
   const links=d.links.map(x=>x===l?trial:{...x});
   witness122(src,labels,{...sheet,dimensions:{...d,links}},true,true);
   l.check128={method:late?'late_pair':'density',profiles,trace:trial.witness122};
   if(trial.witness122?.verified)Object.assign(l,trial);
 }
}
