import {roleGeometry137} from './role-geometry137.mjs';

const edge=(box,i)=>box[i]+box[i+2]-1;
const overlap=(a,b,i)=>Math.max(0,Math.min(edge(a,i),edge(b,i))-Math.max(a[i],b[i])+1);
const cover=(a,b)=>overlap(a,b,0)*overlap(a,b,1)/(a[2]*a[3]);
const corresponds=(contour,proposal)=>cover(contour,proposal)>=.5&&[0,1].every(i=>overlap(contour,proposal,i)>=.55*Math.max(contour[i+2],proposal[i+2]));
const aligned=(a,b,i)=>Math.abs(a[i]-b[i])<=3&&Math.abs(edge(a,i)-edge(b,i))<=3;
const detached=(a,b,i)=>Math.max(a[i]-edge(b,i),b[i]-edge(a,i))>=8;

function profiles(src,i){
 const {width,height,data}=src,size=width*height;
 if(size>4000000||width<64||height<64||data.length!==4*size)return [];
 const mask=new Uint8Array(size);
 let count=0;
 for(let p=0,q=0;p<size;p++,q+=4){
  const r=data[q],g=data[q+1],b=data[q+2],min=Math.min(r,g,b);
  const max=Math.max(r,g,b);
  if(data[q+3]<224||min>222||max-min<22)continue;
  // Encode the high-channel set, separating cyan from blue and red from yellow.
  mask[p]=(r-min>=(max-min)*.57?1:0)+(g-min>=(max-min)*.57?2:0)+(b-min>=(max-min)*.57?4:0);
  count++;
 }
 if(count<Math.min(width,height)||count>.06*size)return [];
 const queue=new Int32Array(count),out=[];
 for(let seed=0;seed<size;seed++){
  const hue=mask[seed];
  if(!hue)continue;
  mask[seed]=0;queue[0]=seed;
  let n=1,x0=width,y0=height,x1=0,y1=0;
  for(let q=0;q<n;q++){
   const p=queue[q],x=p%width,y=Math.floor(p/width);
   x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);
   for(let v=Math.max(0,y-2);v<=Math.min(y+2,height-1);v++){
    for(let u=Math.max(0,x-2);u<=Math.min(x+2,width-1);u++){
     const at=v*width+u;
     if(mask[at]===hue){mask[at]=0;queue[n++]=at}
    }
   }
  }
  const w=x1-x0+1,h=y1-y0+1,box=[x0,y0,w,h];
  if(w<.045*width||h<.04*height||w*h<.004*size||n<.85*(w+h)||n>.16*w*h||
     x0<.035*width||y0<.035*height||x1>.965*width||y1>.965*height)continue;
  const station=visibleStations(box,queue,n,width,i);
  if(station.extents.every(Boolean)&&station.inner.length>=2)out.push({box,hue,...station});
  if(out.length>16)return [];
 }
 return out;
}

function fitProfile(edge,start,end){
 let n=0,sx=0,sy=0,sxx=0,sxy=0;
 for(let x=start;x<=end;x++){
  const y=edge[x];
  if(!Number.isFinite(y))continue;
  n++;sx+=x;sy+=y;sxx+=x*x;sxy+=x*y;
 }
 const den=n*sxx-sx*sx;
 if(n<end-start-1||!den)return null;
 const slope=(n*sxy-sx*sy)/den,intercept=(sy-slope*sx)/n;
 for(let x=start;x<=end;x++){
  if(Number.isFinite(edge[x])&&Math.abs(edge[x]-slope*x-intercept)>2.1)return null;
 }
 return {slope,intercept};
}

function cornerStations(columns,origin){
 const rows=[];
 for(const top of [true,false]){
  const edge=columns.map(c=>top?c[0]:c.at(-1));
  for(let p=14;p<columns.length-14;p++){
   const l=fitProfile(edge,p-13,p-4),r=fitProfile(edge,p+4,p+13);
   if(!l||!r||Math.abs(l.slope-r.slope)<.5)continue;
   const crossing=(r.intercept-l.intercept)/(l.slope-r.slope);
   if(Math.abs(crossing-p)>2||!Number.isFinite(edge[p])||
     Math.abs(edge[p]-l.slope*crossing-l.intercept)>6)continue;
   const end=[edge[p-13],edge[p+13]];
   if(!end.every(Number.isFinite))continue;
   rows.push({at:origin+Math.round(crossing),interval_px:end.sort((a,b)=>a-b),
    source:'profile_turn',edge_px:edge[p],slopes:[l.slope,r.slope],length_px:0});
  }
 }
 return rows;
}

