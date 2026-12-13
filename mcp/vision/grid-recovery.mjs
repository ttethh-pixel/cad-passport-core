import {ink} from './graphics.mjs';
import {wall113} from './wall113.mjs';

const list=x=>Array.isArray(x)?x:[];
const positive=x=>Number.isFinite(x)&&x>0&&x<=1e6;
const pair=p=>list(p).length===2&&Number.isFinite(p[0])&&Number.isFinite(p[1]);
const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
const near=(a,b,t=3)=>Math.abs(a-b)<=t;
const directions=Array.from({length:64},(_,i)=>[Math.cos(i*Math.PI/32),Math.sin(i*Math.PI/32)]);

function face(sheet){
 const layout=sheet?.roles?.layout,id=layout?.plan;
 if(!id||layout.status!=='candidate')return;
 const box=list(sheet.material?.views).find(v=>v?.id===id)?.box;
 if(list(box).length!==4||!Array.from(box).every(Number.isFinite)||!box.slice(2).every(positive))return;
 return {id,box};
}

// Full-resolution chord pairs survive loss of small concentric rims during
// page downsampling. Require strong ink all around and clear space on both
// sides of the stroke. Dense hatching cannot trigger an unbounded search.
function rings(src,[x,y,w,h]){
 if(!src?.data||x<0||y<0||x+w>src.width||y+h>src.height||
    Math.min(w,h)<32||w*h>2200000)return [];
 const hits=[],limit=Math.min(120,.24*Math.min(w,h));
 let budget=120000;
 for(let v=Math.ceil(y+8);v<y+h-8;v++){
  const runs=[];
  let start;
  for(let u=Math.ceil(x);u<x+w;u++){
   if(ink(src,u,v,115)){start??=u;continue;}
   if(start===undefined)continue;
   if(u-start<=6)runs.push((u-1+start)/2);
   start=undefined;
  }
  if(runs.length>96)continue;
  for(let i=0;i<runs.length;i++)for(let j=i+1;j<runs.length;j++){
   const r=(runs[j]-runs[i])/2,u=runs[i]+r;
   if(r>limit)break;
   if(r<7||Math.min(u-x,x+w-u,v-y,y+h-v)<r+2)continue;
   if(--budget<0)return [];
   if(!ink(src,u,v-r)||!ink(src,u,v+r))continue;
   let n=0,noise=0;
   for(const [a,b] of directions){
    if(ink(src,u+a*r,v+b*r))n++;
    if(ink(src,u+a*(r-3),v+b*(r-3)))noise++;
    if(ink(src,u+a*(r+3),v+b*(r+3)))noise++;
    if(noise>44)break;
   }
   if(n>=57&&noise<=44)hits.push({p:[u,v],r,score:n-noise*.2});
   if(hits.length>512)return [];
  }
 }
 const centers=[];
 for(const {p,r} of hits.sort((a,b)=>b.score-a.score)){
  const center=centers.find(c=>distance(c.p,p)<=2.5);
  if(!center)centers.push({p,radii:[r]});
  else if(!center.radii.some(d=>near(r,d)))center.radii.push(r);
 }
 for(const c of centers)c.radii.sort((a,b)=>a-b);
 return centers.length<=48?centers:[];
}

