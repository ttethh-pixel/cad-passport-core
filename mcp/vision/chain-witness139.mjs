// Recover a geometric chain from part rows that already have two-tip evidence.
// These observations belong to image coordinates and carry no role or nominal.
const validBox=(box,src)=>box?.length===4&&box.every(Number.isSafeInteger)&&box[0]>=0&&box[1]>=0&&
 box[2]>0&&box[3]>0&&box[0]+box[2]<=src.width&&box[1]+box[3]<=src.height;

function inspect(src,i){
 const uMax=i?src.height:src.width,vMax=i?src.width:src.height;
 const point=(u,v)=>i?[v,u]:[u,v];
 const dark=(u,v)=>{
  if(u<0||v<0||u>=uMax||v>=vMax)return 0;
  const k=4*(i?u*src.width+v:v*src.width+u);
  const p=src.data;
  return (765-p[k]-p[k+1]-p[k+2])*p[k+3]/765;
 };
 // A filled arrow with a narrow tip and wider shoulders on both sides.
 const arrow=(u,v,sign)=>{
  const shoulderCount=(offset,start,end)=>{
   let count=0;
   for(let k=start;k<=end;k++)if(dark(u+sign*k,v+offset)>25)count++;
   return count;
  };
  for(const offset of [-1,1]){
   if(shoulderCount(offset,4,12)<3||shoulderCount(offset,15,18)>2)return false;
   if(shoulderCount(offset,2,3)>1)return false;
  }
  return shoulderCount(0,2,12)>=9;
 };
 const shaft=(lo,hi,v)=>{
  let strong=0;
  for(let x=lo+2;x<hi-1;x++)strong+=Number(dark(x,v)>32);
  return strong>=.9*(hi-lo-3);
 };
 return {dark,point,arrow,shaft,vMax};
}

function wallTrace(pixel,boundaries,{station,row,side,outer,i,sense}){
 const edges=boundaries.filter(e=>e.axis===(i?'x':'y')&&Math.abs(station-e.coordinate_px)<=3.5&&
  e.interval_px?.length===2&&e.interval_px[1]-e.interval_px[0]>=8&&
  (outer?e.layer==='outer':['outer','inner'].includes(e.layer)));
 if(!edges.length||Math.max(...edges.map(e=>e.coordinate_px))-Math.min(...edges.map(e=>e.coordinate_px))>3)return;
 const end=Math[sense<0?'max':'min'](...edges.map(e=>e.interval_px[sense<0?1:0]));
 const length=(end-row)*sense;
 if(!Number.isSafeInteger(end)||length<8||length>pixel.vMax*.45)return;
 let best;
 for(let dx=-1;dx<=1;dx++){
  const u=Math.round(station)+dx;
  let hits=0,distinct=0,gap=0,maxGap=0;
  for(let j=0;j<=length;j++){
   const v=row+sense*j,d=pixel.dark(u,v);
   if(d>=18){hits++;gap=0}else{gap++;maxGap=Math.max(maxGap,gap)}
   if(d-Math.max(pixel.dark(u-4,v),pixel.dark(u+4,v))>=12)distinct++;
  }
  const samples=length+1;
  if(hits<.9*samples||distinct<.6*samples||maxGap>3)continue;
  if(!best||hits>best.hits)best={side,from_px:pixel.point(u,row),to_px:pixel.point(u,end),
   boundary_ids:edges.map(e=>e.id),hits,samples,max_gap_px:maxGap};
 }
 return best;
}

function groupRows(local,view,i){
 const byRow=[];
 for(const l of local.filter(l=>l.view_id===view&&l.status==='review'&&l.raster131?.review_only&&!l.axis&&
     l.anchors?.length===2&&l.anchors.every(p=>p.every(Number.isSafeInteger)))){
  const [p,q]=l.anchors;
  if(Math.abs(p[1-i]-q[1-i])>1||Math.abs(p[i]-q[i])<16)continue;
  const row=Math.round((p[1-i]+q[1-i])/2);
  const group=byRow.find(g=>Math.abs(g.row-row)<=1);
  const part={l,lo:Math.min(p[i],q[i]),hi:Math.max(p[i],q[i])};
  if(group)group.parts.push(part);else byRow.push({row,parts:[part]});
 }
 return byRow.filter(g=>g.parts.length>=2&&g.parts.length<=6).flatMap(group=>{
  const parts=group.parts.sort((a,b)=>a.lo-b.lo);
  return parts.every((p,k)=>!k||Math.abs(p.lo-parts[k-1].hi)<=2)?[group]:[];
 });
}

