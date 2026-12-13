// A silhouette is only a retrieval hint. No score authorizes CAD writes.
import {PNG} from 'pngjs';
import jpeg from 'jpeg-js';
import {renderPdf} from '../vision/pdf.mjs';

export function decode(bytes) {
  if(bytes[0]===255)return jpeg.decode(bytes,{maxResolutionInMP:24,maxMemoryUsageInMB:384});
  if(bytes.length<33||bytes.readUInt32BE(16)*bytes.readUInt32BE(20)>24000000)throw Error('IMAGE_SIZE');
  return PNG.sync.read(bytes);
}
const size=48;
function silhouette({width,height,data},rect=[0,0,width,height]){
  const [x0,y0,sx,sy]=rect;
  const scale=Math.max(1,sx/320,sy/320);
  const w=Math.floor(sx/scale),h=Math.floor(sy/scale);
  if(Math.min(w,h)<15)return;
  const rgb=new Uint8Array(w*h*3);
  // Area sampling, including the canvas colour under transparent pixels.
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    let r=0,g=0,b=0,n=0;
    const yr=Math.floor(y0+(y+1)*scale),xr=Math.floor(x0+(x+1)*scale);
    for(let j=Math.floor(y0+y*scale);j<yr;j++)for(let i=Math.floor(x0+x*scale);i<xr;i++){
      const k=4*(j*width+i),a=data[k+3]/255;
      r+=(255-data[k])*a;g+=(255-data[k+1])*a;b+=(255-data[k+2])*a;n++;
    }
    const k=3*(y*w+x);
    rgb[k]=r/n;rgb[k+1]=g/n;rgb[k+2]=b/n;
  }
  const bg=[0,1,2].map(c=>{
    const v=[0,w-1,w*(h-1),h*w-1].map(i=>rgb[i*3+c]).sort((a,b)=>a-b);
    return (v[1]+v[2])/2;
  });
  const pitch=w+6,mask=new Uint8Array(pitch*(h+6)),queue=new Int32Array(mask.length);
  const around=[0,1,-1,pitch,-pitch,pitch-1,pitch+1,1-pitch,-1-pitch];
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const k=3*(y*w+x);
    if(Math.max(Math.abs(rgb[k]-bg[0]),Math.abs(rgb[k+1]-bg[1]),Math.abs(rgb[k+2]-bg[2]))>32){
      for(const d of around)mask[(y+3)*pitch+x+3+d]=1;
    }
  }
  // Close 1-pixel gaps before flooding the exterior.
  let end=1; mask[0]=2;
  for(let start=0;start<end;start++){
    const k=queue[start];
    for (const n of [k+1,k-1,k+pitch,k-pitch])if(mask[n]===0){mask[n]=2;queue[end++]=n;}
  }
  let left=w,top=h,right=0,bottom=0,count=0;
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const k=(y+3)*pitch+x+3;
    if(mask[k]===2||around.some(d=>mask[k+d]===2))continue;
    mask[k]=3;count++;
    left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y);
  }
  const dx=right-left+1,dy=bottom-top+1;
  if(count<100||Math.min(dx,dy)<5||count/(dx*dy)>.98)return;
  const grid=new Float32Array(size*size);
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    const a=Math.floor(x*dx/size),b=Math.floor(y*dy/size);
    const c=Math.max(a+1,Math.floor((x+1)*dx/size)),d=Math.max(b+1,Math.floor((y+1)*dy/size));
    for(let j=b;j<d;j++)for(let i=a;i<c;i++)if(mask[(top+j+3)*pitch+left+3+i]===3)
      grid[y*size+x]+=1/((c-a)*(d-b));
  }
  return {grid,ratio:Math.log(dx/dy)};
}
function turn({grid,ratio}){
  const next=new Float32Array(grid.length);
  for(let y=0;y<size;y++)for(let x=0;x<size;x++)next[x*size+size-y-1]=grid[y*size+x];
  return {grid:next,ratio:-ratio};
}
function score(a,b){
  let min=0,max=0;
  for(let i=0;i<a.grid.length;i++){
    min+=Math.min(a.grid[i],b.grid[i]);
    max+=Math.max(a.grid[i],b.grid[i]);
  }
  return min/Math.max(1,max)*Math.exp(-.5*Math.abs(a.ratio-b.ratio));
}
function quadrants(image,pdf){
  const {width:w,height:h}=image;
  // Layout metadata from the drawing exporter (including the A3 PDF inset).
  const scale=pdf?207*w/(420*2055):w/3300;
  const x=pdf?(w-3573*scale)/2+7.5*w/420+271*scale:135*scale;
  const y=pdf?24*h/297+91*scale:315*scale;
  if(y+1695*scale>h||x+3020*scale>w)return [];
  return [0,1,2,3].map(i=>silhouette(image,[x+1580*scale*(i%2),y+940*scale*(i>>1),1440*scale,755*scale]));
}
export function queryViews(bytes){
  const image=decode(bytes);
  const initial=silhouette(image),variants=[];
  if(initial){
    variants.push(initial);
    for(let i=1;i<4;i++)variants.push(turn(variants[i-1]));
  }
  const sheets=Math.abs(image.width/image.height-Math.SQRT2)<.025 ?
    [quadrants(image,false),quadrants(image,true)] : [];
  return {variants,sheets};
}
export async function referenceViews(bytes,pdf){
  const image=pdf?await renderPdf(bytes,1):decode(bytes);
  return quadrants(image,pdf);
}
export function bestView(query,refs){
  let best={score:0};
  for(const [i,ref] of refs.entries())if(ref){
    for(const [j,v] of query.variants.entries()){
      const s=score(ref,v);
      if(s>best.score)best={score:s,view:['front','right','top','axonometric'][i],rotation:j*90};
    }
  }
  for(const sheet of query.sheets){
    const v=refs.map((r,i)=>r&&sheet[i]?score(r,sheet[i]):0);
    if(v.filter(x=>x>.75).length<3)continue;
    const s=v.reduce((a,b)=>a+b,0)/4;
    if(s>best.score)best={score:s,view:'four_projections'};
  }
  return {...best,score:+best.score.toFixed(4)};
}
