// Inspect a strip of source pixels at the witness coordinate. A short
// annotation stroke must not stand in for a wall with a visible return.
export function raster125(src,v,p,i,offset){
 const box=v.box,j=1-i,L=box[j+2],W=box[i+2];
 if(Math.min(W,L)<30||Math.max(W,L)>4096||!box.every(Number.isSafeInteger))return;
 const ink=(h,t)=>{
   const x=i?t:h,y=i?h:t;
   if(x<0||y<0||x>=src.width||y>=src.height)return 0;
   const n=4*(y*src.width+x),d=src.data;
   return (765-d[n]-d[n+1]-d[n+2])*d[n+3]/195075;
 };
 const a=box[j],b=a+L-1;
 const minRun=Math.max(12,Math.ceil(L*.13));
 const options=[];
 for(let u=p[i]-2;u<=p[i]+2;u++){
   if(u<box[i]||u>=box[i]+W)continue;
   let start=0,count=0,total=0;
   for(let t=a;t<=b+1;t++){
     const strength=ink(u,t);
     if(t<=b&&strength>=.32){
       if(!count)start=t;
       count++;total+=strength;
       continue;
     }
     if(count>=minRun&&total/count>.55){
       const lo=start,hi=t-1;
       for(const z of [lo,hi]){
         const sign=z===lo?1:-1;
         const mass=(pos)=>ink(pos-1,z+sign*5)+ink(pos,z+sign*5)+ink(pos+1,z+sign*5);
         if(mass(u)<1.05)continue;
         for(const dir of [-1,1]){
           if(u+dir*9<box[i]-1||u+dir*9>box[i]+W)continue;
           for(let d=-2;d<=2;d++){
             const r=z+d;
             let along=0,outside=0,blank=0;
             for(let n=3;n<=9;n++){
               if(ink(u+n*dir,r)>.32)along++;
               if(ink(u-n*dir,r)>.32)outside++;
               if(ink(u-n*dir,z+5*sign)<.22)blank++;
             }
             if(along<6||outside>2||blank<5)continue;
             const gap=p[j]<a?lo-a:p[j]>b?b-hi:Math.max(lo-p[j],p[j]-hi,0);
             if(gap>Math.max(6,.12*L))continue;
             options.push({u,lo,hi,r,dir,count,gap,quality:total-Math.abs(u-p[i])});
             break;
           }
         }
       }
     }
     count=total=0;
   }
 }
 if(!options.length)return;
 const best=options.sort((x,y)=>y.quality-x.quality)[0];
 const delta=Math.min(best.u-box[i],box[i]+W-1-best.u);
 const outer=offset<=3&&delta<=4;
 if(!outer&&(offset<6||delta<5))return;
 if(outer&&best.dir!==(best.u<box[i]+W/2?1:-1))return;
 const support_px=p.slice();support_px[i]=best.u;support_px[j]=best.r;
 return {kind:outer?'outer':'edge',source:'raster_return',point_px:p,support_px,
  interval_px:[best.lo,best.hi],turn:best.dir,run_px:best.count};
}
