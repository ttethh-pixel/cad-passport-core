import {center,contains} from './regions.mjs';
import {ink} from './graphics.mjs';
import {tiles} from '../vision-sweep.mjs';

const normal=s=>s.trim().replace(/\s+/gu,' ').toUpperCase();
const caption=/^(?:(?:TOP|FRONT|RIGHT|LEFT|REAR|BOTTOM|END) VIEW|AXIAL SECTION|ОСЕВОЙ РАЗРЕЗ|ВИД (?:СВЕРХУ|СПЕРЕДИ|СПРАВА|СЛЕВА|СЗАДИ|СНИЗУ))$/u;
const sameBox=(a,b)=>a.every((value,index)=>value===b[index]);

function openArrowFootprint(stroke,width,line){
 if(line.arrow_evidence?.length!==2||!line.arrow_evidence.every(Boolean)||new Set(line.extensions).size!==2)return null;
 const outer=(t,sign)=>{
  for(let k=7;k>=2;k--)if(stroke(t,sign*k))return k;
  return 0;
 };
 for(let base=11;base<=20;base++){
  if(![0,1,2,3].every(d=>width(base+d)<=3&&[-1,0,1].some(k=>stroke(base+d,k))&&
     outer(base+d,-1)<=2&&outer(base+d,1)<=2))continue;
  const rows=Array.from({length:base-6},(_,i)=>[outer(i+6,-1),outer(i+6,1)]);
  if(rows.some(([left,right],i)=>left<2||right<2||Math.abs(left-right)>2||i&&
     [left,right].some((n,j)=>n<rows[i-1][j]-1||n>rows[i-1][j]+2)))continue;
  if(rows.at(-1).some((n,i)=>n-rows[0][i]<2))continue;
  // Beyond the diverging wings only the thin shaft is allowed.
  if(rows.some(([left,right],i)=>[-1,1].some(sign=>stroke(i+6,sign*8))||
     width(i+6)>left+right+1))continue;
  return {base,rows};
 }
 return null;
}

function arrowAt(src,box,edge,i,confirmed){
 const line=edge.line,[x,y,w,h]=box,mid=center(box);
 const axis=line.axis==='x'?0:1,j=1-axis,[p,q]=[line.anchors[i],line.anchors[1-i]];
 const sign=Math.sign(q[axis]-p[axis]),length=Math.max(w,h);
 const along=(mid[axis]-p[axis])*sign,across=Math.abs(mid[j]-p[j]);
 const compact=length<=24&&length<=(confirmed ? .85 : .58)*Math.min(edge.box[2],edge.box[3]);
 const expanded=length<=32&&length<=.85*Math.min(edge.box[2],edge.box[3])&&line.arrow_evidence?.every(Boolean)&&
  line.arrow_evidence.length===2&&line.extensions?.length===2&&new Set(line.extensions).size===2;
 if(!compact&&!expanded||length<5||
    along< -3||along>length+8||across>box[2+j]/2+3||line.length<3*length)return null;
 const stroke=(t,k)=>{const uv=[...p];uv[axis]+=sign*t;uv[j]+=k;return ink(src,...uv,185);};
 const width=(t)=>{let n=0;for(let k=-6;k<=6;k++)if(stroke(t,k))n++;return n;};
 const max=confirmed?20:Math.min(20,Math.ceil(length*1.3)+3);
 for(let base=7;compact&&base<=max;base++){
  const peak=width(base);
  if(peak<5||peak>11||width(base-2)<peak-2||width(base-4)<3||
     ![base+1,base+2,base+3,base+4].every(t=>width(t)<=3&&
       [-1,0,1].some(k=>stroke(t,k))))continue;
  if(![base-1,base-2].every(t=>stroke(t,-2)&&stroke(t,2)))continue;
  const before=[0,1,2,3,4,5].map(width).filter(n=>n>=1&&n<=4);
  if(before.length<2||Math.abs(along-base/2)>box[2+axis]/2+3)continue;
  // Only conclude this for a crop overlapping the flared part at its own support.
  const footprint=[...p];footprint[axis]+=sign*(base-2);
  if(footprint[0]<x-3||footprint[0]>x+w+3||footprint[1]<y-3||footprint[1]>y+h+3)continue;
  return {source_ref:edge.id,tip_px:p,base_px:footprint};
 }
 const open=openArrowFootprint(stroke,width,line);
 if(open){
  const footprint=[...p];footprint[axis]+=sign*(open.base-2);
  if(Math.abs(along-open.base/2)>box[2+axis]/2+3||footprint[0]<x-3||footprint[0]>x+w+3||
     footprint[1]<y-3||footprint[1]>y+h+3)return null;
  for(let u=x;u<x+w;u++)for(let v=y;v<y+h;v++){
   if(!ink(src,u,v,185))continue;
   const px=[u,v],t=(px[axis]-p[axis])*sign,k=px[j]-p[j];
   if(Math.abs(k)<=2||(compact?t>=0&&t<=2:Math.abs(t)<=1)||t>=3&&t<=5&&Math.abs(k)<=3)continue;
   const wings=open.rows[t-6];
   if(!wings||Math.abs(Math.abs(k)-wings[k<0?0:1])>2)return null;
  }
  return {source_ref:edge.id,tip_px:p,base_px:footprint};
 }
 return null;
}

