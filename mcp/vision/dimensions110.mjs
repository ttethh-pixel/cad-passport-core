import {dimensions} from './graphics.mjs';
import {outerSupportsInView} from './split-outer-dimension.mjs';

const inside=([x,y,w,h],[u,v],e=0)=>u>=x-e&&u<=x+w+e&&v>=y-e&&v<=y+h+e;
const dist=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
const round=x=>Math.round(x*1000)/1000;
const covers=(s,i,value,e)=>Math.min(s.a[i],s.b[i])-e<=value&&Math.max(s.a[i],s.b[i])+e>=value;
const structural=s=>['outer','inner','hidden'].includes(s.layer);

// A witness line has to reach an actual edge or a silhouette extremum.
// Merely falling into the same view rectangle is not enough.
function linear(o,v,segments,byId){
 const i=o.axis==='x'?0:1,j=1-i,b=v.box;
 const ends=o.anchors.map(p=>p[i]),eps=Math.max(3,Math.min(7,b[i+2]*.012));
 if(o.outer_support){
  const {contacts}=o.outer_support;
  if(!outerSupportsInView(o,b))return;
  return {view_id:v.id,axis:v.axes?.[i]??null,kind:'overall',supports:contacts.map((point_px,side)=>({side,point_px})),
   span_px:round(ends[1]-ends[0]),outer_support:o.outer_support,shaft_segments:o.shaft_segments};
 }
 if(Math.abs(ends[1]-ends[0])<2*eps||ends.some(x=>x<b[i]-eps||x>b[i]+b[i+2]+eps))return;
 const supports=[];
 for(const [k,x] of ends.entries()){
  const ext=byId.get(o.extensions[k]);
  if(!ext||ext.axis!==['x','y'][j]||!covers(ext,j,o.anchors[k][j],5)||Math.abs(ext.a[i]-x)>eps)return;
  const side=[0,1].find(n=>Math.abs(x-b[i]-n*b[i+2])<=eps);
  if(side!==undefined&&covers(ext,j,Math.max(b[j],Math.min(b[j]+b[j+2],o.anchors[k][j])),9)){
   supports.push({side});continue;
  }
  const edge=segments.find(s=>structural(s)&&s.id!==ext.id&&s.axis===ext.axis&&
   Math.abs(s.a[i]-x)<=eps&&Math.abs(s.b[i]-x)<=eps&&[s.a,s.b].some(p=>inside(b,p,eps)&&covers(ext,j,p[j],9)));
  if(!edge)return;
  supports.push({edge:edge.id});
 }
 const overall=supports.every(t=>t.side!==undefined);
 return {view_id:v.id,axis:v.axes?.[i]??null,kind:overall?'overall':'step',supports,span_px:round(Math.abs(ends[1]-ends[0]))};
}

function leader(o,v,circles,mark){
 const targets=[];
 for(const [k,p] of o.anchors.entries()){
  if(!o.arrow_evidence[k]||!inside(v.box,p,4))continue;
  for(const c of circles){
   if(!inside(v.box,c.center)||c.radius<6||Math.abs(dist(p,c.center)-c.radius)>4)continue;
   const q=o.anchors[1-k],len=dist(p,q);
   if(!len||Math.abs((p[0]-q[0])*(p[1]-c.center[1])-(p[1]-q[1])*(p[0]-c.center[0]))/len>Math.max(4,c.radius*.15))continue;
   if(!targets.some(t=>dist(t.center,c.center)<4&&Math.abs(t.radius-c.radius)<4))targets.push(c);
  }
 }
 if(targets.length!==1)return;
 const rim=targets[0];
 return {view_id:v.id,axis:null,kind:mark?.kind??'circle_leader',center_px:rim.center,
  span_px:round(rim.radius*(mark?.kind==='radius'?1:2))};
}

