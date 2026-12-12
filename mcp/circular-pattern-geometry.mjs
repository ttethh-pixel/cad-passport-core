export const maxNativeHoleArrayCount=16;

export function circularPatternCenters({count, diameter, startAngle, sweep=360, center}) {
  const step=sweep/(sweep===360?count:count-1);
  const radius=diameter/2;
  return Array.from({length:count},(_,index)=>{
    const radians=((startAngle%360)+index*step)*Math.PI/180;
    return [center[0]+radius*Math.cos(radians),center[1]+radius*Math.sin(radians)];
  });
}
