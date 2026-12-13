// Optional hypotheses for sparse, chromatic lettering on neutral drawings.
// Never remove a pre-existing label: a broad one may contain several numbers.
export function sameRegion([x,y,w,h],label){
 const b=label?.box;
 if(!Array.isArray(b))return false;
 const [u,v,a,d]=b;
 const common=Math.max(0,Math.min(x+w,u+a)-Math.max(x,u))*
              Math.max(0,Math.min(y+h,v+d)-Math.max(y,v));
 return common>=.85*w*h&&common>=.60*a*d;
}

export function colorText120(src,labels=[],floor=1){
 const {width:w,height:h,data}=src??{};
 if(!Number.isSafeInteger(w)||!Number.isSafeInteger(h)||Math.min(w,h)<8||
    w*h>16000000||data?.length!==w*h*4||!Array.isArray(labels))return [];
 const mask=new Uint8Array(w*h);
 const limit=Math.min(120000,Math.max(256,w*h*.015));
 let count=0;
 for(let p=0,j=0;p<mask.length;p++,j+=4){
  const r=data[j],g=data[j+1],b=data[j+2];
  const c=(Math.max(r,g,b)-Math.min(r,g,b))*data[j+3]/255;
  if(c<floor)continue;
  // Dense coloured linework and JPEG fringes require a different detector.
  if(++count>limit)return [];
  mask[p]=c>=54?2:1;
 }
 if(count<10)return [];
 const queue=new Int32Array(count),out=[];
 for(let i=0;i<mask.length;i++){
  if(!mask[i])continue;
  let n=1,core=+(mask[i]===2),l=w,t=h,r=0,b=0;
  let sx=0,sy=0,sxx=0,syy=0,sxy=0;
  queue[0]=i;mask[i]=0;
  // Allow two empty pixels between glyphs, including slanted prefixes.
  for(let k=0;k<n;k++){
   const p=queue[k],x=p%w,y=(p/w)|0;
   l=Math.min(l,x);t=Math.min(t,y);r=Math.max(r,x);b=Math.max(b,y);
   sx+=x;sy+=y;sxx+=x*x;syy+=y*y;sxy+=x*y;
   for(let yy=Math.max(0,y-3);yy<=Math.min(h-1,y+3);yy++){
    for(let q=yy*w+Math.max(0,x-3),end=yy*w+Math.min(w-1,x+3);q<=end;q++){
     if(!mask[q])continue;
     if(mask[q]===2)core++;
     mask[q]=0;queue[n++]=q;
    }
   }
  }
  const a=r-l+1,d=b-t+1,short=Math.min(a,d),long=Math.max(a,d);
  if(core<8||core<n*.22||short<4||short>36||long<7||long>short*9||
     n<a*d*.12||n>a*d*.94)continue;
  // Reject thin oblique strokes by the smaller eigenvalue of the covariance.
  const xx=sxx/n-(sx/n)**2,yy=syy/n-(sy/n)**2,xy=sxy/n-sx*sy/n**2;
  if(xx+yy-Math.hypot(xx-yy,2*xy)<2.1)continue;
  const x=Math.max(0,l-1),y=Math.max(0,t-1);
  const box=[x,y,Math.min(w,r+2)-x,Math.min(h,b+2)-y];
  if(!labels.some(label=>sameRegion(box,label)))out.push({box,rotation:d>a?90:0});
  if(out.length>128)return [];
 }
 return out;
}
