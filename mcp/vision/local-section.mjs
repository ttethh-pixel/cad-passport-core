import {profile} from './profiles.mjs';
import {ink} from './graphics.mjs';
import {wall113} from './wall113.mjs';

const list=v=>Array.isArray(v)?v:[];
const pos=v=>Number.isFinite(v)&&v>0&&v<=1e6;
const pair=v=>list(v).length===2&&Number.isFinite(v[0])&&Number.isFinite(v[1]);
const near=(a,b,t=3)=>Math.abs(a-b)<=t;
const round=x=>Math.round(x*1e5)/1e5;
const face=v=>v==='min'||v==='max';

// A centre test is not sufficient. Any contact with a side of a recess
// means that different parts of the cutter may see different entry planes.
function coverage(poly,x,y,r){
 let inside=false;
 for(const [i,[a,b]] of poly.entries()){
  const [c,d]=poly[(i+1)%poly.length],u=c-a,v=d-b;
  const t=Math.min(1,Math.max(0,((x-a)*u+(y-b)*v)/(u*u+v*v)));
  if(Math.hypot(x-a-u*t,y-b-v*t)<=r+1e-7)return null;
  if((b>y)!==(d>y)&&x<a+u*(y-b)/v)inside=!inside;
 }
 return inside;
}

// Model the same Z limits as compiler.mjs. A pocket starts at the current
// bounding face, which need not be the first solid surface at the bore.
function stockModel(plan){
 const [base,...rest]=list(plan?.ops);
 if(!Array.isArray(base)||rest.length>31||!rest.every(Array.isArray))return;
 const block=base[0]==='block';
 if(!(block&&base.length===4||base[0]==='cylinder'&&base.length===3)||!base.slice(1).every(pos))return;
 const w=base[1],h=block?base[2]:w,t=base.at(-1);
 const inside=(x,y,r)=>block?Math.abs(x)+r<w/2&&Math.abs(y)+r<h/2:Math.hypot(x,y)+r<w/2;
 const bounds=[-t/2,t/2],steps=[],drills=[];
 for(const row of rest){
  const [type,a,b,c]=row;
  if(!pos(a))return;
  if(type==='hole'||type==='blind'){
   const n=type==='hole'?4:6;
   if(!(row.length===n||row.length===n+1&&row[n]==='Z')||!pair([b,c])||!inside(b,c,a/2)||
      n===6&&(!pos(row[4])||!face(row[5])))return;
   drills.push(row);
   continue;
  }
  if(drills.length||steps.length>=8||!['pocket','boss'].includes(type)||row.length!==4||!face(c))return;
  try{profile({points:b});}catch{return;}
  if(!b.every(([x,y])=>inside(x,y,0)))return;
  const k=Number(c==='max'),add=type==='boss',start=bounds[k];
  const end=start+(k?1:-1)*(add?a:-a);
  if(add)bounds[k]=end;
  else if(a>=bounds[1]-bounds[0])return;
  steps.push({poly:b,k,start,end,add});
 }
 if(!steps.length||!drills.length)return;
 const dims=[w,h,bounds[1]-bounds[0]];
 if(plan.size_mm!=null&&dims.some((n,i)=>{
  const key='XYZ'[i],size=plan.size_mm;
  const actual=Array.isArray(size)?size[i]:size[key]??size[key.toLowerCase()];
  return !pos(actual)||!near(actual,n,.02);
 }))return;
 function section(row){
  const [,d,x,y]=row,local=[-t/2,t/2];
  if(drills.some(q=>q!==row&&Math.hypot(q[2]-x,q[3]-y)<=(q[1]+d)/2))return;
  for(const {poly,k,add,start,end} of steps){
   const covered=coverage(poly,x,y,d/2);
   if(covered===null)return;
   if(!covered)continue;
   if(add&&!near(start,local[k],1e-7))return;
   local[k]=add?end:k?Math.min(local[k],end):Math.max(local[k],end);
   if(local[0]>=local[1])return;
  }
  return local;
 }
 return {section,dims,bounds,drills};
}

