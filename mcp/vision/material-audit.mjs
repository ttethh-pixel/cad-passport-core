import {preflight} from './preflight.mjs';
import {validatePackageSteps} from '../cad-packages.mjs';
import {profile} from './profiles.mjs';
const eps=1e-6;
const spans=b=>b.map(([a,z])=>z-a);
const volume=b=>spans(b).reduce((a,z)=>a*z,1);
const sort=v=>v.slice().sort((a,b)=>a-b);
const inside=(box,p)=>box.every(([a,z],i)=>a<=p[i]&&p[i]<=z);
const limits=(c,d)=>c.map((x,i)=>[x-d[i]/2,x+d[i]/2]);
const union=(a,b)=>a.map(([x,y],i)=>[Math.min(x,b[i][0]),Math.max(y,b[i][1])]);
const overlap=(a,b)=>a.map(([x,y],i)=>[Math.max(x,b[i][0]),Math.min(y,b[i][1])]);
const close=(a,b)=>Math.abs(a-b)<=Math.max(.02,.0001*Math.abs(b));
function primitive(id,a,profiles){
 if(id==='create_block'&&a.center_mm){
  const box=limits(a.center_mm,[a.x_mm,a.y_mm,a.z_mm]);
  return {box,hit:p=>inside(box,p),solid:'block'};
 }
 if(id==='create_cylinder'&&a.center_mm){
  const k='XYZ'.indexOf(a.axis);
  if(k<0)return;
  const box=limits(a.center_mm,[0,1,2].map(i=>k===i?a.height_mm:a.diameter_mm));
  return {box,solid:'cylinder',axis:k,hit:p=>inside(box,p)&&p.reduce((s,x,i)=>s+(k===i?0:(x-a.center_mm[i])**2),0)<=a.diameter_mm**2/4};
 }
 if(id==='extrude'&&!a.bind_capsule_thickness){
  const q=profiles.get(a.profile_ref?.$step);
  if(!q)return;
  const z=a.start_mm??0,box=[...q.bounds,sort([z,z+a.depth_mm])],points=q.polyline;
  return {box,solid:'profile',points,hit:p=>{
   if(!inside(box,p))return false;
   let count=0;
   for(let i=0;i<points.length;i++){
    const [x,y]=points[i],[u,v]=points[(i+1)%points.length];
    if((y>p[1])!==(v>p[1])&&p[0]<x+(u-x)*(p[1]-y)/(v-y))count++;
   }
   return count%2===1;
  }};
 }
}
function sample(box,hit,n){
 let hits=0;
 const d=spans(box).map(x=>x/n),p=[0,0,0];
 if(d.some(v=>v<=0))return 0;
 for(let i=0;i<n;i++){
  p[0]=box[0][0]+(i+.5)*d[0];
  for(let j=0;j<n;j++){
   p[1]=box[1][0]+(j+.5)*d[1];
   for(let k=0;k<n;k++){
    p[2]=box[2][0]+(k+.5)*d[2];
    if(hit(p))hits++;
   }
  }
 }
 return hits;
}
function sameSection(t,u,k){
 if(t.solid!==u.solid)return false;
 if(t.solid==='profile')return k===2&&JSON.stringify(t.points)===JSON.stringify(u.points);
 if(t.solid==='cylinder'&&(t.axis!==k||u.axis!==k))return false;
 return ['block','cylinder'].includes(t.solid)&&t.box.every(([lo,hi],i)=>i===k||Math.abs(lo-u.box[i][0])<eps&&Math.abs(hi-u.box[i][1])<eps);
}
export function auditMaterial(steps,size_mm,{allow_rotation=false,marks=[]}={}){
 const gate=preflight(steps),issues=[...gate.issues],history=[],holes=[],profiles=new Map(),solids=new Map();
 const result={issues,history,holes,accepted:false,scope:'Предварительная проверка. Пробы по сетке могут пропустить тонкую стенку. Замер CAD обязателен.'};
 if(!gate.accepted)return result;
 if(!Array.isArray(size_mm)||size_mm.length!==3||size_mm.some(x=>!Number.isFinite(x)||x<=0))throw Error('EXPECTED_XYZ');
 const plan=validatePackageSteps({version:2,steps});
 if(plan.length>128)throw Error('PLAN_LIMIT');
 const active=new Set();
 let final;
 for(const {key,id,args:a} of plan){
  const issue=(code,extra={})=>issues.push({code,key,...extra});
  if(id==='create_polygon_profile'||id==='create_arc_line_profile'){
   if((a.plane??'Top')!=='Top'){issue('UNSUPPORTED_PLANE');continue;}
   try{profiles.set(key,profile(a.segments?{segments:a.segments}:{points:a.points_mm},true));}
   catch(e){issue('PROFILE_REVIEW',{reason:e.message});}
   continue;
  }
  let shape=primitive(id,a,profiles);
  if(id==='boolean'){
   const left=a.target_ref?.$step,right=a.tool_ref?.$step,t=solids.get(left),u=solids.get(right);
   if(!t||!u||!active.has(left)||!active.has(right)||!['Unite','Subtract'].includes(a.type)){issue('UNSUPPORTED_BOOLEAN');continue;}
   active.delete(left);active.delete(right);
   const common=overlap(t.box,u.box),cut=a.type==='Subtract',box=cut?t.box.map(p=>p.slice()):union(t.box,u.box);
   const probes=sample(common,p=>t.hit(p)&&u.hit(p),11);
   if(cut&&!probes)issue('NO_MATERIAL_SAMPLED',{target:left,tool:right});
   if(!cut&&spans(common).some(d=>d< -eps))issue('DISCONNECTED_BOSS');
   if(!cut&&spans(box).some((x,i)=>x>spans(t.box)[i]+eps))history.push({key,change:'growth',before:spans(t.box),after:spans(box)});
   if(cut&&u.solid==='cylinder')holes.push({key,axis:u.axis,diameter:spans(u.box)[(u.axis+1)%3],center:u.box.map(([l,h])=>(l+h)/2)});
   if(cut)for(let k=0;k<3;k++){
    if(!sameSection(t,u,k))continue;
    const [l,h]=u.box[k],[a,b]=t.box[k];
    if(l<=a+eps&&h>=b-eps){issue('ENTIRE_BODY_REMOVED');break;}
    if(l>a+eps&&h<b-eps){issue('SPLIT_BODY');break;}
    if(h<=a||l>=b)continue;
    box[k]=l<=a+eps?[h,b]:[a,l];
    history.push({key,change:'full_section_trim',axis:'XYZ'[k],before:spans(t.box),after:spans(box)});
    break;
   }
   shape={...t,box,hit:cut?p=>t.hit(p)&&!u.hit(p):p=>t.hit(p)||u.hit(p)};
   if(!cut||spans(box).some(v=>v<=0))shape.solid='complex';
   history.push({key,operation:a.type,overlap_samples:probes,total:1331});
  }
  if(!shape){issue('UNSUPPORTED_GEOMETRY',{id});continue;}
  final=shape;solids.set(key,shape);active.add(key);
 }
 if(active.size!==1||!final){issues.push({code:'BODY_COUNT',actual:active.size});return result;}
 const expected=allow_rotation?sort(size_mm):size_mm,actual=spans(final.box);
 result.bounds=final.box;result.size_mm=actual;
 if(!(allow_rotation?sort(actual):actual).every((x,i)=>close(x,expected[i])))issues.push({code:'PLAN_EXTENT_MISMATCH',expected:size_mm,actual,
   hint:'Проверь крайние точки выступов, выборку на всю площадь, ориентацию и перепутанные габариты.'});
 for(const m of marks.filter(m=>m?.quantity>1&&m.pitch_diameter_mm&&m.kind==='diameter')){
  const matching=holes.filter(h=>close(h.diameter,m.value_mm));
  const valid=[0,1,2].some(k=>{
   const group=matching.filter(h=>h.axis===k);
   if(group.length!==m.quantity)return false;
   const avg=[0,1,2].map(i=>group.reduce((s,h)=>s+h.center[i],0)/group.length);
   return group.every(h=>close(2*Math.hypot(...avg.map((v,i)=>i===k?0:v-h.center[i])),m.pitch_diameter_mm));
  });
  if(!valid)issues.push({code:'PATTERN_EVIDENCE_MISMATCH',mark:m,found:matching.length});
 }
 const n=25,used=sample(final.box,final.hit,n);
 if(!used)issues.push({code:'EMPTY_OR_THIN'});
 result.estimated_volume_mm3=used*volume(final.box)/n**3;
 result.accepted=issues.length===0;
 return result;
}
