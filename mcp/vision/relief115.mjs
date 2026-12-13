import {ink} from './graphics.mjs';
import {wall113} from './wall113.mjs';

const list=a=>Array.isArray(a)?a:[];
const positive=n=>Number.isFinite(n)&&n>0;
const point=a=>list(a).length===2&&a.every(Number.isFinite);
const near=(a,b,t=3)=>Math.abs(a-b)<=t;
const same=(a,b)=>a.every((x,i)=>near(x,b[i]));
const span=e=>e.interval_px;
const at=e=>e.coordinate_px;
const round=n=>Math.round(n*10000)/10000;
const visible=e=>['outer','inner'].includes(e.layer);
function lines(view,axis){
 return list(view.boundaries).slice(0,256).filter(e=>e?.axis===axis&&Number.isFinite(at(e))&&
  (visible(e)||e.layer==='hidden')&&point(span(e))&&span(e)[1]-span(e)[0]>=8);
}

// Require all four sides to end at the four corners. Crossing centre lines,
// hatching and the segment of a longer edge do not close a loop.
function loops(view){
 const [x,y,w,h]=view.box,hs=lines(view,'x'),vs=lines(view,'y'),result=[];
 for(const top of hs){
  const [l,r]=span(top);
  if(l<=x+6||r>=x+w-6||at(top)<=y+6||r-l<14)continue;
  for(const bottom of hs){
   if(at(bottom)>=y+h-6||at(bottom)-at(top)<14||!same(span(bottom),[l,r]))continue;
   const rect=[l,r,at(top),at(bottom)];
   if(result.some(v=>same(v,rect)))continue;
   if([l,r].every(u=>vs.some(e=>near(at(e),u)&&same(span(e),rect.slice(2))))){
    result.push(rect);
    if(result.length>=16)return result;
   }
  }
 }
 return result;
}

// On the profile, exterior ledges below a raised cap are visible along the
// base but absent at the tip. A cavity instead has a floor bounded by two
// hidden walls, or section hatching *outside* its two walls.
function elevation(view,limits,src){
 const [x,y,w,h]=view.box,[a,b]=limits;
 if(a<x+7||b>x+w-7)return [];
 const hs=lines(view,'x'),vs=lines(view,'y'),rows=[];
 const covers=(level,u,v)=>hs.some(e=>visible(e)&&near(at(e),level)&&span(e)[0]<=u+3&&span(e)[1]>=v-3);
 const shoulders=z=>covers(z,x,a)&&covers(z,b,x+w);
 const clear=(z,u,v)=>{
  if(hs.some(e=>near(at(e),z)&&Math.min(span(e)[1],v)-Math.max(span(e)[0],u)>4))return false;
  if(!src?.data)return true;
  let hits=0;
  for(let i=1;i<10;i++)if([-1,0,1].some(d=>ink(src,u+(v-u)*i/10,z+d)))hits++;
  return hits<=2;
 };
 const lefts=vs.filter(e=>near(at(e),a)),rights=vs.filter(e=>near(at(e),b));
 // Dense repeated strokes cannot be reliably assigned to wall pairs.
 if(lefts.length>16||rights.length>16)return [];
 for(const left of lefts){
  for(const right of rights.filter(e=>same(span(e),span(left)))){
   const [lo,hi]=span(left),top=near(lo,y),bottom=near(hi,y+h);
   if(top===bottom||lo<y-3||hi>y+h+3)continue;
   const edge=top?y:y+h,level=top?hi:lo,depth=Math.abs(edge-level);
   if(depth<8||h-depth<8)continue;
   const add=kind=>rows.push({kind,entry:top?'max':'min',depth,edge,level,view:view.id});
   const cap=hs.some(e=>visible(e)&&near(at(e),edge)&&same(span(e),limits));
   if(cap&&visible(left)&&visible(right)&&shoulders(level)&&clear(edge,x,a-3)&&clear(edge,b+3,x+w)&&
      (!left.material_side||left.material_side==='max')&&(!right.material_side||right.material_side==='min'))add('boss');
   if(!shoulders(edge))continue;
   for(const floor of hs.filter(e=>near(at(e),level)&&same(span(e),limits))){
    const hidden=[left,right,floor].every(e=>e.layer==='hidden'&&!e.material_side);
    const cut=left.material_side==='min'&&right.material_side==='max'&&floor.material_side===(top?'max':'min');
    if(hidden||cut)add('pocket');
   }
  }
 }
 return rows;
}
function rectangle(points,w,h,box){
 if(list(points).length!==4||!points.every(point))return;
 const [x,y,a,b]=box;
 const q=points.map(([u,v])=>[x+a*(.5+u/w),y+b*(.5-v/h)]);
 const [l,r,t,d]=[0,1].flatMap(i=>[Math.min(...q.map(p=>p[i])),Math.max(...q.map(p=>p[i]))]);
 if(!q.every(([u,v],i)=>{
  const [s,z]=q[(i+1)%4];
  return (near(u,l)||near(u,r))&&(near(v,t)||near(v,d))&&(near(u,s)!==near(v,z));
 })||new Set(q.map(([u,v])=>[u>(l+r)/2,v>(t+d)/2].join())).size!==4)return;
 return [l,r,t,d];
}

