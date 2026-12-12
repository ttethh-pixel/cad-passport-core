export const turn=angle=>(angle%(2*Math.PI)+2*Math.PI)%(2*Math.PI);
export function arcSweep(arc){
  const angle=p=>Math.atan2(p[1]-arc.center[1],p[0]-arc.center[0]);
  const start=angle(arc.start),end=angle(arc.end);
  const forward=turn(angle(arc.middle)-start)<=turn(end-start);
  return {start,forward,span:forward?turn(end-start):turn(start-end)};
}
