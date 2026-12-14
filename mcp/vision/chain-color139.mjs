// Experimental local evidence on colored technical drawing views.
// No projection role or nominal values are inferred from the contour.
const clipped=(x,lo,hi)=>Math.max(lo,Math.min(hi,x));
const pixel=(src,x,y)=>4*(y*src.width+x);

function dark(src,x,y,threshold=690){
 const k=pixel(src,x,y),a=src.data;
 const r=a[k],g=a[k+1],b=a[k+2];
 return a[k+3]>=224&&Math.max(r,g,b)-Math.min(r,g,b)<26&&r+g+b<threshold;
}
function hue(src,x,y){
 const k=pixel(src,x,y),a=src.data,r=a[k],g=a[k+1],b=a[k+2];
 if(a[k+3]<224||Math.max(r,g,b)-Math.min(r,g,b)<29)return 0;
 return r<=g&&r<=b?1:g<=b?2:3;
}

function contourHue(src,[x,y,w,h]){
 const top=[0,0,0,0],bottom=[0,0,0,0];
 for(let u=x;u<x+w;u++){
  for(let k=0;k<=3;k++){
   const t=hue(src,u,y+k);
   if(t){top[t]++;break}
  }
  for(let k=0;k<=3;k++){
   const b=hue(src,u,y+h-1-k);
   if(b){bottom[b]++;break}
  }
 }
 const options=[1,2,3].filter(k=>Math.min(top[k],bottom[k])>=.39*w);
 return options.length===1?options[0]:0;
}

function shafts(src,[x,y,w,h],upper){
 // The line must run across the contour's full extent.
 const near=upper?y:y+h-1,reach=Math.ceil(Math.min(160,.65*h)),
  from=upper?Math.max(2,near-reach):near+5,
  to=upper?near-5:Math.min(src.height-3,near+reach);
 const rows=[];
 for(let at=from;at<=to;at++){
  let first=null,last=null,count=0,gap=0;
  for(let u=x;u<x+w;u++)if(dark(src,u,at)){
   if(last!==null)gap=Math.max(gap,u-last-1);
   first??=u;
   last=u;
   count++;
  }
  if(first!==null&&first<=x+3&&last>=x+w-4&&count>=.97*w&&gap<=2)rows.push(at);
 }
 const bands=[];
 for(const at of rows){
  const prior=bands.at(-1);
  if(prior&&prior.bottom===at-1)prior.bottom=at;
  else bands.push({top:at,bottom:at});
 }
 return bands.filter(b=>b.bottom-b.top<=2);
}

function witness(src,x,band,box,color,upper){
 const [left,top,width,height]=box,sign=upper?1:-1;
 const start=upper?band.bottom+1:band.top-1,edge=upper?top:top+height-1;
 const stop=upper?top+height-2:top+1;
 if(!Array.from({length:4},(_,k)=>start+(k+1)*sign).every(y=>dark(src,x,y)))return;
 let hits=0,gap=0,maxGap=0;
 for(let y=start;upper?y<=stop:y>=stop;y+=sign){
  if((upper?y>=edge:y<=edge)&&Array.from({length:3},(_,k)=>x+k-1).some(u=>
      u>=left-1&&u<=left+width&&hue(src,u,y)===color)){
   const length=Math.abs(y-start)+1;
   if(length>=10&&hits>=.86*length&&maxGap<=2&&gap<=5)
    return {coordinate_px:x,support_px:[x,y],hits,length,max_gap_px:Math.max(gap,maxGap)};
   return;
  }
  if(dark(src,x,y)){
   hits++;
   maxGap=Math.max(maxGap,gap);
   gap=0;
  }else if(++gap>5)return;
 }
}

function witnesses(src,band,box,color,upper){
 const [x,,w]=box,rows=[];
 for(let a=Math.max(2,x-2);a<=Math.min(src.width-3,x+w+1);a++){
  const candidate=witness(src,a,band,box,color,upper);
  if(!candidate)continue;
  const prior=rows.at(-1);
  // Adjacent antialiased columns on the same line are equivalent.
  if(prior&&candidate.coordinate_px-prior.coordinate_px<=2&&Math.abs(candidate.support_px[1]-prior.support_px[1])<=3){
   if(candidate.hits>prior.hits)rows[rows.length-1]=candidate;
  }else rows.push(candidate);
 }
 return rows.length>=2&&Math.abs(rows[0].coordinate_px-x)<=3&&Math.abs(rows.at(-1).coordinate_px-x-w+1)<=3?rows:[];
}

