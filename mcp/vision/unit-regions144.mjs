import {ink} from './graphics.mjs';

// These are text-shaped bands in the sheet footer. Only reading the actual
// frame can establish that a band contains a statement about units.
export function unitRegions144(src){
  const {width,height}=src;
  const start=Math.floor(height*.73),rows=height-start;
  const columns=new Uint32Array(width);
  const rowHits=new Uint32Array(rows);
  const pixels=new Uint8Array(width*rows);
  for(let y=0;y<rows;y++)for(let x=0;x<width;x++)if(ink(src,x,y+start)){
    pixels[y*width+x]=1;
    columns[x]++;
    rowHits[y]++;
  }
  const hits=new Uint32Array(rows);
  for(let y=0;y<rows;y++){
    if(rowHits[y]>.6*width)continue;
    for(let x=0;x<width;x++)if(columns[x]<.48*rows)hits[y]+=pixels[y*width+x];
  }
  const bands=[];
  let begin=-1,last=-1;
  for(let y=0;y<=rows+3;y++){
    if(y<rows&&hits[y]>=8){
      if(begin<0)begin=y;
      last=y;
    }else if(begin>=0&&y-last>3){
      bands.push([begin,last+1]);
      begin=-1;
    }
  }
  const candidates=[];
  for(const [top,bottom] of bands){
    const h=bottom-top;
    if(h<7||h>Math.min(85,.085*height))continue;
    const pts=[];
    for(let x=0;x<width;x++){
      if(columns[x]>=.48*rows)continue;
      for(let y=top;y<bottom;y++)if(rowHits[y]<=.6*width&&pixels[y*width+x]){
        pts.push(x);
        break;
      }
    }
    for(let i=0;i<pts.length;){
      let right=i,runs=1;
      while(right+1<pts.length&&pts[right+1]-pts[right]<=Math.max(7,1.55*h)){
        if(pts[right+1]>pts[right]+1)runs++;
        right++;
      }
      const x=pts[i],span=pts[right]-x+1;
      if(runs>=6&&span>=3.4*h&&span<=Math.min(1450,37*h)&&right-i+1<=.9*span){
        const padding=Math.max(4,Math.round(h*.24));
        const l=Math.max(0,x-padding),t=Math.max(0,start+top-padding);
        const w=Math.min(width,pts[right]+padding+1)-l,b=Math.min(height,start+bottom+padding)-t;
        if(w*b<=60000)candidates.push({box:[l,t,w,b],runs});
      }
      i=right+1;
    }
  }
  return candidates.sort((a,b)=>b.runs-a.runs||b.box[1]-a.box[1]||a.box[0]-b.box[0]).slice(0,3);
}