// Summarise only regular rows. Two coaxial rings are a prompt to check a
// shoulder, never proof of which face was drilled or how deep.
export function gridBrief(sheet,src){
 const f=face(sheet);
 if(!f)return '';
 const centers=rings(src,f.box),rows=[];
 const [x,y,w,h]=f.box;
 for(const i of [0,1])for(const c of centers){
  const sign=i?-1:1;
  const line=centers.filter(t=>near(c.p[1-i],t.p[1-i],2)&&c.radii.length===t.radii.length&&
   c.radii.every((r,k)=>near(r,t.radii[k],1.5))).sort((a,b)=>sign*(a.p[i]-b.p[i]));
  if(line.length<2||line[0]!==c)continue;
  const pitch=sign*(line.at(-1).p[i]-c.p[i])/(line.length-1);
  if(pitch<=2*c.radii.at(-1)+2||line.some((t,j)=>!near(t.p[i],c.p[i]+sign*pitch*j)))continue;
  rows.push(['XY'[i],line.length,Math.round(c.p[0]-x-w/2),Math.round(y+h/2-c.p[1]),
   Math.round(pitch),c.radii.map(r=>Math.round(2*r))]);
 }
 if(!rows.length||rows.length>6)return '';
 return 'Вид '+f.id+' '+Math.round(w)+'×'+Math.round(h)+' px. Ряды окружностей в пикселях [направление,число,X,Y первого центра от середины,шаг,Ø] (+X вправо, +Y вверх) '+
  JSON.stringify(rows)+'. Сверь размеры в мм по надписям, направление Y, сквозность и глубину ступеней по разрезу.';
}

// Recover stations using drawing nominals only. Pixel positions determine
// integer indices, never pitch in millimetres. A single known off-centre
// station can determine pitch only if the whole row is mirror symmetric.
function axisSolutions(cuts,axis,marks,span,d,ppm){
 const stations=[];
 for(const a of marks.slice().sort((a,b)=>a-b)){
  if(!near(a,stations.at(-1)))stations.push(a);
 }
 const n=stations.length;
 if(stations.some((a,j)=>j&&a-stations[j-1]<7))return [];
 const solutions=[];
 for(const offset of [0,-span/2,span/2])for(const sign of [1,-1]){
  const known=new Map();
  let conflict=false;
  for(const op of cuts){
   const a=sign*op[2+axis]+offset;
   const j=stations.findIndex(t=>near(a*ppm,t));
   if(j<0||known.has(j)&&!near(known.get(j),a,1e-8)){conflict=true;break;}
   known.set(j,a);
  }
  if(conflict)continue;
  const [i,j]=[Math.min(...known.keys()),Math.max(...known.keys())];
  const first=known.get(i);
  const pitch=n===1?0:i!==j?(known.get(j)-first)/(j-i):first/(i-(n-1)/2);
  if(n>1&&(!positive(pitch)||pitch<=d))continue;
  const levels=stations.map((_,k)=>first+(k-i)*pitch||0);
  if(levels.some((a,k)=>!near(a*ppm,stations[k])||2*Math.abs(a)+d>=span||
    known.has(k)&&!near(known.get(k),a,1e-8)))continue;
  solutions.push({levels,pitch,offset,sign});
 }
 return solutions;
}

