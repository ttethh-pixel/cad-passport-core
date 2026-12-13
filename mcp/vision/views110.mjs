import {summarizeViews} from './projection-review.mjs';

const planes={front:['X','Z'],plan:['X','Y'],side:['Y','Z']};
const roles=Object.keys(planes);
const point=p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite);
const box=b=>Array.isArray(b)&&b.length===4&&b.every(Number.isFinite)&&b[2]>0&&b[3]>0;
const round=x=>Math.round(1000*x)/1000;
const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
const spread=values=>{
 const unique=[];
 for(const value of values.sort((a,b)=>a-b))if(!unique.length||value-unique.at(-1)>4)unique.push(value);
 return unique;
};
function characteristics(v,segments){
 const [x,y,w,h]=v.box,limit=Math.max(10,.12*Math.max(w,h));
 const directions=[[],[],[]],hatch=[];
 for(const {a,b,layer} of segments){
  const u=(a[0]+b[0])/2,t=(a[1]+b[1])/2;
  if(u<x||u>x+w||t<y||t>y+h)continue;
  const length=distance(a,b);
  if(length<8)continue;
  const angle=(Math.atan2(b[1]-a[1],b[0]-a[0])*180/Math.PI+180)%180;
  if(layer==='hatch'&&angle>10&&angle<170&&Math.abs(angle-90)>10){
   if(hatch.length<128)hatch.push({angle,u,v:t});
  }else if(length>=limit&&['inner','outer'].includes(layer)){
   const i=[30,90,150].findIndex(axis=>Math.abs(axis-angle)<=6);
   if(i>=0&&directions[i].length<80)directions[i].push({a,b});
  }
 }
 // A set of nearly coincident Hough fits is one stroke, not a section.
 let bands=0;
 for(const s of hatch){
  const a=s.angle*Math.PI/180;
  const offsets=spread(hatch.filter(t=>Math.abs(t.angle-s.angle)<=3)
   .map(t=>t.u*Math.sin(a)-t.v*Math.cos(a)));
  for(let i=2;i<offsets.length;i++){
   const p=offsets[i-1]-offsets[i-2],q=offsets[i]-offsets[i-1];
   if(Math.abs(p-q)<=.22*Math.max(p,q))bands=Math.max(bands,offsets.length);
  }
 }
 // Three families alone also describe a hexagon. Require three edges at
 // the same endpoint, including a depth edge, and support in each family.
 const edges=directions.map((list,i)=>{
  const a=(30+60*i)*Math.PI/180;
  return spread(list.map(s=>((s.a[0]+s.b[0])*Math.sin(a)-(s.a[1]+s.b[1])*Math.cos(a))/2)).length;
 });
 const at=(s,p)=>Math.min(distance(s.a,p),distance(s.b,p))<=Math.max(4,Math.min(10,limit*.08));
 const junction=edges.every(n=>n>=2)&&directions[1].some(s=>[s.a,s.b].some(p=>
  directions[0].some(t=>at(t,p))&&directions[2].some(t=>at(t,p))));
 return {id:v.id,section:bands>=3,isometric:v.iso119===true||junction&&bands<3,
  evidence:{hatch_bands:bands,edges_30_90_150:edges,junction,prior:v.kind_hint??null}};
}

