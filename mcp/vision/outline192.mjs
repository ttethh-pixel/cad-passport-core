import cv from '@techstark/opencv-js';
import {ready,ink} from './graphics.mjs';

const unknown=code=>({kind:'unknown',points_px:[],confidence:0,warnings:[code]});
const length=([x,y],[u,v])=>Math.hypot(u-x,v-y);

// Flood only the unmarked sheet from a guaranteed paper margin. An open
// contour leaks here, before any operation that could bridge a broken stroke.
function interior(src,x,y,w,h,threshold){
 const W=w+2,H=h+2,stack=new Int32Array(W*H),mask=new Uint8Array(W*H);
 for(let j=0;j<h;j++)for(let i=0;i<w;i++)
  if(ink(src,x+i,y+j,threshold))mask[(j+1)*W+i+1]=1;
 let n=1;
 mask[0]=2;
 function visit(i){if(!mask[i]){mask[i]=2;stack[n++]=i;}}
 while(n){
  const i=stack[--n];
  if(i%W)visit(i-1);
  if((i+1)%W)visit(i+1);
  if(i>=W)visit(i-W);
  if(i<mask.length-W)visit(i+W);
 }
 let count=0;
 for(let i=0;i<mask.length;i++){
  if(!mask[i]){mask[i]=255;count++;}
 }
 return {mask,count,W,H};
}

function classify(boundary,points,w,h){
 const tolerance=Math.max(1.5,Math.min(w,h)*.006);
 if(points.length===4&&points.every(([x,y],i)=>{
  const [u,v]=points[(i+1)%4];
  return Math.abs(x-u)<=tolerance||Math.abs(y-v)<=tolerance;
 }))return 'rectangle';
 if(points.length>=8&&Math.abs(w-h)<=2*tolerance){
  // Test the full trace against the fitted centre. A few corners on
  // a common circle (for instance a regular hexagon) are insufficient.
  let sum=0,peak=0;
  const r=(w+h-2)/4;
  for(const [x,y] of boundary){
   const d=Math.abs(Math.hypot(x-(w-1)/2,y-(h-1)/2)-r);
   sum+=d;peak=Math.max(peak,d);
  }
  if(sum/boundary.length<=Math.max(.7,r*.005)&&peak<=Math.max(1.8,r*.018))return 'circle';
 }
 return 'profile';
}

// Every simplified segment, including the closing edge, must still follow
// actual source ink. Reject profiles with an unsupported shortcut.
function support(src,points,tolerance,threshold){
 let valid=0,total=0;
 for(let i=0;i<points.length;i++){
  const p=points[i],q=points[(i+1)%points.length],n=Math.ceil(length(p,q));
  if(!n)return 0;
  let gap=0;
  for(let j=0;j<n;j++){
   const x=p[0]+(q[0]-p[0])*j/n,y=p[1]+(q[1]-p[1])*j/n;
   let hit=false;
   for(let a=-tolerance;!hit&&a<=tolerance;a++)for(let b=-tolerance;b<=tolerance;b++)
    if(ink(src,x+a,y+b,threshold)){hit=true;break;}
   if(hit){gap=0;valid++;}
   else if(++gap>2*tolerance)return 0;
   total++;
  }
 }
 return valid/total;
}

