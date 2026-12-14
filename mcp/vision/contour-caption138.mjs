// Review-only candidates for coloured contours missed by the general view detector.
export function contourCaptionViews138(src,views){
 const {width,height,data}=src;
 const size=width*height;
 if(views.length>1||size>4000000||data.length!==4*size)return [];
 const mask=new Uint8Array(size);
 let count=0;
 for(let i=0,k=0;i<size;i++,k+=4){
  const [r,g,b]=[data[k],data[k+1],data[k+2]];
  const high=Math.max(r,g,b),low=Math.min(r,g,b);
  if(data[k+3]<224||high-low<22||low>222)continue;
  // Group adjacent pixels by the channel that is absent from the stroke.
  mask[i]=low===r?1:low===g?2:3;
  count++;
 }
 if(count<width||count>.06*size)return [];
 const queue=new Int32Array(count),regions=[];
 for(let k=0;k<size;k++){
  const hue=mask[k];
  if(!hue)continue;
  let end=1,minX=width,minY=height,maxX=0,maxY=0;
  mask[k]=0;
  queue[0]=k;
  for(let q=0;q<end;q++){
   const at=queue[q],x=at%width,y=Math.floor(at/width);
   minX=Math.min(minX,x);maxX=Math.max(maxX,x);
   minY=Math.min(minY,y);maxY=Math.max(maxY,y);
   for(let v=Math.max(0,y-2);v<=Math.min(height-1,y+2);v++)
    for(let u=Math.max(0,x-2);u<=Math.min(width-1,x+2);u++){
     const i=v*width+u;
     if(mask[i]===hue){mask[i]=0;queue[end++]=i}
    }
  }
  const w=maxX-minX+1,h=maxY-minY+1;
  if(w<.045*width||h<.04*height||w*h<.004*size||end<.8*(w+h)||end>.18*w*h||
     minX<.035*width||minY<.035*height||maxX>.965*width||maxY>.965*height||
     views.some(v=>v.box&&minX<v.box[0]+v.box[2]&&maxX>=v.box[0]&&minY<v.box[1]+v.box[3]&&maxY>=v.box[1]))continue;
  const upper=new Set(),lower=new Set();
  for(let q=0;q<end;q++){
   const x=queue[q]%width,y=Math.floor(queue[q]/width);
   if(y<=minY+3)upper.add(x);
   if(y>=maxY-3)lower.add(x);
  }
  if(Math.min(upper.size,lower.size)<.38*w)continue;
  regions.push({id:'shape138-'+minX+'-'+minY,box:[minX,minY,w,h],review_only:true});
  if(regions.length>6)return [];
 }
 return regions;
}
