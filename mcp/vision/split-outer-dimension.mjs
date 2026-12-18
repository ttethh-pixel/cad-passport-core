const interval=(line,axis)=>[Math.min(line.a[axis],line.b[axis]),Math.max(line.a[axis],line.b[axis])];
const centre=(line,axis)=>(line.a[axis]+line.b[axis])/2;
const covers=([lo,hi],point,tolerance=0)=>point>=lo-tolerance&&point<=hi+tolerance;
const point=(axis,along,across)=>axis?[across,along]:[along,across];

export function outerSupportsInView(option,box){
 const a=option.axis==='x'?0:1,b=1-a;
 const tolerance=Math.max(5,Math.min(12,box[a+2]*.08));
 return option.outer_support.contacts.every((p,i)=>Math.abs(p[a]-box[a]-i*box[a+2])<=tolerance&&
  covers([box[b],box[b]+box[b+2]],p[b],tolerance));
}

// The extension lines can start slightly outside the actual outline. Recover
// their attachment from two parallel faces meeting the same exterior wall.
function outerContacts(lines,cross,axis,ends,shaft,gap,tolerance,allowShaftGap=false){
 const j=1-axis;
 const atEnd=ends.map(end=>cross.filter(line=>Math.abs(centre(line,axis)-end)<=tolerance&&
  Math.abs(line.a[axis]-line.b[axis])<=tolerance));
 const matchingWalls=lines.filter(line=>{
  const [lo,hi]=interval(line,axis);
  return Math.abs(lo-ends[0])<=tolerance&&Math.abs(hi-ends[1])<=tolerance&&Math.abs(line.a[j]-line.b[j])<=tolerance;
 });
 const minDepth=Math.max(12,(ends[1]-ends[0])*.23);
 const results=[];
 for(const wall of matchingWalls){
  const outer=centre(wall,j),sign=Math.sign(outer-shaft);
  if(Math.abs(outer-shaft)<10)continue;
  const attached=atEnd.map(faces=>{
   const witness=faces.filter(line=>{
    const span=interval(line,j),reach=span[sign>0?1:0];
    if(covers(span,shaft,tolerance)&&sign*(outer-reach)<=gap&&sign*(reach-shaft)>=6)return true;
    if(!allowShaftGap)return false;
    const near=span[sign>0?0:1],shaftGap=sign*(near-shaft),wallGap=sign*(outer-reach);
    return shaftGap>=0&&shaftGap<=gap&&wallGap>=-tolerance&&wallGap<=gap&&sign*(reach-near)>=6;
   }).sort((a,b)=>b.length-a.length)[0];
   return witness;
  });
  if(attached.some(w=>!w)||attached[0].id===attached[1].id)continue;
  const closes=matchingWalls.filter(line=>sign*(centre(line,j)-outer)>=minDepth).some(other=>{
   const inner=centre(other,j);
   return atEnd.every(faces=>faces.some(face=>{
    const span=interval(face,j);
    return covers(span,outer,tolerance)&&covers(span,inner,tolerance);
   }));
  });
  const insideEnvelope=matchingWalls.some(line=>sign*(shaft-centre(line,j))>tolerance&&
   atEnd.every(faces=>faces.some(face=>covers(interval(face,j),centre(line,j),tolerance)&&covers(interval(face,j),outer,tolerance))));
  if(!closes||insideEnvelope)continue;
  if(results.some(row=>Math.abs(row.outer-outer)<=tolerance))continue;
  const extension_gaps=attached.map(line=>{
   const span=interval(line,j);
   return [Math.max(0,sign*(span[sign>0?0:1]-shaft)),Math.max(0,sign*(outer-span[sign>0?1:0]))];
  });
  results.push({outer,wall:wall.id,extensions:attached.map(line=>line.id),contacts:ends.map(end=>point(axis,end,outer)),extension_gaps});
 }
 return results.length===1?results[0]:null;
}

function splitArrow(ink,axis,tip,across,direction,length){
 const width=t=>Array.from({length:13},(_,i)=>i-6).reduce((n,d)=>
  n+Number(ink(...point(axis,tip+direction*t,across+d),205)),0);
 const last=Math.floor(length*.9),first=Math.ceil(length*.7);
 const narrow=[];
 for(let t=first;t<=last;t++)narrow.push(width(t));
 if(narrow.length<3||narrow.some(w=>w<1||w>4))return false;
 const shaft=Math.max(...narrow),head=[];
 for(let t=2;t<Math.min(first-1,23);t++)head.push(width(t));
 return head.filter(w=>w>=Math.max(4,shaft+2)).length>=3;
}

