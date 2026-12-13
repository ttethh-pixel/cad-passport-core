import {ink} from './graphics.mjs';
import {wall113} from './wall113.mjs';
import {profile} from './profiles.mjs';

const list=a=>Array.isArray(a)?a:[];
const positive=n=>Number.isFinite(n)&&n>0&&n<=1e6;
const point=p=>list(p).length===2&&Number.isFinite(p[0])&&Number.isFinite(p[1]);
const near=(a,b,e=3)=>Math.abs(a-b)<=e;
const round=n=>Math.round(n*1e8)/1e8||0;
const number=n=>typeof n==='string'&&/^\d{1,7}([.,]\d{1,6})?$/.test(n.trim())?Number(n.replace(',','.')):n;

// A coordinate line can end on the centre of a pair of hidden walls.
// Work outside the view and require a shaft, a crossing extension and a
// widened tip that returns to the narrow shaft. Reject isolated crossings.
function arrow(src,u,v,s){
 let stem=0;
 for(let k=1;k<=11;k++)if(ink(src,u+k*s,v,210))stem++;
 if(stem<10)return false;
 let extension=0;
 for(let k=-3;k<=3;k++){
  let hits=0;
  for(let j=2;j<=8;j++)hits+=ink(src,u+k,v+j,220)+ink(src,u+k,v-j,220);
  extension=Math.max(hits,extension);
 }
 if(extension<10)return false;
 let wide=0,thin=0;
 for(let k=3;k<=23;k++){
  const x=u+k*s;
  let w=1;
  for(const side of [-1,1])for(let j=1;j<=6&&ink(src,x,v+side*j,170);j++)w++;
  if(w>=4)wide++;
  if(wide>=3&&w<=2)thin++;
 }
 return wide>=3&&thin>=3;
}

function shaft(src,a,b,[,top,,h]){
 const rows=[];
 const reach=Math.min(360,Math.max(120,2*h));
 for(let y=Math.max(0,Math.floor(top-reach));y<Math.min(src.height,top+h+reach);y++){
  if(y>top-8&&y<top+h+8)continue;
  if(arrow(src,a,y,1)&&arrow(src,b,y,-1)||arrow(src,a,y,-1)&&arrow(src,b,y,1))rows.push(y);
 }
 if(rows.length&&rows.at(-1)-rows[0]<=5)return rows[Math.floor(rows.length/2)];
}

function axisGraph(src,view,marks){
 const [left,top,w]=view.box,mid=left+w/2;
 const stations=[];
 for(const p of marks.slice().sort((a,b)=>a-b)){
  if(!near(p,stations.at(-1),2))stations.push(p);
 }
 const nodes=[left,...stations,left+w].map(Math.round),edges=[];
 if(nodes.some((u,i)=>i&&u-nodes[i-1]<10))return;
 for(let a=0;a<nodes.length;a++)for(let b=a+1;b<nodes.length;b++){
  if(a===0&&b===nodes.length-1)continue;
  const y=shaft(src,nodes[a],nodes[b],view.box);
  if(y!==undefined)edges.push({a,b,y,px:nodes[b]-nodes[a]});
 }
 if(!edges.length||edges.length>16)return;
 const connected=new Set([0,nodes.length-1]);
 for(let i=0;i<nodes.length;i++){
  const n=connected.size;
  for(const {a,b} of edges)if(connected.has(a)||connected.has(b))connected.add(a).add(b);
  if(n===connected.size)break;
 }
 if(connected.size!==nodes.length)return;
 return {view:view.id,mid,top,nodes,indices:marks.map(x=>nodes.findIndex(n=>near(n,x))),edges:edges.sort((a,b)=>a.y-b.y||a.a-b.a)};
}

function observed(b,view,expected){
 const [,top,,h]=view.box;
 const hits=list(b.evidence).filter(e=>e?.kind==='through_bore'&&e.view===view.id&&
  point(e.walls_px)&&point(e.interval_px)&&near(e.interval_px[0],top,5)&&near(e.interval_px[1],top+h,5)&&
  near(e.walls_px[1]-e.walls_px[0],b.diameter_px)&&near((e.walls_px[0]+e.walls_px[1])/2,expected,4));
 return hits.length===1?(hits[0].walls_px[0]+hits[0].walls_px[1])/2:undefined;
}

