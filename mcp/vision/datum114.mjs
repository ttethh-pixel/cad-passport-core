// Fit one signed origin for the entire group. Sheet pixels verify a discrete
// transform but never supply new dimensions, pitches or drilling depth.
const list=x=>Array.isArray(x)?x:[];
const positive=x=>Number.isFinite(x)&&x>0;
const empty=x=>x==null||Array.isArray(x)&&!x.length;
function valid(row){
 if(!Array.isArray(row))return false;
 const [kind,d,x,y,depth,face]=row;
 if(!positive(d)||!Number.isFinite(x)||!Number.isFinite(y))return false;
 if(kind==='hole')return row.length===4||row.length===5&&row[4]==='Z';
 return kind==='blind'&&positive(depth)&&['min','max'].includes(face)&&
  (row.length===6||row.length===7&&row[6]==='Z');
}
function fits(rows,w,h){
 return rows.every(([,d,x,y],i)=>Math.abs(x)*2+d<w&&Math.abs(y)*2+d<h&&
  rows.slice(0,i).every(([,r,u,v])=>2*Math.hypot(x-u,y-v)>d+r));
}
function uniqueMatch(cuts,bores,box,ppm){
 const [x,y,w,h]=box,used=new Set(),errors=[];
 for(const [kind,d,a,b,depth,face] of cuts){
  const u=x+w/2+a*ppm,v=y+h/2-b*ppm;
  const hits=[];
  for(const r of bores){
   if(r.kind!==(kind==='hole'?'through_bore':'blind_bore'))continue;
   const first=r.evidence?.[0];
   if(kind==='blind'&&(first?.entry!==face||!positive(first.depth_px)||Math.abs(first.depth_px-depth*ppm)>3))continue;
   const e=Math.hypot(r.center_px[0]-u,r.center_px[1]-v);
   if(e<=3&&Math.abs(r.diameter_px-d*ppm)<=Math.max(3,.05*d*ppm))hits.push({r,e});
  }
  if(hits.length!==1||used.has(hits[0].r))return;
  used.add(hits[0].r);
  errors.push(hits[0].e);
 }
 return Math.max(...errors);
}

export function datum114(sheet,plan){
 const same={plan,changed:false,evidence:null};
 const ops=list(plan?.ops);
 if(ops.length<2||ops.length>32||!Array.isArray(ops[0])||ops[0].length!==4||
    ops[0][0]!=='block'||(plan.frame??'plan')!=='plan'||!empty(plan.evidence)||!empty(plan.constraints))return same;
 const [,w,h,t]=ops[0],cuts=Array.from(ops.slice(1));
 if(![w,h,t].every(positive)||!cuts.every(valid)||cuts.some(r=>r[0]==='blind'&&r[4]>=t))return same;
 const size=plan.size_mm;
 if(Array.isArray(size)&&size.length!==3)return same;
 if(size!=null&&[w,h,t].some((dim,i)=>{
  const k='XYZ'[i],n=Array.isArray(size)?size[i]:size[k]??size[k.toLowerCase()];
  return !positive(n)||Math.abs(n-dim)>Math.max(.02,.01*dim);
 }))return same;
 const unresolved=fits(cuts,w,h)?same:{...same,evidence:{code:'DATUM_UNRESOLVED',review_only:true,
  advice:'Проверь базу всех отверстий. Для блока X и Y от центра, границы ±'+w/2+' и ±'+h/2+
   ' мм. Из координат от левого нижнего угла вычти половины габаритов, от верхнего левого также смени знак Y. Сверь каждый центр и Ø по виду, исключи дубли.'}};
 const layout=sheet?.roles?.layout,view=layout?.plan,m=sheet?.material;
 if(!view||layout.status!=='candidate')return unresolved;
 const onFace=r=>r?.view===view;
 const box=list(m?.views).find(v=>v?.id===view)?.box;
 if(list(box).length!==4||!Array.from(box).every(Number.isFinite)||list(m?.conflicts).some(onFace))return unresolved;
 const sx=box[2]/w,sy=box[3]/h,ppm=(sx+sy)/2;
 if(!positive(ppm)||Math.abs(sx-sy)>.03*ppm)return unresolved;
 const bores=list(m?.bores).filter(onFace);
 if(bores.length!==cuts.length||bores.some(r=>list(r.center_px).length!==2||
    !Array.from(r.center_px).every(Number.isFinite)||!positive(r.diameter_px)))return unresolved;
 if(uniqueMatch(cuts,bores,box,ppm)!=null)return same;
 // Distinct transformations of symmetric hole groups can describe the
 // same solid. Compare the complete unordered machining signatures.
 const solutions=new Map();
 for(const dx of [0,-w/2,w/2])for(const dy of [0,-h/2,h/2]){
  for(const a of [1,-1])for(const b of [1,-1]){
   const rows=cuts.map(([k,d,x,y,...rest])=>[k,d,(a*x+dx)||0,(b*y+dy)||0,...rest]);
   if(!fits(rows,w,h))continue;
   const error=uniqueMatch(rows,bores,box,ppm);
   if(error==null)continue;
   // Remove arithmetic round-off in signatures only. Keep all input
   // precision in proposed operations and depth/diameter comparisons.
   const key=rows.map(([k,d,x,y,...rest])=>JSON.stringify([k,d,x.toFixed(9),y.toFixed(9),
    ...(rest.at(-1)==='Z'?rest.slice(0,-1):rest)])).sort().join('|');
   if(!solutions.has(key))solutions.set(key,{rows,offset_mm:[dx,dy],sign:[a,b],max_error_px:error});
  }
 }
 if(solutions.size!==1)return unresolved;
 const {rows,...transform}=solutions.values().next().value;
 return {plan:{...plan,ops:[ops[0],...rows]},changed:true,evidence:{
  code:'DATUM_REGISTERED',review_only:true,view,matched:rows.length,...transform,
  advice:'Координаты пересчитаны от центра блока. Проверь направление Y и вид сверху перед подтверждением.'}};
}
