// Follow two symmetric solid arrowheads from transverse witnesses to thin shafts.
// A finding only changes the reading queue. It does not establish either datum.
const linear=c=>['step','overall'].includes(c.kind);
const same=(a,b)=>a.axis===b.axis&&a.view_id===b.view_id&&a.anchors?.length===2&&
 [0,1].some(i=>a.anchors.every((p,k)=>p.every((v,j)=>Math.abs(v-b.anchors[k^i][j])<=2)));
const one=(items,f)=>{const r=items?.filter(f);if(r?.length===1)return r[0]};

function assess(src,sheet,labels,t){
 const d=sheet.dimensions,id=t.label_id,[c,other,...rest]=t.candidates;
 const l=one(d.links,x=>x.label_id===id),a=one(labels,x=>x.id===id);
 const g=one(d.alternatives126,x=>x.label_id===id);
 if(!a?.reading_box120||!l||!g||g.truncated||d.truncated||g.reason!=='shared_arrows'||
  !other||rest.length||!same(l,c)||!linear(l)||!linear(other)||c.labels.length!==1||
  l.status!=='review'||l.ref||l.nominal_mm!=null||l.arrow_evidence?.filter(Boolean).length!==2||
  !['paired_shaft','short_external','taper126','opposing128'].includes(l.origin)||
  !d.ambiguous.includes(id)||other.axis!==l.axis||other.view_id!==l.view_id||
  !g.hits.length||g.hits.some(x=>!linear(x)||!same(x,other))||
  !other.labels.every(peer=>one(labels,x=>x.id===peer))||
  d.links.some(x=>x!==l&&same(x,c))||d.alternatives126.some(x=>x.hits.some(y=>
   (y.label_id??x.label_id)!==id&&same(y,c))))return;
 const view=one(sheet.roles.views,x=>x.id===l.view_id),i=view?.axes?.indexOf(l.axis),j=1-i;
 if(![0,1].includes(i)||view.isometric||Math.abs(a.rotation%180)!==90*i)return;
 const b=t.box,h=b[j+2],v=c.anchors[0][j],w=other.anchors[0][j];
 const [lo,hi]=c.anchors.map(p=>p[i]).sort((a,b)=>a-b);
 const [u0,u1]=other.anchors.map(p=>p[i]).sort((a,b)=>a-b);
 if(h<12||h>60||hi-lo<.8*h||hi-lo>4096||u1-u0>4096||u1-u0<h||
  v!==c.anchors[1][j]||w!==other.anchors[1][j]||Math.abs(w-v)<h||
  Math.abs(b[j]+h/2-v)>.2*h||b[i+2]>4*h)return;
 const ink=(u,z)=>{
  const x=i?z:u,y=i?u:z;
  if(x<0||y<0||x>=src.width||y>=src.height)return 0;
  const n=4*(x+src.width*y),a=src.data;
  return (765-a[n]-a[n+1]-a[n+2])*a[n+3]/195075;
 };
 const mass=(u,z=v,r=Math.ceil(.3*h))=>{
  let m=0;
  for(let k=-r;k<=r;k++)m+=ink(u,z+k);
  return m;
 };
 // Reject a thin, interrupted or unobserved competitor.
 for(let u=u0+2;u<=u1-2;u++)if(!(mass(u,w,2)>1.8))return;
 const witness=u=>[-2,-1,0,1,2].some(dx=>{
  for(let k=-Math.ceil(.35*h);k<=Math.ceil(.35*h);k++)
   if(ink(u+dx,v+k)<.15)return false;
  return true;
 });
 if(!witness(lo)||!witness(hi))return;

 function tip(u,sign){
  const at=k=>mass(u+k*sign);
  let peak=0,n;
  for(let k=2;k<=h;k++){
   const m=at(k);
   if(m>=peak){peak=m;n=k}
   if(peak>.23*h&&m<peak*.45)break;
  }
  if(!n||n<h*.4||peak<.23*h||peak>.62*h||at(2)>peak*.4)return;
  // Require a solid symmetric taper, then a narrow run after its base.
  for(let k=2;k<=n;k++){
   const m=at(k);
   if(!(m>=.15)||Math.abs(m/peak-k/n)>.18)return;
   if(k>.7*n)for(const side of [-1,1])
    if(ink(u+sign*k,v+side*Math.floor(m*.25))<.4)return;
  }
  let start=n+1;
  while(start<=n+2&&at(start)>.2*peak)start++;
  const thin=k=>at(k)>.1&&at(k)<.2*peak;
  let end=start;
  while(end<hi-lo&&thin(end))end++;
  if(end-start<Math.ceil(.16*h))return;
  return {n,peak,end,weight:at(start)};
 }

 for(const direction of [1,-1]){
  const left=tip(lo,direction),right=tip(hi,-direction);
  if(!left||!right||Math.abs(left.n-right.n)>.15*h||Math.abs(left.peak-right.peak)>.1*h||
    Math.abs(left.weight-right.weight)>.06*h)continue;
  const inside=direction===1;
  const first=lo+(inside?left.end:3),last=hi-(inside?right.end:3);
  let x=first,y=last;
  const radius=Math.floor(.45*h);
  while(x<=last&&mass(x,v,radius)<.22)x++;
  while(y>=x&&mass(y,v,radius)<.22)y--;
  if(x-first<.13*h||last-y<.13*h||y-x<.23*h||y-x>3*h||
    Math.abs(x+y-lo-hi)>.25*h||x<b[i]-1||y>b[i]+b[i+2])continue;
  // A centered, isolated text component must cross both sides of the shaft.
  let top=0,bottom=0,frame=false;
  for(let u=x;u<=y;u++){
   for(let k=1;k<=radius;k++){
    if(ink(u,v-k)>.3)top=Math.max(top,k);
    if(ink(u,v+k)>.3)bottom=Math.max(bottom,k);
   }
  }
  if(Math.min(top,bottom)<.28*h)continue;
  for(const sign of [-1,1])for(let k=radius;k<h;k++){
   let solid=true;
   for(let u=x-Math.floor(h*.15);u<=y+Math.floor(h*.15);u++)if(ink(u,v+k*sign)<.18){solid=false;break}
   if(solid)frame=true;
  }
  if(frame||labels.some(z=>{
   if(z.id===id)return false;
   const box=z.reading_box120??z.box;
   if(!box||box[j]>v||box[j]+box[j+2]<v)return false;
   const center=box[i]+box[i+2]/2;
   return center>=first&&center<=last;
  }))continue;
  return {orientation:inside?'internal':'external',lengths_px:[left.n,right.n],
   stroke_mass:[left.weight,right.weight],text_range_px:[x,y]};
 }
}

export function arrows135(src,sheet,labels){
 const d=sheet.dimensions,h=d?.held133;
 if(!h?.items?.length)return;
 const released=new Set();
 for(const t of h.items){
  if(t.code!=='SHARED_ARROWS')continue;
  const evidence=assess(src,sheet,labels,t);
  if(!evidence)continue;
  h.released.push({label_id:t.label_id,view_id:t.candidates[0].view_id,code:'ARROWS_135',
   candidates:t.candidates,evidence});
  released.add(t.label_id);
 }
 if(released.size){
  h.items=h.items.filter(t=>!released.has(t.label_id));
  d.ambiguous=d.ambiguous.filter(id=>!released.has(id));
 }
}
