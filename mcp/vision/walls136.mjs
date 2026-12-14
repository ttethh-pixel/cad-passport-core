const inkThreshold=135*255;
const visible=new Set(['outer','inner']);
const alignedRoles=new Map([['X',['front','plan']],['Z',['front','side']]]);
const edges=(v,axis,coordinate,tolerance)=>v.boundaries.filter(e=>e.axis===axis&&
 Math.abs(e.coordinate_px-coordinate)<=tolerance&&e.interval_px?.length===2);

function runLengths(bits){
 const runs=[];
 for(const ink of bits){
  const prior=runs.at(-1);
  if(prior?.ink===ink)prior.length++;
  else runs.push({ink,length:1});
 }
 return runs;
}

function periodic(runs){
 const inner=runs.slice(1,-1);
 const lengths=ink=>inner.filter(r=>r.ink===ink).map(r=>r.length).sort((a,b)=>a-b);
 const marks=lengths(true),gaps=lengths(false);
 if(marks.length<4||gaps.length<4)return;
 const mark=marks[Math.floor(marks.length/2)],gap=gaps[Math.floor(gaps.length/2)];
 if(mark<4||gap<2||gap>mark||marks.some(n=>Math.abs(n-mark)>Math.max(1,.2*mark))||
    gaps.some(n=>Math.abs(n-gap)>Math.max(1,.25*gap)))return;
 return {mark,gap,marks:marks.length,gaps:gaps.length};
}

function connected(ink,a,b,radius){
 const lo=[Math.min(a[0],b[0])-2,Math.min(a[1],b[1])-2];
 const hi=[Math.max(a[0],b[0])+2,Math.max(a[1],b[1])+2];
 if(hi.some((x,k)=>x-lo[k]>radius+4))return false;
 const index=(x,y)=>(x-lo[0])+(y-lo[1])*(hi[0]-lo[0]+1);
 const seen=new Set(),queue=[];
 for(let x=a[0]-1;x<=a[0]+1;x++)for(let y=a[1]-1;y<=a[1]+1;y++)if(ink(x,y)){
  seen.add(index(x,y));queue.push([x,y]);
 }
 for(let k=0;k<queue.length;k++){
  const [x,y]=queue[k];
  if(Math.abs(x-b[0])<=1&&Math.abs(y-b[1])<=1)return true;
  for(let u=x-1;u<=x+1;u++)for(let v=y-1;v<=y+1;v++){
   if(u<lo[0]||u>hi[0]||v<lo[1]||v>hi[1]||seen.has(index(u,v))||!ink(u,v))continue;
   seen.add(index(u,v));queue.push([u,v]);
  }
 }
 return false;
}

function visibleWitness(v,i,u,far,ink){
 const wallAxis=i?'x':'y',turnAxis=i?'y':'x';
 const radius=Math.max(4,Math.min(14,Math.round(Math.min(...v.box.slice(2))*.035)));
 const same=edges(v,wallAxis,u,2),outer=edges(v,wallAxis,far,2);
 if(same.some(e=>!visible.has(e.layer)))return;
 const peers=same.filter(e=>e.interval_px[1]-e.interval_px[0]>=24);
 for(const a of peers){
  const endpoints=a.interval_px;
  // Distinct co-linear features are ambiguous even if one of them has better closure.
  if(peers.some(e=>e.interval_px.some((q,k)=>Math.abs(q-endpoints[k])>4)))return;
  const paired=outer.find(e=>e.layer==='outer'&&
    Math.min(endpoints[1],e.interval_px[1])-Math.max(endpoints[0],e.interval_px[0])>=24);
  if(!paired)continue;
  const corners=endpoints.map(t=>{
   const points=(x,y)=>i?[Math.round(y),Math.round(x)]:[Math.round(x),Math.round(y)];
   for(const edge of edges(v,turnAxis,t,radius)){
    if(!visible.has(edge.layer)||edge.interval_px[1]-edge.interval_px[0]<14)continue;
    for(const [k,end] of edge.interval_px.entries()){
     if(Math.abs(end-a.coordinate_px)>radius)continue;
     const direction=k?-1:1;
     let support=0;
     for(let offset=1;offset<=8;offset++)if([-1,0,1].some(d=>
       ink(...points(end+direction*offset,edge.coordinate_px+d))))support++;
     if(support>=7&&connected(ink,points(a.coordinate_px,t),points(end,edge.coordinate_px),radius))
      return edge.id;
    }
   }
  });
  if(corners.every(Boolean)&&corners[0]!==corners[1])
   return {view_id:v.id,segment:a.id,opposite:paired.id,returns:corners};
 }
}

function alignedPeer(s,views,v,axis,i,anchors){
 const roles=alignedRoles.get(axis),layout=s.roles?.layout;
 if(!roles||layout?.status!=='candidate')return;
 const actual=roles.find(r=>layout[r]===v.id),other=roles.find(r=>r!==actual);
 if(!actual)return;
 const peer=views.find(w=>w.id===layout[other]),j=1-i;
 const va=s.roles.views.find(w=>w.id===v.id),vb=s.roles.views.find(w=>w.id===peer?.id);
 if(!peer||va?.axes?.[i]!==axis||vb?.axes?.[i]!==axis)return;
 const [a,b]=[v.box,peer.box];
 if(Math.abs(a[i]-b[i])>3||Math.abs(a[i]+a[i+2]-b[i]-b[i+2])>3||
    Math.min(a[j]+a[j+2],b[j]+b[j+2])>=Math.max(a[j],b[j])||
    anchors.some(p=>p[i]<b[i]-2||p[i]>b[i]+b[i+2]+2))return;
 return peer;
}