function arrowProof(src,box,edges,sleeve){
 const hits=[];
 for(const e of edges){
  const diameter=sleeve&&[sleeve.lower.ref,sleeve.upper.ref,sleeve.bore_ref].includes(e.id);
  if((e.kind!=='linear'&&!diameter)||!e.view_id||!e.line?.extensions.every(Boolean)||
     e.flags.some(f=>['CHECK_ALTERNATE_LINE','SCALE_OUTLIER'].includes(f)))continue;
  for(const i of [0,1]){
   const hit=arrowAt(src,box,e,i,diameter||sleeve?.step_ref===e.id);
   if(hit)hits.push(hit);
  }
 }
 return hits.length===1?hits[0]:null;
}

export function dimensionArrowEvidence(src,box,edges){
 return arrowProof(src,box,edges);
}

function markedTitle(src,box,views,note){
 if(!note||box[0]<note.crop[0]+note.crop[2]+box[3]||box[1]<.65*src.height)return null;
 const [,y,w,h]=box,left=note.crop[0],right=Math.min(src.width-1,box[0]+w+Math.round(w/2));
 const paper=(py)=>{
  let dark=0;
  for(let px=left;px<right;px++)if(ink(src,px,py,190))dark++;
  return dark>.97*(right-left);
 };
 let top,bottom;
 for(let i=y-1;i>=Math.max(y-2*h,0);i--)if(paper(i)){top=i;break;}
 for(let i=y+h;i<Math.min(y+3*h,src.height);i++)if(paper(i)){bottom=i;break;}
 if(top===undefined||bottom===undefined||!views.some(v=>v.reviewed)||
   views.some(v=>v.reviewed&&v.box[1]+v.box[3]>=top)||
   note.crop[1]<=top||note.crop[1]+note.crop[3]>=bottom)return null;
 for(let x=note.crop[0]+note.crop[2];x<box[0]-5;x++){
  let dark=0;
  for(let py=top;py<=bottom;py++)if(ink(src,x,py,190))dark++;
  if(dark>.96*(bottom-top+1))return {band_px:[top,bottom],divider_px:x,unit_frame_id:note.frame_id};
 }
 return null;
}

function onPitchCircle(src,box,ring){
 if(!ring)return false;
 const [x,y,w,h]=box,[cx,cy]=ring.axis_px,r=ring.pitch_radius_px;
 if(Math.min(w,h)<4||Math.max(w,h)>Math.min(38,.2*r)||Math.abs(Math.hypot(x+w/2-cx,y+h/2-cy)-r)>4)return false;
 let pixels=0;
 for(let px=x;px<x+w;px++)for(let py=y;py<y+h;py++){
  if(!ink(src,px,py,212))continue;
  if(Math.abs(Math.hypot(px-cx,py-cy)-r)>Math.max(3,.022*r))return false;
  pixels++;
 }
 return pixels>=8;
}

function onAxisExtension(src,box,sleeve){
 if(!sleeve)return false;
 const [x,y,w,h]=box,line=sleeve.axial_line,axis=line.axis==='x'?0:1,centre=line.centre_px;
 const j=1-axis,p=center(box),[start,end]=line.span_px;
 const outside=p[axis]<start?start-p[axis]:p[axis]-end;
 if(Math.max(w,h)>16||Math.abs(p[j]-centre)>3||outside<4||outside>Math.min(40,(end-start)*.16))return false;
 let pixels=0;
 for(let i=x;i<x+w;i++)for(let k=y;k<y+h;k++){
  if(!ink(src,i,k,204))continue;
  if(Math.abs((j? k:i)-centre)>2.5)return false;
  pixels++;
 }
 return pixels>=3;
}

