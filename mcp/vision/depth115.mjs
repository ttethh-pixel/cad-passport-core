import {wall113} from './wall113.mjs';
import {ink} from './graphics.mjs';

const list=x=>Array.isArray(x)?x:[];
const pos=x=>Number.isFinite(x)&&x>0&&x<=1e6;
const point=p=>list(p).length===2&&Number.isFinite(p[0])&&Number.isFinite(p[1]);
const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
const empty=x=>x==null||Array.isArray(x)&&!x.length;
const round=x=>Math.round(x*1000)/1000;
function drill(o){
 if(!Array.isArray(o)||!pos(o[1])||!point(o.slice(2,4)))return false;
 if(o[0]==='hole')return o.length===4||o.length===5&&o[4]==='Z';
 return o[0]==='blind'&&pos(o[4])&&['min','max'].includes(o[5])&&
  (o.length===6||o.length===7&&o[6]==='Z');
}

// A counterbore shoulder is two transverse ledges, not a line closing
// the full diameter. Require both ledges and all four adjoining rails.
function shoulders(view,u){
 const [x,y,w,h]=view.box,lines=list(view.boundaries).slice(0,256).filter(l=>l?.id!=null&&
  point(l.interval_px)&&Number.isFinite(l.coordinate_px)&&
  (l.layer==='hidden'||l.material_side));
 const cross=lines.filter(l=>l.axis==='x'),rails=lines.filter(l=>l.axis==='y');
 const left=cross.filter(l=>l.interval_px[1]<u-4&&l.interval_px[0]>x+2);
 const right=cross.filter(l=>l.interval_px[0]>u+4&&l.interval_px[1]<x+w-2);
 const hits=[];
 for(const a of left.slice(0,24))for(const b of right.slice(0,24)){
  const z=(a.coordinate_px+b.coordinate_px)/2;
  if(z<=y+6||z>=y+h-6||Math.abs(a.coordinate_px-b.coordinate_px)>2)continue;
  const [l0,l1]=a.interval_px,[r0,r1]=b.interval_px;
  if(Math.abs(l0+r1-2*u)>4||Math.abs(l1+r0-2*u)>4||Math.min(l1-l0,r1-r0)<5)continue;
  const pair=(lo,hi,beg,end)=>[lo,hi].map((v,i)=>rails.find(l=>
   Math.abs(l.coordinate_px-v)<=2&&Math.abs(l.interval_px[0]-beg)<=3&&
   Math.abs(l.interval_px[1]-end)<=3&&(!l.material_side||l.material_side===(i?'max':'min'))));
  for(const entry of ['max','min']){
   const top=entry==='max';
   const wide=top?pair(l0,r1,y,z):pair(l0,r1,z,y+h);
   const narrow=top?pair(l1,r0,z,y+h):pair(l1,r0,y,z);
   if(!wide.every(Boolean)||!narrow.every(Boolean))continue;
   hits.push({entry,depth_px:top?z-y:y+h-z,outer:r1-l0,inner:r0-l1,
    wide:wide.map(l=>l.id),narrow:narrow.map(l=>l.id),floor:[a.id,b.id],view:view.id});
  }
 }
 return hits;
}
function ring(src,p,d){
 if(d<10||d>600)return false;
 let on=0,off=0;
 for(let i=0;i<96;i++){
  const a=i*Math.PI/48;
  const has=r=>ink(src,p[0]+r*Math.cos(a),p[1]+r*Math.sin(a));
  if([-1,0,1].some(delta=>has(d/2+delta)))on++;
  if(has(d/2-3)||has(d/2+3))off++;
 }
 return on>=76&&off<48;
}
function steppedRows(src,views,layout,centers){
 if(!src?.data||!centers.length)return [];
 const [face,front,side]=['plan','front','side'].map(k=>views.find(v=>v?.id===layout[k]));
 const [,y,,h]=face.box,rows=[];
 for(const p of centers){
  const a=shoulders(front,p[0]);
  if(a.length!==1)continue;
  const d=a[0];
  if(!ring(src,p,d.inner)||!ring(src,p,d.outer))continue;
  const offset=p[1]-y-h/2;
  const b=(Math.abs(offset)<2?[0]:[offset,-offset]).flatMap(v=>shoulders(side,side.box[0]+h/2+v));
  if(b.length!==1||b[0].entry!==d.entry||Math.abs(b[0].depth_px-d.depth_px)>3||
    Math.abs(b[0].outer-d.outer)>3||Math.abs(b[0].inner-d.inner)>3)continue;
  const center={center_px:p,view:layout.plan};
  rows.push({...center,kind:'through_bore',diameter_px:d.inner,
   evidence:[d,b[0]].map(v=>({view:v.view,wall_ids:v.narrow}))},
   {...center,kind:'blind_bore',diameter_px:d.outer,
    evidence:[d,b[0]].map(v=>({view:v.view,wall_ids:v.wide,entry:v.entry,floor:v.floor,depth_px:v.depth_px}))});
 }
 return rows;
}

