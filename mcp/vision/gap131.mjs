// Thin raster arrows may be narrower than two pixels. Look for matching
// density troughs and tapered heads along one shaft. Never infer a nominal.
function sample(src,i) {
 return (u,v)=>{
  const x=i?v:u,y=i?u:v;
  if(x<0||x>=src.width||y<0||y>=src.height)return 0;
  const k=(y*src.width+x)*4,d=src.data;
  return (255-Math.max(d[k],d[k+1],d[k+2]))*d[k+3]/65025;
 };
}
function heads(ink,v,u,dir,h){
 // A tip on a witness line can fade into it. Require a recovery of density
 // away from the tip on the same line plus an increase in shaft width.
 const n=Math.ceil(h*.8),press=k=>ink(u+k*dir,v);
 const side=k=>ink(u+k*dir,v-1)+ink(u+k*dir,v+1);
 const low=Math.min(press(1),press(2));
 if(low<.13||low>.76)return false;
 for(let k=3;k<=n;k++){
   if(press(k)<.12)return false;
   if(press(k)>.8&&press(k)>low+.22&&side(k)>side(2)+.17&&
       ink(u+k*dir,v-2)<.2&&ink(u+k*dir,v+2)<.2)return true;
 }
 return false;
}
function shortPair(ink,v,b,i,h,box){
 const j=1-i,hi=box[j]+box[j+2]-1;
 const edge=v<box[j]?box[j]:hi,dist=Math.abs(v-edge),inward=Math.sign(edge-v);
 if(v>=box[j]&&v<=hi||dist<h||dist>5*h)return;
 const first=box[i],last=first+box[i+2]-1;
 const hits=[];
 for(const dir of [1,-1]){
   const start=dir===1?b[i]+b[i+2]-1:b[i];
   if(Math.max(start,start+dir*4*h)<first-1||Math.min(start,start+dir*4*h)>last+1)continue;
   const lines=[];
   for(let k=1;k<=4*h;k++){
     const u=start+k*dir;
     if(ink(u,v)<.15)break;
     if(u<first-1||u>last+1)continue;
     if(ink(u,v-3)<.35||ink(u,v+3)<.35)continue;
     let n=0;
     for(let s=2;s<=dist;s++)if(ink(u,v+inward*s)>.34)n++;
     if(n<.83*(dist-1))continue;
     if(lines.length&&Math.abs(u-lines.at(-1).u)===1){
       if(ink(u,v+3)>ink(lines.at(-1).u,v+3))lines.pop();
       else continue;
     }
     lines.push({u});
   }
   if(lines.length!==2)continue;
   const [a,z]=lines.map(q=>q.u).sort((a,b)=>a-b);
   if(z-a<6||z-a>2*h||!heads(ink,v,a,-1,h)||!heads(ink,v,z,1,h))continue;
   hits.push([a,z]);
 }
 if(hits.length===1)return hits[0];
}
function interior(ink,v,b,i,h,box,old,d){
 if(!old||old.ref||old.nominal_mm!=null||old.status!=='review'||old.anchors?.length!==2||
    old.arrow_evidence?.length!==2||old.reason!=='SHAFT_INSIDE_PROJECTION'||old.kind!=='overall'||
    old.anchors.some(a=>a[1-i]!==v)||!old.arrow_evidence?.every(Boolean))return;
 const lo=box[i],hi=lo+box[i+2]-1;
 if(hi-lo<5*h||hi-lo>24*h||Math.abs((lo+hi+1)/2-b[i]-b[i+2]/2)>h*.5)return;
 // An independent outer span must already exist in this view.
 if(!d.links.some(l=>l.view_id===old.view_id&&l.axis===old.axis&&l.kind==='overall'&&
      l.witness122?.verified&&l.anchors.every((a,k)=>Math.abs(a[i]-old.anchors[k][i])<=1)))return;
 const tips=[];
 for(const dir of [1,-1]){
   const start=dir===1?lo:hi;
   let u=start;
   while(Math.abs(u-start)<=h&&ink(u,v-2)>.4&&ink(u,v+2)>.4)u+=dir;
   if(Math.abs(u-start)<2||Math.abs(u-start)>h||!heads(ink,v,u-dir,dir,h))return;
   tips.push(u);
 }
 for(let k=tips[0]+2;k<tips[1]-1;k++)if(ink(k,v)<.7)return;
 return tips;
}
export function gap131(src,sheet,labels){
 const d=sheet.dimensions,proposals=[];
 const taken=new Set([...d.links,...d.frame_review??[],...d.alternate_review??[]].map(l=>l.label_id));
 for(const label of labels){
   const b=label.reading_box120;
   if(!b||taken.has(label.id)||d.ambiguous?.includes(label.id))continue;
   const i=label.rotation%180?1:0,j=1-i,h=b[j+2];
   if(h<7||h>18||b[i+2]<h||b[i+2]>5*h)continue;
   const ink=sample(src,i);
   const old=d.interior122?.find(l=>l.label_id===label.id);
   for(const view of sheet.material.views){
     const axis=sheet.roles.views.find(v=>v.id===view.id)?.axes?.[i];
     if(!axis||old&&(view.id!==old.view_id||axis!==old.axis))continue;
     for(const v of [b[j]-1,b[j],b[j]+h-1,b[j]+h]){
       if(ink(Math.round(b[i]+b[2+i]/2),v)<.65)continue;
       let hits=0;
       for(let u=b[i];u<b[i]+b[i+2];u++)if(ink(u,v)>.45)hits++;
       if(hits<.8*b[i+2])continue;
       const ends=old?interior(ink,v,b,i,h,view.box,old,d):shortPair(ink,v,b,i,h,view.box);
       if(!ends)continue;
       const anchors=ends.map(u=>i?[v,u]:[u,v]);
       proposals.push({label_id:label.id,view_id:view.id,axis,anchors,box:label.box,
         kind:'step',span_px:ends[1]-ends[0],origin:old?'interior_gap131':'outside_gap131',
         status:'review',nominal_mm:null,ref:null,arrow_evidence:[true,true]});
     }
   }
 }
 for(const l of proposals){
   if(proposals.some(t=>t!==l&&t.label_id===l.label_id))continue;
   if([...d.links,...proposals].some(t=>t!==l&&t.anchors?.length===2&&
      t.anchors.every(a=>l.anchors.some(b=>Math.hypot(a[0]-b[0],a[1]-b[1])<4))))continue;
   if(l.origin==='interior_gap131')(d.ambiguous??=[]).push(l.label_id);
   d.links.push(l);
 }
}
