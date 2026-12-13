// A second reading window, never a replacement for a geometric anchor.
// Trace only compact ink components fully surrounded by paper. Lines going
// into the margin are not glyphs. Retain small punctuation near the glyphs.
export function focus120({width,height,data},box,isolate=false){
 const [x,y,w,h]=box;
 if(!box.every(Number.isSafeInteger)||Math.min(w,h)<8||Math.max(w,h)>180||
   x<0||y<0||x+w>width||y+h>height||data?.length!==4*width*height)return;
 const margin=Math.max(5,Math.ceil(Math.min(w,h)*.35));
 const left=Math.max(0,x-margin),top=Math.max(0,y-margin);
 const W=Math.min(width,x+w+margin)-left,H=Math.min(height,y+h+margin)-top;
 const mask=new Uint8Array(W*H),queue=new Int32Array(W*H);
 for(let j=0;j<H;j++)for(let i=0;i<W;i++){
  const p=((top+j)*width+left+i)*4;
  if((765-data[p]-data[p+1]-data[p+2])*data[p+3]>3*75*255)mask[j*W+i]=1;
 }
 let parts=[];
 for(let k=0;k<mask.length;k++){
  if(!mask[k])continue;
  let n=1,l=W,t=H,r=0,b=0;
  queue[0]=k;mask[k]=0;
  for(let q=0;q<n;q++){
   const i=queue[q]%W,j=(queue[q]/W)|0;
   l=Math.min(l,i);r=Math.max(r,i);t=Math.min(t,j);b=Math.max(b,j);
   for(let v=Math.max(j-1,0);v<=Math.min(j+1,H-1);v++)
    for(let z=v*W+Math.max(0,i-1),end=v*W+Math.min(W-1,i+1);z<=end;z++)
     if(mask[z]){mask[z]=0;queue[n++]=z}
  }
  if(!l||!t||r===W-1||b===H-1||n<2)continue;
  l+=left;t+=top;r+=left;b+=top;
  if(r<x||l>=x+w||b<y||t>=y+h)continue;
  parts.push({l,t,r,b,n});
 }
 if(!parts.length||parts.length>24)return;
 if(isolate)parts=betweenEnds(parts,box);
 const core=parts.filter(p=>p.n>=9&&Math.min(p.r-p.l,p.b-p.t)>=2);
 if(!core.length)return;
 const bound=(key,fn)=>fn(...parts.map(p=>p[key]));
 const l=bound('l',Math.min),t=bound('t',Math.min),r=bound('r',Math.max),b=bound('b',Math.max);
 const a=r-l+1,d=b-t+1;
 if(Math.min(a,d)<5||a*d<.035*w*h||a>1.6*w||d>1.6*h||
   Math.abs(l+r+1-2*x-w)>.65*w||Math.abs(t+b+1-2*y-h)>.65*h)return;
 const pad=Math.max(2,Math.round(.12*Math.min(a,d)));
 const X=Math.max(0,l-pad),Y=Math.max(0,t-pad);
 return [X,Y,Math.min(width,r+1+pad)-X,Math.min(height,b+1+pad)-Y];
}

// Opposite dimension markers sometimes survive as two detached components.
// Only trim both together, with clear gaps and a centred, denser text run.
function betweenEnds(parts,[x,y,w,h]){
 const vertical=h>w;
 const length=Math.max(w,h),cross=Math.min(w,h);
 if(parts.length<3||length<1.55*cross)return parts;
 const spans=parts.map(p=>{
   const [lo,hi,a,b]=vertical?[p.t,p.b,p.l,p.r]:[p.l,p.r,p.t,p.b];
   return {p,lo,hi,len:hi-lo+1,size:b-a+1,density:p.n/((hi-lo+1)*(b-a+1))};
 }).sort((a,b)=>a.lo-b.lo);
 const first=spans[0],last=spans.at(-1),inside=spans.slice(1,-1);
 const lo=inside[0].lo,hi=Math.max(...inside.map(c=>c.hi));
 const start=vertical?y:x;
 if(Math.abs(lo+hi+1-2*start-length)>.14*length||
    Math.abs(first.len-last.len)>.15*cross||
    Math.min(lo-first.hi,last.lo-hi)<.13*cross||
    ![first,last].every(c=>c.len>=.34*cross&&c.len<=1.2*cross&&
      c.size>=.23*cross&&c.density<.4)||
    !inside.some(c=>c.size>=.33*cross&&c.size<=.72*cross&&
      c.density>.34&&c.len<.9*first.len))return parts;
 return inside.map(c=>c.p);
}
