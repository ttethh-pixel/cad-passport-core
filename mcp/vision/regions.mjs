import {PNG} from 'pngjs';
import {enlarge} from '../dsh-raster.mjs';
export function valid(box,{width,height}){
  if(!Array.isArray(box)||box.length!==4||!box.every(Number.isSafeInteger)||box[0]<0||box[1]<0||
    box[2]<=0||box[3]<=0||box[0]+box[2]>width||box[1]+box[3]>height)throw Error('Expected [x,y,width,height] in source pixels');
  return box;
}
export function clip(x,y,r,b,{width,height}){
  x=Math.max(0,Math.floor(x));y=Math.max(0,Math.floor(y));
  return [x,y,Math.min(width,Math.ceil(r))-x,Math.min(height,Math.ceil(b))-y];
}
export function center([x,y,w,h]){return [x+w/2,y+h/2];}
export function contains([x,y,w,h],[a,b]){return a>=x&&b>=y&&a<x+w&&b<y+h;}
export function labelCrop(src,{id,box},angle){
  const [cx,cy]=center(box).map(Math.round),[,,w,h]=box;
  const rotation=angle??(h>w*1.65?90:0);
  const len=Math.max(2,Math.round(Math.max(w,h)*.8)),half=Math.max(2,Math.ceil(Math.min(w,h)*.5)+3);
  const [dx,dy]=h>w?[half,len]:[len,half];
  const crop=clip(cx-dx,cy-dy,cx+dx,cy+dy,src);
  const [x,y,width,height]=crop;
  if(width*height>1000000)throw Error('Select a smaller region via detail');
  const out=new PNG({width,height});
  PNG.bitblt(src,out,x,y,width,height,0,0);
  return {label_id:id,box,crop,...enlarge(PNG.sync.write(out).toString('base64'),rotation)};
}
