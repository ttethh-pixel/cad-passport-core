import cv from '@techstark/opencv-js';
import {ready} from './graphics.mjs';

// Each profile is an ink projection normalised to page coordinates.
// Clamp long lines so a shared sheet frame cannot dominate the search.
function gray(img){
  const m=new cv.Mat(img.height,img.width,cv.CV_8UC1),a=m.data,b=img.data;
  for(let i=0;i<a.length;i++)a[i]=((765-b[4*i]-b[4*i+1]-b[4*i+2])*b[4*i+3])/765;
  return m;
}
function resize(m,w,h,linear=false){
  const out=new cv.Mat();
  cv.resize(m,out,new cv.Size(w,h),0,0,!linear&&w<m.cols?cv.INTER_AREA:cv.INTER_LINEAR);
  return out;
}
function axis(arr,n){
  const v=new Float32Array(n);
  for(let i=0;i<arr.length;i++){
    const a=i*n/arr.length,b=(i+1)*n/arr.length,k=Math.floor(a);
    for(let j=k;j<b&&j<n;j++)v[j]+=arr[i]*(Math.min(b,j+1)-Math.max(a,j));
  }
  const u=new Float32Array(n);
  for(let i=1;i<n-1;i++)u[i]=(v[i-1]+2*v[i]+v[i+1])/4;
  return u;
}
export async function fingerprint(img){
  await ready;
  const m=gray(img),w=m.cols,h=m.rows;
  try{
    const x=new Float32Array(w),y=new Float32Array(h),d=m.data;
    for(let j=0;j<h;j++)for(let i=0;i<w;i++){const z=d[j*w+i];x[i]+=z;y[j]+=z;}
    for(const [v,len] of [[x,h],[y,w]])for(let i=0;i<v.length;i++)v[i]=Math.min(.13,v[i]/(255*len));
    const t=resize(m,32,24);
    try{
      const hash=[];
      for(let j=0;j<24;j++)for(let i=0;i<31;i++)hash.push(Number(t.data[j*32+i]>t.data[j*32+i+1]));
      return {w,h,hash,axes:[x,y].map(a=>[96,384,1536].map(n=>axis(a,n)))};
    }finally{t.delete();}
  }finally{m.delete();}
}
// Map a reference coordinate i to screenshot coordinate i*scale+offset.
function fit(ref,query,levels=3){
  let best={score:-1,scale:1,offset:0};
  for(let l=0;l<levels;l++){
    const a=ref[l],b=query[l],n=a.length;
    const base=best,range=[.18,.039,.009][l],step=[.012,.003,.0005][l],shift=[.16,.026,.006][l];
    best={score:-1};
    for(let s=base.scale-range;s<=base.scale+range+.00001;s+=step){
      for(let t=(base.offset-shift)*n;t<=(base.offset+shift)*n;t+=l===2?.5:1){
        if(Math.abs(t/n+s-1)>.19)continue;
        let ab=0,aa=0,bb=0;
        for(let i=Math.floor(.07*n);i<.93*n;i++){
          const p=(i+.5)*s+t-.5,j=Math.floor(p);
          if(j<0||j+1>=n)continue;
          const u=a[i],v=b[j]+(p-j)*(b[j+1]-b[j]);
          ab+=u*v;aa+=u*u;bb+=v*v;
        }
        const score=ab/Math.sqrt(aa*bb||1);
        if(score>best.score)best={score,scale:s,offset:t/n};
      }
    }
  }
  return best;
}
export function rank(ref,q,levels=1){
  const [x,y]=ref.axes.map((a,i)=>fit(a,q.axes[i],levels));
  let h=0;
  for(let i=0;i<ref.hash.length;i++)if(ref.hash[i]===q.hash[i])h++;
  return {x,y,score:(x.score+y.score)*.46+.08*h/ref.hash.length};
}
export async function compareSheet(reference,input,alignment){
  await ready;
  let best;
  for(const [u,v] of [[0,0],[-1,0],[1,0],[0,-1],[0,1],[-1,-1],[-1,1],[1,-1],[1,1]]){
    const fit=compareAt(reference,input,alignment,u,v);
    if(!best||fit.residual< (best.residual??Infinity))best=fit;
    if(best.residual<.004||best.residual<.012&&!best.reason)break;
  }
  if(best.residual>.00001&&best.residual<.06&&best.w<reference.width){
    const fit=compareAt(reference,input,alignment,best.u,best.v,true);
    if(fit.residual<best.residual)best=fit;
  }
  return best;
}
function compareAt(reference,input,alignment,u,v,linear=false){
  const W=input.width,H=input.height;
  const w=Math.round(alignment.x.scale*W)+u,h=Math.round(alignment.y.scale*H)+v;
  const left=Math.round(-alignment.x.offset*W),top=Math.round(-alignment.y.offset*H);
  const sx=w/reference.width,sy=h/reference.height;
  const info={w,h,left,top,u,v};
  if(Math.min(W,H)<560||Math.abs(sx/sy-1)>.012||Math.max(left/w,top/h,(w-left-W)/w,(h-top-H)/h)>.135)
    return {...info,reason:'SCALE_OR_CROP'};
  const mats=[],keep=m=>{mats.push(m);return m;};
  try{
    const r=keep(resize(keep(gray(reference)),w,h,linear)),q=keep(gray(input));
    // Compare both blurred ink and local residuals, preserving small text changes.
    for(const m of [r,q])cv.GaussianBlur(m,m,new cv.Size(5,5),.85);
    const a=r.data,b=q.data;
    let best=Infinity,dx=left,dy=top;
    for(let u=left-3;u<=left+3;u++)for(let v=top-3;v<=top+3;v++){
      let err=0;
      for(let y=Math.max(0,-v);y<Math.min(H,h-v);y+=4)
        for(let x=Math.max(0,-u);x<Math.min(W,w-u);x+=4)err+=(a[(y+v)*w+x+u]-b[y*W+x])**2;
      if(err<best){best=err;dx=u;dy=v;}
    }
    const block=Math.max(10,Math.round(w/140)),cols=Math.ceil(w/block);
    const damage=new Float64Array(cols*Math.ceil(h/block)),energy=new Float64Array(damage.length);
    let diff=0,total=0,missing=0,maxDelta=0;
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
      const p=a[y*w+x],i=x-dx,j=y-dy;
      if(i<0||j<0||i>=W||j>=H){
        if(x>w*.057&&x<w*.95&&y>h*.077&&y<h*.94)missing+=p;
        continue;
      }
      if(i<3||i>=W-3||j<3||j>=H-3)continue;
      const z=b[j*W+i],k=Math.floor(y/block)*cols+Math.floor(x/block);
      const d=(p-z)**2,e=p*p+z*z;
      maxDelta=Math.max(maxDelta,Math.abs(p-z));diff+=d;total+=e;damage[k]+=d;energy[k]+=e;
    }
    let peak=0;
    for(let i=0;i<damage.length;i++)peak=Math.max(peak,damage[i]/(energy[i]+150000));
    const residual=diff/(total||1);
    const reason=missing>1500?'GRAPHICS_CROPPED':total<1e7?'LOW_INK':residual>.025?'GEOMETRY_MISMATCH':peak>Math.min(.095,.009+residual*6)||maxDelta>78?'LOCAL_CHANGE':null;
    return {...info,left:dx,top:dy,residual,peak,maxDelta,missing,reason};
  }finally{for(const m of mats.reverse())m.delete();}
}
