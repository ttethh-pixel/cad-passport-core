import {PNG} from 'pngjs';
import {createHash} from 'node:crypto';

const hold=status=>({review_only:true,status});
const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const overlap=(a,b)=>[0,1].reduce((p,i)=>p*Math.max(0,Math.min(a[i]+a[i+2],b[i]+b[i+2])-Math.max(a[i],b[i])),1);

// Obtain the bounds in the same device grid as vectorWindow133. A text-shaped
// outline is evidence for a crop only, never a transcription or a dimension.
function candidates(page,src,box,k){
 const m=page.module,p=m._malloc(16);
 if(!p)throw Error('alloc');
 const boxes=[];
 try{
  const point=(x,y)=>{
   if(!m._FPDF_PageToDevice(page.pageIdx,-box[0]*k,-box[1]*k,src.width*k,src.height*k,0,x,y,p,p+4))throw Error('device');
   return [...new Int32Array(m.HEAPU8.buffer,p,2)];
  };
  const n=page.getObjectCount();
  if(n>1024)throw Error('limit');
  for(let i=0;i<n;i++){
   const obj=page.getObject(i),o=obj.objectIdx;
   if(obj.type==='path'){
    if(!m._FPDFPath_GetDrawMode(o,p,p+4))throw Error('mode');
    const [fill,stroke]=new Int32Array(m.HEAPU8.buffer,p,2);
    if(!fill||stroke||m._FPDFPath_CountSegments(o)<6)continue;
   }else if(obj.type!=='text')continue;
   const clip=m._FPDFPageObj_GetClipPath(o);
   if(clip&&m._FPDFClipPath_CountPaths(clip)>0)continue;
   if(!m._FPDFPageObj_GetBounds(o,p,p+4,p+8,p+12))throw Error('bounds');
   const [x,y,X,Y]=new Float32Array(m.HEAPU8.buffer,p,4);
   const [u,v]=point(x,Y),[U,V]=point(X,y);
   const b=[Math.min(u,U),Math.min(v,V),Math.abs(U-u),Math.abs(V-v)];
   if(overlap(b,[0,0,box[2]*k,box[3]*k]))boxes.push(b);
  }
 }finally{m._free(p)}
 return boxes;
}

function extract(tile,b,vertical){
 const [x,y,w,h]=b;
 const crop=new PNG({width:vertical?h:w,height:vertical?w:h});
 for(let v=0;v<h;v++)for(let u=0;u<w;u++){
  const from=4*((y+v)*tile.width+x+u),to=4*(vertical?u*h+h-v-1:v*w+u);
  for(let c=0;c<4;c++)crop.data[to+c]=tile.data[from+c];
 }
 return crop;
}

