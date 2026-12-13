// A review estimate only. Pixel probes downstream still need the original
// integer endpoints, and the estimate must never be used as a nominal.
function profile(src,p,i,dir){
 const j=1-i,values=[],centers=[];
 for(let z=-1;z<=4;z++){
   let mass=0,moment=0;
   for(let t=-3;t<=3;t++){
     const u=p[i]+dir*z,v=p[j]+t,x=i?v:u,y=i?u:v;
     if(x<0||x>=src.width||y<0||y>=src.height)return;
     const n=4*(y*src.width+x),d=src.data;
     const ink=(765-d[n]-d[n+1]-d[n+2])*d[n+3]/195075;
     if(Math.abs(t)===3){
       // A neighbouring glyph is harmless only outside the sampled strip.
       if(z>=0&&ink>.2)return;
       continue;
     }
     mass+=ink;moment+=ink*t;
   }
   if(z<0){
     if(mass>.18)return;
     continue;
   }
   if(mass<.1||mass>=4.5||z>0&&mass<=values.at(-1))return;
   values.push(mass);
   centers.push(moment/mass);
 }
 // The dark cross section of a triangle changes linearly with distance.
 // Fit all five samples and independently the last four, rejecting a
 // contaminated first pixel or a truncation by a transverse witness.
 const slope=values.reduce((s,y,x)=>s+(x-2)*y,0)/10;
 if(!(slope>=.25&&slope<=1))return;
 const intercept=values.reduce((s,y)=>s+y,0)/5-2*slope;
 const distance=intercept/slope;
 const residual=Math.max(...values.map((v,k)=>Math.abs(v-intercept-k*slope)));
 const body=values.slice(1);
 const flankSlope=body.reduce((s,y,x)=>s+(x-1.5)*y,0)/5;
 const flankDistance=body.reduce((s,y)=>s+y,0)/(4*flankSlope)-2.5;
 if(!(distance>0&&distance<1&&Math.abs(distance-flankDistance)<.25&&residual<.12))return;
 const offset=centers.slice(1).reduce((a,b)=>a+b,0)/4;
 if(Math.abs(offset)>.5||centers.some(c=>Math.abs(c-offset)>.3))return;
 return {slope,distance,flank_distance:flankDistance,offset,residual};
}

export function tips130(src,dimensions){
 for(const l of dimensions.links){
   if(l.origin!=='opposing128'||l.status!=='review'||l.apex129||l.nominal_mm!=null||
      l.anchors?.length!==2||!l.anchors.every(p=>p?.length===2&&p.every(Number.isSafeInteger)))continue;
   const [a,b]=l.anchors,i=Math.abs(a[0]-b[0])>Math.abs(a[1]-b[1])?0:1,j=1-i;
   const span=Math.abs(a[i]-b[i]),sign=Math.sign(b[i]-a[i]);
   if(span<8||a[j]!==b[j])continue;
   const left=profile(src,a,i,-sign),right=profile(src,b,i,sign);
   if(!left||!right||Math.abs(left.distance-right.distance)>.35||
      Math.abs(left.slope-right.slope)>.14||Math.abs(left.offset-right.offset)>.25)continue;
   const offset=(left.offset+right.offset)/2,profiles=[left,right];
   const anchors_px=l.anchors.map((p,k)=>p.map((v,n)=>v+(n===i?(k?-sign:sign)*profiles[k].distance:offset)));
   l.tips130={review_only:true,source:'paired_density_fit',profiles,anchors_px,
     span_px:Math.abs(anchors_px[0][i]-anchors_px[1][i])};
 }
}
