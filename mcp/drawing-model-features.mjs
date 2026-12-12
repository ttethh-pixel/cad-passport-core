const equal=(a,b)=>Math.abs(a-b)<0.001;
const near=(a,b)=>Math.hypot(...a.map((n,i)=>n-b[i]))<0.001;

// Find a narrow bottom entrance below a wider native counterbore. Face bounds
// choose interior sample points; they do not establish that material is present.
export function planCounterboreLandProbes(plan){
  if(!plan.useContourExtents||!plan.min||!plan.max)return [];
  const bottom=plan.min[2];
  const cut=plan.creation.primary_section_point_mm?.[0]??(plan.min[0]+plan.max[0])/2;
  const faces=(plan.faces??[]).filter(face=>face.bounds_valid);
  const cylinders=faces.filter(face=>Math.abs(face.cylinder_axis?.[2]??0)>0.999999&&
    face.cylinder_diameter_mm>0&&face.cylinder_axis_origin_mm);
  const probes=[];
  for(const cavity of cylinders){
    const [step,roof]=cavity.bore_axial_span_mm??[];
    if(!(step>bottom+.001&&roof>step+.001))continue;
    const center=cavity.cylinder_axis_origin_mm.slice(0,2);
    const radius=cavity.cylinder_diameter_mm/2;
    const dx=cut-center[0];
    if(Math.abs(dx)>=radius-.001)continue;
    const outerChord=Math.sqrt(radius*radius-dx*dx);
    const entryDiameters=cylinders.filter(face=>face.cylinder_diameter_mm<cavity.cylinder_diameter_mm-.001&&
      equal(face.min_mm[2],bottom)&&equal(face.max_mm[2],step)&&near(center,face.cylinder_axis_origin_mm.slice(0,2)))
      .map(face=>face.cylinder_diameter_mm);
    if(!entryDiameters.length||!entryDiameters.every(value=>equal(value,entryDiameters[0])))continue;
    const entryRadius=entryDiameters[0]/2;
    const innerChord=Math.sqrt(Math.max(0,entryRadius*entryRadius-dx*dx));
    for(const shoulder of faces){
      if(shoulder.surface_type!=='PlaneSurface'||!(shoulder.plane_normal?.[2]<-0.999999)||
         !equal(shoulder.min_mm[2],step)||!equal(shoulder.max_mm[2],step)||
         !(cut>shoulder.min_mm[0]+.001&&cut<shoulder.max_mm[0]-.001))continue;
      for(const side of [-1,1]){
        const [nearEdge,farEdge]=[shoulder.min_mm[1],shoulder.max_mm[1]].map(y=>(y-center[1])*side).sort((a,b)=>a-b);
        const low=Math.max(innerChord,nearEdge),high=Math.min(outerChord,farEdge);
        if(high-low<.1)continue;
        const y=center[1]+side*(low+high)/2;
        const delta=Math.min(.1,(step-bottom)/8,(roof-step)/8);
        const points=[[cut,y,bottom-delta],[cut,y,bottom+delta],[cut,y,(bottom+step)/2],
          [cut,y,step-delta],[cut,y,step+delta]];
        probes.push({center,radius,entryRadius,cut,step,roof,bottom,side,low,high,points});
      }
    }
  }
  return probes.length<=12?probes:[];
}

export function confirmedCounterboreLands(probes,samples){
  const expected=['outside','inside','inside','inside','outside'];
  if(samples?.length!==probes.flatMap(probe=>probe.points).length)return [];
  return probes.filter((probe,i)=>probe.points.every((point,j)=>{
    const row=samples[i*expected.length+j];
    return row?.enclosure===expected[j]&&Array.isArray(row.point_mm)&&row.point_mm.length===3&&near(point,row.point_mm);
  }));
}

