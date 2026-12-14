import {path125} from './supports125.mjs';

// A regular hidden stroke must continue in the view, not along the annotation.
export function regularDashStroke127(bits){
 const runs=[];
 for(const bit of bits){
   if(bit===runs.at(-1)?.bit)runs.at(-1).size++;
   else runs.push({bit,size:1});
 }
 const full=runs.slice(1,-1);
 const marks=full.filter(r=>r.bit).map(r=>r.size);
 const gaps=full.filter(r=>!r.bit).map(r=>r.size);
 return marks.length>=3&&gaps.length>=3&&Math.min(...marks)>=5&&
   Math.max(...marks)<=1.5*Math.min(...marks)&&Math.min(...gaps)>=2&&
   Math.max(...gaps)<=Math.min(7,Math.min(...marks),2*Math.min(...gaps));
}

export function hidden127(src,v,p,i,mode,opposite){
 const j=1-i,b=v.box,u=p[i],a=b[j],z=a+b[j+2]-1;
 if(!p.every(Number.isSafeInteger)||!b.every(Number.isSafeInteger)||
   Math.min(u-b[i],b[i]+b[i+2]-1-u)<6||Math.abs(u-(b[i]+(b[i+2]-1)/2))<4||
   z-a<30||z-a>4096)return;
 const path=path125(src,b,p,i,12)??(opposite&&{dir:p[j]<a?1:-1,near:p[j]<a?a:z,opposite});
 if(!path)return;
 const walls=(v.boundaries??[]).filter(e=>e.axis===(i?'x':'y')&&Math.abs(e.coordinate_px-u)<=2);
 if(walls.some(e=>e.layer!=='hidden')||!walls.length)return;
 const ink=(h,t)=>{
   const x=i?t:h,y=i?h:t;
   if(x<0||y<0||x>=src.width||y>=src.height)return false;
   const k=4*(y*src.width+x),d=src.data;
   return (765-d[k]-d[k+1]-d[k+2])*d[k+3]>135*255;
 };
 const at=(h,t)=>ink(h,t)||ink(h+1,t)||ink(h-1,t);
 const options=[];
 for(const e of walls){
   const h=Math.round(e.coordinate_px),[lo,hi]=e.interval_px.map(Math.round);
   if(lo<a-2||hi>z+2||hi-lo<24)continue;
   const t=path.dir>0?lo:hi;
   if(Math.abs(t-path.near)>Math.min(32,.3*(z-a)))continue;
   const bits=Array.from({length:hi-lo+1},(_,k)=>at(h,lo+k));
   // Reject a hatch or filled strip on either side.
   let crowded=false;
   for(const side of [-1,1]){
     let marks=0;
     for(let k=lo+4;k<=hi-4;k++)if(ink(h+side*4,k))marks++;
     if(marks>.27*(hi-lo-7))crowded=true;
   }
   if(crowded)continue;
   let source;
   if(['dash','combined'].includes(mode)&&Math.abs(t-path.near)<=12&&regularDashStroke127(bits))source='hidden_dashes';
   if(!source&&mode!=='dash'&&bits.every(Boolean)){
     // Require two turns closing the same straight run. A crossing or a
     // tangential contact alone cannot locate the end of a hidden wall.
     const turns=[];
     for(const end of [lo,hi]){
       const s=end===lo?1:-1;
       let past=0;
       for(let k=3;k<=9;k++)if(at(h,end-s*k))past++;
       if(past>2)break;
       const arms=[-1,1].filter(dir=>{
         let count=0;
         for(let k=3;k<=10;k++)if([0,-1,1].some(d=>ink(h+dir*k,end+d)))count++;
         return count>=7;
       });
       if(!arms.length||arms.length===2&&mode==='corner')break;
       turns.push(arms.length===2?0:arms[0]);
     }
     // One T junction is acceptable if the other end is an L.
     if(turns.length===2&&turns.some(Boolean)&&turns[0]*turns[1]>=0)
       source=turns.includes(0)?'hidden_tee':'hidden_returns';
   }
   if(path.opposite&&(!['hidden_tee','hidden_returns'].includes(source)||hi-lo<.8*(z-a)||Math.abs((lo-a)-(z-hi))>3))continue;
   if(source)options.push({kind:'edge',source,segment:e.id,point_px:p,support_px:i?[t,h]:[h,t],path});
 }
 if(options.some(o=>o.support_px.some((x,k)=>Math.abs(x-options[0].support_px[k])>2)))return;
 return options[0];
}

export function recover127(src,sheet,mode){
 if(!['dash','corner','tee','opposite','combined'].includes(mode))return;
 const views=new Map(sheet.material.views.map(v=>[v.id,v]));
 const links=new Map(sheet.dimensions.links.map(l=>[l.label_id,l]));
 for(const a of sheet.dimensions.datums123??[]){
   const v=views.get(a.view_id),l=links.get(a.label_id);
   if(!v||!l?.axis||l.kind!=='step'||l.view_id!==v.id||a.status!=='review'||a.conditional126)continue;
   const [p,q]=l.anchors,i=Math.abs(p[0]-q[0])>Math.abs(p[1]-q[1])?0:1;
   if(Math.abs(p[i]-q[i])<6||Math.abs(p[1-i]-q[1-i])>2)continue;
   for(const [k,e] of a.evidence.entries()){
     if(e.kind!=='unknown'||e.source!=='unverified_support')continue;
     const opposite=['combined','opposite'].includes(mode)?opposite127(l,sheet.dimensions,v.box,i):null;
     const next=hidden127(src,v,e.point_px,i,mode,opposite);
     if(next){a.evidence[k]=next;a[k?'to':'from']='edge'}
   }
 }
}

export function opposite127(l,d,box,i){
 const j=1-i;
 const side=t=>t<box[j]?-1:t>=box[j]+box[j+2]?1:0;
 const valid=r=>r.origin==='short_external'&&r.kind==='step'&&r.axis===l.axis&&
   r.view_id===l.view_id&&r.arrow_evidence?.length===2&&r.arrow_evidence.every(Boolean)&&
   r.anchors?.length===2&&r.anchors.every(p=>side(p[j])&&Math.abs(p[j]-r.anchors[0][j])<=2)&&
   !d.ambiguous?.includes(r.label_id);
 if(!valid(l)||!l.anchors.some(p=>Math.min(Math.abs(p[i]-box[i]),Math.abs(p[i]-box[i]-box[i+2]+1))<=2))return;
 const matches=d.links.filter(r=>r.label_id!==l.label_id&&valid(r)&&
   side(r.anchors[0][j])===-side(l.anchors[0][j])&&
   [0,1].some(k=>l.anchors.every((p,n)=>Math.abs(p[i]-r.anchors[k^n][i])<=1)));
 if(matches.length===1)return matches[0].label_id;
}