// No draft, millimetres or catalogue required to find the occupied stations.
// Each physical bore must appear in both orthogonal views. All Y stations
// use the same projection convention.
function registration(sheet,src){
 const l=sheet?.roles?.layout,m=sheet?.material;
 if(!src?.data||!positive(src.width)||!positive(src.height)||src.data.length!==4*src.width*src.height||
    l?.status!=='candidate'||list(l.extent_px).length!==3||!Array.from(l.extent_px).every(positive))return;
 const views=['plan','front','side'].map(k=>list(m?.views).find(v=>v?.id===l[k]));
 if(!views.every(v=>v?.id&&list(v.box).length===4&&Array.from(v.box).every(Number.isFinite)&&
   v.box[0]>=0&&v.box[1]>=0&&v.box[2]>=35&&v.box[3]>=20&&v.box[0]+v.box[2]<=src.width&&v.box[1]+v.box[3]<=src.height)||
   new Set(views.map(v=>v.id)).size!==3)return;
 const [plan,front,side]=views,[x,y,w,h]=plan.box;
 const bores=list(m.bores).filter(b=>b?.view===plan.id);
 if(bores.length<2||bores.length>12||list(m.conflicts).some(b=>b?.view===plan.id)||
    !near(w,front.box[2],6)||!near(h,side.box[2],6)||!near(front.box[3],side.box[3],6)||
    bores.some(b=>!point(b.center_px)||b.kind!=='through_bore'||!positive(b.diameter_px)||
      b.diameter_px<10||!near(b.diameter_px,bores[0].diameter_px)))return;
 const seed=list(sheet.hypotheses).find(s=>s?.frame==='plan'&&s.view===plan.id&&s.origin==='sheet_rims');
 const pv=seed?.preview?.views?.plan;
 if(!['plate','housing'].includes(seed?.family)||pv?.inner_rims!==bores.length||pv.unmatched_rims!==0)return;
 const u=bores.map(b=>observed(b,front,front.box[0]+front.box[2]/2+b.center_px[0]-x-w/2));
 if(!u.every(Number.isFinite))return;
 const X=axisGraph(src,front,u);
 if(!X)return;
 const choices=[];
 for(const sign of [1,-1]){
  const v=bores.map(b=>observed(b,side,side.box[0]+side.box[2]/2+sign*(y+h/2-b.center_px[1])));
  if(!v.every(Number.isFinite))continue;
  const Y=axisGraph(src,side,v);
  if(Y)choices.push({sign,Y});
 }
 if(choices.length)return {plan,bores,X,choices,extent:l.extent_px};
}

export function nominalPrompt117(sheet,src){
 const r=registration(sheet,src);
 if(!r)return '';
 const describe=g=>{
  const n=g.edges.length;
  const side=g.edges.every(e=>e.a===0)?' от левого края':g.edges.every(e=>e.b===g.nodes.length-1)?' от правого края':'';
  const rows=g.edges.every(e=>e.y<g.top)?'над видом':g.edges.every(e=>e.y>g.top)?'под видом':'над и под видом';
  return n+(n===1?' размер ':n<=4?' размера ':' размеров ')+rows+side;
 };
 return 'Прочитай только подписи на чертеже, в мм. Верни только JSON с пятью ключами size, diameter, count, x, y. '+
  'size — массив трёх габаритов пластины [длина X,ширина Y,толщина Z]. diameter и count — Ø и количество из общей выноски сквозных отверстий. x и y — массивы чисел. '+
  'x — горизонтальные размеры до осей отверстий на виде спереди '+(r.X.mid>r.choices[0].Y.mid?'справа':'слева')+' ('+describe(r.X)+'). '+
  'y — горизонтальные размеры до осей на боковом виде '+(r.X.mid>r.choices[0].Y.mid?'слева':'справа')+' ('+describe(r.choices[0].Y)+'). '+
  'Читай строки сверху вниз, слева направо. Перепиши числа как есть, без пересчёта к центру, допусков, фасок и ширины полок. Неизвестное — null.';
}

// The entries are lengths of dimension lines. A chain gives differences,
// not absolute ordinates. Labels may arrive out of order, but every edge
// must have one compatible nominal and every component needs a datum.
function resolve(g,values,span,ppm){
 if(list(values).length!==g.edges.length)return;
 const pool=Array.from(values,number);
 if(!pool.every(positive))return;
 const nodes=Array(g.nodes.length);
 nodes[0]=-span/2;
 nodes[nodes.length-1]=span/2;
 const links=[];
 for(const e of g.edges){
  const hits=[...new Set(pool.filter(d=>near(e.px,d*ppm,4)))];
  if(hits.length!==1)return;
  const mm=hits[0];
  pool.splice(pool.indexOf(mm),1);
  links.push({...e,mm});
 }
 for(let pass=0;pass<nodes.length;pass++){
  let progress=false;
  for(const {a,b,mm} of links){
   if(nodes[a]!=null&&nodes[b]!=null){
    if(!near(nodes[b]-nodes[a],mm,1e-7))return;
   }else if(nodes[a]!=null){nodes[b]=round(nodes[a]+mm);progress=true;}
   else if(nodes[b]!=null){nodes[a]=round(nodes[b]-mm);progress=true;}
  }
  if(!progress)break;
 }
 if(!Array.from(nodes).every((t,i)=>Number.isFinite(t)&&near(g.nodes[i]-g.mid,t*ppm,4)))return;
 return {stations:g.indices.map(i=>nodes[i]),view:g.view,links};
}