export function inspectBoreFamilies(faces){
  const axes=[];
  for(const face of faces??[]){
    if((face.bore_axial_axis&&face.bore_axial_axis!=='Z')||
       !Array.isArray(face.bore_axial_span_mm)||!face.cylinder_axis_origin_mm)continue;
    const center=face.cylinder_axis_origin_mm.slice(0,2);
    const dia=face.cylinder_diameter_mm;
    const [low,high]=face.bore_axial_span_mm;
    if(!center.every(Number.isFinite)||!Number.isFinite(dia)||!(high>low&&dia>0))continue;
    const stage={diameter_mm:dia,z_mm:[low,high],depth_mm:high-low,
      void_below:face.bore_axis_void_below===true,void_above:face.bore_axis_void_above===true};
    let axis=axes.find(item=>near(center,item.center_mm));
    if(!axis){axis={center_mm:center,stages:[]};axes.push(axis);}
    if(!axis.stages.some(s=>equal(s.diameter_mm,dia)&&near(s.z_mm,stage.z_mm)))axis.stages.push(stage);
  }
  const bores=axes.flatMap(axis=>{
    axis.stages.sort((a,b)=>a.z_mm[0]-b.z_mm[0]);
    const consecutive=[];
    for(const stage of axis.stages){
      const last=consecutive.at(-1);
      if(last&&equal(last.at(-1).z_mm[1],stage.z_mm[0]))last.push(stage);
      else consecutive.push([stage]);
    }
    return consecutive.map(stages=>{
      const bottom=stages[0],top=stages.at(-1);
      const kind=bottom.void_below&&top.void_above?'open_at_sampled_ends':
        bottom.void_below!==top.void_above?'blind_at_sampled_end':'enclosed_or_unresolved';
      return {center_mm:axis.center_mm,kind,stages,depth_mm:top.z_mm[1]-bottom.z_mm[0]};
    });
  });
  const groups=[];
  for(const bore of bores){
    const first=bore.stages[0],last=bore.stages.at(-1);
    const conical=(faces??[]).flatMap(face=>{
      const origin=face.countersink_axis_origin_mm;
      const z=face.countersink_axial_span_mm;
      const d=face.countersink_signed_diameters_mm;
      if(!origin||!z||!d||!near(origin.slice(0,2),bore.center_mm))return [];
      const below=equal(z[1],first.z_mm[0])&&equal(d[1],first.diameter_mm)&&d[0]>d[1];
      const above=equal(z[0],last.z_mm[1])&&equal(d[0],last.diameter_mm)&&d[1]>d[0];
      return below||above?[{end:below?'below':'above',z_mm:z,diameter_mm:Math.max(...d),
        angle_deg:face.countersink_angle_deg}]:[];
    });
    if(conical.length)bore.countersinks=conical;
  }
  for(const bore of bores){
    let group=groups.find(items=>items[0].kind===bore.kind&&items[0].stages.length===bore.stages.length&&
      items[0].stages.every((s,i)=>equal(s.diameter_mm,bore.stages[i].diameter_mm)&&near(s.z_mm,bore.stages[i].z_mm))&&
      JSON.stringify(items[0].countersinks)===JSON.stringify(bore.countersinks));
    if(!group){group=[];groups.push(group);}
    group.push(bore);
  }
  return {bores,patterns:groups.flatMap(group=>describePattern(group.map(bore=>bore.center_mm)))};
}

