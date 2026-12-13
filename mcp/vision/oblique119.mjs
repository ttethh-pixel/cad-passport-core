// A cylindrical isometric view often survives straight-line filtering as
// two detached arcs. Rejoin only on an independent connected ink contour.
const end=(b,i)=>b[i]+b[i+2];
const overlap=(a,b,i)=>Math.min(end(a,i),end(b,i))-Math.max(a[i],b[i]);

function cylinder(pixels,width,left,top,w,h){
 const rx=(w-1)/2,ry=rx/Math.sqrt(3),cx=left+rx;
 const cy=top+ry,bottom=top+h-1-ry,depth=bottom-cy;
 const tol=Math.max(2,Math.ceil(.009*w));
 if(w<48||depth<3*tol||depth>1.5*w)return false;
 // Test both external arcs and a distinct internal rim. Either the upper
 // or the lower base can face the viewer. Test only this ink component.
 let upper=0,lower=0,front=0,back=0;
 for(let i=-40;i<=40;i++){
  const q=i/44,x=Math.round(cx+rx*q),dy=ry*Math.sqrt(1-q*q);
  function hit(y){
   for(let j=-tol;j<=tol;j++)if(pixels[(Math.round(y)+j)*width+x]===2)return 1;
   return 0;
  }
  upper+=hit(cy-dy);lower+=hit(bottom+dy);
  front+=hit(cy+dy);back+=hit(bottom-dy);
 }
 if(Math.min(upper,lower)<72||Math.max(front,back)<68)return false;
 for(const side of [0,1]){
  let support=0;
  for(let i=1;i<=16;i++){
   const y=Math.round(cy+depth*i/17);
   for(let k=0;k<=tol;k++){
    if(pixels[y*width+left+(side?w-1-k:k)]===2){support++;break;}
   }
  }
  if(support<13)return false;
 }
 return true;
}

function recover({width,height,data},a,b,budget){
 const span=end(b,1)-a[1],size=Math.max(a[2],b[2]);
 if(span<40||span>4*size||size>1.8*span||b[1]-end(a,1)<.28*span||
   Math.max(a[3],b[3])>.33*span||overlap(a,b,0)<.52*Math.min(a[2],b[2]))return;
 const pad=Math.ceil(.06*span),dx=Math.ceil(.93*span);
 const x0=Math.max(0,Math.floor(Math.min(a[0],b[0]))-dx),y0=Math.max(0,Math.floor(a[1])-pad);
 const w=Math.min(width,Math.ceil(Math.max(end(a,0),end(b,0)))+dx)-x0;
 const h=Math.min(height,Math.ceil(end(b,1))+pad)-y0;
 if(w*h>4000000||(budget.left-=w*h)<0)return;
 const ink=new Uint8Array(w*h),queue=new Int32Array(w*h);
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const j=4*((y+y0)*width+x+x0);
  if((765-data[j]-data[j+1]-data[j+2])*data[j+3]>3*127*255)ink[y*w+x]=1;
 }
 // Eight-neighbour connectivity on the unscaled source, without dilation
 // across whitespace or guessing a join between distinct components.
 for(let i=0;i<ink.length;i++){
  if(ink[i]!==1)continue;
  let n=1,xmin=w,xmax=0,ymin=h,ymax=0;
  queue[0]=i;ink[i]=2;
  for(let k=0;k<n;k++){
   const id=queue[k],x=id%w,y=Math.floor(id/w);
   xmin=Math.min(xmin,x);xmax=Math.max(xmax,x);ymin=Math.min(ymin,y);ymax=Math.max(ymax,y);
   for(let v=Math.max(0,y-1);v<=Math.min(y+1,h-1);v++)for(let u=Math.max(0,x-1);u<=Math.min(x+1,w-1);u++){
    const target=v*w+u;
    if(ink[target]===1){queue[n++]=target;ink[target]=2;}
   }
  }
  const box=[xmin+x0,ymin+y0,xmax-xmin+1,ymax-ymin+1];
  const margin=Math.max(3,.025*span);
  const full=xmin>0&&ymin>0&&xmax<w-1&&ymax<h-1&&
   Math.abs(box[1]-a[1])<=margin&&Math.abs(end(box,1)-end(b,1))<=margin&&
   [a,b].every(t=>overlap(box,t,0)>=.95*t[2])&&size>=.3*box[2];
  if(full&&n<.28*box[2]*box[3]&&cylinder(ink,w,xmin,ymin,box[2],box[3]))return box;
  for(let k=0;k<n;k++)ink[queue[k]]=0;
 }
}

export function oblique119(src,views){
 const {width,height,data}=src??{};
 if(!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<1||height<1||
    data?.length!==width*height*4||!Array.isArray(views)||views.length<2||views.length>32||
    !Array.from(views).every(b=>Array.isArray(b)&&b.length===4&&Array.from(b).every(Number.isFinite)&&
      [0,1].every(k=>b[k]>=0&&b[k+2]>0&&end(b,k)<=src[k?'height':'width'])))return null;
 const budget={left:8000000};
 let result=null;
 for(const a of views)for(const b of views){
  if(end(a,1)>=b[1])continue;
  const box=recover(src,a,b,budget);
  if(budget.left<0)return null;
  if(!box||views.some(v=>v!==a&&v!==b&&overlap(v,box,0)>0&&overlap(v,box,1)>0))continue;
  if(result)return null;
  const i=views.indexOf(a),j=views.indexOf(b);
  result=views.slice();
  result[Math.min(i,j)]=box;
  result.splice(Math.max(i,j),1);
 }
 return result;
}
