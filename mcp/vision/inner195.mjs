import {section} from './section.mjs';

// Project only the shared X dimension and Z depth. The sign of plan Y
// is not determined by a three-view layout. Test both orientations.
export function innerReview(ops,{report,voids=[],ppm,g,src}={}){
 const checks=[],omitted=[],codes=new Set(),used=new Set();
 let uncertain=0,budget=120000;
 const result=()=>({risk:codes.size>0,codes:[...codes],checks,omitted,uncertain,
  status:codes.size?'review':uncertain||!checks.length?'insufficient':'candidate'});
 const layouts=report?.layout_candidates?.filter(l=>l.status==='candidate');
 const find=id=>report?.views?.find(v=>v.id===id);
 const plan=find(layouts?.[0]?.plan),front=find(layouts?.[0]?.front);
 if(layouts?.length!==1||!plan?.box||!front?.box||!(ppm>0&&Number.isFinite(ppm))||
   !Array.isArray(ops)||!ops.length||ops.length>32||!Array.isArray(voids))return result();
 const [x,y,w,h]=plan.box,[fx,fy,fw,fh]=front.box;
 const cx=x+w/2,cy=y+h/2;
 const aligned=Math.abs(fx+fw/2-cx)<=Math.max(5,w*.03)&&Math.abs(fw-w)<=Math.max(6,w*.05);
 const rims=voids.filter(v=>v.view===plan.id&&v.radius>=4&&v.center?.every(Number.isFinite)&&
  !v.alternatives?.includes('outer_profile')).slice(0,128);
 const strokes=(g?.segments??[]).filter(s=>['hidden','inner'].includes(s.layer)).slice(0,1024);
 const hasBoss=ops.some(op=>['boss','pad'].includes(op?.[0]));
 const profile=ops[0]?.[0]==='profile'?ops[0][2]:null;
 const mid=i=>{
  if(!Array.isArray(profile)||profile.length>200||!profile.length)return 0;
  const a=profile.map(p=>p?.[i]);
  return (Math.min(...a)+Math.max(...a))/2;
 };
 const ox=mid(0),oy=mid(1);
 function inspect(op,dx,dy,r,depth,entry){
  if(checks.length>=128||![dx,dy??0,r].every(Number.isFinite)||r<4){uncertain++;return;}
  const u=cx+dx,through=depth===undefined;
  const eps=Math.max(3,r*.08);
  const check={op,view:front.id,expected:through?'through':'blind',evidence:[],codes:[]};
  checks.push(check);
  const flag=code=>{codes.add(code);if(!check.codes.includes(code))check.codes.push(code);};
  if(dy!==null){
   const matches=rims.filter(v=>Math.abs(v.radius-r)<=eps&&
    Math.hypot(v.center[0]-u,Math.abs(v.center[1]-cy)-Math.abs(dy))<=eps);
   for(const m of matches)used.add(m);
   if(matches.length===1){
    const m=matches[0];
    check.evidence.push('rim');
    for(const e of m.evidence??[]){
     if(e.view!==front.id||!aligned)continue;
     if(e.barrier_segment&&through)flag('INNER_BARRIER');
     if(e.hint==='blind_bore'&&e.floor_segment){
      check.evidence.push('paired_floor');
      const [a,b]=e.interval_px;
      if(through)flag('INNER_FLOOR_VS_THROUGH');
      else if(!hasBoss){
       if(Math.abs(b-a-depth*ppm)>Math.max(4,depth*ppm*.08))flag('INNER_DEPTH');
       if((a-fy<fy+fh-b?'max':'min')!==entry)flag('INNER_ENTRY');
      }
     }
     if(e.hint==='through_bore'&&!through)flag('INNER_THROUGH_VS_BLIND');
     if(e.hint==='boss'||e.hint==='step')flag('INNER_SOLID_VS_CUT');
     if(e.hint==='through_bore')check.evidence.push('paired_walls');
    }
   }
  }
  if(!aligned||hasBoss||u-r<=fx+2||u+r>=fx+fw-2){uncertain++;return;}
  // A floor must join two walls. A dimension line crossing the span
  // or missing ink at the predicted depth is never sufficient.
  const floor=strokes.find(s=>{
   if(s.axis!=='x'||Math.abs(s.a[1]-s.b[1])>3||
    Math.abs(Math.min(s.a[0],s.b[0])-u+r)>3||Math.abs(Math.max(s.a[0],s.b[0])-u-r)>3)return false;
   const z=s.a[1];
   if(z<=fy+4||z>=fy+fh-4)return false;
   return [u-r,u+r].every(px=>strokes.some(v=>v.axis==='y'&&
    [v.a,v.b].every(p=>Math.abs(p[0]-px)<=3)&&
    [v.a,v.b].some(p=>Math.abs(p[1]-z)<=3)&&
    [v.a,v.b].some(p=>Math.abs(p[1]-(entry==='min'?fy+fh:fy))<=3)));
  });
  if(floor){
   check.evidence.push('joined_floor');
   const d=Math.abs(floor.a[1]-(entry==='min'?fy+fh:fy));
   if(through)flag('INNER_FLOOR_VS_THROUGH');
   else if(Math.abs(d-depth*ppm)>Math.max(4,.08*d))flag('INNER_DEPTH');
  }
  const box=[u-r,fy,2*r+1,fh].map(Math.round),cost=box[2]*box[3];
  if(src?.data&&box[0]>=0&&box[1]>=0&&box[0]+box[2]<=src.width&&box[1]+box[3]<=src.height&&
    box[2]>=14&&box[3]>=20&&cost<=budget){
   budget-=cost;
   const s=section(src,{box,axis:'y',entry:entry==='min'?'max':'min'});
   if(s.hypothesis!=='ambiguous'){
    check.evidence.push(s.hypothesis);
    if(s.hypothesis==='blind_bore'&&through)flag('INNER_FLOOR_VS_THROUGH');
    if(s.hypothesis==='solid_projection')flag('INNER_SOLID_VS_CUT');
   }
  }
  if(!check.evidence.some(e=>e!=='rim'))uncertain++;
 }
 for(const [i,row] of ops.entries()){
  if(!Array.isArray(row)){uncertain++;continue;}
  const [kind,a,b,c,d,e,f]=row;
  if(kind==='ring')inspect(i+1,0,0,b*ppm/2);
  if(kind==='pocket'&&Array.isArray(b)&&b.length>=3&&b.length<=200){
   const xx=b.map(p=>p?.[0]),lo=Math.min(...xx),hi=Math.max(...xx);
   inspect(i+1,((lo+hi)/2-ox)*ppm,null,(hi-lo)*ppm/2,a,c);
  }
  if(!['hole','blind','pattern'].includes(kind))continue;
  if(((kind==='hole'?d:f)??'Z')!=='Z'){uncertain++;continue;}
  const n=kind==='pattern'?d:1;
  if(!Number.isInteger(n)||n<1||n>100){uncertain++;continue;}
  for(let k=0;k<n;k++){
   const angle=k*2*Math.PI/n,pitch=n>1?e/2:0;
   inspect(i+1,(b-ox+pitch*Math.cos(angle))*ppm,(c-oy+pitch*Math.sin(angle))*ppm,
    a*ppm/2,kind==='blind'?d:undefined,e);
  }
 }
 if(aligned&&!hasBoss&&checks.length<128){
  for(const v of rims){
   if(used.has(v)||!['through_bore','blind_bore'].includes(v.kind)||
    !v.evidence?.some(e=>e.view===front.id&&e.hint===v.kind))continue;
   omitted.push({view:plan.id,center:v.center,diameter_mm:Math.round(2000*v.radius/ppm)/1000,kind:v.kind});
   codes.add('INNER_UNEXPLAINED_BORE');
  }
 }
 return result();
}