function describePattern(points){
  if(points.length<2)return [];
  const [a,b]=points;
  const differ=b.map((n,i)=>n-a[i]);
  const length=Math.hypot(...differ);
  if(length<0.001)return [];
  const collinear=points.every(([x,y])=>Math.abs((x-a[0])*differ[1]-(y-a[1])*differ[0])/length<0.001);
  if(collinear){
    const along=points.map(([x,y])=>((x-a[0])*differ[0]+(y-a[1])*differ[1])/length).sort((x,y)=>x-y);
    const pitch=along[1]-along[0];
    return along.slice(1).every((n,i)=>equal(n-along[i],pitch))?
      [{kind:'linear',count:points.length,pitch_mm:pitch,centers_mm:points}]:[];
  }
  const c=points.find(([x,y])=>Math.abs((x-a[0])*differ[1]-(y-a[1])*differ[0])/length>=0.001);
  const [x,y]=differ;
  const [u,v]=c.map((n,i)=>n-a[i]);
  const det=2*(x*v-y*u);
  const center=[a[0]+(v*(x*x+y*y)-y*(u*u+v*v))/det,a[1]+(x*(u*u+v*v)-u*(x*x+y*y))/det];
  const radius=Math.hypot(...a.map((n,i)=>n-center[i]));
  if(!points.every(p=>equal(Math.hypot(...p.map((n,i)=>n-center[i])),radius)))return [];
  const angles=points.map(p=>Math.atan2(p[1]-center[1],p[0]-center[0])).sort((p,q)=>p-q);
  const increment=2*Math.PI/angles.length;
  const gaps=angles.map((angle,i)=>(angles[i+1]??angles[0]+2*Math.PI)-angle);
  if(gaps.every(gap=>Math.abs(gap-increment)<0.001))
    return [{kind:'circular',count:points.length,pitch_circle_mm:2*radius,step_deg:360/points.length,centers_mm:points}];
  // Four or more physical centers are needed to distinguish a partial grid
  // from the arbitrary circle that any three non-collinear centers define.
  if(points.length<4)return [];
  const smallest=Math.min(...gaps);
  const slots=Math.round(2*Math.PI/smallest);
  if(slots<=points.length||slots>36||gaps.filter(gap=>Math.abs(gap-smallest)<0.001).length<2||
     gaps.some(gap=>Math.abs(gap-Math.round(gap/(2*Math.PI/slots))*2*Math.PI/slots)>=0.001))return [];
  return [{kind:'circular_partial',count:points.length,pitch_circle_mm:2*radius,step_deg:360/slots,
    vacancies:slots-points.length,center_mm:center,centers_mm:points}];
}

export function chooseBoreSection(plan,features){
  if(plan.kind!=='plate'||!plan.min||!plan.max)return null;
  const middle=plan.min.map((v,i)=>(v+plan.max[i])/2);
  const needsSection=features.bores.filter(b=>b.kind==='blind_at_sampled_end'||b.countersinks?.length);
  if(!needsSection.length||needsSection.some(b=>Math.abs(b.center_mm[1]-middle[1])<0.001))return null;
  const offAxis=needsSection.filter(b=>Math.abs(b.center_mm[0]-middle[0])>0.001);
  const y=offAxis[0]?.center_mm[1];
  if(y===undefined||offAxis.some(b=>!equal(b.center_mm[1],y))||Math.abs(y-middle[1])>plan.size[1]*0.4)return null;
  return [middle[0],y,middle[2]];
}

export function inspectTopRectangularCuts(faces,min,max){
  if(!min||!max)return [];
  const planes=(faces??[]).filter(face=>face.bounds_valid&&face.surface_type==='PlaneSurface'&&
    Array.isArray(face.min_mm)&&Array.isArray(face.max_mm)&&face.planar_void_side);
  const walls=planes.filter(face=>face.planar_void_axis===0&&equal(face.max_mm[2],max[2]));
  return walls.filter(face=>face.planar_void_side===1).flatMap(left=>{
    if(walls.filter(face=>face.planar_void_side===1&&near(face.min_mm,left.min_mm)&&
      near(face.max_mm,left.max_mm)).length!==1)return [];
    const rights=walls.filter(face=>face.planar_void_side===-1&&face.min_mm[0]>left.min_mm[0]+.001&&
      [1,2].every(i=>equal(face.min_mm[i],left.min_mm[i])&&equal(face.max_mm[i],left.max_mm[i])));
    const matches=rights.flatMap(right=>{
      const low=left.min_mm;
      const high=right.max_mm;
      if([0,1].some(i=>low[i]<=min[i]+.001||high[i]>=max[i]-.001||high[i]-low[i]<=.001)||
         low[2]<min[2]-.001||max[2]-low[2]<=.001)return [];
      const sameSpan=(face,axes)=>axes.every(i=>equal(face.min_mm[i],low[i])&&equal(face.max_mm[i],high[i]));
      const ends=[0,1].map(side=>planes.filter(face=>face.planar_void_axis===1&&face.planar_void_side===1-2*side&&
        equal(face.min_mm[1],(side===0?low:high)[1])&&sameSpan(face,[0,2])));
      if(ends.some(rows=>rows.length!==1))return [];
      const through=equal(low[2],min[2]);
      if(!through&&planes.filter(face=>face.planar_void_axis===2&&face.planar_void_side===1&&
           equal(face.min_mm[2],low[2])&&sameSpan(face,[0,1])).length!==1)return [];
      return [{kind:through?'rectangular_window':'rectangular_pocket',min_mm:[...low],max_mm:[...high]}];
    });
    return matches.length===1?matches:[];
  });
}

