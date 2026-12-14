const list = a => Array.isArray(a) ? a : [];
const rect = b => list(b).length === 4 && b.every(Number.isFinite) && b[2]>0 && b[3]>0;

// Work in sheet coordinates along/across the label. A witness alone is not
// enough: a filled arrow has a narrow tip and widens towards the shaft.
function shaft(src,box,i){
 const j=1-i, w=box[i+2], h=box[j+2];
 if(h<6 || h>56 || w<4 || w>7*h)return;
 const mid=box[i]+w/2, cross=box[j]+h/2;
 const {width,height,data}=src;
 const W=i?height:width, H=i?width:height;
 function ink(u,v){
  if(u<0 || u>=W || v<0 || v>=H)return false;
  const k=(i?u*width+v:v*width+u)*4;
  return (765-data[k]-data[k+1]-data[k+2])*data[k+3]>135*255;
 }
 function arrow(u,v,sign){
  let narrow=0,wide=0,run=0;
  for(let k=1;k<=Math.min(24,Math.max(10,h));k++){
   const t=u+sign*k;
   if(!ink(t,v))continue;
   run++;
   const both=ink(t,v-1)&&ink(t,v+1);
   if(k<=3 && !both)narrow++;
   if(k>=3 && both && (ink(t,v-2)||ink(t,v+2)))wide++;
  }
  return narrow>0 && wide>=2 && run>=7;
 }
 const matches=[];
 const limit=Math.min(2000,60*h);
 for(let v=Math.max(4,Math.round(cross-.21*h));v<=Math.min(H-5,cross+1.05*h);v++){
  const inline=v<=cross+.21*h;
  if(!inline && (v<cross+.32*h || !ink(Math.round(mid),v)))continue;
  // Detect transverse strokes on both sides of this row. A pair can
  // share a witness with another dimension in a chain.
  const tips=[];
  for(let u=Math.max(1,Math.floor(mid-limit));u<Math.min(W-1,mid+limit);u++){
   if(!ink(u,v)||!ink(u,v-4)||!ink(u,v+4))continue;
   let witness=true;
   for(let k=-3;k<=3;k++)if(!ink(u,v+k)){witness=false;break}
   if(!witness)continue;
   const left=arrow(u,v,-1),right=arrow(u,v,1);
   if(left||right)tips.push({u,left,right});
   if(tips.length>32)break;
  }
  if(tips.length>32)continue;
  for(let p=0;p<tips.length-1;p++)for(let q=p+1;q<tips.length;q++){
   const a=tips[p],b=tips[q],span=b.u-a.u;
   const offset=Math.abs(mid-(a.u+b.u)/2);
   if(span<Math.max(8,.6*h))continue;
   const inside=a.right&&b.left && offset<=Math.max(.5*h,.025*span) && span>=w-.3*h;
   const outside=a.left&&b.right && span<=2.8*h && w<=2.5*span &&
    (offset<=.55*h || (!inline && offset<=span/2+w/2+2*h));
   if(!inside && !outside)continue;
   if(tips.slice(p+1,q).some(t=>t.u>a.u+2 && t.u<b.u-2))continue;
   let hits=0,total=0;
   for(let u=a.u+1;u<b.u;u++){
    if(inline && Math.abs(u-mid)<w/2+.45*h)continue;
    total++;
    if(ink(u,v))hits++;
   }
   if(!total || hits<.88*total)continue;
   if(!inside && offset>span/2){
    // For numbers beyond short dimensions the outer shaft must reach
    // the displaced text, or it could belong to the adjacent interval.
    let gap=0;
    for(let u=Math.ceil(Math.min(mid,b.u));u<=Math.max(mid,a.u);u++)if(!ink(u,v))gap++;
    if(gap>2)continue;
   }
   const point=u=>i?[v,u]:[u,v];
   matches.push({anchors:[point(a.u),point(b.u)],span_px:span,
     cost:offset/h+Math.abs(v-cross-(inline?0:.68*h))/h});
  }
 }
 matches.sort((a,b)=>a.cost-b.cost);
 const best=matches[0];
 if(best && !matches.some(m=>m.cost<best.cost+.25 && !same(m,best)))return best;
}

function same(a,b){
 return a.anchors.every((p,k)=>Math.hypot(p[0]-b.anchors[k][0],p[1]-b.anchors[k][1])<=3);
}

function nearby(views,hit,i,h){
 const j=1-i,[p,q]=hit.anchors, tol=Math.max(5,.6*h);
 const choices=[];
 for(const view of views){
  const b=view.box;
  if(p[i]<b[i]-tol || q[i]>b[i]+b[i+2]+tol)continue;
  const gap=Math.max(0,b[j]-p[j],p[j]-b[j]-b[j+2]);
  if(gap<=16*h)choices.push({view,gap});
 }
 choices.sort((a,b)=>a.gap-b.gap);
 if(!choices.length || choices[1]?.gap<=choices[0].gap+.5*h)return;
 return choices[0].view;
}

export function local122(src,labels,sheet){
 const local_links=[],questions=[],result={local_links,questions};
 const {width,height,data}=src??{};
 if(!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||Math.min(width,height)<1||
    data?.length!==4*width*height)return result;
 const roles=list(sheet?.roles?.views);
 const views=list(sheet?.material?.views).filter(v=>v?.id && rect(v.box)).map(v=>{
  const role=roles.find(r=>r?.id===v.id);
  return {id:v.id,box:v.box,section:role?.section||role?.role==='section',
    known:list(role?.axes).length===2 && role.axes.every(Boolean),
    iso:role?.isometric||role?.role==='isometric'};
 });
 if(!views.some(v=>!v.iso && (!v.known||v.section)))return result;
 const dims=sheet?.dimensions;
 const blocked=new Set([...list(dims?.frame_review),...list(dims?.alternate_review),
    ...list(dims?.links).filter(l=>l?.axis||l?.ref||l?.nominal_mm!=null)].map(l=>l?.label_id));
 const found=[];
 for(const l of list(labels).slice(0,512)){
  const b=l?.reading_box120??l?.box;
  if(!l?.id||blocked.has(l.id)||l.value_label||l.review120==='frame_context'||!rect(b)||
     b[0]<0||b[1]<0||b[0]+b[2]>width||b[1]+b[3]>height)continue;
  const rotation=l.rotation??l.turn120??(b[3]>1.5*b[2]?90:0);
  if(rotation%90!==0)continue;
  const i=rotation%180?1:0;
  const hit=shaft(src,b,i);
  if(!hit)continue;
  const view=nearby(views,hit,i,b[3-i]);
  if(!view || view.iso || (view.known&&!view.section))continue;
  found.push({...hit,label_id:l.id,view_id:view.id});
 }
 found.sort((a,b)=>a.cost-b.cost);
 const seen=new Set();
 for(const {id:view_id,section} of views){
  const label_ids=[];
  for(const m of found){
   if(m.view_id!==view_id || seen.has(m.label_id) || local_links.some(l=>same(m,l)))continue;
   const {label_id,anchors,span_px}=m;
   local_links.push({label_id,view_id,anchors,span_px,status:'review'});
   label_ids.push(label_id);
   seen.add(label_id);
  }
  if(label_ids.length)questions.push({view_id,label_ids,question:
   (section?'Где проходит секущая плоскость и куда направлен взгляд?':
    'Какое направление взгляда у этого вида? Это проекция или сечение?')+
   ' Сверь концы линий с исходником. У каких размеров есть знак диаметра и к какой поверхности он относится?'});
 }
 return result;
}
