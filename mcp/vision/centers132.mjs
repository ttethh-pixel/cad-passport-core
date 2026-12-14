// Diameter marks on a shaft can look like dimension arrows. Require a
// concentric hub, a mirrored pair of smaller circles and two inward bulges.
const rays=Array.from({length:48},(_,k)=>{
 const angle=(k+.5)*Math.PI/24;
 return [Math.cos(angle),Math.sin(angle)];
});
function circle(ink,u,t,r){
 let hits=0,inside=0,outside=0;
 for(const [a,b] of rays){
  const at=q=>ink(u+q*a,t+q*b);
  if(Math.max(at(r),at(r-.8),at(r+.8))>.28)hits++;
  if(at(r-2.5)<.2)inside++;
  if(at(r+2.5)<.2)outside++;
 }
 return hits>=46&&inside>=28&&outside>=32?{r,hits,inside,outside}:null;
}
function bulge(ink,u,t,sign,r){
 const mass=k=>ink(u+k*sign,t-1)+ink(u+k*sign,t)+ink(u+k*sign,t+1);
 for(let k=3;k<=Math.min(r-2,12);k++){
  const a=mass(k),other=mass(-k);
  if(other<.6||a>2.2||a-other<.2||a-mass(k+1)<.08||mass(k-1)<other+.06)continue;
  if(![-2,2].every(s=>ink(u+sign*k,t+s)<.2))continue;
  return {offset_px:k,gain:a-other};
 }
}
function resolve(src,view,axis,i,label){
 const j=1-i,box=view.box,b=label.reading_box120;
 const u=Math.round(box[i]+(box[i+2]-1)/2),t=Math.round(box[j]+(box[j+2]-1)/2);
 const span=Math.floor(Math.min(box[2],box[3])/2);
 if(span<42||span>640||b[j+2]<5||b[i+2]<b[j+2]||b[i+2]>5*b[j+2]||
    Math.abs(b[j]+b[j+2]-t)>Math.ceil(b[j+2]*.3))return;
 const sign=Math.sign(b[i]-u),near=sign>0?b[i]-u:u-b[i]-b[i+2];
 const far=near+b[i+2];
 if(near<10||far+10>=span)return;
 const ink=(a,v)=>{
   const x=Math.round(i?v:a),y=Math.round(i?a:v);
   if(x<0||x>=src.width||y<0||y>=src.height)return 0;
   const k=4*(y*src.width+x),z=src.data;
   return (255-Math.max(z[k],z[k+1],z[k+2]))*z[k+3]/65025;
 };
 // Verify an unbroken shaft under the caption before the radial search.
 const shaft=k=>Math.max(ink(u+sign*k,t),ink(u+sign*k,t-1),ink(u+sign*k,t+1));
 for(let k=1;k<=far;k++)if(shaft(k)<.32)return;
 const hub=[];
 for(let r=6;r<near-2;r++){
  if(hub.some(q=>r-q.r<5))continue;
  const c=circle(ink,u,t,r);
  if(c)hub.push(c);
 }
 if(hub.length<2)return;
 const holes=[];
 for(let n=far+6;n<span-5;n++){
  if(shaft(n)<.32)break;
  const a=u+sign*n;
  for(let r=5;r<=Math.min(32,n-far-1,span-n-1,hub[0].r-3);r++){
    if(ink(a,t+r)<.2&&ink(a,t+r+1)<.2&&ink(a,t+r-1)<.2)continue;
    const hit=circle(ink,a,t,r);
    if(!hit)continue;
    const mirror=circle(ink,u-sign*n,t,r);
    if(mirror)holes.push({n,r,hit,mirror,score:hit.hits+mirror.hits});
  }
 }
 if(!holes.length||holes.at(-1).n-holes[0].n>2||
    Math.max(...holes.map(q=>q.r))-Math.min(...holes.map(q=>q.r))>2)return;
 // Equally covered arc fits arise on opposite subpixel offsets. Avoid
 // a systematic bias towards the nearest centre in the scan.
 const middle=(holes.at(-1).n+holes[0].n)/2;
 const {n,r,hit,mirror}=holes.sort((a,b)=>b.score-a.score||Math.abs(a.n-middle)-Math.abs(b.n-middle))[0];
 const end=u+sign*n;
 const arrows=[bulge(ink,u,t,sign,r),bulge(ink,end,t,-sign,r)];
 if(!arrows.every(Boolean)||Math.abs(arrows[0].offset_px-arrows[1].offset_px)>2)return;
 const point=a=>i?[t,a]:[a,t];
 return {label_id:label.id,view_id:view.id,axis,box:label.box,kind:'step',origin:'centers132',
  segment:'centers-'+label.id,anchors:[u,end].sort((a,b)=>a-b).map(point),span_px:n,
  centers132:{hub_px:point(u),concentric:hub,hole_px:point(end),hit,opposite_px:point(u-sign*n),mirror,arrows},
  status:'review',nominal_mm:null,ref:null};
}

export function centers132(src,sheet,labels){
 const d=sheet.dimensions,proposals=[];
 const taken=new Set([...d.links,...d.local122?.local_links??[],...d.frame_review??[],...d.alternate_review??[],
  ...d.interior122??[]].map(l=>l.label_id).concat(d.ambiguous??[]));
 for(const view of sheet.material.views){
  const role=sheet.roles.views.find(v=>v.id===view.id);
  if(!role?.axes||role.isometric||role.section||role.role==='unknown')continue;
  for(const l of labels){
   if(!l.reading_box120||taken.has(l.id)||![0,90,180,270].includes(l.rotation))continue;
   const i=Number(l.rotation%180!==0);
   if(!role.axes[i])continue;
   const candidate=resolve(src,view,role.axes[i],i,l);
   if(candidate)proposals.push(candidate);
  }
 }
 for(const q of proposals){
  if([...d.links,...proposals].some(l=>l!==q&&(l.label_id===q.label_id||
    l.anchors?.length===2&&l.anchors.every(a=>q.anchors.some(b=>Math.hypot(a[0]-b[0],a[1]-b[1])<=4)))))continue;
  d.links.push(q);
 }
}

export function centerDatums132(d){
 for(const l of d.links.filter(l=>l.origin==='centers132')){
  const a=d.datums123?.find(p=>p.label_id===l.label_id);
  if(!a||d.ambiguous?.includes(l.label_id)||a.evidence.some(e=>e.kind!=='axis'&&
    (e.kind!=='unknown'||e.source!=='unverified_support')))continue;
  for(const [k,e] of a.evidence.entries()){
   if(e.kind==='axis')continue;
   a.evidence[k]={...e,kind:'axis',source:'paired_centers132',support_px:l.anchors[k]};
   a[k?'to':'from']='axis';
  }
 }
}
