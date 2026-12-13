import {traceOutline} from './outline192.mjs';
import {classifyVoids} from './voids192.mjs';
import {reproject} from './reproject192.mjs';

const round=x=>Math.round(x*1000)/1000;
const order={plan:[0,1,2],front:[0,2,1],side:[1,2,0]};
const axes={plan:'Z',front:'Y',side:'X'};
const local=(v,frame)=>order[frame].map(i=>v[i]);
const sizeOf=(s,frame)=>local(s,frame).map(round);

// The sheet pass has no access to the model's draft or to any nominal sizes.
export function faceProfile(outline,size){
 const [w,h,z]=size;
 if(outline.kind==='rectangle')return ['block',w,h,z];
 if(outline.kind==='circle'&&Math.abs(w-h)<=.025*Math.max(w,h))return ['cylinder',round((w+h)/2),z];
 const p=outline.points_px;
 if(outline.kind!=='profile'||!Array.isArray(p)||p.length<3||p.length>120||
    !p.every(v=>Array.isArray(v)&&v.length===2&&v.every(Number.isFinite)))return null;
 const xs=p.map(v=>v[0]),ys=p.map(v=>v[1]);
 const x=Math.min(...xs),y=Math.min(...ys),dx=Math.max(...xs)-x,dy=Math.max(...ys)-y;
 if(dx<2||dy<2)return null;
 const points=p.map(([a,b])=>[round(((a-x)/dx-.5)*w),round((.5-(b-y)/dy)*h)]);
 if(new Set(points.map(v=>v.join(','))).size!==points.length)return null;
 return ['profile',z,points];
}

function rims(view,voids){
 const [x,y,w,h]=view.box,cx=x+w/2,cy=y+h/2;
 const out=[];
 for(const f of voids.filter(f=>f.view===view.id).sort((a,b)=>b.radius-a.radius)){
  const [u,v]=f.center,r=f.radius;
  if(r<4||Math.abs(u-cx)+r>=w/2-2||Math.abs(v-cy)+r>=h/2-2||
    ['step','boss','blind_bore'].includes(f.kind)||f.alternatives.includes('outer_profile'))continue;
  const center=Math.hypot(u-cx,v-cy)<Math.max(4,.012*Math.min(w,h));
  const a=center?0:u-cx,b=center?0:cy-v;
  if(out.some(o=>Math.hypot(o.x-a,o.y-b)<r+o.d/2+1))continue;
  out.push({d:2*r,x:a,y:b,center,kind:f.kind});
  if(out.length>=16)break;
 }
 return out;
}
export function familyFor(kind,[x,y,z],holes){
 const ports=holes.filter(c=>!c.center);
 if(kind==='circle'){
  const bolt=ports.length>=3&&ports.every(c=>Math.abs(c.d-ports[0].d)<=Math.max(3,c.d*.07)&&
    Math.abs(Math.hypot(c.x,c.y)-Math.hypot(ports[0].x,ports[0].y))<=Math.max(4,x*.015));
  return bolt?'flange':'revolution';
 }
 return z<=.32*Math.max(x,y)?'plate':'housing';
}

