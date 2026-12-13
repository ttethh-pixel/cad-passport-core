// Every pad is measured from the initial solid, never from a neighbour's
// top face. The guaranteed overlap is inside that solid, so it changes
// neither the exposed height nor the final volume of the union.
const eps=1e-6;
const demand=(ok,code)=>{if(!ok)throw Error(code);};
const positive=n=>Number.isFinite(n)&&n>eps;
const fields=new Set(['feature_id','type','diameter','center','height','entry']);

export function padSupport117(box,inside){
 const [lo,hi]=box[2],pads=[];
 function add(spec,diameter,[x,y],height){
  const {entry}=spec,top=entry==='max';
  demand(Object.keys(spec).every(k=>fields.has(k))&&positive(height)&&positive(diameter)&&
   Number.isFinite(x)&&Number.isFinite(y)&&(top||entry==='min'),'PAD_SPEC');
  const r=diameter/2;
  // For profiles the compiler tests the distance to every segment and
  // parity of the centre. A rectangle test alone misses re-entrant corners.
  demand([x,y].every((v,i)=>v-r>box[i][0]+eps&&v+r<box[i][1]-eps)&&
   inside(x,y,r+eps),'PAD_OUTSIDE');
  demand(!pads.some(p=>p.entry===entry&&Math.hypot(p.x-x,p.y-y)<=p.r+r+eps),'PAD_COLLISION');
  const sign=top?1:-1,base=top?hi:lo,end=base+sign*height;
  const overlap=Math.min(.1,(hi-lo)/4,height/4),start=base-sign*overlap;
  demand(overlap>eps&&sign*(base-start)>eps&&sign*(end-base)>eps,'PAD_OVERLAP');
  pads.push({entry,x,y,r,end});
  const extent=[Math.min(box[2][0],end),Math.max(box[2][1],end)];
  return {extent,center:[x,y,(start+end)/2],length:height+overlap,
   check:{feature_id:spec.feature_id,entry,support_z_mm:base,end_z_mm:end,
    overlap_mm:overlap,added_volume_mm3:Math.PI*r*r*height}};
 }

 function checkHole(axis,[x,y],r,through,entry,depth){
  demand(axis==='Z','PAD_CUT_AXIS');
  const local=[lo,hi];
  for(const p of pads){
   const delta=Math.hypot(x-p.x,y-p.y);
   if(delta>r+p.r+eps)continue;
   // A cutter straddling the rim may leave a partial or zero-thickness wall.
   demand(delta+r<p.r-eps,'PAD_CUT_RIM');
   local[Number(p.entry==='max')]=p.end;
  }
  if(through)return;
  const floor=entry==='max'?box[2][1]-depth:box[2][0]+depth;
  demand(floor>local[0]+eps&&floor<local[1]-eps,'PAD_BLIND_FLOOR');
 }
 return {add,checkHole};
}