function rim(src,x,y,r){
 if(!src?.data||r<6||r>600)return false;
 let hits=0,noise=0;
 for(let i=0;i<96;i++){
  const angle=i*Math.PI/48;
  const at=d=>ink(src,x+d*Math.cos(angle),y+d*Math.sin(angle));
  if(at(r-1)||at(r)||at(r+1))hits++;
  if(at(r-3)||at(r+3))noise++;
 }
 return hits>=76&&noise<48;
}

function floorProof(view,u,r,top,bottom){
 const lo=u-r,hi=u+r,tol=Math.min(r*.25,3);
 const edges=list(view.boundaries).slice(0,256).filter(e=>e?.id!=null&&pair(e.interval_px)&&
  Number.isFinite(e.coordinate_px)&&e.interval_px[1]-e.interval_px[0]>=6);
 if(list(view.axes_px).some(x=>near(x,lo,tol)||near(x,hi,tol)))return [];
 const rail=(x,side)=>edges.filter(e=>e.axis==='y'&&near(e.coordinate_px,x,tol)&&
  (e.material_side?e.material_side===side:e.layer==='hidden'));
 const a=rail(lo,'min'),b=rail(hi,'max'),out=[];
 if(a.length>8||b.length>8)return [];
 const floors=edges.filter(e=>e.axis==='x'&&near(e.interval_px[0],lo,tol)&&near(e.interval_px[1],hi,tol));
 for(const l of a)for(const h of b){
  if(l.id===h.id||!l.interval_px.every((v,i)=>near(v,h.interval_px[i])))continue;
  const [start,end]=l.interval_px.map((v,i)=>(v+h.interval_px[i])/2);
  const above=near(start,top),below=near(end,bottom);
  if(above&&below)return [{conflict:true}];
  if(!above&&!below)continue;
  const z=above?end:start;
  if(z<=top+4||z>=bottom-4)continue;
  const entry=above?'max':'min';
  for(const f of floors){
   if(!near(f.coordinate_px,z)||!(f.material_side?f.material_side===entry:f.layer==='hidden'))continue;
   out.push({view:view.id,entry,depth_px:above?z-top:bottom-z,floor:f.id,walls:[l.id,h.id]});
  }
 }
 return out;
}