export function register135({page,src,tile,box,k,request:r,labels,pair,ref}){
 if(pair?.status!=='PAIR_REVIEW'||!r?.review_only||!eq(r.source_box_px,box)||!eq(r.next?.pdf_box,box)||
    !['vertical','horizontal'].includes(r.direction)||!Array.isArray(labels))return hold('CHECK_REQUEST');
 try{
  const i=Number(r.direction==='vertical'),j=1-i;
  const found=labels.filter(l=>l.id===r.label_id);
  if(found.length!==1||!eq(found[0].reading_box120??found[0].box,r.text_box_px)||
     (found[0].rotation%180?1:0)!==i)return hold('CHECK_LABEL');
  const [a,b]=pair.anchors_px;
  if(!(a[i]<b[i]&&a[j]===b[j])||!pair.anchors_px.every((p,t)=>p.every((v,d)=>
    Math.abs(box[d]+(v+.5)/k-.5-pair.source_px[t][d])<1e-6&&Math.abs(pair.source_px[t][d]-r.focus_px[d])<.4*r.text_box_px[j+2])))
   return hold('CHECK_PAIR');
  const local=q=>q.map((v,d)=>k*(v-(d<2?box[d]:0)));
  const detector=local(r.text_box_px),h=detector[j+2];
  const ink=(u,v)=>{
   if(u<0||v<0||u>=(i?tile.height:tile.width)||v>=(i?tile.width:tile.height))return false;
   const p=4*(i?u*tile.width+v:v*tile.width+u),d=tile.data;
   return (765-d[p]-d[p+1]-d[p+2])*d[p+3]>.15*195075;
  };
  const near=q=>{
   const v=q[j]+q[j+2]-a[j],u=q[i]+q[i+2]/2;
   return v<.12*h&&v>-.55*h&&q[j+2]>=.45*h&&q[j+2]<=1.6*h&&q[i+2]>=.18*h&&q[i+2]<=5*h&&
    (u<a[i]-.5*h||u>b[i]+.5*h);
  };
  const all=candidates(page,src,box,k);
  const aligned=all.filter(near);
  if(aligned.length!==1)return hold(aligned.length?'CHECK_NEIGHBOR':'CHECK_GLYPH');
  const q=aligned[0];
  if(overlap(q,detector)<.52*q[2]*q[3]||overlap(q,detector)<.32*detector[2]*detector[3])return hold('CHECK_GLYPH');
  for(const l of labels){
   if(l.id===r.label_id||(l.rotation%180?1:0)!==i)continue;
   const other=local(l.reading_box120??l.box);
   if(overlap(other,[0,0,tile.width,tile.height])&&near(other)&&!overlap(other,q))return hold('CHECK_NEIGHBOR');
  }
  // The extension must run continuously to the far edge of this caption.
  const right=q[i]>b[i];
  if(!right&&q[i]+q[i+2]>a[i])return hold('CHECK_PAIR');
  const axis=Math.round(a[j]);
  const lo=Math.ceil(right?b[i]:q[i]),hi=Math.floor(right?q[i]+q[i+2]:a[i]);
  for(let u=lo;u<=hi;u++)if(!ink(u,axis))return hold('CHECK_SHAFT');
  let mass=0,crossing=false;
  for(let v=q[j];v<q[j]+q[j+2];v++){
   let row=0;
   for(let u=q[i];u<q[i]+q[i+2];u++)row+=Number(ink(u,v));
   if(row===q[i+2]&&ink(q[i]-2,v)&&ink(q[i]+q[i+2]+1,v))crossing=true;
   mass+=row;
  }
  const density=mass/(q[2]*q[3]);
  if(density<.04||density>.72)return hold('CHECK_INK');
  const pad=Math.max(2,Math.floor(q[j+2]*.08));
  const crop=[q[0]-pad,q[1]-pad,q[2]+2*pad,q[3]+2*pad];
  if(crop[2]*crop[3]>240000||overlap(crop,[0,0,tile.width,tile.height])!==crop[2]*crop[3])return hold('CHECK_EXTENT');
  if(all.some(t=>t!==q&&overlap(t,crop)))return hold('CHECK_NEIGHBOR');
  const img=extract(tile,crop,i);
  const [x,y,w,h0]=crop;
  const X=box[0]+x/k,Y=box[1]+y/k;
  const source_from_image=i?[[0,1/k,X],[-1/k,0,Y+h0/k]]:[[1/k,0,X],[0,1/k,Y]];
  const png=PNG.sync.write(img).toString('base64');
  const frame_id=createHash('sha256').update(JSON.stringify([ref,r.label_id,pair.source_px,crop,png])).digest('hex');
  const fragment={purpose:'pdf_label_review',label_id:r.label_id,frame_id,box:[X,Y,w/k,h0/k],width:img.width,height:img.height,
   rotation:i?90:0,source_from_image,png};
  return {...hold('LABEL_REVIEW'),label_id:r.label_id,frame_id,source_px:pair.source_px,
   check_occlusion:crossing,detector_box_px:r.text_box_px,source_box_px:fragment.box,fragment};
 }catch{return hold('CHECK_REGISTRATION')}
}
