// Resolve only an interrupted thin shaft against uninterrupted heavy contours.
// A match permits a reading request, never a nominal value or a new datum.
const one=(a,f)=>{const hits=a?.filter(f);if(hits?.length===1)return hits[0]};
const parallel=(a,b)=>a.view_id===b.view_id&&a.axis===b.axis;
const linear=c=>['overall','step'].includes(c.kind);
const same=(a,b)=>parallel(a,b)&&a.anchors?.length===2&&[0,1].some(i=>
 a.anchors.every((p,k)=>p.every((v,j)=>Math.abs(v-b.anchors[k^i][j])<=2)));

function profile(src,i,c){
 const [p,q]=c.anchors,j=1-i,v=p[j],lo=Math.min(p[i],q[i]),hi=Math.max(p[i],q[i]);
 if(v!==q[j]||hi-lo>4096||hi-lo<24)return;
 function mass(u,t=v){
  let sum=0;
  for(let n=t-2;n<=t+2;n++){
   const x=i?n:u,y=i?u:n;
   if(x<0||y<0||x>=src.width||y>=src.height)continue;
   const k=4*(x+y*src.width),a=src.data;
   sum+=(765-a[k]-a[k+1]-a[k+2])*a[k+3]/195075;
  }
  return sum;
 }
 return {lo,hi,v,mass};
}

function intactContour(r){
 if(!r)return false;
 for(let u=r.lo+4;u<=r.hi-4;u++)if(!(r.mass(u)>1.85))return false;
 return true;
}

function paired({lo,hi,v,mass},b,i){
 const j=1-i,h=b[j+2],w=b[i+2];
 if(h<10||h>64||w<5||w>4*h||Math.abs(b[j]+h/2-v)>.2*h||
    Math.abs(b[i]+w/2-(lo+hi)/2)>.25*h)return false;
 let textInk=0;
 for(let u=b[i];u<b[i]+w;u++)if(mass(u)>1)textInk++;
 if(textInk<2)return false;
 // The label must sit between two short clearances. Reject frames spanning it.
 for(const sign of [-1,1]){
  for(let t=Math.floor(.55*h);t<=h;t+=4){
   let solid=true;
   for(let u=b[i];u<b[i]+w;u++)if(mass(u,v+sign*t)<.24){solid=false;break}
   if(solid)return false;
  }
  const start=sign===1?lo:hi,end=sign===1?b[i]:b[i]+w-1,n=sign*(end-start);
  const at=d=>mass(start+sign*d);
  if(n<1.2*h||at(1)<.2||at(1)>1.9||at(4)<at(1)+.45||at(7)<at(4)+.65||at(8)<3)return false;
  let line=0,gap=0;
  for(let d=9;d<n;d++){
   const m=at(d);
   if(m<.16){gap++;continue}
   if(gap){
    if(d<n-2)return false;
    break;
   }
   if(m<1.6)line++;
   else if(line||d>h)return false;
  }
  if(line<.18*h||gap<2||gap>.8*h)return false;
 }
 return true;
}

function unique(src,sheet,labels,t){
 const d=sheet.dimensions,id=t.label_id,[c,...rest]=t.candidates;
 const l=one(d.links,x=>x.label_id===id),a=one(labels,x=>x.id===id);
 const g=one(d.alternatives126,x=>x.label_id===id);
 if(!l||!a?.reading_box120||!g||g.truncated||d.truncated||!rest.length||
  !['shared_arrows','competing_geometry'].includes(g.reason)||l.status!=='review'||
  l.origin!=='paired_shaft'||l.nominal_mm!=null||l.ref||l.arrow_evidence?.filter(Boolean).length!==2||
  !same(l,c)||!linear(l)||c.labels.length!==1||!d.ambiguous.includes(id)||
  t.candidates.some(x=>x.labels.some(peer=>!one(labels,a=>a.id===peer)))||
  t.candidates.some(x=>!parallel(x,l)||!linear(x))||
  g.hits.some(x=>!linear(x)||!rest.some(y=>same(x,y))))return false;
 const role=one(sheet.roles?.views,x=>x.id===l.view_id),i=role?.axes?.indexOf(l.axis);
 if(![0,1].includes(i)||role.isometric||!Number.isFinite(a.rotation)||Math.abs(a.rotation%180)!==90*i)return false;
 const r=profile(src,i,c),b=t.box,j=1-i;
 if(!r||!paired(r,b,i)||rest.some(x=>Math.abs(x.anchors[0][j]-r.v)<b[j+2]||
   !intactContour(profile(src,i,x))))return false;
 // Reserve spans across the whole group before releasing anything. A label
 // detected on a head alone isn't another measurement in the shaft gap.
 if(d.links.some(x=>x.label_id!==id&&same(x,c))||
    d.alternatives126.some(x=>x.hits.some(y=>(y.label_id??x.label_id)!==id&&same(y,c))))return false;
 return !labels.some(x=>{
  if(x.id===id)return false;
  const box=x.reading_box120??x.box;
  if(!box)return false;
  const center=box[i]+box[i+2]/2;
  return center>r.lo+b[j+2]&&center<r.hi-b[j+2]&&box[j]<=r.v&&box[j]+box[j+2]>=r.v;
 });
}

export function arrows134(src,sheet,labels){
 const d=sheet.dimensions,h=d?.held133;
 if(!h?.items?.length)return;
 const released=new Set();
 for(const t of h.items){
  if(!['SHARED_ARROWS','COMPETING_SPANS','CHECK_DIRECTION'].includes(t.code))continue;
  if(t.code!=='CHECK_DIRECTION'&&unique(src,sheet,labels,t)){
   h.released.push({label_id:t.label_id,view_id:t.candidates[0].view_id,
    code:'PAIRED_VS_CONTOUR',candidates:t.candidates});
   released.add(t.label_id);
   continue;
  }
  const variants=t.candidates.map(c=>
   `${c.view_id}/${c.axis??'?'} [${c.anchors.join(' → ')}] (${c.labels.join(', ')})`);
  t.question=(t.code==='CHECK_DIRECTION'?'Проверь вид и направление обеих выносных. ':
   'Проверь, где кончается контур и начинается размерная линия. ')+
   `Какой интервал относится к ${t.label_id}? ${variants.join(' или ')}. Координаты листа в пикселях.`;
 }
 if(released.size){
  h.items=h.items.filter(t=>!released.has(t.label_id));
  d.ambiguous=d.ambiguous.filter(id=>!released.has(id));
 }
}
