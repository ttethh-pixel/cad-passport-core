import {center,contains} from './regions.mjs';
import {projectedStock144} from './hole-datum144.mjs';

const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
const close=(a,b)=>Math.abs(a-b)<=Math.max(3,.04*b);

export function ringArrayProof144(draft,geometry,marks,views,graph){
 const [stock,array]=draft.ops;
 if(stock?.[0]!=='ring'||array?.[0]!=='pattern'||draft.ops.length!==2||(array[6]??'Z')!=='Z'||
    array[2]!==0||array[3]!==0)return null;
 const get=(ref,kind='value')=>typeof ref==='number'?ref:marks.find(t=>t.ref===ref&&t.field===kind)?.value;
 const outer=get(stock[1]),inner=get(stock[2]),height=get(stock[3]);
 const diameter=get(array[1]),count=get(array[4],'count'),pitch=get(array[5],'pcd');
 if(![outer,inner,height,diameter,pitch].every(n=>Number.isFinite(n)&&n>0)||
    !Number.isInteger(count)||count<2||count>64||outer<=pitch+diameter||pitch<=inner+diameter)return null;
 const out=marks.filter(t=>t.kind==='diameter'&&t.field==='value'&&t.value===outer&&!t.through);
 const bore=marks.filter(t=>t.kind==='diameter'&&t.field==='value'&&t.value===inner&&t.through);
 const patterns=marks.filter(t=>t.kind==='diameter'&&t.field==='value'&&t.value===diameter&&t.through&&
  marks.some(v=>v.candidate_id===t.candidate_id&&v.field==='count'&&v.value===count)&&
  marks.some(v=>v.candidate_id===t.candidate_id&&v.field==='pcd'&&v.value===pitch));
 if(out.length!==1||bore.length!==1||patterns.length!==1)return null;
 const [many]=patterns;
 const top=views.filter(v=>v.kind==='view'&&v.reviewed&&[out[0],bore[0],many].every(m=>contains(v.box,center(m.box))));
 if(top.length!==1)return null;
 const [view]=top;
 const circles=geometry.circles.filter(c=>c.support>=.7&&contains(view.box,c.center));
 const result=[];
 for(const rim of circles){
  const k=2*rim.radius/outer;
  const inside=circles.filter(c=>c!==rim&&distance(c.center,rim.center)+c.radius<rim.radius+3);
  const holes=inside.filter(c=>close(c.radius,diameter*k/2)&&
   close(distance(c.center,rim.center),pitch*k/2));
  const middle=inside.filter(c=>close(c.radius,inner*k/2)&&distance(c.center,rim.center)<=3);
  if(middle.length!==1||holes.length!==count||inside.length!==count+1)continue;
  // The compact pattern starts on +X. A rotated array requires a separate phase.
  const assigned=new Set();
  for(let i=0;i<count;i++){
   const theta=2*Math.PI*i/count;
   const expected=[rim.center[0]+pitch*k/2*Math.cos(theta),rim.center[1]-pitch*k/2*Math.sin(theta)];
   const matched=holes.filter(c=>distance(c.center,expected)<=Math.max(3,.04*pitch*k/2));
   if(matched.length===1)assigned.add(matched[0]);
  }
  if(assigned.size!==count)continue;
  const [cx,cy]=rim.center;
  const radial={scale:k,supports:{overall:[[cx-rim.radius,cy],[cx+rim.radius,cy]]}};
  const stockProjection=graph&&projectedStock144(geometry,views,graph,view,radial,outer,height);
  result.push({review_only:true,view_id:view.id,outer_ref:out[0].ref,bore_ref:bore[0].ref,
   holes_ref:many.ref,count_ref:many.ref+'.count',pcd_ref:many.ref+'.pcd',
   scale_px_per_mm:k,height_mm:height,axis_px:rim.center,pitch_radius_px:pitch*k/2,callout_box:many.box,centres_px:[...assigned].map(c=>c.center),
   ...(stockProjection&&{stock_projection:stockProjection})});
 }
 return result.length===1?result[0]:null;
}

export function committedRingArray144(record,geometry,marks,graph){
 const passport=record.body.passport;
 if(!passport.engineering||passport.steps.length!==2)return null;
 let ops;
 try{ops=passport.steps.map(step=>JSON.parse(step.operation));}
 catch{return null;}
 return ringArrayProof144({ops},geometry,marks,passport.views,graph);
}
