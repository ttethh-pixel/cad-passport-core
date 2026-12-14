import {PNG} from 'pngjs';
import {clip,cropTransform} from './regions.mjs';

const point=(p,s)=>Array.isArray(p)&&p.length===2&&p.every(Number.isSafeInteger)&&
 p[0]>=0&&p[1]>=0&&p[0]<s.width&&p[1]<s.height;
const one=(rows,id)=>{const hits=rows.filter(x=>x.id===id);if(hits.length===1)return hits[0]};
const valid=(b,s)=>b?.length===4&&point(b.slice(0,2),s)&&b.slice(2).every(k=>Number.isSafeInteger(k)&&k>0)&&
 b[0]+b[2]<=s.width&&b[1]+b[3]<=s.height;
const same=(a,b)=>a.view_id===b.view_id&&a.axis===b.axis&&a.kind===b.kind&&
 [0,1].some(i=>a.anchors.every(([x,y],k)=>Math.hypot(x-b.anchors[i^k][0],y-b.anchors[i^k][1])<=2));

// Recheck both heads and the intervening line on the original raster.
// A detached line under the same text, or a solid contour, is not enough.
function shaft(src,i,anchors,b){
 const j=1-i,h=b[j+2],v=anchors[0][j];
 const ink=(u,t)=>{
  const [x,y]=i?[t,u]:[u,t];
  if(!point([x,y],src))return 0;
  const k=4*(y*src.width+x),a=src.data;
  return (765-a[k]-a[k+1]-a[k+2])*a[k+3]/195075;
 };
 if(h<8||h>80||Math.abs(anchors[1][j]-v)>1||Math.abs(v-b[j]-h/2)>.3*h)return false;
 return anchors.every(([x,y],k)=>{
  const u=i?y:x,dir=Math.sign(anchors[1-k][i]-u);
  const n=dir*((dir>0?b[i]:b[i]+b[i+2])-u)-Math.ceil(h/2);
  if(n<h||n>4096)return false;
  const mass=d=>[-2,-1,0,1,2].reduce((s,t)=>s+ink(u+dir*d,v+t),0);
  if(mass(1)<.2||mass(1)>1.6||mass(3)<mass(1)+.5||mass(6)<mass(3)+.5||mass(8)<3.2)return false;
  let gap=0,solid=0;
  for(let d=1;d<n;d++){
    if(Math.max(...[-1,0,1].map(t=>ink(u+dir*d,v+t)))>.16)gap=0;
    else if(++gap>2)return false;
    if(d>10&&mass(d)>2.5)solid++;
  }
  return solid<.1*n;
 });
}
const axes={front:['X','Z'],side:['Y','Z'],plan:['X','Y']};
function verified(src,sheet,l,label,a,hits){
 if(!a?.conditional126||a.status!=='review'||l.kind!=='step'||l.status!=='review'||l.origin!=='paired_shaft'||
   l.nominal_mm!=null||l.ref||!label?.reading_box120||a.axis!==l.axis||a.view_id!==l.view_id||
   a.evidence?.length!==2||!hits.length||!Number.isFinite(label.rotation))return false;
 const role=one(sheet.roles.views,l.view_id),v=one(sheet.material.views,l.view_id);
 const i=role?.axes?.indexOf(l.axis);
 if(![0,1].includes(i)||role.section||role.isometric||axes[role.role]?.[i]!==l.axis||
   Number(label.rotation%180!==0)!==i||!valid(v?.box,src))return false;
 const j=1-i,b=label.reading_box120,mid=b[j]+b[j+2]/2;
 if(hits.some(t=>t.view_id!==l.view_id||t.axis!==l.axis||t.anchors.some(p=>Math.abs(p[j]-mid)<=b[j+2])))return false;
 if(new Set(a.evidence.map(e=>e.kind)).size!==2)return false;
 const ok=a.evidence.every((e,k)=>{
  const p=l.anchors[k];
  if(!e.point_px?.every((x,n)=>x===p[n])||e.kind!==(k?a.to:a.from))return false;
  if(e.kind==='outer'&&e.source==='single_witness'){
   const side=Number(p[i]>l.anchors[1-k][i]);
   return e.trace?.side===side&&e.trace.length>=8&&e.trace.gap<=12&&
     Math.abs(p[i]-v.box[i]-side*(v.box[i+2]-1))<=3;
  }
  if(e.kind!=='axis'||e.source!=='projected_center'||e.projections?.length!==1)return false;
  const q=e.projections[0],r=one(sheet.roles.views,q.view_id),w=one(sheet.material.views,q.view_id);
  return q.transfer==='aligned'&&q.raster===false&&r&&r.role!==role.role&&!r.section&&!r.isometric&&
   role.shared?.some(m=>m.with===q.view_id&&m.axis===(i?'y':'x'))&&
   axes[r.role]?.[i]===l.axis&&r.axes?.[i]===l.axis&&valid(w?.box,src)&&
   Math.abs(w.box[i]-v.box[i])<=3&&Math.abs(w.box[i+2]-v.box[i+2])<=3&&
   q.centers_px?.length===1&&Math.abs(q.centers_px[0][i]-p[i])<=2&&q.radius_px>0;
 });
 return ok&&shaft(src,i,l.anchors,b);
}