export function serviceEvidence144(record,src,edges,note,row,ring,sleeve){
 const candidate=record.ocr.candidates.find(c=>c.id===row?.candidate_id);
 if(!candidate||candidate.source!=='model_vision'||!['note','reference'].includes(candidate.role)||
    record.body.ignored_ids?.includes(candidate.id)||
    record.body.features.some(f=>Object.values(f.parameters).some(p=>p.candidate_ids?.includes(candidate.id)))||
    record.ocr.candidates.filter(c=>sameBox(c.box,candidate.box)).length!==1)return null;
 if(row.role==='nontext'&&row.text==='?'&&candidate.text==='?'&&candidate.role==='note'){
  const arrow=arrowProof(src,candidate.box,edges,sleeve);
  if(arrow)return {kind:'dimension_arrow',...arrow};
  if(onPitchCircle(src,candidate.box,ring))return {kind:'pitch_graphics',source_ref:ring.pcd_ref};
  return onAxisExtension(src,candidate.box,sleeve)?{kind:'axial_centreline',source_ref:sleeve.bore_ref}:null;
 }
 if(row.role!=='note'||typeof row.text!=='string'||row.text.length>120)return null;
 const literal=normal(row.text);
 if(candidate.text!=='?'&&normal(candidate.text)!==literal)return null;
 if(note&&literal===normal(note.literal)&&contains(note.crop,center(candidate.box))&&
    candidate.box[2]<=note.crop[2]+8&&candidate.box[3]<=note.crop[3]+8){
  return {kind:'sheet_unit',literal,frame_id:note.frame_id};
 }
 const views=record.body.passport.views;
 if(candidate.role==='reference'){
  const cell=/^[\p{Lu}]{3,30}$/u.test(row.text.trim())&&markedTitle(src,candidate.box,views,note);
  return cell?{kind:'sheet_title',literal,...cell}:null;
 }
 if(ring&&/^(?:EQUALLY SPACED|РАВНОМЕРНО)$/u.test(literal)){
  const [x,y,,h]=candidate.box,[rx,ry,,rh]=ring.callout_box;
  if(Math.abs(x-rx)<h&&y>=ry+rh&&y-ry-rh<1.25*h)return {kind:'pattern_caption',literal,source_ref:ring.pcd_ref};
 }
 if(caption.test(literal)){
  const [x,y,w,h]=candidate.box;
  const near=views.filter(v=>v.reviewed&&['view','section'].includes(v.kind)&&normal(v.label??'')===literal&&
   Math.min(Math.abs(y-(v.box[1]+v.box[3])),Math.abs(y+h-(v.box[1]+v.box[3])))<=h&&Math.abs(x+w/2-v.box[0]-v.box[2]/2)<=v.box[2]*.42);
  if(near.length===1)return {kind:'view_caption',literal,view_id:near[0].id};
 }
 if(/^[\p{Lu}]{3,30}$/u.test(row.text.trim())){
  const cell=markedTitle(src,candidate.box,views,note);
  if(cell)return {kind:'sheet_title',literal,...cell};
 }
 return null;
}

export function closedServiceQuestions144(record,found,reviewed){
 const pending=new Set(reviewed.map(row=>row.id));
 const closed=new Set(record.body.ignored_ids??[]);
 const coverage=tiles(record.source);
 const generated=/^Перечитать неразборчивые надписи этого участка\. Число фрагментов в пакете \d+\.$/u;
 const boxed=new Map(record.ocr.candidates.map(c=>[c.box.join(','),c]));
 const eligible=c=>!closed.has(c.id)&&!pending.has(c.id)&&c.text==='?';
 const tileFor=box=>coverage.findIndex(tile=>contains(tile,center(box)))+1;
 const result=[];
 for(const [key,state] of Object.entries(record.ocr.sweep??{})){
  const tile=Number(key);
  if(state.more!==false||!state.question||state.rejected?.length||
     !state.question.split(' / ').every(q=>generated.test(q)))continue;
  const candidates=record.ocr.candidates.filter(c=>tileFor(c.box)===tile);
  if(!candidates.some(c=>pending.has(c.id))||candidates.some(eligible))continue;
  if(found.some(label=>tileFor(label.box)===tile&&!boxed.has(label.box.join(','))))continue;
  result.push(tile);
 }
 return result;
}

export function serviceCategory144(record,src,edges,note,id,ring,sleeve){
 const entry=record.ocr.candidates.find(row=>row.id===id);
 if(!entry)return null;
 if(entry.text!=='?')return serviceEvidence144(record,src,edges,note,{candidate_id:id,role:'note',text:entry.text},ring,sleeve)?.kind??null;
 const graphics=serviceEvidence144(record,src,edges,note,{candidate_id:id,role:'nontext',text:'?'},ring,sleeve);
 if(graphics)return graphics.kind;
 const literals=[note?.literal,...record.body.passport.views.map(view=>view.label),'TITLE'].filter(Boolean);
 for(const text of literals){
  const proof=serviceEvidence144(record,src,edges,note,{candidate_id:id,role:'note',text},ring,sleeve);
  if(proof)return proof.kind;
 }
 return null;
}
