import {normalizePoints,pointIssues} from './ops194.mjs';
import {depth115} from './depth115.mjs';
import {relief115} from './relief115.mjs';

const list=x=>Array.isArray(x)?x:[];
const num=x=>Number.isFinite(x)&&Math.abs(x)<=1e6;
const pt=p=>list(p).length===2&&num(p[0])&&num(p[1]);
const same=(p,q)=>p[0]===q[0]&&p[1]===q[1];
const empty=x=>x==null||Array.isArray(x)&&!x.length;
const polygon=p=>p.length>=3&&p.length<=200&&p.every(pt)&&!pointIssues({ops:[['profile',1,p]]}).length;

// Only join exact endpoints of explicit straight edges. Degree two is not
// sufficient: separate loops and self-intersections must not become a face.
function stitch(edges){
 if(edges.length<3||edges.length>200)return;
 const vertices=new Map();
 function connect(a,b){
  const k=a.join(',');
  if(!vertices.has(k))vertices.set(k,[]);
  vertices.get(k).push(b);
 }
 for(const [a,b] of edges){
  if(same(a,b))return;
  connect(a,b);connect(b,a);
 }
 if([...vertices.values()].some(v=>v.length!==2||same(...v)))return;
 const path=[edges[0][0]];
 let p=edges[0][1];
 while(!same(p,path[0])&&path.length<edges.length){
  const [a,b]=vertices.get(p.join(','));
  const next=same(a,path.at(-1))?b:a;
  path.push(p);p=next;
 }
 if(path.length===edges.length&&same(p,path[0]))return path;
}

function rectangle([a,b]){
 if(a[0]===b[0]||a[1]===b[1])return;
 return [a,[b[0],a[1]],b,[a[0],b[1]]];
}

// A crossed perimeter may still contain every correct vertex. Use the
// independently traced silhouette solely as a permutation. Never translate
// the draft, fill a missing corner or change a nominal from pixel distances.
function perimeter(sheet,plan,links){
 const layout=sheet?.roles?.layout,keys=['plan','front','side'];
 if(layout?.status!=='candidate'||new Set(keys.map(k=>layout[k]).filter(Boolean)).size!==3||
  (plan.frame??'plan')!=='plan'||list(sheet.material?.conflicts).some(c=>c?.view===layout.plan))return;
 const [,height,p]=plan.ops[0],size=plan.size_mm;
 if(list(size).length!==3||!size.every(n=>num(n)&&n>0)||size[2]!==height||p.length<4||p.length>120||
  !p.every(pt)||new Set(p.map(q=>q.join(','))).size!==p.length)return;
 if(list(links).some(l=>l?.kind==='overall'&&['X','Y','Z'].includes(l.axis)&&
  size['XYZ'.indexOf(l.axis)]!==l.nominal_mm))return;
 for(const i of [0,1]){
  const coords=p.map(q=>q[i]);
  if(Math.abs(Math.min(...coords)+size[i]/2)>.001||Math.abs(Math.max(...coords)-size[i]/2)>.001)return;
 }
 const seeds=list(sheet.hypotheses).filter(s=>s?.origin==='sheet_outline'&&s.frame==='plan'&&s.view===layout.plan);
 if(seeds.length!==1)return;
 const [{size_px:px,ops_px,preview}]=seeds;
 if(preview?.status!=='review'||!keys.every(k=>preview.views?.[k]?.id===layout[k]&&preview.views[k].score>=.92)||
  list(px).length!==3||!px.every(v=>num(v)&&v>0))return;
 const scale=px[0]/size[0];
 if(scale<2||px.some((n,j)=>Math.abs(n-size[j]*scale)>2))return;
 const outer=ops_px?.[0];
 const trace=outer?.[0]==='profile'?outer[2]:outer?.[0]==='block'?
  rectangle([[-px[0]/2,-px[1]/2],[px[0]/2,px[1]/2]]):null;
 if(list(trace).length!==p.length||!trace.every(pt))return;
 const walks=new Map();
 for(const sign of [1,-1]){
  const path=[];
  for(const [x,y] of trace){
   const hits=p.filter(([u,v])=>Math.hypot(u*scale-x,v*scale-sign*y)<=2);
   if(hits.length!==1)break;
   path.push(hits[0]);
  }
  if(path.length!==p.length||!polygon(path))continue;
  // Reversing or rotating a loop preserves its undirected edges.
  const signature=path.map((v,i)=>[p.indexOf(v),p.indexOf(path[(i+1)%path.length])].sort().join('-')).sort().join(',');
  if(!walks.has(signature))walks.set(signature,path);
 }
 if(walks.size===1)return {op:['profile',height,walks.values().next().value],method:'outline_order',
  source:{view:layout.plan,scale_px_per_mm:scale,review_only:true,pixel_estimate:false}};
}