// Position alone cannot distinguish first and third angle projection.
// Compare distances only on shared axes and reward actual paired walls.
export function viewRoles({src,g,report}={}){
 const segments=(g?.segments??[]).filter(s=>point(s.a)&&point(s.b));
 const source=new Map((report?.views??[]).filter(v=>box(v.box)).map(v=>[v.id,v]));
 const views=Array.from(source.values(),v=>characteristics(v,segments));
 const iso=new Set(views.filter(v=>v.isometric).map(v=>v.id));
 const candidates=[];
 for(const l of report?.layout_candidates??[]){
  const ids=roles.map(k=>l[k]);
  if(l.status!=='candidate'||new Set(ids).size!==3||ids.some(id=>!source.has(id)||iso.has(id))||
    !Array.isArray(l.extent_px)||l.extent_px.length!==3||!l.extent_px.every(n=>Number.isFinite(n)&&n>0))continue;
  const [front,plan,side]=ids.map(id=>source.get(id));
  const span=(v,i)=>v.span_px?.[i]??v.box[i+2];
  const mid=(v,i)=>v.box[i]+v.box[i+2]/2;
  const error=(a,b,i,j=i)=>{
   const tolerance=Math.max(4,.035*Math.min(span(a,i),span(b,j)));
   return Math.max(Math.abs(span(a,i)-span(b,j)),i===j?Math.abs(mid(a,i)-mid(b,i)):0)/tolerance;
  };
  const diffs=[error(front,plan,0),error(front,side,1),error(plan,side,1,0)];
  if(!diffs.every(n=>n<=1))continue;
  const walls=new Set();
  for(const f of report.features??[]){
   if(!ids.includes(f.view))continue;
   for(const e of f.evidence??[]){
    if(ids.includes(e.view)&&e.view!==f.view&&[f.view,e.view].includes(l.front)&&e.segments?.length===2)
     walls.add(e.view+':'+e.segments.slice().sort().join('/'));
   }
  }
  const residual=diffs.reduce((a,b)=>a+b,0)/3;
  candidates.push({layout:l,walls:walls.size,residual:round(residual),score:round(1-residual+.16*Math.min(3,walls.size))});
 }
 candidates.sort((a,b)=>b.score-a.score);
 const [best,next]=candidates;
 const layout=best&&(!next||best.score-next.score>=.25&&best.residual<=.5)?best.layout:null;
 const warnings=[];
 if(!layout)warnings.push(best?'AMBIGUOUS_VIEW_LAYOUT':'CHECK_VIEW_ASSIGNMENT');
 if(report?.layout_candidates?.some(l=>l.status==='check_depth'))warnings.push('CHECK_DEPTH');
 for(const v of views){
  const role=roles.find(k=>layout?.[k]===v.id);
  if(layout&&!role&&['iso','combined'].includes(process.env.TFLEX_STUDY_118)){
   const e=v.evidence,[left,,right]=e.edges_30_90_150;
   if(e.junction||(e.prior==='possible_axonometric'&&left>=3&&right>=3)){
    v.isometric=true;
    v.role='isometric';
    v.axes=null;
    v.shared=[];
    continue;
   }
  }
  v.role=role??(v.section?'section':v.isometric?'isometric':'unknown');
  v.axes=role?planes[role].slice():null;
  v.shared=(report?.links??[]).filter(l=>l.status==='candidate'&&l.views.includes(v.id))
   .map(l=>({axis:l.shared_axis,with:l.views.find(id=>id!==v.id)}));
 }
 return {views,layout,ranked:candidates.map(({layout,...r})=>({...r,front:layout.front,plan:layout.plan,side:layout.side})),
  warnings,...(src&&{sheet_px:[src.width,src.height]})};
}

export function assignedReport(report,roles){
 const chosen=roles.layout;
 const byId=new Map(roles.views.map(v=>[v.id,v]));
 const views=report.views.map(v=>{
  const m=byId.get(v.id);
  return {...v,axes:m?.axes??null,kind_hint:m?.section?'possible_section':
   m?.isometric?'possible_axonometric':m?.axes?'possible_'+m.role:'unassigned'};
 });
 const features=(report.features??[]).map(f=>{
  const axes=byId.get(f.view)?.axes;
  return {...f,normal_axis:axes?['X','Y','Z'].find(k=>!axes.includes(k)):null};
 });
 const layout_candidates=report.layout_candidates.map(l=>l.status==='candidate'&&
  (!chosen||!Object.keys(planes).every(k=>l[k]===chosen[k]))?{...l,status:'deferred'}:l);
 const warnings=[...new Set([...(report.warnings??[]).filter(w=>!chosen||w!=='CHECK_VIEW_ASSIGNMENT'),...roles.warnings])];
 const updated={...report,views,features,layout_candidates,warnings};
 updated.summary={...report.summary,...summarizeViews(updated)};
 return updated;
}