function attempt(src,box,threshold){
 const [x,y,w,h]=box,margin=6,left=x-margin,top=y-margin;
 const {mask,count,W,H}=interior(src,left,top,w+2*margin,h+2*margin,threshold);
 if(count<w*h*.025)return null;
 const objects=[],use=obj=>{objects.push(obj);return obj;};
 try{
  const paper=use(cv.Mat.zeros(H,W,cv.CV_8UC1)),data0=paper.data;
  for(let i=0;i<mask.length;i++)if(mask[i]===255)data0[i]=255;
  // Join enclosed paper cells separated by internal linework. Only
  // already enclosed cells participate, so no hull is drawn across a notch.
  const kernel=use(cv.Mat.ones(7,7,cv.CV_8UC1));
  cv.morphologyEx(paper,paper,cv.MORPH_CLOSE,kernel);
  // Even a narrow slot can be open to the exterior. Do not cover its
  // paper just because the adjacent walls are close together.
  const joined=paper.data;
  for(let i=0;i<mask.length;i++)if(mask[i]===2)joined[i]=0;
  const shapes=use(new cv.MatVector()),tree=use(new cv.Mat());
  cv.findContours(paper,shapes,tree,cv.RETR_EXTERNAL,cv.CHAIN_APPROX_NONE);
  let best=null;
  for(let i=0;i<shapes.size();i++){
   const contour=shapes.get(i);
   try{
    const r=cv.boundingRect(contour),a=left+r.x-1,b=top+r.y-1;
    const error=Math.max(Math.abs(a-x),Math.abs(b-y),Math.abs(a+r.width-x-w),Math.abs(b+r.height-y-h));
    // The paper trace is inset by up to one stroke on each side.
    const band=Math.min(7,Math.min(w,h)/6);
    if(error>Math.max(band,Math.min(w,h)*.025)||r.width<w*2/3||r.height<h*2/3)continue;
    const area=cv.contourArea(contour);
    if(area<w*h*.025||(best&&area<=best.area))continue;
    const epsilon=Math.min(3,Math.max(1.25,Math.min(w,h)*.0025));
    const reduced=use(new cv.Mat());
    cv.approxPolyDP(contour,reduced,epsilon,true);
    if(reduced.rows<3||reduced.rows>128)continue;
    const data=reduced.data32S;
    const points=Array.from({length:reduced.rows},(_,j)=>[left+data[2*j]-1,top+data[2*j+1]-1]);
    if(!simple(points))continue;
    const evidence=support(src,points,Math.ceil(epsilon+1),threshold);
    if(evidence<.975)continue;
    const raw=contour.data32S;
    const trace=Array.from({length:contour.rows},(_,j)=>[raw[2*j]-r.x,raw[2*j+1]-r.y]);
    const kind=classify(trace,points,r.width,r.height);
    const confidence=Math.max(0,Math.min(.97,evidence-error/Math.min(w,h)));
    best={area,kind,points_px:points,confidence,warnings:['CHECK_STROKE_WIDTH_AND_SCALE']};
   }finally{contour.delete();}
  }
  if(best){delete best.area;return best;}
 }finally{for(const obj of objects.reverse())obj.delete();}
}

function simple(vertices){
 const sign=([x,y],[a,b],[c,d])=>Math.sign((a-x)*(d-y)-(b-y)*(c-x));
 const n=vertices.length;
 for(let i=0;i<n;i++)for(let j=i+2;j<n;j++){
  if(i===0&&j===n-1)continue;
  const a=vertices[i],b=vertices[i+1],c=vertices[j],d=vertices[(j+1)%n];
  if([0,1].some(k=>Math.max(a[k],b[k])<Math.min(c[k],d[k])||Math.max(c[k],d[k])<Math.min(a[k],b[k])))continue;
  if(sign(a,b,c)*sign(a,b,d)<=0&&sign(c,d,a)*sign(c,d,b)<=0)return false;
 }
 return true;
}

export async function traceOutline(src,view,g){
 const box=view?.box;
 if(!Array.isArray(box)||box.length!==4||!box.every(Number.isFinite))return unknown('CHECK_VIEW_BOUNDS');
 if(view.kind_hint==='possible_axonometric')return unknown('CHECK_AXONOMETRIC_VIEW');
 const [x,y,w,h]=box.map(Math.round);
 if(x<0||y<0||w<12||h<12||x+w>src.width||y+h>src.height||w*h>4000000||w>8000||h>8000)
  return unknown('CHECK_VIEW_BOUNDS');
 await ready;
 for(const threshold of [150,210]){
  const result=attempt(src,[x,y,w,h],threshold);
  if(result){
   if(threshold>150)result.warnings.push('CHECK_LOW_CONTRAST');
   if(view.kind_hint==='possible_section')result.warnings.push('VERIFY_SECTION_BOUNDARY');
   if(result.kind==='circle'&&!g?.circles?.some(c=>c.center&&Math.hypot(c.center[0]-x-w/2,c.center[1]-y-h/2)<=Math.max(4,w*.02)
      &&Math.abs(c.radius-w/2)<=Math.max(4,w*.02)))result.warnings.push('VERIFY_CIRCLE');
   return result;
  }
 }
 return unknown('CHECK_OPEN_OR_AMBIGUOUS_OUTLINE');
}
