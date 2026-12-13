// Recover circular fragments separated by centre lines or leaders. Keep these as
// geometric candidates only. This function never infers the presence of a bore.
export function ringCandidates(cv,mask,src,ink,rect,scale,existing,arcs=[]){
 const [x,y,width,height]=rect,maxR=Math.min(width,height)*.48;
 const contours=new cv.MatVector(),hierarchy=new cv.Mat(),bins=new Map();
 try{
  cv.findContours(mask,contours,hierarchy,cv.RETR_LIST,cv.CHAIN_APPROX_SIMPLE);
  for(let i=0;i<Math.min(contours.size(),12000);i++){
   const c=contours.get(i);
   try{
    const n=c.rows;
    if(n<24)continue;
    const pts=c.data32S;
    for(let k=0;k<24;k++){
     const a=Math.floor(n*k/24),b=(a+Math.floor(n/6))%n,d=(a+Math.floor(n/3))%n;
     const ax=pts[2*a],ay=pts[2*a+1],u=pts[2*b]-ax,v=pts[2*b+1]-ay,w=pts[2*d]-ax,t=pts[2*d+1]-ay;
     const det=2*(u*t-w*v);
     if(Math.abs(det)<80)continue;
     const dx=((u*u+v*v)*t-(w*w+t*t)*v)/det,dy=(u*(w*w+t*t)-w*(u*u+v*v))/det;
     const cx=x+Math.round((ax+dx)/scale),cy=y+Math.round((ay+dy)/scale),r=Math.round(Math.hypot(dx,dy)/scale);
     if(r<24||r>maxR||cx-r<x||cy-r<y||cx+r>=x+width||cy+r>=y+height)continue;
     const key=[cx,cy,r].map(p=>Math.round(p/6)).join(',');
     const z=bins.get(key);
     if(z){z.n++;z.x+=cx;z.y+=cy;z.r+=r;}
     else if(bins.size<6000)bins.set(key,{x:cx,y:cy,r,n:1});
    }
   }finally{c.delete();}
  }
 }finally{contours.delete();hierarchy.delete();}
 const found=[];
 for(const v of [...bins.values()].filter(b=>b.n>=3).sort((a,b)=>b.n-a.n).slice(0,80)){
  const cx=Math.round(v.x/v.n),cy=Math.round(v.y/v.n),r=Math.round(v.r/v.n);
  if([...existing,...found].some(s=>Math.hypot(cx-s.center[0],cy-s.center[1])<=8&&Math.abs(s.radius-r)<=8))continue;
  let n=0,blank=0;
  for(let j=0;j<144;j++){
   const u=Math.cos(j*Math.PI/72),w=Math.sin(j*Math.PI/72);
   const hit=d=>ink(src,cx+(r+d)*u,cy+(r+d)*w);
   if(hit(0)||hit(-1)||hit(1)||hit(-2)||hit(2))n++;
   if(!hit(6)&&!hit(-6))blank++;
  }
  if(n>=130&&blank>=95)found.push({center:[cx,cy],radius:r,support:n/144,origin:'contour'});
  else if(n>=48&&n<130&&blank>=95)arcs.push({center:[cx,cy],radius:r,support:n/144,origin:'contour'});
 }
 return found;
}

// Near-identical circle fits may represent separated pieces of one arc.
// Re-sample original pixels, keep uncovered angles explicit, never infer a
// complete circle from the endpoints of two fragments. Image Y points down.
export function traceArcs(src,ink,arcs,circles){
 const traced=[];
 for(const a of [...arcs].sort((a,b)=>b.support-a.support)){
  const [x,y]=a.center,r=a.radius;
  const same=b=>Math.hypot(b.center[0]-x,b.center[1]-y)<=3&&Math.abs(b.radius-r)<=3;
  if(circles.some(same))continue;
  const duplicate=traced.find(same);
  if(duplicate){duplicate.fits++;continue;}
  const n=180,mask=[];
  for(let j=0;j<n;j++){
   const t=j*2*Math.PI/n,u=Math.cos(t),v=Math.sin(t);
   const hit=d=>ink(src,x+(r+d)*u,y+(r+d)*v);
   mask.push((hit(0)||hit(-1)||hit(1)||hit(-2)||hit(2))&&!hit(-5)&&!hit(5));
  }
  // Bridge only isolated sampling misses. Do not span intentional openings.
  const visible=mask.map((hit,j)=>hit||(mask[(j+n-1)%n]&&mask[(j+1)%n]));
  const cut=visible.indexOf(false),spans=[];
  if(cut<0)continue;
  let run=0;
  for(let k=cut+1;k<=cut+n;k++){
   if(visible[k%n]){run++;continue;}
   if(run>=6)spans.push({start_deg:(k-run)%n*2,sweep_deg:run*2});
   run=0;
  }
  const degrees=spans.reduce((s,p)=>s+p.sweep_deg,0);
  // Four short tangencies on a rectangular profile are not an arc.
  if(degrees>=100&&spans.some(s=>s.sweep_deg>=90))
   traced.push({...a,spans,fits:1,support:degrees/360});
 }
 return traced;
}
