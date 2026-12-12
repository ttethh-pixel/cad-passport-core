/** Bounded variant of the already supported cylindrical relief in the centered hex support. */
export function oneSidedHexRelief(dimensions, openEnd, closedY) {
  const halfWidth=dimensions.base_width/2;
  const pilot=dimensions.pilot_diameter/2;
  if(!['min','max'].includes(openEnd)||!Number.isFinite(closedY)||Math.abs(closedY)>=halfWidth-.02)
    throw new RangeError('Закрытый конец паза должен лежать внутри основания, открытый — на указанном торце.');
  const [start,end]=openEnd==='min'?[-halfWidth,closedY]:[closedY,halfWidth];
  if(start>=pilot-.02||end<=-pilot+.02)
    throw new RangeError('Односторонний паз должен сообщаться с осевым проходом.');
  const centerZ=dimensions.relief_rise-dimensions.relief_radius;
  const radius=dimensions.relief_radius;
  const halfLip=Math.sqrt(radius**2-centerZ**2);
  return {openEnd,closedY,start,end,radius,centerZ,halfWidth,halfLip,pilot};
}

export function planOneSidedHexRelief(plan, relief) {
  const {openEnd,start,end,halfWidth,radius,centerZ,pilot,halfLip}=relief;
  const [lo,hi]=openEnd==='min'?[start-1,end]:[start,end+1];
  const capArea=radius**2*Math.acos(-centerZ/radius)+centerZ*halfLip;
  const [uncutLo,uncutHi]=openEnd==='min'?[end,halfWidth]:[-halfWidth,start];
  // The restored part of the groove may overlap the pilot. Integrate in polar coordinates
  // across the pilot's circular cross section, clipping each slice to the uncut Y interval.
  const slice=angle=>{
    const x=pilot*Math.sin(angle), edge=pilot*Math.cos(angle);
    return Math.max(0,Math.min(uncutHi,edge)-Math.max(uncutLo,-edge))*
      (Math.sqrt(radius**2-x**2)+centerZ)*edge;
  };
  const n=1024,h=Math.PI/(2*n);
  let sum=slice(0)+slice(Math.PI/2);
  for(let i=1;i<n;i++)sum+=(i%2?4:2)*slice(i*h);
  const overlap=2*sum*h/3;
  return {...plan,relief,
    expected_volume_mm3:plan.expected_volume_mm3+(uncutHi-uncutLo)*capArea-overlap,
    steps:plan.steps.map(step=>step.key==='slot'?{...step,args:{...step.args,
      height_mm:hi-lo,center_mm:[0,(lo+hi)/2,centerZ],
    }}:step)};
}

export function oneSidedHexReliefMaterial(relief) {
  const {openEnd,closedY,halfWidth,radius,centerZ,halfLip,pilot}=relief;
  const sign=openEnd==='min'?-1:1;
  const x=(halfLip+pilot)/2;
  const z=(Math.sqrt(radius**2-x**2)+centerZ)/2;
  const inside=Math.min(.25,(halfWidth-Math.abs(closedY))/4);
  return [
    {point_mm:[x,sign*(halfWidth-inside),z],enclosure:'outside'},
    {point_mm:[x,closedY+sign*inside,z],enclosure:'outside'},
    {point_mm:[x,closedY-sign*inside,z],enclosure:'inside'},
    {point_mm:[x,-sign*(halfWidth-inside),z],enclosure:'inside'},
  ];
}