// Collapse duplicate observations by projection, never by detector. The
// axial and material passes may describe the very same floor.
function station(group,anchors,ppm,t,layout){
 const rows=group.rows;
 const blind=rows[0].kind==='blind_bore';
 const proofs=new Map();
 for(const row of rows){
  if(row.kind!==rows[0].kind)return;
  for(const e of list(row.evidence)){
   if(![layout.front,layout.side].includes(e?.view)||list(e.wall_ids).length!==2||
     e.wall_ids.some(x=>x==null)||e.wall_ids[0]===e.wall_ids[1])continue;
   if(e.kind&&e.kind!==row.kind)return;
   if(blind){
    if((e.floor??e.floor_id)==null||!pos(e.depth_px)||e.depth_px<5||e.depth_px>=t*ppm-3)continue;
    const entry=e.entry??row.entry;
    if(!['min','max'].includes(entry)||row.entry&&entry!==row.entry)return;
    const edge=entry==='max'?'top':'bottom';
    if(e.entry_edge&&e.entry_edge!==edge)return;
    if(e.interval_px&&Math.abs(e.interval_px[1]-e.interval_px[0]-e.depth_px)>3)return;
    for(const prev of proofs.values())if(prev.entry!==entry||Math.abs(prev.depth-e.depth_px)>3)return;
    proofs.set(e.view,{entry,depth:e.depth_px,floor:e.floor??e.floor_id});
   }else proofs.set(e.view,{});
  }
 }
 const labels=anchors.filter(a=>Math.abs(a.diameter_mm*ppm-group.d)<=3);
 const ds=[...new Set(labels.map(a=>a.diameter_mm))];
 const zs=[...new Set(labels.map(a=>a.depth_mm).filter(x=>x!=null))];
 if(ds.length>1||zs.length>1||!proofs.size)return;
 const depth=zs[0],first=proofs.values().next().value;
 if(depth!=null&&(!blind||!pos(depth)||depth>=t||[...proofs.values()].some(v=>Math.abs(v.depth-depth*ppm)>3)))return;
 // A single section must also have a depth attached to that circular leader.
 if(proofs.size<2&&depth==null)return;
 const estimate=[...proofs.values()].reduce((s,v)=>s+(v.depth??0),0)/proofs.size;
 return {blind,entry:first.entry,d:ds[0]??round(group.d/ppm),z:depth??round(estimate/ppm),
  diameter_linked:!!ds.length,depth_linked:depth!=null,views:[...proofs.keys()],
  floors:blind?[...proofs.values()].map(v=>v.floor):[]};
}