export function dimensionLinks({src,g,report,labels=[],marks=[]}){
 const views=(report?.views??[]).filter(v=>v.kind_hint!=='possible_axonometric'&&v.box);
 const segments=g?.segments??[],byId=new Map(segments.map(s=>[s.id,s]));
 const links=[],readings=new Map(),ambiguous=[],alternatives126=[];
 const log=(label_id,reason,hits=[])=>{if(process.env.TFLEX_STUDY_126)alternatives126.push({label_id,reason,hits:hits.slice(0,12),truncated:hits.length>12})};
 for(const m of marks){
  if(!m.box||m.field!=='value'||m.unit!=='mm'||!(m.value>0)||!Number.isFinite(m.value)||
   ['metadata','possible_grid'].includes(m.hint))continue;
  const key=m.box.join(',');
  readings.set(key,readings.has(key)?null:m);
 }
 // The layer cache only keeps the top shaft, without its label ID. Recover
 // alternatives from the same raster, retaining the label's source box.
 const input=labels.slice(0,500);
 const candidates=src?.data?dimensions(src,{segments},input):input.map(l=>({...l,label_id:l.id,
  options:(g?.links??[]).filter(o=>o.label_id===l.id)}));
 for(const {label_id,box,options} of candidates){
  const mark=readings.get(box.join(','));
  if(mark===null){log(label_id,'duplicate_reading');ambiguous.push(label_id);continue;}
  const hits=[];
  for(const o of options.slice(0,8)){
   // The general dimension detector penalises oblique shafts by three
   // points. A radial alignment and a tapered tip at a rim independently
   // constrain a leader, so do not require two extension lines in this case.
   if(o.score<(o.axis==='oblique'?-4:.5)||!o.extensions||!o.arrow_evidence||!o.anchors)continue;
   const rim=mark&&['diameter','radius'].includes(mark.kind);
   if(mark&&!rim&&mark.kind!=='linear')continue;
   const straight=!rim&&['x','y'].includes(o.axis)&&o.extensions.every(Boolean)&&new Set(o.extensions).size===2;
   if(!straight&&!rim&&o.axis!=='oblique')continue;
   for(const v of views){
    const target=straight?linear(o,v,segments,byId):leader(o,v,g.circles??[],mark);
    if(!target)continue;
    const supported=!o.split&&(!straight||o.arrow_evidence.every(Boolean))&&v.axes?.length===2;
    hits.push({...target,segment:o.segment,anchors:o.anchors,extensions:o.extensions,arrow_evidence:o.arrow_evidence,
     score:o.score,status:supported?'candidate':'review'});
   }
  }
  const best=hits[0];
  if(!best)continue;
  if(hits.slice(1).some(t=>best.score-t.score<.6&&(t.view_id!==best.view_id||t.kind!==best.kind||
   t.anchors.some((p,k)=>dist(p,best.anchors[k])>5)))){
   log(label_id,'competing_geometry',hits);ambiguous.push(label_id);continue;
  }
  links.push({label_id,box,...best,nominal_mm:mark?.value??null,ref:mark?.ref??null});
 }
 const used=new Map();
 for(const l of links){
  const key=JSON.stringify([l.segment,l.anchors]);
  if(used.has(key)){log(l.label_id,'shared_arrows',[used.get(key),l]);used.get(key).status=l.status='review';ambiguous.push(l.label_id);}
  used.set(key,l);
 }
 return {links,ambiguous,...(alternatives126.length&&{alternatives126}),truncated:labels.length>input.length,examined:input.length};
}

function stockDimensions(ops){
 const [kind,a,b,c]=ops?.[0]??[];
 if(ops?.some(o=>['boss','pad'].includes(o[0])))return;
 if(kind==='block')return [a,b,c];
 if(kind==='ring'||kind==='cylinder')return [a,a,kind==='ring'?c:b];
 if(kind==='profile'&&Array.isArray(b)&&b.length>=3&&b.length<=200){
  const span=i=>{const x=b.map(p=>p[i]);return Math.max(...x)-Math.min(...x);};
  return [span(0),span(1),a];
 }
}
function diameterAt(ops,l,v,ppm){
 if(!l.center_px||v?.axes?.join('')!=='XY'||!(ppm>0)||!Number.isFinite(ppm))return;
 const [x,y,w,h]=v.box,[u,t]=l.center_px;
 const options=[];
 function add(d,cx,cy){
  if(Math.hypot(u-x-w/2-cx*ppm,Math.abs(t-y-h/2)-Math.abs(cy*ppm))<=4)options.push(d);
 }
 for(const [k,a,b,c,d] of ops){
  if(k==='ring'){add(a,0,0);add(b,0,0);}
  if(k==='cylinder')add(a,0,0);
  if(k==='hole'&&(d??'Z')==='Z')add(a,b,c);
 }
 if(options.length===1)return options[0]/(l.kind==='radius'?2:1);
}
export function dimensionMatch(ops,ev,{report,ppm}={}){
 const checks=[],pixel_warnings=[],codes=new Set(),size=stockDimensions(ops);
 for(const l of ev?.links??[]){
  if(l.status!=='candidate')continue;
  const v=report?.views?.find(x=>x.id===l.view_id);
  const expected=l.kind==='overall'?size?.['XYZ'.indexOf(l.axis)]:diameterAt(ops,l,v,ppm);
  if(!(expected>0&&Number.isFinite(expected)))continue;
  const readable=Number.isFinite(l.nominal_mm)&&l.nominal_mm>0;
  const pixel=Number.isFinite(ppm)&&ppm>0?round(l.span_px/ppm):null;
  const conflict=readable&&Math.abs(expected-l.nominal_mm)>Math.max(.02,.0001*l.nominal_mm);
  if(conflict)codes.add('CHECK_DIMENSION_BINDING');
  if(pixel!==null&&Math.abs(pixel-expected)>Math.max(5/ppm,.05*expected))pixel_warnings.push(l.label_id);
  checks.push({label_id:l.label_id,ref:l.ref,expected_mm:round(expected),nominal_mm:l.nominal_mm,pixel_mm:pixel,conflict});
 }
 return {risk:codes.size>0,codes:[...codes],checks,pixel_warnings};
}