export function held133(src,sheet,labels){
 const d=sheet.dimensions;
 if(!d?.ambiguous?.length||d.held133)return;
 const items=[],released=[];
 for(const l of d.links){
  const id=l.label_id;
  if(!d.ambiguous.includes(id)||!['step','overall'].includes(l.kind))continue;
  const label=one(labels,id),b=label?.reading_box120??l.box;
  if(!valid(b,src)||l.anchors?.length!==2||!l.anchors.every(p=>point(p,src)))continue;
  const group=d.alternatives126?.find(x=>x.label_id===id);
  const old=[...group?.hits??[],...[...d.alternate_review??[],...d.interior122??[]].filter(t=>t.label_id===id)];
  const hits=old.filter(t=>t.anchors?.length===2&&t.anchors.every(p=>point(p,src)));
  const a=d.datums123?.find(t=>t.label_id===id);
  const candidates=[];
  for(const t of [l,...hits]){
    const other=candidates.find(c=>same(c,t));
    if(other){if(t.label_id&&!other.labels.includes(t.label_id))other.labels.push(t.label_id);continue}
    candidates.push({view_id:t.view_id,axis:t.axis??null,kind:t.kind,anchors:t.anchors,labels:[t.label_id??id]});
  }
  const conflict=candidates.some(c=>c.view_id!==l.view_id||c.axis!==l.axis);
  const shared=candidates.some(c=>c.labels.length>1);
  if(!group?.truncated&&!d.truncated&&group?.reason!=='duplicate_reading'&&hits.length===old.length&&
    d.links.filter(t=>t.label_id===id).length===1&&verified(src,sheet,l,label,a,hits)){
    released.push({label_id:id,view_id:l.view_id,code:'INDEPENDENT_AXIS_AND_OUTER',candidates});
    delete a.conditional126;
    continue;
  }
  const [code,question]=conflict?['CHECK_DIRECTION','Какой вид и направление подтверждают обе выносные?']:
   l.origin==='interior_gap131'?['CHECK_INTERIOR','Стрелки упираются во внутренние стенки или во внешний контур?']:
   shared?['SHARED_ARROWS','К какой из соседних надписей относится эта пара стрелок?']:
   candidates.length===1?['CHECK_BASES','Проверь обе опоры по исходным выносным. Совпадение линий не подтверждает размер.']:
   ['COMPETING_SPANS','Выбери интервал, у которого обе стрелки принадлежат этой надписи.'];
  const neighbors=[];
  for(const peer of new Set(candidates.flatMap(c=>c.labels))){
    if(peer===id)continue;
    const entry=one(labels,peer);
    const box=entry?.reading_box120??entry?.box??hits.find(t=>t.label_id===peer)?.box;
    if(valid(box,src))neighbors.push({label_id:peer,box});
  }
  items.push({label_id:id,box:b,neighbors,code,question,candidates,collapsed:1+hits.length-candidates.length});
 }
 if(!items.length&&!released.length)return;
 if(released.length)d.ambiguous=d.ambiguous.filter(id=>!released.some(t=>t.label_id===id));
 d.held133={review_only:true,items,released};
}

export function context133(src,sheet,label_id){
 const t=sheet.dimensions.held133?.items.find(x=>x.label_id===label_id);
 if(!t)throw Error('UNKNOWN_HELD_LABEL');
 const [x,y,w,h]=t.box;
 const points=[[x,y],[x+w-1,y+h-1],...t.candidates.flatMap(c=>c.anchors),
   ...t.neighbors.flatMap(({box:[a,b,w,h]})=>[[a,b],[a+w-1,b+h-1]])];
 const ends=[0,1].map(k=>points.map(p=>p[k]));
 const crop=clip(...ends.map(e=>Math.min(...e)-24),...ends.map(e=>Math.max(...e)+25),src);
 const [left,top,width,height]=crop;
 if(width*height>2000000)throw Error('Use a smaller source region');
 const tile=new PNG({width,height});
 PNG.bitblt(src,tile,left,top,width,height,0,0);
 const mark=(a,b,color)=>{
  const i=Math.round(a)-left,j=Math.round(b)-top;
  if(i>=0&&j>=0&&i<width&&j<height)tile.data.set([...color,255],4*(j*width+i));
 };
 for(const [k,c] of t.candidates.entries()){
  const color=k?[211,89,5]:[0,100,203];
  const [p,q]=c.anchors,dx=q[0]-p[0],dy=q[1]-p[1],s=Math.max(1,Math.hypot(dx,dy));
  for(let n=0;n<=s;n+=9)for(let m=n;m<n+4&&m<=s;m++)mark(p[0]+(m*dx-5*dy)/s,p[1]+(m*dy+5*dx)/s,color);
  for(const [a,b] of c.anchors)for(let n=0;n<60;n++)mark(a+7*Math.cos(n*Math.PI/30),b+7*Math.sin(n*Math.PI/30),color);
 }
 for(let i=-3;i<=w+2;i++)for(const j of [-3,h+2])mark(x+i,y+j,[129,33,163]);
 for(let j=-3;j<=h+2;j++)for(const i of [-3,w+2])mark(x+i,y+j,[129,33,163]);
 for(const {box:[a,b,w,h]} of t.neighbors){
  for(let i=-2;i<=w+1;i+=2)for(const j of [-2,h+1])mark(a+i,b+j,[211,89,5]);
  for(let j=-2;j<=h+1;j+=2)for(const i of [-2,w+1])mark(a+i,b+j,[211,89,5]);
 }
 return {label_id,crop,width,height,rotation:0,neighbors:t.neighbors,...cropTransform(crop,0,1),png:PNG.sync.write(tile).toString('base64'),
  review_only:true,legend:'Фиолетовая рамка — надпись, синим показан первый вариант, оранжевым остальные. Пунктир смещён от размерной линии.',question:t.question,candidates:t.candidates};
}