export function gridRecovery(sheet,plan,links=[],src){
 const skip={plan,changed:false,evidence:null},f=face(sheet),ops=list(plan?.ops);
 if(!f||ops.length<2||ops.length>=32||(plan.frame??'plan')!=='plan'||
    [plan.evidence,plan.constraints].some(v=>v!=null&&(!Array.isArray(v)||v.length)))return skip;
 const [base,...cuts]=ops;
 if(!Array.isArray(base)||base.length!==4||base[0]!=='block'||!Array.from(base).slice(1).every(positive))return skip;
 const [,w,h,t]=base,size=plan.size_mm;
 if(size!=null&&(Array.isArray(size)&&size.length!==3||[w,h,t].some((d,i)=>
   d!==(Array.isArray(size)?size[i]:size['XYZ'[i]]??size['xyz'[i]]))))return skip;
 const [kind,d,,,depth,entry]=list(cuts[0]),blind=kind==='blind',len=blind?6:4;
 if(!positive(d)||!['hole','blind'].includes(kind)||blind&&(!positive(depth)||depth>=t||!['min','max'].includes(entry))||
   cuts.some(o=>!Array.isArray(o)||o[0]!==kind||o[1]!==d||!pair(o.slice(2,4))||
   o.length!==len&&!(o.length===len+1&&o[len]==='Z')||blind&&(o[4]!==depth||o[5]!==entry)))return skip;
 const [x,y,a,b]=f.box,ppm=(a/w+b/h)/2;
 if(!positive(ppm)||Math.abs(a/w-b/h)>.025*ppm||d*ppm<9)return skip;
 const local=o=>o?.view===f.id;
 const bores=list(sheet.material.bores).filter(local),want=blind?'blind_bore':'through_bore';
 if(bores.length<=cuts.length||bores.length>31||list(sheet.material.conflicts).some(local)||
   list(sheet.axial?.hypotheses).some(o=>local(o)&&o.kind!==want))return skip;
 const layout=sheet.roles.layout;
 for(const bore of bores){
  if(bore.kind!==want||!pair(bore.center_px)||!positive(bore.diameter_px)||
    !near(bore.diameter_px,d*ppm,Math.max(3,.05*d*ppm))||
    !list(bore.evidence).some(e=>e?.view&&e.view!==f.id&&[layout.front,layout.side].includes(e.view)&&e.kind===want)||
    bore.evidence.some(e=>e?.kind!==want||blind&&(e.entry!==entry||!near(e.depth_px,depth*ppm))))return skip;
 }
 const anchors=[...list(links?.links??links),...list(sheet.dimensions?.links).filter(l=>l?.status==='candidate'&&positive(l.nominal_mm))];
 for(const l of anchors){
  if(l?.kind==='overall'&&['X','Y','Z'].includes(l.axis)&&!near(l.nominal_mm,[w,h,t]['XYZ'.indexOf(l.axis)],.02))return skip;
  if(l?.view_id!==f.id||!['diameter','radius'].includes(l.kind))continue;
  if(!pair(l.center_px)||!bores.some(o=>distance(o.center_px,l.center_px)<=4)||
    !near(l.diameter_mm??l.nominal_mm*(l.kind==='radius'?2:1),d,.02)||
    l.quantity>1&&l.quantity!==bores.length||l.depth_mm!=null&&(!blind||!near(l.depth_mm,depth,.02)))return skip;
 }
 // A second concentric contour can indicate an unmodelled shoulder.
 if(rings(src,f.box).some(r=>r.radii.length>1&&bores.some(o=>distance(o.center_px,r.p)<=3)))return skip;
 const marks=bores.map(({center_px:[u,v]})=>[u-x-a/2,y+b/2-v]);
 const X=axisSolutions(cuts,0,marks.map(p=>p[0]),w,d,ppm);
 const Y=axisSolutions(cuts,1,marks.map(p=>p[1]),h,d,ppm);
 let unique;
 for(const u of X)for(const v of Y){
  if(u.levels.length*v.levels.length!==bores.length)continue;
  const points=u.levels.flatMap(p=>v.levels.map(q=>[p,q]));
  if(points.some(([p,q])=>marks.filter(m=>distance(m,[p*ppm,q*ppm])<=3).length!==1))continue;
  const initial=cuts.map(o=>[u.sign*o[2]+u.offset||0,v.sign*o[3]+v.offset||0]);
  if(initial.some((p,i)=>initial.slice(0,i).some(q=>distance(p,q)<1e-8)))continue;
  const extra=points.filter(p=>!initial.some(q=>distance(p,q)<1e-8));
  if(initial.length+extra.length!==points.length)continue;
  if(unique){
   if(points.some((p,i)=>distance(p,unique.points[i])>1e-8))return skip;
   continue;
  }
  unique={points,initial,extra,u,v};
 }
 if(!unique)return skip;
 const {initial,extra,u,v}=unique;
 const rows=initial.concat(extra).map(([p,q],i)=>[kind,d,p,q,...(cuts[i]??cuts[0]).slice(4)]);
 const proposed={...plan,ops:[base,...rows],unresolved:[...list(plan.unresolved),
  'Сверь базу, шаг, количество и глубину восстановленного массива с размерными выносками.']};
 if(wall113(proposed).issues.length)return skip;
 return {plan:proposed,changed:true,evidence:{code:'GRID_RECOVERED',view:f.id,count:rows.length,
  added:extra.length,pitch_mm:[u.pitch,v.pitch],offset_mm:[u.offset,v.offset],sign:[u.sign,v.sign],review_only:true}};
}