function traceHidden(view,views,p,i,ink){
 const j=1-i,b=view.box,start=b[j],end=start+b[j+2]-1;
 const direction=p[j]<start?1:p[j]>end?-1:0,near=direction>0?start:end;
 if(!direction||Math.abs(p[j]-near)>96||Math.abs(p[j]-near)<8||
    Math.min(p[i]-b[i],b[i]+b[i+2]-1-p[i])<8)return;
 const x=(u,t)=>i?ink(t,u):ink(u,t);
 const wallAxis=i?'x':'y';
 const possible=edges(view,wallAxis,p[i],2);
 if(possible.length!==1||possible[0].layer!=='hidden')return;
 const wall=possible[0],u=Math.round(wall.coordinate_px),span=wall.interval_px.map(Math.round);
 if(Math.abs(u-p[i])>1||span[0]<start-2||span[1]>end+2||span[1]-span[0]<32||span[1]-span[0]>2048)return;
 if((view.boundaries??[]).some(e=>e.axis===wallAxis&&Math.abs(e.coordinate_px-u)<=4&&
    ['axis','hatch'].includes(e.layer)))return;
 const contact=span[direction>0?0:1];
 if(Math.abs(contact-near)>16||views.some(v=>v.id!==view.id&&
    u>=v.box[i]-2&&u<=v.box[i]+v.box[i+2]+2&&v.box[j]<=Math.max(contact,p[j])&&
    v.box[j]+v.box[j+2]>=Math.min(contact,p[j])))return;
 const at=(t,s=0)=>[-1,0,1].some(off=>x(u+s+off,t));
 const bits=Array.from({length:span[1]-span[0]+1},(_,k)=>at(span[0]+k));
 if(!bits[0]||!bits.at(-1))return;
 const rhythm=periodic(runLengths(bits));
 if(!rhythm)return;
 for(const side of [-4,4]){
  let crowded=0;
  for(let t=span[0]+4;t<=span[1]-4;t++)if(at(t,side))crowded++;
  if(crowded>.12*bits.length)return;
 }
 const pathLength=Math.abs(contact-p[j]);
 const runs=runLengths(Array.from({length:pathLength},(_,k)=>at(p[j]+direction*(k+1))));
 if(!runs[0]?.ink||runs[0].length<5||!runs.at(-1)?.ink||
    runs.filter(r=>!r.ink).some(r=>r.length>Math.min(10,Math.max(3*rhythm.gap,rhythm.gap+2))))return;
 return {segment:wall.id,point_px:p,support_px:i?[contact,u]:[u,contact],
  interval_px:span,rhythm,path:{length:pathLength,dir:direction}};
}

export function walls136(src,sheet){
 const d=sheet?.dimensions,views=sheet?.material?.views;
 if(!views?.length||src?.data?.length!==4*src?.width*src?.height)return;
 const ink=(x,y)=>{
  if(x<0||x>=src.width||y<0||y>=src.height)return false;
  const n=4*(x+src.width*y),a=src.data;
  return (765-a[n]-a[n+1]-a[n+2])*a[n+3]>inkThreshold;
 };
 for(const a of d?.datums123??[]){
  if(a.status!=='review'||a.conditional126||d.ambiguous?.includes(a.label_id))continue;
  const l=d.links.find(t=>t.label_id===a.label_id),v=views.find(v=>v.id===a.view_id);
  if(!v?.boundaries||!l||l.kind!=='step'||a.axis!==l.axis||a.view_id!==l.view_id||
     l.arrow_evidence?.length!==2||!l.arrow_evidence.every(Boolean)||
     l.anchors?.length!==2||a.evidence?.length!==2||
     !l.anchors.every((p,k)=>p.length===2&&p.every((n,i)=>Number.isSafeInteger(n)&&n===a.evidence[k].point_px?.[i])))continue;
  const [p,q]=l.anchors,i=p[0]===q[0]?1:0;
  if(p[1-i]!==q[1-i]||Math.abs(p[i]-q[i])<14)continue;
  const peer=alignedPeer(sheet,views,v,l.axis,i,l.anchors);
  if(!peer?.boundaries)continue;
  for(const [k,e] of a.evidence.entries()){
   const side=k?'to':'from',opposite=a.evidence[1-k],far=l.anchors[1-k][i];
   if(a[side]!=='unknown'||e.kind!=='unknown'||e.source!=='unverified_support'||
      opposite.kind!=='outer'||!opposite.support_px||Math.abs(opposite.support_px[i]-far)>3||
      Math.min(Math.abs(far-v.box[i]),Math.abs(far-v.box[i]-v.box[i+2]+1))>3)continue;
   const hit=traceHidden(v,views,l.anchors[k],i,ink);
   if(!hit)continue;
   const projected=visibleWitness(peer,i,hit.support_px[i],far,ink);
   if(!projected)continue;
   a.evidence[k]={kind:'edge',line_type:'hidden',source:'hidden_wall136',...hit,projected};
   a[side]='edge';
  }
 }
}