export function relief115(sheet,plan,links=[],src){
 const skip={plan,changed:false,evidence:null};
 const [stock,...tail]=list(plan?.ops);
 const lay=sheet?.roles?.layout;
 if(lay?.status!=='candidate'||!Array.isArray(stock)||stock.length!==4||stock[0]!=='block'||
  !stock.slice(1).every(positive)||(plan.frame??'plan')!=='plan'||tail.length>30||
  [plan.evidence,plan.constraints].some(a=>a!=null&&(!Array.isArray(a)||a.length)))return skip;
 const [,w,h,t]=stock,existing=tail.filter(o=>['pocket','boss'].includes(o?.[0]));
 if(existing.length>1||tail.some(o=>!Array.isArray(o)||!(existing.includes(o)||
   o[0]==='hole'&&positive(o[1])&&point(o.slice(2,4))&&(o.length===4||o.length===5&&o[4]==='Z'))))return skip;
 const prior=existing[0];
 if(prior&&(prior.length!==4||!positive(prior[1])||!['min','max'].includes(prior[3])))return skip;
 const views=['plan','front','side'].map(k=>list(sheet.material?.views).find(v=>v?.id===lay[k]));
 if(!views.every(v=>v?.id&&list(v.box).length===4&&v.box.every(Number.isFinite)&&v.box[2]>0&&v.box[3]>0&&
    !list(sheet.roles.views).some(r=>r?.id===v.id&&r.isometric))||
    new Set(views.map(v=>v.id)).size!==3)return skip;
 const [face,front,side]=views,[x,y,a,b]=face.box;
 const ppm=(a/w+b/h)/2;
 if(ppm<2||!Number.isFinite(ppm)||!near(a,w*ppm,4)||!near(b,h*ppm,4)||
    !near(front.box[0],x,4)||!near(front.box[2],a,5)||!near(side.box[2],b,5)||
    !near(front.box[1],side.box[1],5)||!near(front.box[3],side.box[3],5))return skip;
 const draft=prior&&rectangle(prior[2],w,h,face.box);
 if(prior&&!draft)return skip;
 const options=loops(face).filter(([l,r,u,v])=>!draft||same([l,r],draft)&&
  (same([u,v],draft.slice(2))||same([2*y+b-v,2*y+b-u],draft.slice(2))));
 const unresolved=()=>({...skip,evidence:{code:'RELIEF_UNRESOLVED',view:face.id,review_only:true,
  advice:'Сверь карман или выступ по замкнутому контуру, штриховке и высоте дна на двух видах.'}});
 if(options.length!==1)return prior||options.length?unresolved():skip;
 if(list(links).some(q=>q?.kind==='overall'&&['X','Y'].includes(q.axis)&&positive(q.nominal_mm)&&
    !near(q.nominal_mm,q.axis==='X'?w:h,Math.max(.02,.0001*q.nominal_mm))))return unresolved();
 const rect=options[0],[l,r,u,v]=rect;
 // A missing feature away from the midplane has an unresolved Y sign.
 if(!prior&&!near((u+v)/2,y+b/2,1))return unresolved();
 const main=elevation(front,[l,r],src);
 const cross=[[u-y,v-y],[b-v+y,b-u+y]].flatMap(pair=>elevation(side,pair.map(z=>side.box[0]+z),src));
 const matches=main.filter(f=>cross.some(s=>f.kind===s.kind&&f.entry===s.entry&&near(f.depth,s.depth)));
 const hit=matches[0];
 if(!hit||[...main,...cross].some(s=>s.kind!==hit.kind||s.entry!==hit.entry||!near(s.depth,hit.depth)))return unresolved();
 const total=front.box[3],boss=hit.kind==='boss';
 const zLinks=list(links).filter(z=>[front.id,side.id].includes(z?.view_id)&&z.axis==='Z'&&positive(z.nominal_mm));
 const labels=zLinks.filter(z=>z.kind==='step'&&list(z.anchors).length===2&&z.anchors.every(point)&&
   same(z.anchors.map(p=>p[1]).sort((m,n)=>m-n),[hit.edge,hit.level].sort((m,n)=>m-n)));
 if(labels.some(z=>!near(z.nominal_mm*ppm,hit.depth)||z.nominal_mm!==labels[0].nominal_mm)||
   zLinks.some(z=>z.kind==='overall'&&!near(z.nominal_mm*ppm,total)))return unresolved();
 const nominal=labels[0]?.nominal_mm??(prior&&near(prior[1]*ppm,hit.depth)?prior[1]:null);
 const depth=nominal??round(hit.depth/ppm);
 if(!near(t*ppm,total)&&!near(t*ppm,total-hit.depth))return unresolved();
 if(!prior&&!boss&&!near(t*ppm,total))return unresolved();
 const base=near(t*ppm,total)?(boss?round(t-depth):t):(boss?t:round(t+depth));
 if(!positive(base)||(!boss&&depth>=base))return unresolved();
 const dims=plan.size_mm;
 if(dims!=null){
  const [dx,dy,dz]=Array.isArray(dims)?dims:['X','Y','Z'].map(k=>dims[k]??dims[k.toLowerCase()]);
  if(dx!==w||dy!==h||!positive(dz)||!near(dz*ppm,total,4)&&dz!==t&&!(prior?.[0]==='boss'&&near(dz,t+prior[1],.01)))return unresolved();
 }
 const width=round((r-l)/ppm),height=round((v-u)/ppm),cx=round(((l+r)/2-x-a/2)/ppm);
 const points=prior?.[2]??[[cx-width/2,-height/2],[cx+width/2,-height/2],[cx+width/2,height/2],[cx-width/2,height/2]];
 if(points.some(([px,py])=>Math.abs(px)>=w/2||Math.abs(py)>=h/2))return unresolved();
 const [xs,ys]=[0,1].map(i=>points.map(p=>p[i]));
 for(const o of tail)if(o[0]==='hole'){
  const [,d,px,py]=o;
  if(Math.hypot(Math.max(Math.min(...xs)-px,px-Math.max(...xs),0),Math.max(Math.min(...ys)-py,py-Math.max(...ys),0))<=d/2)return unresolved();
 }
 const op=[hit.kind,depth,points,hit.entry];
 const ops=[['block',w,h,base],...(prior?tail.map(o=>o===prior?op:o):[...tail,op])];
 const size_mm=[w,h,boss?round(base+depth):base];
 const changed=JSON.stringify(plan.ops)!==JSON.stringify(ops);
 const evidence={code:changed?'RELIEF_PROPOSAL':'RELIEF_CONFIRMED',kind:hit.kind,entry:hit.entry,depth_mm:depth,
  views:views.map(v=>v.id),bounds_px:rect,depth_px:hit.depth,review_only:true,pixel_estimate:!nominal||!prior};
 if(!changed)return {...skip,evidence};
 const next={...plan,ops,size_mm,unresolved:[...list(plan.unresolved),
  'Сверить по чертежу высоту, номиналы, направление и контур выступа или кармана.']};
 return wall113(next).issues.length?unresolved():{plan:next,changed:true,evidence};
}