// Ask the existing projection checks for a feature independently of the
// incomplete row. The probe is never returned, even when recovery fails.
function projected(sheet,plan,i,points,links,src){
 const [kind,depth,,entry]=plan.ops[i];
 if(!i||!['pocket','boss'].includes(kind)||!points.every(pt)||![1,2].includes(points.length))return;
 const probe={...plan,ops:plan.ops.filter((_,j)=>j!==i)};
 const choices=[];
 function appended(r){
  const ops=r.plan.ops;
  if(r.changed&&ops.length===plan.ops.length&&probe.ops.every((op,j)=>JSON.stringify(ops[j])===JSON.stringify(op)))
   return ops.at(-1);
 }
 const relief=relief115(sheet,probe,links,src),cut=appended(relief);
 if(cut&&cut[0]===kind&&cut[1]===depth&&cut[3]===entry){
  const [a,,b]=cut[2],center=a.map((v,j)=>(v+b[j])/2);
  const matches=points.length===1?same(center,points[0]):
   rectangle(points)&&points.every(p=>cut[2].some(q=>same(p,q)));
  if(matches)choices.push({op:cut,method:'projected_rectangle',source:relief.evidence});
 }
 if(kind==='pocket'&&points.length===1){
  const bore=depth115(sheet,probe,links,src),op=appended(bore);
  if(op?.[0]==='blind'&&op[4]===depth&&op[5]===entry&&same(points[0],op.slice(2,4)))
   choices.push({op,method:'projected_bore',source:bore.evidence});
 }
 if(choices.length===1)return choices[0];
}

export function contourRecovery(sheet,plan,links=[],src){
 const skip={plan,changed:false,evidence:null};
 if(!list(plan?.ops).length||plan.ops.length>32||!empty(plan.evidence)||!empty(plan.constraints)||
    (plan.unresolved!=null&&!Array.isArray(plan.unresolved)))return skip;
 const ops=plan.ops.slice(),changes=[],issues=[];
 for(const [i,op] of plan.ops.entries()){
  if(!Array.isArray(op)||!['profile','pocket','boss'].includes(op[0]))continue;
  const profile=op[0]==='profile',p=op[2];
  if(!num(op[1])||op[1]<=0||(profile?op.length!==3:op.length!==4||!['min','max'].includes(op[3])))continue;
  const edges=Array.isArray(p)&&p.length>0&&p.length<=200&&p.every(v=>list(v).length===2&&v.every(pt));
  const rect=Array.isArray(p)&&p.length===3&&p[0]==='rect'&&pt(p[1])&&pt(p[2]);
  const issue=pointIssues(normalizePoints({ops:[op]}))[0];
  if(!edges&&!rect&&!issue)continue;
  let hit;
  if(edges||rect){
   const points=edges?stitch(p):rectangle(p.slice(1));
   if(points&&polygon(points)){
    const row=op.slice();row[2]=points;
    hit={op:row,method:edges?'closed_edges':'explicit_rectangle'};
   }
  }else if(profile&&!i&&issue?.reason==='INVALID_CONTOUR'){
   hit=perimeter(sheet,plan,links);
  }else if(!profile&&Array.isArray(p)&&p.length<=2){
   hit=projected(sheet,plan,i,pt(p)?[p]:p,links,src);
  }
  if(!hit){
   issues.push({op:i+1,type:op[0],reason:edges?'EDGE_LOOP':issue?.reason??'RECTANGLE'});
   continue;
  }
  ops[i]=hit.op;
  changes.push({op:i+1,method:hit.method,...(hit.source&&{source:hit.source})});
 }
 if(!changes.length&&!issues.length)return skip;
 const evidence={code:issues.length?'CONTOUR_RECHECK':'CONTOUR_RECOVERED',review_only:true,
  pixel_estimate:changes.some(c=>c.source?.pixel_estimate),issues,changes};
 if(issues.length){
  evidence.advice='Перечитай контур операций '+issues.map(q=>q.op).join(', ')+
   ' по исходнику. Нужны все вершины по порядку обхода без повтора первой. Для круглой выборки проверь диаметр, вход и глубину по разрезу.';
  return {...skip,evidence};
 }
 return {changed:true,evidence,plan:{...plan,ops,unresolved:[...list(plan.unresolved),
  'Проверь восстановленные контуры по исходным видам и размерам до построения.']}};
}
