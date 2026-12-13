// Determine the direction from a local dimension, not the aspect ratio
// of a single digit. Rotate the coordinate system to test the competing
// horizontal interpretation with exactly the same rules.
function aligned({width,height,data},box,vertical,offsetOnly=false){
 const [x,y,w,h]=vertical?box:[box[1],box[0],box[3],box[2]];
 const cx=x+w/2,cy=y+h/2;
 function ink(a,b){
  const i=vertical?a:b,j=vertical?b:a;
  if(i<0||j<0||i>=width||j>=height)return false;
  const k=(width*j+i)*4;
  return (765-data[k]-data[k+1]-data[k+2])*data[k+3]>3*45*255;
 }
 function arrow(u,v,s){
  let broad=0,stem=0,narrow=0,thin=0;
  for(let k=1;k<=21;k++){
   const j=v+k*s;
   if(!ink(u,j)){if(k>=15)thin++;continue;}
   if(k<=10)stem++;
   let n=1;
   for(const side of [-1,1])for(let i=1;i<=5&&ink(u+i*side,j);i++)n++;
   if(k<=3&&n<=2)narrow++;
   if(k>=3&&k<=16&&n>=3)broad++;
   if(k>=15&&n<=2)thin++;
  }
  return stem>=8&&narrow>=1&&broad>=3&&thin>=1;
 }
 const span=Math.min(430,Math.max(105,Math.round(20*Math.max(w,h))));
 for(let u=Math.floor(cx-.21*w);u<=cx+1.25*w;u++){
  const center=Math.abs(u-cx)<=.2*w+1;
  if(!center&&u<cx+.34*w)continue;
  const ends=[];
  for(let v=Math.max(2,Math.floor(cy-span));v<=Math.min(cy+span,(vertical?height:width)-3);v++){
   if(!ink(u,v)||!ink(u-3,v)||!ink(u+3,v))continue;
   if(!ink(u-2,v)||!ink(u+2,v)||!ink(u-1,v)||!ink(u+1,v))continue;
   if(!ink(u-4,v)&&!ink(u+4,v))continue;
   const pos=arrow(u,v,1),neg=arrow(u,v,-1);
   if(pos!==neg)ends.push({v,s:pos?1:-1});
   if(ends.length>24)break;
  }
  for(let i=0;i<ends.length;i++)for(let j=i+1;j<ends.length;j++){
   const {v:a,s}=ends[i],{v:b}=ends[j],d=b-a;
   if(ends[j].s===s||d<Math.max(16,.75*h))continue;
   const inside=Math.abs((a+b)/2-cy)<=Math.max(5,.4*h,.06*d);
   const outside=!center&&s===-1&&d<2.5*w&&Math.min(Math.abs(a-cy),Math.abs(b-cy))<1.45*w;
   if(!inside&&!outside)continue;
   if(center&&(!inside||d<h))continue;
   // A continuous offset shaft, or two collinear stubs interrupted by
   // the text itself. Reject an unrelated pair of arrows on a broken line.
   let n=0,total=0;
   for(let v=a+1;v<b;v++){
    if(center&&Math.abs(v-cy)<=Math.max(h*.65,(s<0?1.8:1.35)*w))continue;
    total++;if(ink(u,v))n++;
   }
   if(total&&n<.82*total)continue;
   if(!total&&s<0&&Math.abs(u-cx)>.12*w+1)continue;
   if(offsetOnly){
     if(center)continue;
     return {ends:vertical?[[u,a],[u,b]]:[[a,u],[b,u]],outside:s<0};
   }
   return true;
  }
 }
 return false;
}

export function upright120(src,box){
 const {width,height,data}=src??{};
 if(!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<=0||height<=0||
    data?.length!==4*width*height||!Array.isArray(box)||box.length!==4||
    !Array.from(box).every(Number.isFinite))return null;
 const [x,y,w,h]=box;
 if(x<0||y<0||x+w>width||y+h>height||Math.min(w,h)<6||Math.max(w,h)>100||
    h/w<.41||h/w>1.85)return null;
 // At least a text-like patch, not a blank gap or an isolated shaft.
 let n=0,l=width,t=height,r=-1,b=-1;
 for(let j=Math.ceil(y);j<y+h;j++)for(let i=Math.ceil(x);i<x+w;i++){
  const k=(j*width+i)*4;
  if((765-data[k]-data[k+1]-data[k+2])*data[k+3]<3*65*255)continue;
  n++;l=Math.min(l,i);r=Math.max(r,i);t=Math.min(t,j);b=Math.max(b,j);
 }
 if(n<8||n>.72*w*h||r-l<3||b-t<3)return null;
 return aligned(src,box,true)&&!aligned(src,box,false)?90:null;
}

export function offsetEnds121(src,box,vertical){
 if(!box||Math.max(...box.slice(2))>100||Math.min(...box.slice(2))<6)return;
 return aligned(src,box,vertical,true)||undefined;
}