function closingRows(src,labels,view,i,group,pixel,blocked){
 const j=1-i;
 const {row,parts}=group;
 const lo=parts[0].lo,hi=parts.at(-1).hi,span=hi-lo;
 if(span<60)return [];
 const box=view.box,sign=row>=box[j]+box[j+2]?1:row<box[j]?-1:0;
 if(!sign)return [];
 const hits=[];
 for(const label of labels){
  const b=label.reading_box120??label.box;
  if(!validBox(b,src)||blocked.has(label.id)||label.value_label||label.review120==='frame_context')continue;
  const rotation=label.rotation??label.turn120??0;
  if(rotation%90||Number(rotation%180!==0)!==i)continue;
  const w=b[i+2],h=b[j+2],middle=b[i]+w/2,center=b[j]+h/2;
  if(h<6||h>40||w<5||w>7*h||w>span*.18||Math.abs(middle-(lo+hi)/2)>Math.max(h,.025*span)||
    (center-row)*sign<Math.max(7,h)||Math.abs(center-row)>6*h)continue;
  for(let v=Math.max(4,b[j]+h-2);v<=Math.min(pixel.vMax-5,b[j]+h+Math.ceil(h*.7));v++){
   if((v-row)*sign<8||!pixel.shaft(lo,hi,v)||!pixel.arrow(lo,v,1)||!pixel.arrow(hi,v,-1))continue;
   hits.push({label,b,overall:v});
  }
 }
 if(!hits.length)return [];
 // Collapse overlapping text detector aliases only if their witnessed row agrees.
 const order=hits.sort((a,b)=>a.b[2]*a.b[3]-b.b[2]*b.b[3]);
 const [best]=order;
 if(order.some(h=>Math.abs(h.overall-best.overall)>1||
  [0,1].some(k=>Math.abs(h.b[k]+h.b[k+2]/2-best.b[k]-best.b[k+2]/2)>3)))return [];
 const close=order.filter(h=>Math.abs(h.overall-best.overall)<=1);
 return [{...best,aliases:[...new Set(close.map(h=>h.label.id))],sign}];
}

export function witnessChains139(src,sheet,labels){
 const result=[];
 const local=sheet.dimensions?.local122?.local_links??[];
 if(!src?.data||!local.some(l=>l.raster131?.review_only)||local.length>256||
    !Array.isArray(labels)||labels.length>512)return result;
 const blocked=new Set([...local,...sheet.dimensions.links??[],...sheet.dimensions.frame_review??[]].map(l=>l.label_id));
 for(const id of sheet.dimensions.ambiguous??[])blocked.add(id);
 for(const view of sheet.material?.views??[]){
  const role=sheet.roles?.views?.find(r=>r.id===view.id);
  if(!role||role.role!=='unknown'||role.section||role.isometric||!validBox(view.box,src)||
     !Array.isArray(view.boundaries)||view.boundaries.length>200)continue;
  for(const i of [0,1]){
   const pixel=inspect(src,i);
   for(const group of groupRows(local,view.id,i)){
    const {row,parts}=group;
    // The incoming raster rows already require widened tips at two thresholds.
    // This pass independently checks the long shaft and both physical ends.
    if(parts.some(({lo,hi})=>!pixel.shaft(lo,hi,row)))continue;
    for(const {label,b,aliases,overall,sign} of closingRows(src,labels,view,i,group,pixel,blocked)){
     const stations=[parts[0].lo,...parts.slice(0,-1).map((p,k)=>(p.hi+parts[k+1].lo)/2),parts.at(-1).hi];
     const extent=[stations[0],stations.at(-1)];
     const traces=stations.map((station,k)=>wallTrace(pixel,view.boundaries,{station,
      row:k===0||k===stations.length-1?overall:row,side:k,outer:k===0||k===stations.length-1,i,sense:-sign}));
     if(traces.some(t=>!t)||new Set(traces.flatMap(t=>t.boundary_ids)).size<traces.length)continue;
     const part_ids=parts.map(part=>part.l.label_id);
     result.push({review_only:true,view_id:view.id,direction:i?'vertical':'horizontal',total_id:label.id,part_ids,
      stations_px:stations,extent_px:extent,traces,rows:[{
       label_id:label.id,anchors_px:extent.map(u=>pixel.point(u,overall)),text_box_px:b,aliases
      },...parts.map(({l})=>({label_id:l.label_id,anchors_px:l.anchors}))]});
    }
   }
  }
 }
 return result.filter(chain=>!result.some(other=>other!==chain&&other.view_id===chain.view_id&&
  (other.total_id===chain.total_id||other.part_ids.some(id=>chain.part_ids.includes(id)))));
}
