// Search only along the coordinate projected from a measured witness.
// Reject squares and hatching with off-cardinal spokes and a clear annulus.
const rays=Array.from({length:32},(_,i)=>{
 const t=(i+.5)*Math.PI/16;return [Math.cos(t),Math.sin(t)];
});
export function ring124(src,box,i,u){
 const j=1-i;
 if(!src?.data||box[2+j]>5000)return [];
 const ink=(a,b)=>{
   const x=Math.round(i?b:a),y=Math.round(i?a:b);
   if(x<0||y<0||x>=src.width||y>=src.height)return false;
   const d=src.data,n=4*(x+src.width*y);
   return (765-d[n]-d[n+1]-d[n+2])*d[n+3]>150*255;
 };
 const lo=Math.ceil(box[j]),hi=Math.floor(box[j]+box[2+j]);
 const maxR=Math.min(u-box[i]+1,box[i]+box[2+i]-u+1,250);
 if(maxR<6)return [];
 const rings=[];
 let budget=900;
 for(const off of [-3,3,0]){
   const lines=[];
   let first;
   for(let b=lo;b<=hi+1;b++){
     if(b<=hi&&ink(u+off,b)){first??=b;continue}
     if(first!=null&&b-first<=7)lines.push((first+b-1)/2);
     first=null;
   }
   if(lines.length>100)continue;
   for(let m=0;m<lines.length;m++)for(let n=m+1;n<lines.length;n++){
     const v=(lines[m]+lines[n])/2;
     const R=Math.hypot((lines[n]-lines[m])/2,off);
     if(R<6||R>maxR||v-R<lo-1||v+R>hi+1)continue;
     if(--budget<0)return rings;
     if(rings.some(r=>Math.abs(r.center[j]-v)<3&&Math.abs(r.radius-R)<3))continue;
     for(const shift of [0,-1,1,-2,2]){
       let hits=0,clear=0;
       for(const [a,b] of rays){
         const mark=r=>ink(u+shift+r*a,v+r*b);
         if(mark(R)||mark(R-1)||mark(R+1)){
           hits++;
           if(!mark(R-3)&&!mark(R+3))clear++;
         }
       }
       if(hits>=29&&clear>=18){
         rings.push({center:i?[v,u+shift]:[u+shift,v],radius:R,raster:true,hits,clear});
         break;
       }
     }
   }
 }
 return rings;
}
