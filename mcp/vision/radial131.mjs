import {ring129} from './tangents129.mjs';

// A cross dimension can reference the centre of a round end, an axial
// circle and a transverse row. Require observations of all three.
export function radial131(src,sheet,labels){
 const d=sheet.dimensions;
 const taken=new Set([...d.links,...d.frame_review??[],...d.alternate_review??[],...d.chain_review124??[],
  ...d.local122?.local_links??[]].map(l=>l.label_id).concat(d.ambiguous));
 const pending=[];
 for(const row of d.external125??[]){
  const {view_id,direction:j,points_px:pts,radii_px:r}=row,i=1-j;
  const v=sheet.material.views.find(v=>v.id===view_id);
  const role=sheet.roles.views.find(v=>v.id===view_id);
  const axis=role?.axes?.[i];
  if(!axis||role.isometric||role.section||!v||v.box[i+2]>512||
   !row.label_ids.every(id=>d.links.some(l=>l.label_id===id&&l.origin==='external_row126'&&l.view_id===view_id)))continue;
  const ring=ring129(src,v.box);
  if(!ring)continue;
  const c=ring.center.map(Math.round),u=c[i],t=c[j],delta=row.shaft-u,sign=Math.sign(delta);
  if(Math.abs(delta)<2*Math.max(...r)||Math.abs(pts[1][j]-t)>2||Math.abs(pts[0][j]+pts[2][j]-2*t)>3)continue;
  const options=[-1,1].map(side=>labels.filter(l=>{
   const b=l.reading_box120;
   if(!b||taken.has(l.id)||Number(l.rotation%180!==0)!==i||b[i+2]<b[j+2]||
     Math.abs(b[j]+b[j+2]-1-t)>2)return false;
   const dist=side<0?v.box[i]-b[i]-b[i+2]:b[i]-v.box[i]-v.box[i+2];
   return dist>=0&&dist<ring.radius;
  }));
  if(options.some(a=>!a.length))continue;
  // Detectors can emit two crops for the same glyphs. Only collapse
  // nearby boxes whose four edges coincide within the stroke width.
  for(const a of options)a.sort((x,y)=>x.reading_box120[2]*x.reading_box120[3]-y.reading_box120[2]*y.reading_box120[3]);
  if(options.some(a=>a.some(l=>[0,1].some(k=>{
   const b=l.reading_box120,q=a[0].reading_box120;
   return Math.abs(b[k]-q[k])>2||Math.abs(b[k]+b[k+2]-q[k]-q[k+2])>2;
  }))))continue;
  const pair=options.map(a=>a[0]);
  if(Math.abs(pair[0].reading_box120[j+2]-pair[1].reading_box120[j+2])>2)continue;
  const ink=(a,b)=>{
   const x=Math.round(i?b:a),y=Math.round(i?a:b);
   if(x<0||y<0||x>=src.width||y>=src.height)return 0;
   const k=4*(y*src.width+x),z=src.data;
   return (765-z[k]-z[k+1]-z[k+2])*z[k+3]/195075;
  };
  const start=pair[0].reading_box120,end=pair[1].reading_box120;
  const lo=start[i]+start[i+2],hi=end[i];
  let hits=0,gap=0,longest=0;
  for(let a=lo;a<hi;a++){
   if(ink(a,t)>.24){hits++;gap=0}else longest=Math.max(longest,++gap);
  }
  if(hits<.88*(hi-lo)||longest>3)continue;
  // Independent transverse centre marks on both sides, not a solid line.
  if(![-1,1].every(s=>[3,4,5,6].filter(k=>ink(u,t+s*k)>.45).length>=3&&ink(u,t+s*2)<.35))continue;
  const rings=[];
  for(let h=2*Math.max(...r);h<ring.radius-Math.max(...r)-2;h++){
   const a=u-sign*h;
   for(const radius of new Set(r)){
    let arc=0,clear=0,inside=0;
    for(let k=0;k<24;k++){
     const angle=(k+.5)*Math.PI/12;
     const at=q=>ink(a+Math.cos(angle)*q,t+Math.sin(angle)*q);
     if(Math.max(at(radius-.6),at(radius),at(radius+.6))>.28)arc++;
     if(at(radius+2.5)<.2)clear++;
     if(at(radius*.55)<.25)inside++;
    }
    if(arc>=22&&clear>=12&&inside>=10)rings.push({a,radius,arc});
   }
  }
  if(!rings.length||Math.abs(rings.at(-1).a-rings[0].a)>2)continue;
  const middle=(rings[0].a+rings.at(-1).a)/2;
  const best=rings.sort((a,b)=>b.arc-a.arc||Math.abs(a.a-middle)-Math.abs(b.a-middle))[0];
  const points=[best.a,u,row.shaft].sort((a,b)=>a-b).map(a=>i?[t,a]:[a,t]);
  if(d.links.some(l=>l.view_id===view_id&&l.axis===axis&&l.anchors?.every(p=>points.some(q=>Math.hypot(p[0]-q[0],p[1]-q[1])<=4))))continue;
  pending.push(pair.map((l,k)=>({label_id:l.id,view_id,box:l.box,axis,kind:'step',origin:'radial131',
   anchors:points.slice(k,k+2),span_px:points[k+1][i]-points[k][i],status:'review',nominal_mm:null,ref:null,
   radial131:{reading_box:union131(options[k]),row:row.label_ids,center:c,circle:points[sign>0?0:2],radius_px:best.radius,arc:best.arc}})));
 }
 for(const pair of pending)if(pair.every(l=>pending.filter(p=>p.some(q=>q.label_id===l.label_id||q.view_id===l.view_id&&q.axis===l.axis)).length===1))
   d.links.push(...pair);
}

export function radialDatums131(d){
 for(const l of d.links.filter(l=>l.origin==='radial131')){
  const a=d.datums123?.find(a=>a.label_id===l.label_id);
  if(!a||d.ambiguous.includes(l.label_id)||a.evidence.some(e=>!['unknown','axis'].includes(e.kind)))continue;
  for(const [k,e] of a.evidence.entries()){
   if(e.kind==='axis')continue;
   a.evidence[k]={...e,kind:'axis',source:'radial_centers131',support_px:l.anchors[k],row:l.radial131.row};
   a[k?'to':'from']='axis';
  }
 }
}

function union131(labels){
 const boxes=labels.map(l=>l.reading_box120);
 const lo=[0,1].map(i=>Math.min(...boxes.map(b=>b[i])));
 return [...lo,...lo.map((start,i)=>Math.max(...boxes.map(b=>b[i]+b[i+2]))-start)];
}

// A second detector may retain edge pixels omitted by the tighter crop.
// The union is bounded by the prior four-edge agreement test.
export function radialCrops131(d,crops){
 for(const l of d.links)if(l.origin==='radial131')crops.set(l.label_id,l.radial131.reading_box);
}
