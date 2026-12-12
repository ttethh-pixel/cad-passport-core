const overlapTolerance=.001;

function overlapArea(a,b,d){
  const cosine=(r,s)=>Math.max(-1,Math.min(1,(d*d+r*r-s*s)/(2*d*r)));
  const triangle=Math.sqrt(Math.max(0,(-d+a+b)*(d+a-b)*(d-a+b)*(d+a+b)));
  return a*a*Math.acos(cosine(a,b))+b*b*Math.acos(cosine(b,a))-triangle/2;
}

/** Union of two to six overlapping circular cutters in a common XY plane. */
export function planCircularPocket({circles,axial_start_mm:start,axial_end_mm:end,target_ref}={}){
  if(!Array.isArray(circles)||circles.length<2||circles.length>6||!Number.isFinite(start)||!Number.isFinite(end)||
     end-start<=overlapTolerance||!target_ref||target_ref.kind!=='operation')
    throw Error('CIRCULAR_POCKET_REQUIRES_CIRCLES_DEPTH_AND_TARGET');
  if(circles.some(circle=>!Array.isArray(circle?.center_xy_mm)||circle.center_xy_mm.length!==2||
      !circle.center_xy_mm.every(Number.isFinite)||!Number.isFinite(circle.radius_mm)||circle.radius_mm<=overlapTolerance))
    throw Error('CIRCULAR_POCKET_INVALID_CIRCLE');
  const adjacency=circles.map(()=>[]);
  let intersection=0;
  let connections=0;
  for(const [i,a] of circles.entries()){
    for(const [j,b] of circles.entries()){
      if(j<=i)continue;
      const d=Math.hypot(a.center_xy_mm[0]-b.center_xy_mm[0],a.center_xy_mm[1]-b.center_xy_mm[1]);
      const sum=a.radius_mm+b.radius_mm;
      if(Math.abs(d-sum)<=overlapTolerance||d<=Math.abs(a.radius_mm-b.radius_mm)+overlapTolerance)
        throw Error('CIRCULAR_POCKET_TANGENT_OR_NESTED_CIRCLE');
      if(d>sum)continue;
      adjacency[i].push(j);
      adjacency[j].push(i);
      connections++;
      intersection+=overlapArea(a.radius_mm,b.radius_mm,d);
    }
  }
  const visited=new Set([0]);
  for(const index of visited)for(const next of adjacency[index])visited.add(next);
  if(visited.size!==circles.length||connections!==circles.length-1)
    throw Error('CIRCULAR_POCKET_REQUIRES_CONNECTED_OVERLAPS_WITHOUT_LOOPS');
  const area=circles.reduce((sum,item)=>sum+Math.PI*item.radius_mm**2,0)-intersection;
  const removed=area*(end-start);
  if(!Number.isFinite(removed)||removed<=0)throw Error('CIRCULAR_POCKET_INVALID_VOLUME');
  const steps=circles.map(({center_xy_mm,radius_mm},i)=>({
    key:'cutter_'+i,id:'create_cylinder',args:{
      axis:'Z',center_mm:[...center_xy_mm,start+(end-start)/2],diameter_mm:2*radius_mm,height_mm:end-start,
    },
  }));
  steps.push({key:'pocket',id:'boolean',args:{
    type:'Subtract',target_ref,tool_refs:steps.map(step=>({$step:step.key})),
  }});
  return {suggested_steps:steps,expected_removed_volume_mm3:removed,expected_area_mm2:area,
    expected_walls:circles.map(({center_xy_mm,radius_mm})=>({
      center_xy_mm,diameter_mm:radius_mm*2,z_span_mm:[start,end],
    }))};
}
