// This comparison is diagnostic. It never moves evidence or clears the
// binding veto. Both inputs must be numeric operations in the same datum.
const near=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=Math.max(.02,Math.abs(a)*.0001);
const xy=(a,b)=>near(a[0],b[0])&&near(a[1],b[1]);
const bore=t=>t==='hole'||t==='blind';
const ref=f=>({op:f.op,kind:f.kind,...(f.member&&{member:f.member})});
function features(ops){
 if(!Array.isArray(ops)||!ops.length||ops.length>32||!Array.isArray(ops[0]))return null;
 const out=[];
 let stage=0;
 for(const [i,cmd] of ops.entries()){
  if(!Array.isArray(cmd))return null;
  const [kind,a,b,c,d,e,f]=cmd;
  const base={op:i+1,kind,stage};
  if(!i){
   if(kind==='ring'){
    if(!Number.isFinite(b)||b<=0)return null;
    out.push({...base,kind:'hole',diameter:b,center:[0,0],axis:'Z'});
   }else if(kind==='turn'){
    if(!Array.isArray(a)||!a.every(p=>Array.isArray(p)&&p.length===3&&p.every(Number.isFinite)))return null;
    if(a.some(p=>p[2]>0))out.push({...base,stations:a.map(([z,,inner])=>[z,inner])});
   }else if(!['block','profile','cylinder'].includes(kind))return null;
  }else if(bore(kind)||kind==='pattern'){
   const axis=(kind==='hole'?d:f)??'Z';
   if(!['X','Y','Z'].includes(axis)||![a,b,c].every(Number.isFinite)||a<=0)return null;
   if(kind==='pattern'){
    if(!Number.isInteger(d)||d<2||d>100||!Number.isFinite(e)||e<=0)return null;
    for(let j=0;j<d;j++){
     const angle=j*2*Math.PI/d;
     out.push({...base,kind:'hole',member:j+1,diameter:a,axis,
      center:[b+e/2*Math.cos(angle),c+e/2*Math.sin(angle)]});
    }
   }else{
    if(kind==='blind'&&(!Number.isFinite(d)||d<=0||!['min','max'].includes(e)))return null;
    out.push({...base,diameter:a,center:[b,c],axis,depth:d,entry:e});
   }
  }else if(kind==='pad'){
   if(cmd.length!==6||![a,b,c,d].every(Number.isFinite)||a<=0||d<=0||!['min','max'].includes(e))return null;
   out.push({...base,diameter:a,center:[b,c],depth:d,entry:e,axis:'Z'});
   stage++;
  }else if(kind==='boss'||kind==='pocket'){
   if(!Number.isFinite(a)||a<=0||!['min','max'].includes(c)||!Array.isArray(b)||b.length<3||b.length>200||
      !b.every(p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)))return null;
   out.push({...base,depth:a,points:b,entry:c});
   if(kind==='boss')stage++;
  }else return null;
  if(out.length>512)return null;
 }
 return out;
}
function contour(a,b){
 if(a.length!==b.length)return false;
 const n=b.length;
 return b.some((p,i)=>xy(a[0],p)&&[1,-1].some(dir=>a.every((q,j)=>xy(q,b[(i+dir*j+n)%n]))));
}
function differences(a,b){
 const fields=[];
 if(a.stage!==b.stage)fields.push('order');
 if(a.kind!==b.kind)fields.push('kind');
 if(bore(a.kind)||a.kind==='pad'){
  if(a.axis!==b.axis)fields.push('axis');
  if(!near(a.diameter,b.diameter))fields.push('diameter');
  if(!xy(a.center,b.center))fields.push('center');
 }
 if(a.points&&!contour(a.points,b.points))fields.push('contour');
 if(a.stations&&(a.stations.length!==b.stations.length||a.stations.some((p,i)=>!xy(p,b.stations[i]))))fields.push('inner_profile');
 if(a.kind===b.kind&&['blind','boss','pocket','pad'].includes(a.kind)){
  if(!near(a.depth,b.depth))fields.push('depth');
  if(a.entry!==b.entry)fields.push('entry');
 }
 return fields;
}

export function retention(beforeOps,afterOps){
 const a=features(beforeOps),b=features(afterOps);
 if(!a||!b)return {risk:true,codes:['RETENTION_UNRESOLVED'],missing:[],changed:[],added:[],before_count:a?.length??null,after_count:b?.length??null};
 // Maximum one-to-one matching, including patterns expanded into their bores.
 // A greedy pass can consume the only match of a nearly coincident bore.
 const edges=a.map(x=>{
  const row=[];
  for(const [j,y] of b.entries())if(x.kind===y.kind&&!differences(x,y).length)row.push(j);
  return row;
 });
 const owner=Array(b.length).fill(-1);
 function assign(i,seen){
  for(const j of edges[i]){
   if(seen.has(j))continue;
   seen.add(j);
   if(owner[j]<0||assign(owner[j],seen)){owner[j]=i;return true;}
  }
  return false;
 }
 const unmatched=a.filter((_,i)=>!assign(i,new Set()));
 const remaining=b.filter((_,j)=>owner[j]===-1);
 const codes=new Set(),missing=[],changed=[];
 for(const x of unmatched){
  // Pair unmatched features for explanation only, never to remove a risk.
  const options=remaining.flatMap((y,j)=>{
   if(x.kind!==y.kind&&!(bore(x.kind)&&bore(y.kind)))return [];
   const fields=differences(x,y);
   const distance=x.center?Math.hypot(x.center[0]-y.center[0],x.center[1]-y.center[1]):0;
   return [{j,fields,distance}];
  }).sort((p,q)=>p.fields.length-q.fields.length||p.distance-q.distance);
  if(options.length){
   const {j,fields}=options[0],y=remaining.splice(j,1)[0];
   changed.push({...ref(x),to:ref(y),fields});
   codes.add('FEATURE_CHANGED');
   if(fields.includes('order'))codes.add('MATERIAL_ORDER_CHANGED');
  }else{
   missing.push(ref(x));
   codes.add('FEATURE_LOST');
  }
  if(x.member)codes.add('PATTERN_CHANGED');
 }
 // A larger bolt circle can contain all original holes (e.g. 4 to 8).
 // Report a count change when the same group now has extra members.
 const groups=new Map();
 for(const [j,y] of b.entries())if(y.member&&owner[j]>=0&&a[owner[j]].member)groups.set(y.op,a[owner[j]].op);
 for(const y of remaining)if(y.member&&groups.has(y.op)){
  const op=groups.get(y.op);
  if(beforeOps[op-1][4]!==afterOps[y.op-1][4])codes.add('PATTERN_CHANGED');
 }
 return {risk:codes.size>0,codes:[...codes],missing,changed,added:remaining.map(ref),before_count:a.length,after_count:b.length};
}
