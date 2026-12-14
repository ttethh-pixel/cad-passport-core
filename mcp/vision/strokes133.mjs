// Local PDF detail in image coordinates, with no knowledge of units or part family.
// A pair needs a white channel between witnesses as well as two tapering heads.
function candidate(ink,u,v,k){
 const fits=[];
 for(const side of [-1,1]){
  const points=[];
  for(let dx=3*k;dx<=8*k;dx++){
   const x=u+side*dx;
   if(!ink(x,v))return;
   const extent=dir=>{
    let a=0;
    while(a<3*k&&ink(x,v+dir*(a+1)))a++;
    return a;
   };
   const lo=extent(-1),hi=extent(1);
   if(lo>=3*k||hi>=3*k||Math.abs(hi-lo)>k)return;
   points.push({x:dx,w:lo+hi+1,m:v+(hi-lo)/2});
  }
  const mean=f=>points.reduce((s,p)=>s+f(p),0)/points.length;
  const x=mean(p=>p.x),w=mean(p=>p.w),m=mean(p=>p.m);
  const slope=mean(p=>(p.x-x)*(p.w-w))/mean(p=>(p.x-x)**2);
  const residual=Math.sqrt(mean(p=>(p.w-w-(p.x-x)*slope)**2));
  const tip=x-w/slope;
  if(slope<.12||slope>.8||residual>.8||Math.abs(tip)>3*k||
      Math.max(...points.map(p=>Math.abs(p.m-m)))>1)return;
  fits.push({tip:u+side*tip,m,slope});
 }
 if(Math.abs(fits[0].m-fits[1].m)>1)return;
 const axis=(fits[0].m+fits[1].m)/2;
 if(Math.abs(axis-v)>.51)return;
 // A bilateral taper can also occur at a single thick crossing. Require
 // two persistent, similarly thick traces separated by an actual gap.
 const found=[];
 for(const sign of [-1,1]){
  let run=[];
  for(let t=2*k;t<=7*k;t++){
   const y=v+sign*t,lines=[];
   for(let x=u-6*k;x<=u+6*k;x++){
    if(!ink(x,y))continue;
    if(lines.at(-1)?.[1]===x-1)lines.at(-1)[1]=x;
    else lines.push([x,x]);
   }
   const closest=lines.filter(([a,b])=>a<=u+3*k&&b>=u-3*k);
   if(closest.length!==2){run=[];continue}
   const widths=closest.map(([a,b])=>b-a+1);
   const gap=closest[1][0]-closest[0][1]-1;
   const centers=closest.map(([a,b])=>(a+b)/2);
   if(gap<Math.max(2,.2*k)||Math.min(...widths)<.4*k||Math.max(...widths)>3*k||
      Math.max(...widths)>1.4*Math.min(...widths)||
      centers.some((x,i)=>Math.abs(x-fits[i].tip)>k*.5)||
      run.length&&centers.some((x,i)=>Math.abs(x-run[0][i])>1)){
    run=[];continue;
   }
   run.push(centers);
   if(run.length>=3*k){
    found.push(run[0].map((_,i)=>run.reduce((s,a)=>s+a[i],0)/run.length));break;
   }
  }
 }
 return {axis,fits,found};
}
export function strokes133(tile,source_from_image,focus_px){
 const reject=status=>({review_only:true,status});
 const {width,height,data}=tile;
 const matrix=source_from_image;
 if(!focus_px?.every(Number.isFinite)||focus_px.length!==2||!matrix?.[0]||!matrix?.[1]||
   matrix[0][1]!==0||matrix[1][0]!==0||width*height>1e6||data.length!==4*width*height)return reject('CHECK_FOCUS');
 const k=Math.round(1/matrix[0][0]);
 if(!(k>=3&&k<=12)||Math.abs(k-1/matrix[1][1])>.05)return reject('CHECK_SCALE');
 const center=focus_px.map((x,i)=>Math.round((x+.5-matrix[i][2])/matrix[i][i]-.5));
 if(!center.every(Number.isFinite))return reject('CHECK_FOCUS');
 const matches=[];
 for(const i of [0,1]){
  const j=1-i;
  const ink=(x,y)=>{
   const a=i?y:x,b=i?x:y;
   if(a<0||a>=width||b<0||b>=height)return false;
   const p=4*(a+b*width);
   return (765-data[p]-data[p+1]-data[p+2])*data[p+3]>.5*195075;
  };
  // A seed may lie at either side of the thick raster band. Recenter
  // the search using both independently extrapolated tips.
  for(let u=center[i]-2*k;u<=center[i]+2*k;u++)for(let v=center[j]-3*k;v<=center[j]+3*k;v++){
   const q=candidate(ink,u,v,k);
   if(!q)continue;
   const offset=Math.abs((q.fits[0].tip+q.fits[1].tip)/2-u);
   if(offset>k||q.fits[1].tip-q.fits[0].tip<.6*k)continue;
   const old=matches.find(r=>r.i===i&&Math.abs(r.axis-q.axis)<1&&
    r.fits.every((p,j)=>Math.abs(p.tip-q.fits[j].tip)<k));
   if(!old)matches.push({i,...q,offset});
   else if(offset<old.offset)Object.assign(old,q,{offset});
  }
 }
 if(matches.length!==1)return reject(matches.length?'COMPETING_ARROWS':'CHECK_ARROWS');
 const {i,axis,fits,found}=matches[0];
 const point=x=>i?[axis,x]:[x,axis];
 const info={review_only:true,arrow_tips_px:fits.map(f=>point(f.tip)),witness_sides:found.length};
 if(!found.length)return {...info,status:'CHECK_SEPARATION'};
 if(found.length>1&&found[0].some((x,k)=>Math.abs(x-found[1][k])>1))return {...info,status:'COMPETING_STROKES'};
 const anchors=found[0].map(point);
 return {...info,status:'PAIR_REVIEW',anchors_px:anchors,source_px:anchors.map(p=>p.map((x,j)=>
   (x+.5)*matrix[j][j]+matrix[j][2]-.5))};
}
