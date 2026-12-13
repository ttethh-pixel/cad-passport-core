import {planAxialSection} from '../axial-section-plan.mjs';

const number=v=>Number.isFinite(v)&&Math.abs(v)<=1e6;
const positive=v=>number(v)&&v>0;
const eps=1e-8;
const centered=d=>[-d/2,d/2];
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
const validPolygon=rows=>Array.isArray(rows)&&rows.length>=3&&rows.length<=200&&
 rows.every(p=>Array.isArray(p)&&p.length===2&&p.every(number));
function polygonBox(rows){
 return [0,1].map(i=>{
  const a=rows.map(p=>p[i]);
  return [Math.min(...a),Math.max(...a)];
 });
}
function stock([kind,a,b,c]){
 if(kind==='block'&&[a,b,c].every(positive))return {box:[a,b,c].map(centered)};
 if(kind==='profile'&&positive(a)&&validPolygon(b)&&!c?.length)return {box:[...polygonBox(b),[0,a]]};
 let rows;
 if(kind==='turn'){
  if(!Array.isArray(a)||a.length>40||!a.every(row=>Array.isArray(row)&&row.length===3&&row.every(number)))return;
  try{planAxialSection(a);}catch{return;}
  rows=a;
 }else if(kind==='ring'||kind==='cylinder'){
  const h=kind==='ring'?c:b,d=kind==='ring'?b:0;
  if(!positive(h)||!positive(a)||!number(d)||d<0||d>=a)return;
  rows=[[-h/2,a,d],[h/2,a,d]];
 }else return;
 const D=Math.max(...rows.map(p=>p[1]));
 return {box:[centered(D),centered(D),[rows[0][0],rows.at(-1)[0]]],rows};
}

// Between shoulders and tool ends the remaining radial wall is the
// minimum of two linear functions. Its minimum occurs at an endpoint.
// Classify nonempty axial intervals, ignoring mere contact at an end.
function axial(rows,cuts){
 let wall=Infinity,z,solid=false,gap=false,split=false;
 for(let i=1;i<rows.length;i++){
  const a=rows[i-1],b=rows[i],dz=b[0]-a[0];
  if(!dz)continue;
  const levels=[a[0],b[0],...cuts.flatMap(c=>[c.lo,c.hi]).filter(v=>v>a[0]&&v<b[0])].sort((x,y)=>x-y);
  const radius=(v,k)=>v===a[0]?a[k]/2:v===b[0]?b[k]/2:(a[k]+(b[k]-a[k])*(v-a[0])/dz)/2;
  for(let j=1;j<levels.length;j++){
   const l=levels[j-1],h=levels[j];
   if(l===h)continue;
   const r=Math.max(0,...cuts.filter(c=>c.lo<=l&&c.hi>=h).map(c=>c.r));
   for(const t of [l,h]){
    const w=radius(t,1)-Math.max(radius(t,2),r);
    if(w<wall){wall=w;z=t;}
   }
   // Clip the linear outer radius at the cutter. A taper can contain
   // both a surviving and a fully removed portion in the same interval.
   const wl=radius(l,1)-r,wh=radius(h,1)-r;
   const mark=present=>{
    if(present){if(gap)split=true;solid=true;}
    else if(solid)gap=true;
   };
   if(wl===0&&wh===0)mark(false);
   else {if(wl)mark(wl>0);if(wh)mark(wh>0);}
  }
 }
 return {wall_mm:Math.max(0,wall),z_mm:z,empty:!solid,split};
}