const overlap=(a,b)=>[0,1].reduce((n,k)=>n*Math.max(0,Math.min(a[k]+a[k+2],b[k]+b[k+2])-Math.max(a[k],b[k])),1);
const area=b=>b[2]*b[3];
function dimensionLabel(labels,left,right,y){
 const width=right-left,centre=(left+right)/2,found=[];
 for(const label of labels){
  const b=label.reading_box120??label.box;
  if((label.turn120??label.rotation??0)!==0||!b||b[2]>width+2||b[3]<5||b[3]>38)continue;
  const gap=y-b[1]-b[3],x=b[0]+b[2]/2;
  if(gap< -5||gap>Math.max(5,.6*b[3])||x<=left+3||x>=right-3)continue;
  found.push({...label,crop:b});
 }
 found.sort((a,b)=>Number(!!a.review120)-Number(!!b.review120)||area(a.crop)-area(b.crop));
 if(!found.length)return;
 const [best,...other]=found;
 if(Math.abs(best.crop[0]+best.crop[2]/2-centre)>.20*width)return;
 if(other.some(x=>overlap(best.crop,x.crop)<.72*Math.min(area(best.crop),area(x.crop))))return;
 return best;
}

function arrows(src,left,right,band){
 // A plain frame/grid intersection lacks the dark wings extending along both ends.
 const d=Math.min(17,Math.floor((right-left)*.38));
 if(d<5)return false;
 return [[left,1],[right,-1]].every(([x,sign])=>{
  let above=0,below=0;
  for(let i=4;i<=d;i++){
   const u=x+i*sign;
   if(u<0||u>=src.width)continue;
   above+=Number(dark(src,u,band.top-1,741)||dark(src,u,band.top-2,741));
   below+=Number(dark(src,u,band.bottom+1,741)||dark(src,u,band.bottom+2,741));
  }
  return above>=2&&below>=2;
 });
}

function row(src,box,color,labels,upper){
 const possible=[];
 for(const band of shafts(src,box,upper)){
  const walls=witnesses(src,band,box,color,upper);
  if(upper?walls.length<3||walls.length>9:walls.length!==2)continue;
  const y=band.top,parts=[];
  for(let i=1;i<walls.length;i++){
   const left=walls[i-1].coordinate_px,right=walls[i].coordinate_px;
   if(!arrows(src,left,right,band))break;
   const label=dimensionLabel(labels,left,right,y);
   if(!label)break;
   parts.push({label_id:label.id,anchors_px:[[left,y],[right,y]],text_box_px:label.crop});
  }
  if(parts.length===walls.length-1&&new Set(parts.map(p=>p.label_id)).size===parts.length)
   possible.push({parts,walls,band});
 }
 return possible.length===1?possible[0]:null;
}

export function colorChains139(src,sheet,labels){
 if(!src||!Array.isArray(labels)||labels.length>3000)return [];
 const proposals=sheet.caption138?.views??[],captions=sheet.caption138?.candidates??[];
 const excluded=new Set([...(sheet.caption_review123?.requests??[]).map(c=>c.caption_id),
  ...(sheet.dimensions?.links??[]).map(l=>l.label_id),...(sheet.dimensions?.ambiguous??[])]);
 const text=labels.filter(l=>!excluded.has(l.id));
 const results=[];
 for(const v of proposals){
  const box=v.box;
  if(!box||box.length!==4||!box.every(Number.isSafeInteger)||box[0]<3||box[1]<3||box[2]<64||box[3]<38||
     box[0]+box[2]>=src.width-3||box[1]+box[3]>=src.height-3)continue;
  const matches=captions.filter(c=>c.view_id===v.id&&c.source==='coloured_contour');
  if(matches.length!==1)continue;
  const color=contourHue(src,box);
  if(!color)continue;
  const main=row(src,box,color,text,true),total=row(src,box,color,text,false);
  if(!main||!total||main.parts.some(p=>p.label_id===total.parts[0].label_id))continue;
  if([0,1].some(k=>Math.abs(main.walls[k?main.walls.length-1:0].coordinate_px-total.walls[k].coordinate_px)>2))continue;
  results.push({view_id:v.id,caption_id:matches[0].caption_id,direction:'horizontal',view_box_px:box,
   total_id:total.parts[0].label_id,part_ids:main.parts.map(p=>p.label_id),rows:[...total.parts,...main.parts],
   walls:main.walls.map((w,i)=>({...w,...((i===0||i===main.walls.length-1)&&{total_support_px:total.walls[i?1:0].support_px})})),
   extent_px:[main.walls[0].coordinate_px,main.walls.at(-1).coordinate_px],
   stations_px:main.walls.map(w=>w.coordinate_px),
   traces:main.walls.map(w=>({from_px:[w.coordinate_px,main.band.top],to_px:w.support_px,
    hits:w.hits,length:w.length,max_gap_px:w.max_gap_px})),
   contour_hue:color,review_only:true});
 }
 return results;
}