export function depth115(sheet,plan,links=[],src){
 const skip={plan,changed:false,evidence:null};
 const [stock,...cuts]=list(plan?.ops);
 if(!Array.isArray(stock)||!['block','cylinder'].includes(stock[0])||
    stock.length!==(stock[0]==='block'?4:3)||!stock.slice(1).every(pos)||
    (plan.frame??'plan')!=='plan'||!empty(plan.constraints)||!empty(plan.evidence)||
    cuts.length>31||!cuts.every(drill))return skip;
 const block=stock[0]==='block',w=stock[1],h=block?stock[2]:w,t=stock.at(-1);
 const size=plan.size_mm;
 if(Array.isArray(size)&&size.length!==3)return skip;
 if(size!=null&&[w,h,t].some((v,i)=>{
  const k='XYZ'[i],a=Array.isArray(size)?size[i]:size[k]??size[k.toLowerCase()];
  return !pos(a)||Math.abs(v-a)>.02;
 }))return skip;
 const layout=sheet?.roles?.layout,m=sheet?.material;
 if(layout?.status!=='candidate'||new Set([layout.plan,layout.front,layout.side].filter(Boolean)).size!==3)return skip;
 const face=r=>r?.view===layout.plan;
 if(list(m?.conflicts).some(face))return skip;
 const boxes=['plan','front','side'].map(k=>list(m?.views).find(v=>v?.id===layout[k])?.box);
 if(boxes.some(b=>list(b).length!==4||!Array.from(b).every(Number.isFinite)||!pos(b[2])||!pos(b[3])))return skip;
 const [[x,y,a,b],front,side]=boxes,ppm=(a/w+b/h)/2;
 if(ppm<2||Math.abs(x-front[0])>4||Math.abs(a-front[2])>5||Math.abs(b-side[2])>5||
  [a-w*ppm,b-h*ppm,front[3]-t*ppm,side[3]-t*ppm].some(n=>Math.abs(n)>4))return skip;
 const center=o=>[x+a/2+o[2]*ppm,y+b/2-o[3]*ppm];
 const groups=[],centers=[];
 for(const p of cuts.map(center))if(!centers.some(v=>distance(v,p)<=2))centers.push(p);
 const stepped=steppedRows(src,m.views,layout,centers);
 for(const row of [...list(m.bores),...list(sheet?.axial?.hypotheses).filter(v=>v?.normal==='Z'),...stepped]){
  if(!face(row)||!['blind_bore','through_bore'].includes(row.kind))continue;
  if(!point(row.center_px)||!pos(row.diameter_px)||row.diameter_px<9)return skip;
  let g=groups.find(g=>distance(g.center,row.center_px)<=2);
  if(!g){g={center:row.center_px,rings:[]};groups.push(g);}
  let ring=g.rings.find(r=>Math.abs(r.d-row.diameter_px)<=2);
  if(!ring){ring={d:row.diameter_px,rows:[]};g.rings.push(ring);}
  ring.rows.push(row);
 }
 if(!groups.length||groups.length>16)return skip;
 const anchors=list(links?.links??links);
 if(anchors.some(l=>l?.kind==='overall'&&['X','Y','Z'].includes(l.axis)&&
    Math.abs([w,h,t]['XYZ'.indexOf(l.axis)]-l.nominal_mm)>.02))return skip;
 const ops=plan.ops.slice(),changes=[];
 for(const g of groups){
  if(!g.rings.some(r=>r.rows.some(v=>v.kind==='blind_bore'))||g.rings.length>2)continue;
  const labels=anchors.filter(l=>l?.view_id===layout.plan&&point(l.center_px)&&
    distance(l.center_px,g.center)<=3&&pos(l.diameter_mm));
  if(labels.some(l=>!g.rings.some(r=>Math.abs(l.diameter_mm*ppm-r.d)<=3)))continue;
  const rings=g.rings.slice().sort((r,s)=>r.d-s.d).map(r=>station(r,labels,ppm,t,layout));
  if(rings.some(r=>!r)||!rings.at(-1).blind)continue;
  const [inner,outer]=rings;
  if(outer&&((outer.d-inner.d)*ppm<5||inner.blind&&(inner.entry!==outer.entry||inner.z<=outer.z)))continue;
  const nearby=cuts.filter(o=>distance(center(o),g.center)<=3);
  // Don't infer the sign of an unseen off-axis centre from a folded view.
  if(!nearby.length&&Math.abs(g.center[1]-y-b/2)>2)continue;
  const dx=g.center[0]-x-a/2;
  const u=nearby[0]?.[2]??(Math.abs(dx)<=2?0:round(dx/ppm)),v=nearby[0]?.[3]??0;
  if(nearby.some(o=>o[2]!==u||o[3]!==v))continue;
  const radius=Math.max(rings.at(-1).d,...nearby.map(o=>o[1]))/2;
  if(block?Math.abs(u)+radius>=w/2||Math.abs(v)+radius>=h/2:Math.hypot(u,v)+radius>=w/2)continue;
  if(groups.some(q=>q!==g&&distance(q.center,g.center)<=(Math.max(...q.rings.map(r=>r.d))/2+radius*ppm+2)))continue;
  if(ops.slice(1).some(o=>!nearby.includes(o)&&Math.hypot(o[2]-u,o[3]-v)<=radius+o[1]/2))continue;
  const proposed=[],used=new Set();
  for(const r of rings){
   const candidates=nearby.filter(o=>Math.abs(o[1]-r.d)*ppm<=2);
   if(candidates.length>1||used.has(candidates[0]))break;
   const old=candidates[0];
   if(old)used.add(old);
   const d=r.diameter_linked||!old?r.d:old[1];
   const z=!r.depth_linked&&old?.[0]==='blind'&&Math.abs(old[4]-r.z)*ppm<=2?old[4]:r.z;
   // A new narrower through path must always have its own evidence.
   const replacement=r.blind?['blind',d,u,v,z,r.entry]:['hole',d,u,v];
   if(old?.at(-1)==='Z')replacement.push('Z');
   proposed.push({old,replacement});
  }
  if(proposed.length!==rings.length||used.size!==nearby.length)continue;
  const modified=proposed.filter(p=>JSON.stringify(p.old)!==JSON.stringify(p.replacement));
  if(!modified.length)continue;
  for(const {old,replacement} of modified){
   if(old)ops[ops.indexOf(old)]=replacement;
   else ops.push(replacement);
  }
  changes.push({center_px:g.center,rings,center_mm:[u,v]});
 }
 if(!changes.length||ops.length>32)return skip;
 const next={...plan,ops,unresolved:[...list(plan.unresolved),
  'По стенкам и дну предложены глухие вырезы. Сверь ось, вход, глубину и диаметры с исходными надписями.']};
 if(wall113(next).issues.length)return skip;
 return {plan:next,changed:true,evidence:{code:'SECTION_DEPTH',review_only:true,pixel_estimate:true,view:layout.plan,changes}};
}