export function chooseTopRectangularSection(plan,cuts){
  if(!cuts.length)return null;
  const middle=plan.min.map((value,i)=>(value+plan.max[i])/2);
  const limits=[...new Set(cuts.flatMap(cut=>[cut.min_mm[1],cut.max_mm[1]]))].sort((a,b)=>a-b);
  const score=y=>cuts.filter(cut=>cut.min_mm[1]+.001<y&&y<cut.max_mm[1]-.001)
    .reduce((sum,cut)=>sum+(cut.kind==='rectangular_pocket'?2:1),0);
  const candidates=limits.slice(1).map((max,i)=>(max+limits[i])/2);
  const best=candidates.reduce((best,y)=>score(y)>score(best)?y:best,middle[1]);
  return equal(best,middle[1])?null:[middle[0],best,middle[2]];
}

export function inspectRectangularChannels(faces,min,max){
  if(!min||!max)return [];
  const walls=(faces??[]).filter(face=>face.bounds_valid&&[0,1,2].includes(face.planar_void_axis)&&
    [-1,1].includes(face.planar_void_side));
  const floor=walls.filter(face=>face.planar_void_axis===2&&face.planar_void_side===1);
  const roofs=walls.filter(face=>face.planar_void_axis===2&&face.planar_void_side===-1);
  return floor.flatMap(low=>roofs.flatMap(high=>{
    if(!near(low.min_mm.slice(0,2),high.min_mm.slice(0,2))||!near(low.max_mm.slice(0,2),high.max_mm.slice(0,2))||
      high.min_mm[2]-low.max_mm[2]<0.2)return [];
    const bounds=[low.min_mm,high.max_mm];
    const open=[];
    for(const axis of [0,1]){
      for(const side of [0,1]){
        const position=bounds[side][axis];
        if(equal(position,(side===0?min:max)[axis])){
          open.push(axis*2+side);
          continue;
        }
        const matches=walls.filter(face=>face.planar_void_axis===axis&&face.planar_void_side===(side===0?1:-1)&&
          equal(face.min_mm[axis],position)&&[0,1,2].filter(i=>i!==axis).every(i=>
            equal(face.min_mm[i],bounds[0][i])&&equal(face.max_mm[i],bounds[1][i])));
        if(matches.length!==1)return [];
      }
    }
    if(open.length>2||new Set(open.map(side=>Math.floor(side/2))).size>1)return [];
    return [{kind:'rectangular_channel',min_mm:bounds[0],max_mm:bounds[1],open_sides:open.map(side=>['-X','+X','-Y','+Y'][side])}];
  }));
}

export function chooseChannelSections(plan,channels,boreSection){
  if(channels.length!==1)return {};
  const {min_mm:low,max_mm:high}=channels[0];
  const middle=plan.min.map((value,i)=>(value+plan.max[i])/2);
  const adjusted=axis=>middle.map((value,i)=>axis===i?(low[i]+high[i])/2:value);
  const clear=(axis,value)=>value>low[axis]+0.001&&value<high[axis]-0.001;
  return {
    ...(!clear(0,middle[0])&&{primary:adjusted(0)}),
    ...(!boreSection&&!clear(1,middle[1])&&{additional:adjusted(1)}),
  };
}

