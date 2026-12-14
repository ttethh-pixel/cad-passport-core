// Colour components may split at centrelines or merge with dimensions.
// Only adjust a view already found independently and require a unique
// three-view layout in the caller before accepting any new boxes.
const area=b=>b[2]*b[3];
const end=(b,k)=>b[k]+b[k+2];
const overlap=(a,b,k)=>Math.min(end(a,k),end(b,k))-Math.max(a[k],b[k]);
const union=(a,b)=>[Math.min(a[0],b[0]),Math.min(a[1],b[1]),...[0,1].map(k=>Math.max(end(a,k),end(b,k))-Math.min(a[k],b[k]))];
export function combine(boxes){
 const groups=[];
 for(let box of boxes){
  for(let j=0;j<groups.length;){
   const b=groups[j];
   if([0,1].some(k=>overlap(box,b,k)< -3)||
      ![0,1].some(k=>overlap(box,b,k)>=.55*Math.min(box[k+2],b[k+2]))){j++;continue;}
   box=union(box,b);groups.splice(j,1);j=0;
  }
  groups.push(box);
 }
 return groups;
}
export function register118(views,regions){
 if(!Array.isArray(regions)||regions.length<3||regions.length>=32||
    regions.some(b=>!Array.isArray(b)||b.length!==4||!b.every(Number.isFinite)||Math.min(...b.slice(2))<8))return;
 const used=new Set(),match=new Map();
 for(const b of combine(regions)){
  const candidates=views.filter(({box:a})=>{
   const common=[0,1].reduce((p,k)=>p*Math.max(0,overlap(a,b,k)),1);
   return common/area(b)>.78&&common/area(a)>.52&&[0,1].every(k=>b[k+2]>.57*a[k+2]&&b[k+2]<1.24*a[k+2]);
  });
  if(candidates.length!==1)continue;
  const v=candidates[0];
  if(used.has(v))return;
  used.add(v);match.set(v,b);
 }
 if(used.size<3)return;
 return views.map(v=>{
  const box=match.get(v);
  if(!box)return {...v};
  const contains=([x,y])=>x>=box[0]-2&&x<=end(box,0)+2&&y>=box[1]-2&&y<=end(box,1)+2;
  const strokes=v.strokes.filter(s=>contains(s.a)&&contains(s.b));
  const rings=v.rings.filter(r=>contains(r.center));
  return {...v,box,strokes,rings,span_px:box.slice(2),registration118:true};
 });
}

// Two projections of a shaft can share a silhouette even when the end
// section shows a smaller station. Never substitute that diameter for depth.
export function parallelPair118(aligned){
 if(!aligned)return;
 const supported=aligned.filter(v=>v.registration118&&v.strokes.length>=3&&v.kind_hint!=='possible_axonometric');
 const pairs=[];
 for(const [i,a] of supported.entries())for(const b of supported.slice(i+1)){
  const u=a.box,v=b.box,k=u[2]>u[3]?0:1;
  if(u[k+2]<2*u[3-k]||overlap(u,v,1-k)>=0)continue;
  if([2,3].some(j=>Math.abs(u[j]-v[j])>Math.max(3,.02*u[j]))||Math.abs(u[k]-v[k])>4)continue;
  pairs.push([a.id,b.id]);
 }
 if(pairs.length!==1)return;
 return {views:pairs[0],status:'review',kind:'parallel_profiles'};
}

// For straight extrusions two long boundaries can disambiguate a short
// extension line. Require a real edge at the same level on a separate view.
export function trim118(views){
 const out=views.map(v=>{
  for(const k of [0,1]){
   const b=v.box,j=1-k;
   if(b[k+2]<b[j+2]*2.5)continue;
   const lines=v.strokes.filter(s=>s.layer==='outer'&&s.axis===(k?'y':'x')&&Math.abs(s.a[k]-s.b[k])>=.82*b[k+2]);
   if(lines.length<2)continue;
   const lo=Math.min(...lines.map(s=>Math.min(s.a[j],s.b[j]))),hi=Math.max(...lines.map(s=>Math.max(s.a[j],s.b[j])));
   if(hi-lo<.6*b[j+2]||hi-lo>=.94*b[j+2]||Math.min(lo-b[j],end(b,j)-hi)>4)continue;
   if(!views.some(t=>t!==v&&overlap(t.box,b,k)<0&&Math.abs(t.box[j]-lo)<=4&&Math.abs(end(t.box,j)-hi)<=4))continue;
   const outside=p=>p[j]<lo-4||p[j]>hi+4;
   if(v.rings.some(r=>r.center[j]-r.radius<lo-4||r.center[j]+r.radius>hi+4)||
    v.strokes.some(s=>s.layer==='outer'&&outside(s.a)&&outside(s.b)&&Math.abs(s.a[k]-s.b[k])>.1*b[k+2]))continue;
   const box=b.slice(),span_px=v.span_px.slice();
   box[j]=lo;box[j+2]=span_px[j]=hi-lo;
   return {...v,box,span_px,trim118:true,strokes:v.strokes.filter(s=>!outside(s.a)&&!outside(s.b))};
  }
  return {...v};
 });
 return out.some(v=>v.trim118)?out:undefined;
}
