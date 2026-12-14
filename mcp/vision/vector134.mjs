// Called only on registered PDFium windows. All distances below are in tile pixels.
const hold=status=>({review_only:true,status});
function readLines(page,{width,height},[x,y,w,h],k){
 const n=page.getObjectCount(),m=page.module;
 if(n<1||n>1024)return null;
 const p=m._malloc(32);
 if(!p)throw Error('allocation');
 const data=()=>new DataView(m.HEAPU8.buffer,p,32);
 const lines=[];
 let budget=32768;
 try{
  // Recover the affine map with subpixel precision, including CropBox and Rotate.
  const device=(a,b)=>{
   if(!m._FPDF_PageToDevice(page.pageIdx,0,0,width*k*64,height*k*64,0,a,b,p,p+4))throw Error('projection');
   return [0,4].map(i=>data().getInt32(i,true)/64);
  };
  const origin=device(0,0),dx=device(1024,0),dy=device(0,1024);
  const basis=[0,1].map(i=>[(dx[i]-origin[i])/1024,(dy[i]-origin[i])/1024,origin[i]-[x,y][i]*k-.5]);
  for(let index=0;index<n;index++){
   const obj=page.getObject(index);
   if(obj.type!=='path')continue;
   const id=obj.objectIdx;
   if(!id||!m._FPDFPath_GetDrawMode(id,p,p+4))throw Error('mode');
   if(data().getInt32(0,true)||!data().getInt32(4,true)||m._FPDFPageObj_GetDashCount(id)!==0)continue;
   const clip=m._FPDFPageObj_GetClipPath(id);
   if(clip&&m._FPDFClipPath_CountPaths(clip)>0)continue;
   if(!m._FPDFPageObj_GetStrokeColor(id,p,p+4,p+8,p+12))continue;
   const [red,green,blue,alpha]=[0,4,8,12].map(i=>data().getUint32(i,true));
   if((765-red-green-blue)*alpha<=.5*195075)continue;
   const count=m._FPDFPath_CountSegments(id);
   if(count<0||(budget-=count)<0)return null;
   if(!m._FPDFPageObj_GetMatrix(id,p)||!m._FPDFPageObj_GetStrokeWidth(id,p+24))throw Error('matrix');
   const [a,b,c,d,e,f,pen]=Array.from({length:7},(_,i)=>data().getFloat32(i*4,true));
   const rows=basis.map(([u,v,t])=>[u*a+v*b,u*c+v*d,u*e+v*f+t]);
   if(!rows.flat().every(Number.isFinite)||!(pen>0&&Number.isFinite(pen)))continue;
   let prev;
   for(let j=0;j<count;j++){
    const seg=m._FPDFPath_GetPathSegment(id,j);
    if(!seg||!m._FPDFPathSegment_GetPoint(seg,p,p+4))throw Error('point');
    const pt=rows.map(([u,v,t])=>u*data().getFloat32(0,true)+v*data().getFloat32(4,true)+t);
    if(!pt.every(Number.isFinite))throw Error('coordinates');
    if(prev&&m._FPDFPathSegment_GetType(seg)===0){
     for(const i of [0,1]){
      const at=(prev[i]+pt[i])/2;
      if(Math.abs(prev[i]-pt[i])>.05*k||at<0||at>=[w,h][i]*k)continue;
      const lo=Math.max(0,Math.min(prev[1-i],pt[1-i]));
      const hi=Math.min([h,w][i]*k-1,Math.max(prev[1-i],pt[1-i]));
      const thickness=pen*Math.hypot(rows[i][0],rows[i][1]);
      if(hi-lo<Math.max(2*k,2*thickness))continue;
      if(lines.length>=128)return null;
      lines.push({index,i,lo,hi,at,thickness});
     }
    }
    prev=m._FPDFPathSegment_GetClose(seg)?null:pt;
   }
  }
  return lines;
 }finally{m._free(p)}
}

// A longer path can overprint a witness exactly. Check every support
// already validated at this shaft. No rounding or tolerance for duplicates.
function nested(a,b){
 return a.at===b.at&&a.thickness===b.thickness&&
  ((a.lo<=b.lo&&a.hi>=b.hi)||(b.lo<=a.lo&&b.hi>=a.hi));
}

export function vector134(page,source,box,k,raster){
 const tips=raster?.arrow_tips_px;
 if(!tips||!['PAIR_REVIEW','CHECK_SEPARATION'].includes(raster.status))return hold('CHECK_ARROWS');
 const [l,r]=tips,i=l[0]===r[0]?1:0;
 const gap=r[i]-l[i],axis=l[1-i];
 if(!(gap>0&&axis===r[1-i]))return hold('CHECK_ARROWS');
 try{
  const lines=readLines(page,source,box,k);
  if(!lines)return hold('VECTOR_LIMIT');
  const witnesses=t=>lines.filter(s=>s.i===i&&Math.abs(s.at-t[i])<=k&&s.lo<=axis&&s.hi>=axis);
  const left=witnesses(l),right=witnesses(r);
  const shafts=lines.filter(s=>s.i!==i&&Math.abs(s.at-axis)<=k);
  let budget=8192,hit;
  const seen=[];
  for(const a of left)for(const b of right){
   if(--budget<0)return hold('VECTOR_LIMIT');
   const t=Math.max(a.thickness,b.thickness);
   if(a.index===b.index||a.at>=b.at||Math.abs(b.at-a.at-gap)>2||Math.abs(a.thickness-b.thickness)>.05*t)continue;
   const lo=Math.max(a.lo,b.lo),hi=Math.min(a.hi,b.hi);
   if(hi-lo<3*t)continue;
   for(const u of shafts)for(const v of shafts){
    if(--budget<0)return hold('VECTOR_LIMIT');
    const dl=a.at-u.hi,dr=v.lo-b.at;
    if(dl<=0||dr<=0||Math.max(dl,dr)>8*t||Math.abs(dl-dr)>t||Math.abs(u.at-v.at)>.05*k)continue;
    if(Math.min(u.at,v.at)<lo||Math.max(u.at,v.at)>hi||Math.abs(u.thickness-v.thickness)>.05*Math.max(u.thickness,v.thickness))continue;
    for(const prior of seen){
     if(--budget<0)return hold('VECTOR_LIMIT');
     if(u!==prior.u||v!==prior.v||!nested(a,prior.a)||!nested(b,prior.b))return hold('COMPETING_PATHS');
    }
    seen.push({a,b,u,v});
    hit=[a,b].map(s=>i?[u.at,s.at]:[s.at,u.at]);
   }
  }
  if(!hit)return hold('CHECK_PATHS');
  if(raster.anchors_px?.some((p,j)=>p.some((v,d)=>Math.abs(v-hit[j][d])>2)))return hold('CONFLICT_PATHS');
  return {...hold('PAIR_REVIEW'),anchors_px:hit,source_px:hit.map(p=>p.map((v,j)=>box[j]+(v+.5)/k-.5))};
 }catch{return hold('VECTOR_UNAVAILABLE')}
}
