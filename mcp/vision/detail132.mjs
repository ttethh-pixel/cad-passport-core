// Keep a merged stroke as a region to inspect. Its apparent width must
// never become a dimension value, a pair of centres or a CAD constraint.
function valid(b,src){
 return b?.length===4&&b.every(Number.isSafeInteger)&&b[0]>=0&&b[1]>=0&&
   b[2]>0&&b[3]>0&&b[0]+b[2]<=src.width&&b[1]+b[3]<=src.height;
}
function band(src,focus,i,h){
 const j=1-i,reach=Math.ceil(.55*h),half=Math.ceil(.32*h);
 const lines=[];
 for(let delta=-reach;delta<=reach;delta++){
  const v=focus[j]+delta;
  if(v<0||v>=(j?src.height:src.width))continue;
  let mass=0,peak=0,lo=Infinity,hi=-Infinity;
  for(let k=-half;k<=half;k++){
   const u=focus[i]+k;
   if(u<0||u>=(i?src.height:src.width))continue;
   const n=4*(i?v+u*src.width:u+v*src.width),p=src.data;
   const ink=(765-p[n]-p[n+1]-p[n+2])*p[n+3]/195075;
   if(ink>=.2){lo=Math.min(lo,u);hi=Math.max(hi,u)}
   mass+=ink;
   peak=Math.max(peak,ink);
  }
  // Ignore crossings and isolated dots. Allow either side of a leader.
  if(peak>.55&&mass>=.195*h&&mass<=.48*h&&hi-lo+1<=Math.ceil(.58*h)&&
    lo<=focus[i]+1&&hi>=focus[i]-1)lines.push({lo,hi,v});
 }
 const runs=[];
 for(const l of lines){
  const last=runs.at(-1)?.at(-1);
  if(!last||last.v!==l.v-1||Math.abs(last.lo-l.lo)>1||Math.abs(last.hi-l.hi)>1)runs.push([]);
  runs.at(-1).push(l);
 }
 const good=runs.filter(a=>a.length>=Math.max(3,Math.floor(.3*h))).flat();
 if(!good.length)return;
 const near=Math.min(...good.map(a=>a.lo)),far=Math.max(...good.map(a=>a.hi));
 const a=Math.min(focus[j],good[0].v),b=Math.max(focus[j],good.at(-1).v);
 return i?[a,near,b-a+1,far-near+1]:[near,a,far-near+1,b-a+1];
}

export function detail132(src,sheet,labels,hasPdf){
 const d=sheet.dimensions,old=d.detail128;
 if(!old?.requests?.length)return;
 const requests=[],held=[];
 const heights=labels.filter(l=>l.reading_box120).map(l=>Math.min(...l.reading_box120.slice(2)))
  .filter(x=>x>=5&&x<=24).sort((a,b)=>a-b);
 const typical=heights.length>=5?heights[Math.floor(heights.length/4)]:null;
 for(const r of old.requests){
  const hits=labels.filter(l=>l.id===r.label_id);
  const l=hits[0],b=l?.reading_box120??l?.box;
  const reject=reason=>held.push({label_id:r.label_id,reason,focus_px:r.focus_px});
  if(hits.length!==1||!valid(b,src)||!valid(r.source_box_px,src)||
      !valid([...r.focus_px,1,1],src)||d.links.some(a=>a.label_id===r.label_id)){
   reject('CHECK_LABEL');continue;
  }
  const i=l.rotation%180?1:0,j=1-i,h=Math.min(b[j+2],typical??b[j+2]);
  const stripe=band(src,r.focus_px,i,h);
  if(!stripe){reject('CHECK_STROKE');continue;}
  const bounds=[b,stripe,r.source_box_px];
  // Preserve context on both sides of the unresolved stroke as well as
  // the full detector box, even where one caption is split into crops.
  if(valid(l.box,src))bounds.push(l.box);
  const margin=Math.ceil(1.5*h);
  const lo=[0,1].map(k=>Math.max(0,Math.min(...bounds.map(q=>q[k]),stripe[k]-margin)));
  const hi=[0,1].map(k=>Math.min(k?src.height:src.width,Math.max(...bounds.map(q=>q[k]+q[k+2]),stripe[k]+stripe[k+2]+margin)));
  const box=[...lo,hi[0]-lo[0],hi[1]-lo[1]];
  if(box[2]*box[3]>240000){reject('CHECK_EXTENT');continue;}
  requests.push({...r,source_box_px:box,text_box_px:b,stroke_box_px:stripe,
    direction:i?'vertical':'horizontal',review_only:true,
    next:hasPdf?{tool:'tflex_detect_labels',pdf_box:box}:{request:'SOURCE_DETAIL'}});
 }
 d.detail132={review_only:true,held,accepted:requests.length,
   instruction:'Проверь надпись, стрелки и обе выносные. Полоса штрихов не определяет расстояние. При слиянии запроси исходный PDF или отдельный чёткий фрагмент.'};
 if(requests.length)d.detail128={...old,requests};
 else delete d.detail128;
}