export function continuousOuterDimension(box,option,byAxis,ink){
 const {axis,anchors,extensions}=option;
 const arrowPairObserved=option.arrow_evidence.length===2&&option.arrow_evidence.every(Boolean);
 const missing=extensions.length===2&&extensions.some(id=>!id);
 if(!['x','y'].includes(axis)||extensions.length!==2||(!missing&&new Set(extensions).size!==2)||missing&&!arrowPairObserved)return;
 const a=axis==='x'?0:1,b=1-a;
 const ends=anchors.map(p=>p[a]);
 const span=ends[1]-ends[0],shaft=Math.round((anchors[0][b]+anchors[1][b])/2);
 const labelMid=box[a]+box[a+2]/2;
 if(span<35||Math.abs(anchors[0][b]-anchors[1][b])>2||
    labelMid<ends[0]+.2*span||labelMid>ends[1]-.2*span)return;
 const width=box[b+2];
 const offset=Math.abs(shaft-box[b]-width/2);
 if(offset<.22*width||offset>1.4*width)return;
 // Read the broader interior of both arrowheads. The ordinary short taper
 // can have its reference sample inside a large arrowhead on a long shaft.
 if(!arrowPairObserved&&
    (!splitArrow(ink,a,ends[0],shaft,1,span*.6)||!splitArrow(ink,a,ends[1],shaft,-1,span*.6)))return;
 const gapLimit=Math.max(7,Math.min(22,width*.45,missing?span*.18:Infinity));
 const proof=outerContacts(byAxis[axis],byAxis[a?'x':'y'],a,ends,shaft,gapLimit,4,missing);
 if(!proof||proof.extensions.some((id,i)=>extensions[i]&&id!==extensions[i]))return;
 const {wall,contacts,outer}=proof;
 return {...option,extensions:proof.extensions,arrow_evidence:[true,true],outer_support:{wall,contacts,outline_at:outer,
  ...(missing&&{extension_gaps:proof.extension_gaps})},shaft_segments:[option.segment],
  ...(arrowPairObserved&&{arrow_pair_observed:true})};
}

export function splitOuterDimensions(box,byAxis,ink){
 const options=[];
 for(const [a,axis] of ['x','y'].entries()){
  const b=1-a,start=box[a],finish=start+box[a+2],width=box[b+2];
  const gapLimit=Math.max(10,Math.min(24,box[a+2]*.32));
  const range=Math.min(1200,Math.max(48,Math.max(...box.slice(2))*9));
  const near=byAxis[axis].filter(line=>{
   const v=centre(line,b),[lo,hi]=interval(line,a);
   return v>=box[b]-.9*width&&v<=box[b]+1.9*width&&lo>=start-range&&hi<=finish+range&&
    line.length>=10&&Math.abs(line.a[b]-line.b[b])<=2;
  });
  const starts=near.filter(line=>{const [lo,hi]=interval(line,a);return lo<start-8&&Math.abs(hi-start)<=gapLimit;});
  const ends=near.filter(line=>{const [lo,hi]=interval(line,a);return hi>finish+8&&Math.abs(lo-finish)<=gapLimit;});
  if(starts.length>60||ends.length>60)continue;
  const cross=byAxis[a?'x':'y'];
  for(const left of starts)for(const right of ends){
   const u=centre(left,b),v=centre(right,b);
   if(Math.abs(u-v)>2)continue;
   const [lo,tail]=interval(left,a),[head,hi]=interval(right,a);
   if(head-tail<4||head-tail>box[a+2]+2*gapLimit||tail>(start+finish)/2||head<(start+finish)/2)continue;
   const shaft=Math.round((u+v)/2),extent=[lo,hi],anchors=extent.map(end=>point(a,end,shaft));
   if(options.some(o=>o.axis===axis&&Math.abs(o.anchors[0][b]-shaft)<=3&&
    o.anchors.every((p,i)=>Math.abs(p[a]-extent[i])<=3)))continue;
   const hasInk=(from,to)=>{
    let hits=0;
    for(let t=from;t<=to;t++)if([-1,0,1].some(d=>ink(...point(a,t,shaft+d),218)))hits++;
    return hits>=.82*(to-from+1);
   };
   if(!hasInk(lo,tail)||!hasInk(head,hi)||!splitArrow(ink,a,lo,shaft,1,tail-lo)||
      !splitArrow(ink,a,hi,shaft,-1,hi-head))continue;
   const tolerance=4;
   const supports=outerContacts(byAxis[axis],cross,a,extent,shaft,Math.max(7,Math.min(22,width*.45)),tolerance);
   if(!supports)continue;
   const {outer,wall,extensions,contacts}=supports;
   options.push({axis,segment:left.id,shaft_segments:[left.id,right.id],anchors,extensions,arrow_evidence:[true,true],
    outer_support:{wall,contacts,outline_at:outer},score:12});
  }
 }
 return options;
}