export function inspectSteppedChannels(faces,min,max){
  if(!min||!max)return [];
  const planes=(faces??[]).filter(face=>face.bounds_valid&&face.planar_void_side);
  const floors=planes.filter(face=>face.planar_void_axis===2&&face.planar_void_side===1);
  const roofs=planes.filter(face=>face.planar_void_axis===2&&face.planar_void_side===-1);
  return floors.flatMap(floor=>[0,1].flatMap(axis=>{
    const across=1-axis;
    if(!equal(floor.min_mm[axis],min[axis])||!equal(floor.max_mm[axis],max[axis]))return [];
    const levels=roofs.filter(roof=>equal(roof.min_mm[across],floor.min_mm[across])&&
      equal(roof.max_mm[across],floor.max_mm[across])&&roof.min_mm[2]>floor.min_mm[2]+0.2&&
      roof.min_mm[axis]>=floor.min_mm[axis]-0.001&&roof.max_mm[axis]<=floor.max_mm[axis]+0.001)
      .sort((a,b)=>a.min_mm[axis]-b.min_mm[axis]);
    if(levels.length!==2)return [];
    const [first,last]=levels;
    const station=first.max_mm[axis],a=first.min_mm[2],b=last.min_mm[2];
    if(!equal(first.min_mm[axis],floor.min_mm[axis])||!equal(last.max_mm[axis],floor.max_mm[axis])||
      !equal(station,last.min_mm[axis])||equal(a,b))return [];
    const risers=planes.filter(face=>face.planar_void_axis===axis&&face.planar_void_side===Math.sign(b-a)&&
      equal(face.min_mm[axis],station)&&equal(face.min_mm[across],floor.min_mm[across])&&
      equal(face.max_mm[across],floor.max_mm[across])&&equal(face.min_mm[2],Math.min(a,b))&&equal(face.max_mm[2],Math.max(a,b)));
    if(risers.length!==1)return [];
    return [{axis,across_mm:[floor.min_mm[across],floor.max_mm[across]],
      floor_mm:floor.min_mm[2],ends_mm:[floor.min_mm[axis],floor.max_mm[axis]],station_mm:station,roofs_mm:[a,b]}];
  }));
}

export function inspectCrossedChannels(faces,min,max){
  if(!min||!max)return [];
  const arms=[0,1].map(axis=>{
    const across=1-axis;
    const walls=(faces??[]).filter(face=>face.bounds_valid&&face.planar_void_axis===across);
    const pairs=walls.filter(wall=>wall.planar_void_side===1).flatMap(left=>
      walls.filter(right=>right.planar_void_side===-1&&right.min_mm[across]>left.min_mm[across]+0.2&&
        [axis,2].every(i=>equal(left.min_mm[i],right.min_mm[i])&&equal(left.max_mm[i],right.max_mm[i])))
        .map(right=>({span:[left.min_mm[axis],left.max_mm[axis]],width:[left.min_mm[across],right.min_mm[across]],
          levels:[left.min_mm[2],left.max_mm[2]]})));
    return pairs.filter(pair=>equal(pair.span[0],min[axis])).flatMap(first=>
      pairs.filter(last=>equal(last.span[1],max[axis])&&first.span[1]<last.span[0]-0.2&&
        near(first.width,last.width)&&near(first.levels,last.levels))
        .map(last=>({width:first.width,levels:first.levels,opening:[first.span[1],last.span[0]],spans:[first.span,last.span]})));
  });
  return arms[0].flatMap(x=>arms[1].filter(y=>near(x.opening,y.width)&&near(y.opening,x.width)&&near(x.levels,y.levels))
    .map(y=>({x_spans_mm:x.spans,y_spans_mm:y.spans,x_interval_mm:y.width,y_interval_mm:x.width,z_mm:x.levels})));
}

export const junctionTraceClearanceMm=16;

export function chooseCrossedChannelSections(plan,profile,boreSection,{reserveJunction=false}={}){
  const middle=plan.min.map((value,i)=>(value+plan.max[i])/2);
  const cut=(axis,spans)=>{
    if(spans.some(([a,b])=>a+0.001<middle[axis]&&middle[axis]<b-0.001))return null;
    const [a,b]=spans.reduce((best,next)=>next[1]-next[0]>best[1]-best[0]?next:best);
    return middle.map((value,i)=>i===axis?(a+b)/2:value);
  };
  let additional=boreSection?null:cut(1,profile.y_spans_mm);
  if(reserveJunction&&!boreSection){
    const [low,high]=profile.y_interval_mm;
    const junction=(low+high)/2;
    const clearance=junctionTraceClearanceMm/(plan.creation?.view_scale??1);
    if(Math.abs((additional??middle)[1]-junction)<clearance){
      const suitable=profile.y_spans_mm.map(([a,b])=>(a+b)/2)
        .find(y=>Math.abs(y-junction)>=clearance);
      if(suitable!==undefined)additional=[middle[0],suitable,middle[2]];
    }
  }
  return {primary:cut(0,profile.x_spans_mm),additional};
}
