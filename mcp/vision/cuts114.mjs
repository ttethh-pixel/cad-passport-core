// Read-only alternative for an unusable plate drill plan. Require an
// inventory of every rim AND its depth evidence in another projection.
import {wall113} from './wall113.mjs';
import {ink} from './graphics.mjs';
const arr=x=>Array.isArray(x)?x:[];
const pos=x=>Number.isFinite(x)&&x>0;
const pt=x=>arr(x).length===2&&Number.isFinite(x[0])&&Number.isFinite(x[1]);
const empty=x=>x==null||Array.isArray(x)&&!x.length;
const dist=(x,y)=>Math.hypot(x[0]-y[0],x[1]-y[1]);
const round=x=>Math.round(x*1000)/1000;

// Verify a second circular contour, a shoulder and a pair of walls on
// either side of the shoulder. Reject multiple possible floors or rings.
function counter(src,p,r,box){
 if(!src?.data||r<13||r>240||!box)return;
 const [x,y]=p,[,top,,h]=box;
 if(h<24||h>2500)return;
 const radii=[];
 for(let q=6;q<=r-5;q++){
  let n=0;
  for(let i=0;i<96;i++){
   const a=i*Math.PI/48;
   if(ink(src,x+q*Math.cos(a),y+q*Math.sin(a)))n++;
  }
  if(n>=62)radii.push(q);
 }
 if(!radii.length||radii.at(-1)-radii[0]>4)return;
 const q=(radii.at(-1)+radii[0])/2;
 const floors=[];
 for(let j=7;j<h-7;j++){
  let n=0;
  for(let k=2-r;k<=r-2;k++)if(ink(src,x+k,top+j))n++;
  if(n>.48*(2*r-3)&&!ink(src,x+r+6,top+j)&&!ink(src,x-r-6,top+j))floors.push(j);
 }
 if(!floors.length||floors.at(-1)-floors[0]>3)return;
 const z=(floors.at(-1)+floors[0])/2;
 function walls(radius,lo,hi){
  return [-1,1].every(sign=>{
   const u=x+sign*radius;
   let n=0;
   for(let j=Math.ceil(lo)+3;j<hi-3;j++)if([-1,0,1].some(k=>ink(src,u+k,top+j)))n++;
   return n>.32*(hi-lo-6);
  });
 }
 const above=walls(r,0,z)&&walls(q,z,h),below=walls(q,0,z)&&walls(r,z,h);
 if(above===below)return;
 return {inner:2*q,depth:above?z:h-z,entry:above?'max':'min'};
}
function outline(base,w,h,t,ppm){
 if(base[0]==='block')return ['block',w,h,t];
 const points=base[2];
 if(base[0]!=='profile'||arr(points).length<3||points.length>80||!points.every(pt))return;
 const [a,b]=[0,1].map(i=>2*Math.max(...points.map(p=>Math.abs(p[i]))));
 if(!pos(a)||!pos(b)||Math.abs(a-w*ppm)>4||Math.abs(b-h*ppm)>4)return;
 return ['profile',t,points.map(([x,y])=>[round(x*w/a),round(y*h/b)])];
}
function containsDisk(body,x,y,r){
 if(body[0]==='block')return Math.abs(x)+r<body[1]/2&&Math.abs(y)+r<body[2]/2;
 const points=body[2];
 let inside=false;
 for(let i=0;i<points.length;i++){
  const [a,b]=points[i],[u,v]=points[(i+1)%points.length],dx=u-a,dy=v-b;
  const k=dx*dx+dy*dy;
  if(!k)return false;
  const t=Math.max(0,Math.min(1,((x-a)*dx+(y-b)*dy)/k));
  if(Math.hypot(x-a-t*dx,y-b-t*dy)<=r)return false;
  if((b>y)!==(v>y)&&x<a+(y-b)*dx/dy)inside=!inside;
 }
 return inside;
}
export function cuts114(sheet,plan,links=[],src){
 const skip={plan,changed:false,evidence:null};
 const [base,...old]=arr(plan?.ops);
 if(!Array.isArray(base)||base.length!==4||base[0]!=='block'||!Array.from(base).slice(1).every(pos)||
   (plan.frame??'plan')!=='plan'||!empty(plan.evidence)||!empty(plan.constraints)||
   !old.length||old.length>31||!old.every(o=>Array.isArray(o)&&
    ((o[0]==='hole'&&(o.length===4||o.length===5&&o[4]==='Z'))||
     (o[0]==='blind'&&pos(o[4])&&['min','max'].includes(o[5])&&(o.length===6||o.length===7&&o[6]==='Z')))&&
    pos(o[1])&&pt(o.slice(2,4))))return skip;
 const [,w,h,t]=base;
 const dims=plan.size_mm;
 if(dims!=null&&((Array.isArray(dims)&&dims.length!==3)||![w,h,t].every((d,i)=>d===(Array.isArray(dims)?dims[i]:dims['XYZ'[i]]??dims['xyz'[i]]))))return skip;
 const layout=sheet?.roles?.layout,view=layout?.plan,m=sheet?.material;
 if(!view||layout.status!=='candidate'||new Set([view,layout.front,layout.side].filter(Boolean)).size!==3||
   arr(m?.conflicts).some(b=>b?.view===view)||arr(sheet.axial?.hypotheses).some(b=>b?.view===view&&b.kind==='blind_bore'))return skip;
 const seed=arr(sheet.hypotheses).find(s=>s?.view===view&&s.frame==='plan'&&s.origin==='sheet_rims'&&s.family==='plate');
 const previews=seed?.preview?.views;
 if(!['plan','front','side'].every(k=>previews?.[k]?.id===layout[k]&&previews[k].score>=.92))return skip;
 const [stock,...rims]=arr(seed.ops_px);
 if(!Array.isArray(stock)||!rims.length||rims.length>15||rims.some(o=>!Array.isArray(o)||o.length!==4||o[0]!=='hole'||!pos(o[1])||!pt(o.slice(2,4))))return skip;
 const [a,b,c]=arr(seed.size_px),ppm=(a/w+b/h)/2;
 if(![a,b,c,ppm].every(pos)||ppm<4||Math.max(Math.abs(a-ppm*w),Math.abs(b-ppm*h))>2)return skip;
 const box=k=>arr(m?.views).find(v=>v?.id===layout[k])?.box;
 const face=box('plan'),front=box('front');
 if(![face,front].every(q=>arr(q).length===4&&q.every(Number.isFinite))||
    Math.abs(face[0]-front[0])>4||Math.abs(face[2]-a)>5||Math.abs(face[3]-b)>5||Math.abs(front[3]-c)>5)return skip;
 const bores=arr(m.bores).filter(x=>x?.view===view);
 const stepped=bores.length===0&&previews.plan.inner_rims===rims.length*2;
 if(!stepped&&(previews.plan.inner_rims!==rims.length||previews.plan.unmatched_rims||bores.length!==rims.length||
    old.some(o=>o[0]==='blind')))return skip;
 const failed=wall113(plan).issues.some(x=>x.code==='WALL_NO_CUT'||x.code==='WALL_DEPTH');
 if(!failed&&!stepped)return skip;
 const anchors=arr(links?.links??links);
 const circles=anchors.filter(l=>l?.view_id===view&&['diameter','radius'].includes(l.kind));
 const seen=[],group=[],samples=[w*ppm,h*ppm,c];
 for(const [,d,u,v] of rims){
  const p=[face[0]+face[2]/2+u,face[1]+face[3]/2-v];
  if(d<10||Math.abs(u)+d/2>=a/2||Math.abs(v)+d/2>=b/2||
    seen.some(q=>dist(p,q.p)<=(d+q.d)/2+2))return skip;
  seen.push({p,d});
  const step=stepped?counter(src,p,d/2,front):null;
  if(stepped&&!step)return skip;
  if(!step){
   const hits=bores.filter(q=>pt(q.center_px)&&dist(p,q.center_px)<3&&Math.abs(d-q.diameter_px)<3);
   if(hits.length!==1||hits[0].kind!=='through_bore'||
      ![layout.front,layout.side].every(id=>arr(hits[0].evidence).some(e=>e?.view===id&&e.kind==='through_bore')))return skip;
  }
  const x=w*ppm/2+u,y=h*ppm/2+v;
  group.push({p,d,x,y,step});
  samples.push(x,y,d);
  if(step)samples.push(step.inner,step.depth);
 }
 // Infer only a shared grid that fits ALL centres, diameters, stock
 // dimensions and depths. Keep the result explicitly provisional.
 const grid=[1,.5,.25].find(g=>g*ppm>=4&&samples.every(v=>Math.abs(Math.round(v/ppm/g)*g*ppm-v)<=1.7));
 const mm=v=>grid?Math.round(v/ppm/grid)*grid:round(v/ppm);
 const z=Math.abs(t*ppm-c)<=2?t:mm(c);
 if(anchors.some(l=>l?.kind==='overall'&&['X','Y','Z'].includes(l.axis)&&
    Math.abs([w,h,z]['XYZ'.indexOf(l.axis)]-l.nominal_mm)>.02))return skip;
 const body=outline(stock,w,h,z,ppm);
 if(!body||!pos(z))return skip;
 const ops=[body];
 for(const {d,x,y,step} of group){
  const center=[round(mm(x)-w/2),round(mm(y)-h/2)];
  if(!containsDisk(body,...center,mm(d)/2))return skip;
  ops.push(['hole',mm(step?.inner??d),...center]);
  if(step)ops.push(['blind',mm(d),...center,mm(step.depth),step.entry]);
 }
 for(const l of circles){
  if(!pt(l.center_px)||!pos(l.diameter_mm))return skip;
  const g=group.find(g=>dist(g.p,l.center_px)<4);
  if(!g||![g.d,g.step?.inner].some(q=>q&&Math.abs(mm(q)-l.diameter_mm)<.02)||
    (l.depth_mm&&(!g.step||Math.abs(mm(g.step.depth)-l.depth_mm)>.02))||
    (l.quantity&&l.quantity!==group.length))return skip;
 }
 const next={...plan,ops,size_mm:[w,h,z],unresolved:[...arr(plan.unresolved),
  'Гипотеза по проекциям. Проверь по надписям профиль, толщину, центры, диаметры и глубины до подтверждения.']};
 if(wall113(next).issues.length||JSON.stringify(plan.ops)===JSON.stringify(ops))return skip;
 // A plate with the same complete set in a different order needs no repair.
 if(!failed&&old.length===ops.length-1&&old.every(v=>ops.slice(1).some(u=>
   v[0]===u[0]&&v[1]===u[1]&&dist(v.slice(2,4),u.slice(2,4))<.02&&
   (v[0]==='hole'||v[4]===u[4]&&v[5]===u[5]))))return skip;
 return {plan:next,changed:true,evidence:{code:stepped?'STEPPED_CHANNELS':'PROJECTED_CHANNELS',view,
  count:rims.length,scale_px_per_mm:round(ppm),grid_mm:grid??null,review_only:true,pixel_estimate:true}};
}