// Numeric draft DSL, in the compiler's local coordinate system. A negative
// clearance alone is not proof of failure (slots and counterbores exist).
export function wall113(plan){
 const issues=[],checks=[],result={issues,checks};
 const ops=plan?.ops;
 if(!Array.isArray(ops)||!ops.length||ops.length>32)return result;
 let base,coaxial=true;
 const cuts=[];
 for(const [index,row] of ops.entries()){
  const op=index+1,kind=Array.isArray(row)&&typeof row[0]==='string'?row[0]:'unknown';
  const check={op,kind,scope:'unknown'};
  checks.push(check);
  const stop=(code,message)=>issues.push({op,code,message:'Операция '+op+'. '+message});
  if(!Array.isArray(row)){base=null;continue;}
  const [,a,b,c,n,p,dir]=row;
  if(['profile','pocket','boss'].includes(kind)&&Array.isArray(b)&&b.length<3)
   stop('WALL_CONTOUR','Для замкнутого контура нужны минимум три вершины [x,y]. Проверь контур по виду.');
  if(!index){
   base=stock(row);
   if(base?.rows)Object.assign(check,{scope:'axial'},axial(base.rows,[]));
   else if(base)Object.assign(check,{scope:'stock',height_mm:base.box[2][1]-base.box[2][0]});
   continue;
  }
  if(!base)continue;
  const {box,rows}=base;
  if(kind==='boss'){
   // The new bounds are known, but the material below the boss is local.
   if(positive(a)&&['min','max'].includes(c)&&validPolygon(b)){
    check.scope='added';check.height_mm=a;
    const outline=polygonBox(b);
    if(outline.some(([lo,hi],i)=>lo<box[i][0]||hi>box[i][1]))base=null;
    else {
     if(c==='min')box[2][0]-=a;
     else box[2][1]+=a;
     base={box};cuts.length=0;coaxial=false;
    }
   }else base=null;
   continue;
  }
  if(!['hole','blind','pattern','pocket'].includes(kind)){base=null;continue;}
  const pocket=kind==='pocket',blind=kind==='blind',pattern=kind==='pattern';
  const axis=pocket?'Z':(kind==='hole'?n:dir)??'Z',k=['X','Y','Z'].indexOf(axis);
  if(k<0||!positive(a)){coaxial=false;continue;}
  const [l,h]=box[k],span=h-l,depth=pocket?a:blind?n:span,entry=pocket?c:p;
  if(pocket||blind){
   if(!positive(depth)||!['min','max'].includes(entry)){coaxial=false;continue;}
   check.floor_limit_mm=span-depth;
   if(depth>=span)stop('WALL_DEPTH','Глубина достигает противоположного торца. Проверь сторону входа и сквозной характер выреза.');
  }
  if(pocket){
   coaxial=false;
   if(validPolygon(b))check.scope='depth';
   continue;
  }
  if(!number(b)||!number(c)||pattern&&(!Number.isInteger(n)||n<2||n>100||!positive(p))){
   coaxial=false;continue;
  }
  const plane=box.filter((_,i)=>i!==k),count=pattern?n:1;
  if(pattern)check.pitch_web_mm=p*Math.sin(Math.PI/n)-a;
  check.scope='envelope';check.axis=axis;
  let edge=Infinity,web=Infinity,remaining=Infinity;
  const previous=cuts.length;
  let hits=0;
  for(let i=0;i<count;i++){
   const t=2*Math.PI*i/count,r=a/2,x=b+(pattern?p*Math.cos(t)/2:0),y=c+(pattern?p*Math.sin(t)/2:0);
   const lo=blind&&entry==='max'?h-depth:l,hi=blind&&entry==='min'?l+depth:h;
   const cut={axis,r,x,y,lo,hi};
   const [u,v]=plane;
   const radial=rows&&axis==='Z';
   const margin=radial?u[1]-Math.hypot(x,y):Math.min(x-u[0],u[1]-x,y-v[0],v[1]-y);
   edge=Math.min(edge,margin-r);
   let missed=margin< -r-eps;
   if(radial&&Math.hypot(x,y)+r<=Math.min(...rows.map(q=>q[2]/2)))missed=true;
   for(let j=0;j<previous;j++){
    const q=cuts[j];
    if(q.axis!==axis)continue;
    const dist=distance(cut,q),gap=Math.max(lo-q.hi,q.lo-hi);
    if(dist+r<=q.r&&lo>=q.lo&&hi<=q.hi)missed=true;
    if(gap<0)web=Math.min(web,dist-r-q.r);
    if(dist<r+q.r)remaining=Math.min(remaining,gap);
   }
   if(!missed)hits++;
   if(!radial||x!==0||y!==0)coaxial=false;
   cuts.push(cut);
  }
  check.edge_limit_mm=edge;
  if(web!==Infinity)check.parallel_web_mm=web;
  if(remaining!==Infinity)check.axial_gap_mm=remaining;
  if(coaxial){
   Object.assign(check,{scope:'axial'},axial(rows,cuts));
   if(check.empty)stop('WALL_EMPTY','Осевой вырез полностью удаляет заготовку. Сверь наружные и внутренние диаметры.');
   else if(check.split)stop('WALL_SPLIT','Осевой вырез разделяет тело на части. Проверь диаметр и глубину в районе Z = '+check.z_mm+' мм.');
  }
  if(!hits)stop('WALL_NO_CUT','Вырез не затрагивает материал. Проверь базу, координаты и уже существующий канал.');
 }
 return result;
}