// Distinguish a regular bolt circle from scattered ports. The compact
// pattern command starts on +X, so retain individual centres at other phases.
export function boltCircle(holes){
 const ports=holes.filter(c=>!c.center);
 if(ports.length<3)return null;
 const radius=ports.reduce((a,c)=>a+Math.hypot(c.x,c.y),0)/ports.length;
 const diameter=ports.reduce((a,c)=>a+c.d,0)/ports.length;
 if(!(radius>diameter/2))return null;
 const step=2*Math.PI/ports.length,phase=Math.atan2(ports[0].y,ports[0].x);
 const slots=new Set();
 for(const p of ports){
  const k=Math.round((Math.atan2(p.y,p.x)-phase)/step);
  if(Math.abs(p.d-diameter)>Math.max(2,.05*diameter)||
    Math.hypot(p.x-radius*Math.cos(phase+step*k),p.y-radius*Math.sin(phase+step*k))>Math.max(3,.025*radius))return null;
  slots.add((k+ports.length)%ports.length);
 }
 if(slots.size!==ports.length)return null;
 return {count:ports.length,diameter_px:round(diameter),pitch_diameter_px:round(2*radius),
  phase_deg:round((phase-step*Math.round(phase/step))*180/Math.PI)};
}
export function familyEvidence(family,holes,size,outline){
 const [x,y,z]=size,center=holes.find(c=>c.center);
 if(family==='flange')return {bolt_circle:boltCircle(holes),bore_px:center?.d??null};
 if(family==='revolution')return {outer_px:round((x+y)/2),bore_px:center?.d??null,
   radial_wall_px:center?round((Math.min(x,y)-center.d)/2):null,axial_length_px:z};
 if(family==='plate')return {thickness_px:z,aspect:round(z/Math.max(x,y)),profile_vertices:outline.points_px?.length??0};
 return {ports:holes.length,confirmed_depth:false,requires_section:true};
}
export function stockOps(seed,size,ppm){
 const stock=faceProfile(seed.outline,size);
 if(!stock||!(ppm>0))return [];
 const ops=[stock];
 for(const c of seed.holes){
  const [d,a,b]=[c.d,c.x,c.y].map(n=>round(n/ppm));
  if(d<=0||Math.abs(a)+d/2>=size[0]/2||Math.abs(b)+d/2>=size[1]/2)return [];
  if(c.center&&stock[0]==='cylinder'&&d<stock[1])ops[0]=['ring',stock[1],d,stock[2]];
  else ops.push(['hole',d,a,b]);
 }
 return ops;
}
export async function generateSheet({src,g,report}){
 const layouts=report.layout_candidates.filter(l=>l.status==='candidate');
 const seeds=[],families=[],outlines=[];
 if(layouts.length!==1)return {seeds,families,outlines,voids:[],warnings:['CHECK_VIEW_ASSIGNMENT']};
 const l=layouts[0],voids=classifyVoids(report,g,src);
 for(const frame of ['plan','front','side']){
  const view=report.views.find(v=>v.id===l[frame]);
  if(!view)continue;
  const outline={...await traceOutline(src,view,g),view:view.id,axes:view.axes};
  outlines.push(outline);
  const size=sizeOf(l.extent_px,frame);
  if(!faceProfile(outline,size))continue;
  const holes=rims(view,voids);
  let family=familyFor(outline.kind,size,holes);
  if(family==='flange'&&!boltCircle(holes))family='revolution';
  const axial=outline.kind==='circle',center=holes.find(c=>c.center);
  const checks={revolution:'VERIFY_AXIAL_STEPS',flange:'VERIFY_BOLT_CIRCLE',plate:'VERIFY_THICKNESS',housing:'VERIFY_BOTTOM_AND_WALLS'};
  families.push({frame,view:view.id,family,check:checks[family],normal:axes[frame],rim_count:holes.length,
    ...familyEvidence(family,holes,size,outline)});
  const make=(origin,list)=>{
   const seed={origin,frame,view:view.id,family,outline,holes:list,size_px:size,normal:axes[frame]};
   const ops=stockOps(seed,size,1);
   if(!ops.length||seeds.some(s=>s.frame===frame&&JSON.stringify(s.ops_px)===JSON.stringify(ops)))return;
   const preview=reproject(ops,report,1,src,g,frame);
   if(preview.status==='review')seeds.push({...seed,ops_px:ops,preview});
  };
  make('sheet_outline',[]);
  if(holes.length)make('sheet_rims',holes);
  if(axial&&center)make('family_axial',[center]);
  if(family==='plate'||family==='housing'){
   const supported=holes.filter(c=>c.kind==='through_bore');
   if(supported.length)make('family_ports',supported);
  }
 }
 return {seeds,families,outlines,voids,warnings:['PIXELS_ONLY','VERIFY_MATERIAL_AND_DATUM']};
}

export function instantiate(seed,scaling){
 const size=sizeOf(scaling.candidate_mm,seed.frame);
 return {size,ops:stockOps(seed,size,scaling.px_per_mm)};
}

// A weak projection cannot be hidden by two good ones.
export function acrossViews(preview){
 const views=['front','plan','side'].map(role=>preview?.views?.[role]);
 if(preview?.status!=='review'||views.some(v=>!Number.isFinite(v?.score)))return null;
 const weakest=Math.min(...views.map(v=>v.score));
 const rims=views.reduce((a,v)=>a+(v.inner_rims||0),0);
 const missed=views.reduce((a,v)=>a+(v.unmatched_rims||0),0);
 return {weakest:round(weakest),missed,score:round(.55*preview.score+.35*weakest+.10*(1-missed/Math.max(1,rims)))};
}