function visibleStations(box,queue,count,width,i){
 const j=1-i,span=box[i+2],depth=box[j+2],maskColumns=Array.from({length:span},()=>[]);
 const rowCounts=new Uint16Array(depth);
 for(let k=0;k<count;k++){
  const p=queue[k],xy=[p%width,Math.floor(p/width)];
  maskColumns[xy[i]-box[i]].push(xy[j]);
  rowCounts[xy[j]-box[j]]++;
 }
 if([...rowCounts].filter(n=>n>=.16*span).length<2)return {extents:[],inner:[]};
 const hits=[];
 const minRun=Math.max(9,Math.ceil(.06*depth));
 for(const [k,column] of maskColumns.entries()){
  column.sort((a,b)=>a-b);
  let start=column[0],prev=start,best=0,bounds=null;
  for(const y of column){
   if(y-prev>2)start=y;
   if(y-start+1>best){best=y-start+1;bounds=[start,y]}
   prev=y;
  }
  if(best>=minRun)hits.push({at:box[i]+k,interval_px:bounds,length_px:best});
 }
 hits.push(...cornerStations(maskColumns,box[i]));
 hits.sort((a,b)=>a.at-b.at);
 const groups=[];
 for(const hit of hits){
  const group=groups.at(-1);
  if(group&&hit.at-group[0].at<=3)group.push(hit);
  else groups.push([hit]);
 }
 const stations=groups.map(g=>g.some(s=>s.length_px)?g.sort((a,b)=>b.length_px-a.length_px)[0]:g[Math.floor(g.length/2)]);
 return {
  extents:[box[i],edge(box,i)].map(p=>stations.find(s=>Math.abs(s.at-p)<=3)??null),
  inner:stations.filter(s=>s.at>box[i]+8&&s.at<edge(box,i)-8)
 };
}

function agree(a,b,i){
 const stations=[];
 for(const s of a.inner){
  const at=s.at-a.box[i]+b.box[i];
  const peers=b.inner.filter(q=>Math.abs(q.at-at)<=3);
  if(peers.length!==1||stations.some(q=>Math.abs(q.peer_position_px-peers[0].at)<=6))continue;
  const [q]=peers;
  stations.push({position_px:s.at,peer_position_px:q.at,view_stroke_px:s.interval_px,peer_stroke_px:q.interval_px,view_source:s.source??'straight_stroke',peer_source:q.source??'straight_stroke'});
 }
 return stations.length>=2?stations:null;
}

export function registerChain139(src,sheet,chain){
 const i=chain?.direction==='horizontal'?0:chain?.direction==='vertical'?1:-1;
 if(i<0||!chain?.view_id)return null;
 const existing=roleGeometry137(sheet,chain.view_id,chain.direction);
 if(existing)return {...existing,certainty:'projection_review',source:'material_boundaries'};
 const j=1-i,views=sheet.material?.views??[],roles=sheet.roles?.views??[];
 const plain=views.filter(v=>{
  const role=roles.find(r=>r.id===v.id);
  return role&&!role.section&&!role.isometric&&role.evidence?.prior!=='possible_axonometric';
 });
 const standard=plain.find(v=>v.id===chain.view_id);
 const recovered=sheet.caption138?.views?.find(v=>v.id===chain.view_id&&v.review_only);
 const target=standard??recovered;
 if(!target?.box)return null;
 // An already aligned pair that failed the stricter native boundary test remains blocked.
 if(standard&&plain.some(v=>v!==standard&&detached(v.box,standard.box,j)&&aligned(v.box,standard.box,i)))return null;
 const all=profiles(src,i);
 const targets=all.filter(p=>corresponds(p.box,target.box));
 if(targets.length!==1)return null;
 const [actual]=targets;
 if(standard&&aligned(actual.box,standard.box,i))return null;
 const alternatives=[];
 for(const peer of all){
  if(peer===actual||actual.hue!==peer.hue||!aligned(actual.box,peer.box,i)||!detached(actual.box,peer.box,j))continue;
  const stations=agree(actual,peer,i);
  if(!stations)continue;
  const mappings=plain.filter(v=>v!==standard&&corresponds(peer.box,v.box));
  if(mappings.length>1||standard&&mappings.length!==1)continue;
  if(mappings.length===1&&aligned(mappings[0].box,peer.box,i))continue;
  alternatives.push({peer,stations,peerId:mappings[0]?.id??'shape139-'+peer.box.slice(0,2).join('-')});
 }
 if(alternatives.length!==1)return null;
 const [{peer,stations,peerId}]=alternatives;
 return {
  source:'registered_colour_contours',certainty:'projection_review',
  orientation:'unresolved',view_id:chain.view_id,peer_view_id:peerId,direction:chain.direction,stations,
  view_extent_px:[actual.box[i],edge(actual.box,i)],peer_extent_px:[peer.box[i],edge(peer.box,i)],
  view_box_px:actual.box,peer_box_px:peer.box,
  visible_extents:{view:actual.extents,peer:peer.extents}
 };
}