export function localSection116(sheet,plan,links=[],src){
 const skip={plan,changed:false,evidence:null};
 if((plan?.frame??'plan')!=='plan'||[plan?.evidence,plan?.constraints].some(a=>a!=null&&(!Array.isArray(a)||a.length)))return skip;
 const stock=stockModel(plan),layout=sheet?.roles?.layout;
 if(!stock||layout?.status!=='candidate')return skip;
 const views=['plan','front','side'].map(k=>list(sheet.material?.views).find(v=>v?.id===layout[k]));
 if(!views.every(v=>v?.id&&list(v.box).length===4&&v.box.every(Number.isFinite)&&pos(v.box[2])&&pos(v.box[3])&&
  !list(sheet.roles.views).some(q=>q?.id===v.id&&q.isometric))||new Set(views.map(v=>v.id)).size!==3)return skip;
 const {dims,bounds,drills}=stock,[w,h,height]=dims;
 const [faceView,front,side]=views,[x,y,a,b]=faceView.box,ppm=(a/w+b/h)/2;
 if(!pos(ppm)||ppm<2||!near(x,front.box[0],4)||!near(a,w*ppm,4)||!near(b,h*ppm,4)||
    !near(front.box[2],a,4)||!near(side.box[2],b,4)||!near(front.box[3],height*ppm,4)||!near(side.box[3],height*ppm,4))return skip;
 const labels=list(links?.links??links);
 if(labels.some(l=>l?.kind==='overall'&&['X','Y','Z'].includes(l.axis)&&!near(l.nominal_mm,dims['XYZ'.indexOf(l.axis)],.02)))return skip;
 const ops=plan.ops.slice(),changes=[],warnings=[];
 for(const row of drills){
  const [,d,cx,cy]=row,local=stock.section(row);
  if(!local||d*ppm<10)continue;
  const op=ops.indexOf(row)+1;
  const offset=entry=>entry==='max'?bounds[1]-local[1]:local[0]-bounds[0];
  const span=local[1]-local[0];
  if(row[0]==='blind'&&(row[4]<=offset(row[5])||row[4]>=offset(row[5])+span))warnings.push(op);
  const u=x+a/2+cx*ppm,v=y+b/2-cy*ppm,r=d*ppm/2;
  const nearby=q=>(q?.view_id??q?.view)===faceView.id&&pair(q.center_px)&&Math.hypot(q.center_px[0]-u,q.center_px[1]-v)<=3;
  const anchors=labels.filter(l=>nearby(l)&&pos(l.diameter_mm));
  const holes=[...list(sheet.material?.bores),...list(sheet.axial?.hypotheses).filter(q=>q?.normal==='Z')].filter(nearby);
  if(list(sheet.material?.conflicts).some(nearby)||anchors.some(l=>!near(l.diameter_mm,d,.02))||
     holes.some(q=>q.kind!=='blind_bore'||!near(q.diameter_px,2*r))||!anchors.length&&!holes.length&&!rim(src,u,v,r))continue;
  const depths=[...new Set(anchors.map(q=>q.depth_mm).filter(v=>v!=null))];
  if(depths.length>1||depths.length&&!pos(depths[0]))continue;
  const cross=side.box[0]+side.box[2]/2;
  const proof=(view,p)=>floorProof(view,p,r,view.box[1]+offset('max')*ppm,view.box[1]+view.box[3]-offset('min')*ppm);
  const hits=[...proof(front,u),...proof(side,cross+cy*ppm),...(Math.abs(cy*ppm)>1?proof(side,cross-cy*ppm):[])];
  const first=hits[0];
  if(!first||hits.some(e=>e.conflict||e.entry!==first.entry||!near(e.depth_px,first.depth_px)))continue;
  const agreed=[...new Map(hits.map(e=>[e.view,e])).values()];
  if(!depths.length&&agreed.length<2||depths.length&&hits.some(e=>!near(e.depth_px,depths[0]*ppm)))continue;
  const {entry}=first,gap=offset(entry);
  const measured=agreed.reduce((sum,e)=>sum+e.depth_px,0)/agreed.length;
  // The earlier wall detectors measure from the outer silhouette. Reject
  // an independent observation of a different floor or the opposite entry.
  if(holes.some(q=>[q,...list(q.evidence)].some(e=>e?.entry!=null&&e.entry!==entry||
    e?.depth_px!=null&&!near(e.depth_px,measured+gap*ppm,4))))continue;
  // Never add the gap twice to a plan already expressed from the envelope.
  const old=row[0]==='blind'&&row[5]===entry?row[4]:null;
  if(old!=null&&(depths.length?near(old-gap,depths[0],1e-6):near((old-gap)*ppm,measured,2)))continue;
  const physical=depths[0]??(old!=null&&near(old*ppm,measured,2)?old:round(measured/ppm));
  if(!pos(physical)||physical>=span)continue;
  const depth=round(gap+physical);
  const replacement=['blind',d,cx,cy,depth,entry];
  if(row.at(-1)==='Z')replacement.push('Z');
  ops[op-1]=replacement;
  changes.push({op,entry,local_z_mm:local,entry_offset_mm:round(gap),material_depth_mm:physical,
   depth_mm:depth,remaining_mm:round(span-physical),proof:agreed,pixel_estimate:!depths.length&&physical!==old});
 }
 const uncertain=warnings.filter(op=>!changes.some(c=>c.op===op));
 if(!changes.length&&!uncertain.length)return skip;
 const evidence={code:'LOCAL_SECTION',review_only:true,changes,unresolved_ops:uncertain};
 if(uncertain.length)evidence.advice='Сверь вход и дно отверстий в операциях '+uncertain.join(', ')+'. По местному сечению вырез не задевает материал или выходит насквозь.';
 if(!changes.length)return {...skip,evidence};
 const next={...plan,ops,unresolved:[...list(plan.unresolved),'Сверь местную глубину отверстия и отступ до входа от крайней плоскости заготовки.']};
 return wall113(next).issues.length?skip:{plan:next,changed:true,evidence};
}
