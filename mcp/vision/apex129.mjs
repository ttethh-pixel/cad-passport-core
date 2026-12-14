// Estimate distance to a triangular apex from alpha-weighted cross sections.
// Move only whole pixels supported by both tips. An extension crossing the
// apex or saturated print invalidates this local linear model.
export function apex129(src,points){
 const [a,b]=points,i=Math.abs(a[0]-b[0])>Math.abs(a[1]-b[1])?0:1,j=1-i;
 if(!a.concat(b).every(Number.isSafeInteger)||a[j]!==b[j]||b[i]-a[i]<9)return;
 const profiles=[];
 for(const [k,p] of points.entries()){
   const dir=k?1:-1,values=[];
   for(let z=-1;z<=4;z++){
     let mass=0;
     for(let t=-2;t<=2;t++){
       const u=p[i]+z*dir,v=p[j]+t,x=i?v:u,y=i?u:v;
       if(x<0||x>=src.width||y<0||y>=src.height)return;
       const n=4*(y*src.width+x),d=src.data;
       mass+=(765-d[n]-d[n+1]-d[n+2])*d[n+3]/195075;
     }
     values.push(mass);
   }
   if(values.shift()>.4)return;
   const slope=values.reduce((s,y,x)=>s+(x-2)*y,0)/10;
   if(slope<.25||slope>1)return;
   const intercept=values.reduce((s,y)=>s+y,0)/5-2*slope;
   if(values.some((y,x)=>Math.abs(y-intercept-slope*x)>.16))return;
   const distance=intercept/slope;
   if(distance<1||distance>2)return;
   profiles.push({slope,distance});
 }
 if(Math.abs(profiles[0].slope-profiles[1].slope)>.14||
    Math.abs(profiles[0].distance-profiles[1].distance)>.5)return;
 const anchors=points.map((p,k)=>p.map((x,n)=>n===i?x+(k?-1:1):x));
 return {anchors,profiles};
}
export function refine129(src,dimensions){
 for(const l of dimensions.links){
   if(l.origin!=='opposing128'||l.status!=='review'||l.nominal_mm!=null)continue;
   const result=apex129(src,l.anchors);
   if(!result)continue;
   l.apex129={original:l.anchors,profiles:result.profiles};
   l.anchors=result.anchors;l.span_px-=2;
 }
}