function inside([kind,w,h],x,y,r){
 if(kind==='block')return 2*(Math.abs(x)+r)<w&&2*(Math.abs(y)+r)<h;
 let hit=false;
 for(const [i,[a,b]] of h.entries()){
  const [u,v]=h[(i+1)%h.length],dx=u-a,dy=v-b;
  const t=Math.max(0,Math.min(1,((x-a)*dx+(y-b)*dy)/(dx*dx+dy*dy)));
  if(Math.hypot(x-a-t*dx,y-b-t*dy)<=r)return false;
  if((b>y)!==(v>y)&&x<a+(y-b)*dx/dy)hit=!hit;
 }
 return hit;
}

export function nominals117(sheet,seed,local,answer,ppm,src){
 if(!answer||answer.unit!=null&&!['mm','мм'].includes(answer.unit)||!positive(ppm)||
    seed?.origin!=='sheet_rims'||seed.frame!=='plan'||seed.normal!=='Z'||
    list(answer.size).length!==3||list(local?.size).length!==3||!list(local?.ops).length)return local;
 const size=Array.from(answer.size,number),[w,h,t]=size,d=number(answer.diameter);
 const r=registration(sheet,src);
 if(!r||seed.view!==r.plan.id||!positive(d)||number(answer.count)!==r.bores.length||
    !size.every((v,i)=>positive(v)&&positive(local.size[i])&&near(v*ppm,r.extent[i],4)&&near(v*ppm,local.size[i]*ppm,4))||
    r.bores.some(b=>!near(b.diameter_px,d*ppm)))return local;
 for(const link of list(sheet.dimensions?.links)){
  if(link?.status!=='candidate'||!positive(link.nominal_mm))continue;
  if(link.kind==='overall'&&['X','Y','Z'].includes(link.axis)&&!near(size['XYZ'.indexOf(link.axis)],link.nominal_mm,.02))return local;
  if(link.view_id===r.plan.id&&['diameter','radius'].includes(link.kind)&&
    (!near(d,link.nominal_mm*(link.kind==='radius'?2:1),.02)||link.depth_mm!=null||
     link.quantity>1&&link.quantity!==r.bores.length))return local;
 }
 const [base,...cuts]=local.ops;
 if(!Array.isArray(base)||cuts.length!==r.bores.length||
    !cuts.every(o=>Array.isArray(o)&&o.length===4&&o[0]==='hole'&&positive(o[1])&&point(o.slice(2))&&near(o[1]*ppm,d*ppm)))return local;
 let body;
 if(base[0]==='block'&&base.length===4&&local.size.every((v,i)=>near(v,base[i+1],.002)))body=['block',w,h,t];
 else if(base[0]==='profile'&&base.length===3&&near(base[1],local.size[2],.002)&&
   list(base[2]).length>=3&&base[2].length<=120&&Array.from(base[2]).every(point)){
  body=['profile',t,base[2].map(([u,v])=>[round(u*w/local.size[0]),round(v*h/local.size[1])])];
  try{profile({points:body[2]});}catch{return local;}
 }else return local;
 const X=resolve(r.X,answer.x,w,ppm);
 if(!X)return local;
 const [left,top,dx,dy]=r.plan.box;
 const used=new Set(),ids=[];
 for(const [,,x,y] of cuts){
  const idsNear=r.bores.map((b,i)=>[b,i]).filter(([b])=>
   Math.hypot(left+dx/2+x*ppm-b.center_px[0],top+dy/2-y*ppm-b.center_px[1])<=3);
  if(idsNear.length!==1||used.has(idsNear[0][1]))return local;
  used.add(idsNear[0][1]);ids.push(idsNear[0][1]);
 }
 let solution;
 for(const {sign,Y} of r.choices){
  const ys=resolve(Y,answer.y,h,ppm);
  if(!ys)continue;
  const rows=ids.map(i=>['hole',d,X.stations[i],sign*ys.stations[i]||0]);
  if(rows.some(([,d,x,y],j)=>!inside(body,x,y,d/2)||Math.hypot(x-cuts[j][2],y-cuts[j][3])*ppm>4||
    rows.slice(0,j).some(([,,a,b])=>Math.hypot(x-a,y-b)<=d)))continue;
  if(solution&&JSON.stringify(solution.rows)!==JSON.stringify(rows))return local;
  solution={rows,sign,ys};
 }
 if(!solution)return local;
 const ops=[body,...solution.rows];
 if(wall113({ops}).issues.length||JSON.stringify(ops)===JSON.stringify(local.ops))return local;
 return {...local,ops,size,evidence:{code:'STATION_NOMINALS',review_only:true,view:r.plan.id,sign_y:solution.sign,
  diameter_mm:d,count:cuts.length,size_mm:size,x:X,y:solution.ys}};
}
