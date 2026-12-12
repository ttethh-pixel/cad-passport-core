import {checkDrawingLayout} from './drawing-layout.mjs';
import {junctionTraceClearanceMm} from './drawing-model-features.mjs';
import {arcSweep,turn} from './circular-arc.mjs';

const close=(a,b)=>Math.abs(a-b)<0.001;
const length=([x,y])=>Math.hypot(x,y);
const minus=(a,b)=>a.map((n,i)=>n-b[i]);
const usable=contour=>!contour.service||contour.from_model_operation;
const box=([x,y],w,h,caption=0)=>[x-w/2-7,y-h/2-7,x+w/2+7,y+h/2+7+caption];

// Layout for the bridge's Z top view and its central orthogonal sections. A transverse
// section follows the top view's Y and a longitudinal section follows its X.
export function prepareDrawingBatch(measurement,{sheetFormat='A3',viewScale=1,allowScaleReduction=false}={}){
  if(!['A3','A4'].includes(sheetFormat)||![0.5,1,2].includes(viewScale))return null;
  const size=measurement?.size_mm;
  if(!measurement?.valid||measurement.body_count!==1||!Array.isArray(size)||size.length!==3||
     size.some(n=>!Number.isFinite(n)||n<=0))return null;
  const [w,d,h]=size;
  const factor=w/120;
  const support=close(d,60*factor)&&close(h,70*factor)&&
    Math.abs(measurement.volume_mm3/(factor**3)-181843.2477686947)<0.1;
  const plate=h<=Math.min(w,d)/2;
  const a4=sheetFormat==='A4';
  const right=a4?205:415;
  const placements=a4?[[150,128,62,228],[148,133,65,232],[148,120,67,220]]:
    [[298,125,103,225],[298,118,103,225],[300,105,95,229],[295,114,105,220]];
  for(const [x,y,left,upper] of placements){
    const bounds=checkDrawingLayout({sheet:[20,5,right,292],clearance_mm:5,
      reserved:[{id:'title',bounds_mm:[right-185,5,right,60]}],views:[
        {id:'base-view',bounds_mm:box([x,y],w*viewScale,d*viewScale)},
        {id:'section-primary',bounds_mm:box([left,y],h*viewScale,d*viewScale,19)},
        {id:'second-cut',bounds_mm:box([x,upper],w*viewScale,h*viewScale,9)}]});
    if(bounds.has_conflicts)continue;
    return {size,min:measurement.min_mm,max:measurement.max_mm,kind:support?'ribbed_support':plate?'plate':'generic',factor:support?factor:1,creation:{section_kind:'simple',
      end_view:'top',show_section_captions:true,section_caption_gap_mm:14,end_position_mm:[x,y],section_position_mm:[left,y],
      ...(a4&&{sheet_format:'A4'}),
      ...(viewScale!==1&&{view_scale:viewScale}),
      additional_section:{name:'second-cut',label:'Б',angle_deg:0,position_mm:[x,upper],caption_gap_mm:4},
      frame_fields:{format:sheetFormat,scale:viewScale===0.5?'1:2':viewScale===2?'2:1':'1:1',sheet_number:1,sheet_count:1,suppress_auto_mass:true}}};
  }
  return allowScaleReduction&&viewScale===1?
    prepareDrawingBatch(measurement,{sheetFormat,viewScale:0.5}):null;
}

export function prepareAxialBushingDrawing(plan,measurement,requested){
  const {outer_diameter_mm:outer,inner_diameter_mm:inner,height_mm:height}=requested;
  if(![outer,inner,height].every(n=>Number.isFinite(n)&&n>0)||inner>=outer||
     !plan.size.every((value,i)=>close(value,i===2?height:outer)))return null;
  const volumeUnavailable=measurement.volume_applicable===false&&measurement.volume_mm3===null;
  if(!volumeUnavailable&&(!Number.isFinite(measurement.volume_mm3)||
     !close(measurement.volume_mm3,Math.PI*(outer*outer-inner*inner)*height/4)))return null;
  const faces=plan.faces??[];
  const center=plan.min.slice(0,2).map((n,i)=>(n+plan.max[i])/2);
  const wall=diameter=>faces.filter(face=>face.surface_type==='CylinderSurface'&&
    close(face.cylinder_diameter_mm,diameter)&&close(Math.abs(face.cylinder_axis?.[2]),1)&&
    face.cylinder_axis_origin_mm?.slice(0,2).every((value,i)=>close(value,center[i]))&&
    close(face.min_mm?.[2],plan.min[2])&&close(face.max_mm?.[2],plan.max[2]));
  const outside=wall(outer),inside=wall(inner);
  const coversDiameter=(face,diameter)=>center.every((value,i)=>
    close(face.min_mm?.[i],value-diameter/2)&&close(face.max_mm?.[i],value+diameter/2));
  if(faces.length!==4||outside.length!==1||inside.length!==1||
     inside[0].bore_axis_void_below!==true||inside[0].bore_axis_void_above!==true||
     ![plan.min[2],plan.max[2]].every(z=>faces.filter(face=>face.surface_type==='PlaneSurface'&&
       close(face.min_mm?.[2],z)&&close(face.max_mm?.[2],z)&&
       (!volumeUnavailable||coversDiameter(face,outer))).length===1))return null;
  // Older CAD does not provide the volume check. Require full-span BRep bounds at both walls and ends.
  if(volumeUnavailable&&(!coversDiameter(outside[0],outer)||!coversDiameter(inside[0],inner)))return null;
  const {additional_section,...creation}=plan.creation;
  return {...plan,creation,kind:'axial_bushing',axialBushing:requested};
}

export function prepareChannelJunction(plan){
  const profile=plan.crossedChannels;
  const {creation,size,min,max}=plan;
  const scale=creation.view_scale??1;
  const center=interval=>(interval[0]+interval[1])/2;
  const y=center(profile.y_interval_mm);
  const previousY=creation.additional_section.through_model_point_mm?.[1]??center([min[1],max[1]]);
  if(Math.abs(y-previousY)*scale<junctionTraceClearanceMm)return null;
  const [w,d,h]=size.map(value=>value*scale);
  const [x,lower]=creation.end_position_mm,[left]=creation.section_position_mm;
  // T-FLEX keeps horizontal sections aligned to the source projection in X.
  const secondY=lower+(d+h)/2+20;
  const additionalPosition=[x,secondY];
  const position=[x,secondY+h+29];
  const right=creation.sheet_format==='A4'?205:415;
  const layout=checkDrawingLayout({sheet:[20,5,right,292],clearance_mm:5,
    reserved:[{id:'title',bounds_mm:[right-185,5,right,60]}],views:[
      {id:'base-view',bounds_mm:box([x,lower],w,d)},
      {id:'section-primary',bounds_mm:box([left,lower],h,d,19)},
      {id:'second-cut',bounds_mm:box(additionalPosition,w,h,9)},
      {id:'channel-junction',bounds_mm:box(position,w,h,9)},
    ]});
  return layout.has_conflicts?null:{additionalPosition,junction:{
    through_model_point_mm:[center(profile.x_interval_mm),y,center(profile.z_mm)],position_mm:position,
    min_mm:[profile.x_interval_mm[0],profile.y_interval_mm[0],profile.z_mm[0]],
    max_mm:[profile.x_interval_mm[1],profile.y_interval_mm[1],profile.z_mm[1]],
  }};
}

function describeView(view){
  const contours=view.contours.filter(usable);
  const lines=contours.flatMap(contour=>{
    const line=contour.line_in_projection_page_mm;
    if(!line)return [];
    const {start,end}=line;
    const delta=minus(end,start);
    const mid=start.map((n,i)=>(n+end[i])/2);
    return [{start,end,mid,outlineId:contour.outline_id,points:contour.attachment_points??[],span:length(delta),axis:close(delta[1],0)?0:close(delta[0],0)?1:-1}];
  });
  return {name:view.name,lines,circles:contours.flatMap(c=>c.circle_in_projection_page_mm??[]),
    arcs:contours.flatMap(c=>c.arc_in_projection_page_mm??[])};
}
const at=(a,b)=>a.every((n,i)=>close(n,b[i]));
const distinct=(items,match)=>{
  const found=items.filter(match);
  return found.length===1?found[0]:null;
};
const direction=['horizontal','vertical'];
const selector=line=>({mid_x_mm:line.mid[0],mid_y_mm:line.mid[1],length_mm:line.span,
  ...(line.axis>=0?{direction:direction[line.axis]}:{})});
function uniqueLine(view,mid,span,axis){
  return distinct(view.lines,line=>at(line.mid,mid)&&close(line.span,span)&&(axis===undefined||line.axis===axis));
}
const add=(view,id,key,parameters)=>({id,args:{view:view.name,[key]:parameters}});
function drawingPitchGroups(view,plan){
  if(!plan.usePitchCircles||!plan.min||!plan.max)return [];
  const origin=plan.min.slice(0,2).map((value,i)=>(value+plan.max[i])/2);
  const bases=[[1,1],[-1,1],[1,-1],[-1,-1]];
  const annotated=new Set();
  return (plan.modelFeatures?.patterns??[]).filter(pattern=>['circular','circular_partial'].includes(pattern.kind)).flatMap(pattern=>{
    const bore=plan.modelFeatures.bores.find(item=>at(item.center_mm,pattern.centers_mm[0]));
    const nominal=bore?.stages.at(-1)?.diameter_mm;
    if(!(nominal>0)||bore.countersinks?.length)return [];
    const matches=new Map();
    for(const basis of bases){
      const mapped=pattern.centers_mm.map(center=>center.map((value,i)=>(value-origin[i])*basis[i]));
      const circles=mapped.map(center=>distinct(view.contours,contour=>{
        const circle=contour.circle_in_projection_page_mm;
        return usable(contour)&&circle&&at(circle.center_mm,center)&&close(circle.diameter_mm,nominal)&&
          contour.attachment_points?.some(point=>at(point.position,center));
      }));
      if(circles.some(circle=>!circle?.outline_id))continue;
      matches.set(circles.map(circle=>circle.outline_id).sort().join(','),{circles,basis});
    }
    if(matches.size!==1)return [];
    const [key,{circles,basis}]=matches.entries().next().value;
    if(annotated.has(key))return [];
    annotated.add(key);
    const center=axis=>circles.reduce((sum,circle)=>sum+circle.circle_in_projection_page_mm.center_mm[axis],0)/circles.length;
    const [cx,cy]=pattern.center_mm?.map((value,i)=>(value-origin[i])*basis[i])??[center(0),center(1)];
    const angle=circle=>{
      const [x,y]=circle.circle_in_projection_page_mm.center_mm;
      return Math.atan2(y-cy,x-cx);
    };
    circles.sort((a,b)=>angle(a)-angle(b));
    const outlines=Array.from({length:3},(_,i)=>circles[Math.floor(i*circles.length/3)].outline_id);
    const gap=(first,second)=>(angle(second)-angle(first)+2*Math.PI)%(2*Math.PI);
    const sectors=circles.map((first,i)=>[first,circles[(i+1)%circles.length]])
      .filter(([first,second])=>close(gap(first,second)*180/Math.PI,pattern.step_deg));
    const [first,second]=sectors.sort(([a,b],[c,d])=>{
      const score=(u,v)=>Math.sin(angle(u)+gap(u,v)/2);
      return score(a,b)-score(c,d);
    })[0]??[];
    const third=circles.find(circle=>circle!==first&&circle!==second);
    const leader=circles.at(-1).circle_in_projection_page_mm;
    const right=leader.center_mm[0]>=cx;
    return [{
      circles:circles.map(contour=>contour.circle_in_projection_page_mm),
      diameter:add(view,'add_pitch_circle_dimension','pitch_circle',{outlines,center_x_mm:cx,center_y_mm:cy,
        diameter_mm:pattern.pitch_circle_mm,angle_deg:35,offset_mm:22,...(plan.showPitchCenterlines&&{show_centerline:true})}),
      step:plan.usePitchSteps&&first&&add(view,'add_pitch_step_dimension','pitch_step',{
        outlines:[first,second,third].map(circle=>circle.outline_id),
        center_x_mm:cx,center_y_mm:cy,diameter_mm:pattern.pitch_circle_mm,expected_deg:pattern.step_deg,offset_mm:8}),
      quantity:add(view,'add_end_leader','end_leader',{center_x_mm:leader.center_mm[0],center_y_mm:leader.center_mm[1],
        diameter_mm:nominal,text:`${circles.length} × Ø${Number(nominal.toFixed(3))}`,
        angle_deg:right?25:160,offset_x_mm:right?20:-20,offset_y_mm:9,arrow_style:'filled'}),
    }];
  });
}
function sectionChamfers(view){
  if(view.lines.length<3||view.lines.length>200)return [];
  const bounds=[0,1].map(axis=>{
    const coordinates=view.lines.flatMap(line=>[line.start[axis],line.end[axis]]);
    return [Math.min(...coordinates),Math.max(...coordinates)];
  });
  return view.lines.flatMap(bevel=>{
    const [run,rise]=minus(bevel.end,bevel.start).map(Math.abs);
    const angle=Math.atan2(rise,run)*180/Math.PI;
    if(bevel.axis!==-1||angle<24.999||angle>65.001||
       !uniqueLine(view,bevel.mid,bevel.span,-1))return [];
    for(const [h,v] of [[bevel.start,bevel.end],[bevel.end,bevel.start]]){
      if(!bounds[1].some(y=>close(y,h[1]))||!bounds[0].some(x=>close(x,v[0])))continue;
      const support=(point,axis)=>distinct(view.lines,line=>line.axis===axis&&line.span>2*(axis===0?run:rise)&&
        uniqueLine(view,line.mid,line.span,axis)&&(at(line.start,point)||at(line.end,point)));
      const horizontal=support(h,0),vertical=support(v,1);
      if(!horizontal||!vertical)continue;
      const other=(line,point)=>at(line.start,point)?line.end:line.start;
      if((other(horizontal,h)[0]-h[0])*(v[0]-h[0])>=0||
         (other(vertical,v)[1]-v[1])*(h[1]-v[1])>=0)continue;
      return [{bevel,h,v,horizontal,vertical,width:run,angle}];
    }
    return [];
  });
}

function sectionChamferAnnotations(view){
  const steps=[],features=[];
  for(const {bevel,h,v,horizontal,vertical,width,angle} of sectionChamfers(view)){
    const atEnd=(line,point)=>at(line.end,point);
    const datumAtEnd=atEnd(horizontal,h),bevelAtEnd=atEnd(bevel,h);
    const datum={support:{...selector(horizontal),end:datumAtEnd},direction:datumAtEnd?'Head':'Tail'};
    const slope={support:{...selector(bevel),end:bevelAtEnd},direction:bevelAtEnd?'Tail':'Head'};
    const outward=minus(h,datumAtEnd?horizontal.start:horizontal.end);
    const diagonal=minus(v,h);
    const [start,end]=outward[0]*diagonal[1]>0?[datum,slope]:[slope,datum];
    const outside=Math.sign(h[1]-v[1]);
    const picks=[[horizontal,h],[vertical,v]].map(([line,point])=>{
      const anchor=line.points.find(item=>at(item.position,point));
      return anchor&&{kind:'point',outline_id:line.outlineId,point_id:anchor.id};
    });
    if(picks.every(Boolean)){
      const [first,second]=h[0]<v[0]?picks:picks.slice().reverse();
      const firstPoint=h[0]<v[0]?h:v;
      const offset=-outside*(16+(outside*(h[1]-firstPoint[1])));
      steps.push(add(view,'add_section_between_dimension','contour_extent',{
        axis:'x',first,second,expected_mm:width,offset_mm:offset,
      }));
    }
    steps.push(add(view,'add_section_angular_dimension','section_angular',{
      first:start.support,second:end.support,position:`Between${start.direction}And${end.direction}`,
      expected_deg:angle,offset_mm:Math.max(18,width+12),
    }));
    features.push({kind:'outer_chamfer',view:view.name,width_mm:width,angle_deg:angle,has_width_support:picks.every(Boolean)});
  }
  return {steps,features};
}

function countersinkDepth(view,plan,bore,sink){
  if(!plan.useCountersinkDimensions||!plan.min||!plan.max)return null;
  const [originX,originY,originZ]=plan.min.map((v,i)=>(v+plan.max[i])/2);
  const sectionY=plan.creation.additional_section.through_model_point_mm?.[1]??originY;
  if(!close(sectionY,bore.center_mm[1]))return null;
  const [low,high]=sink.z_mm;
  const height=high-low;
  const radius=sink.diameter_mm/2;
  const innerRadius=radius-height*Math.tan(sink.angle_deg*Math.PI/360);
  if(!(height>0&&innerRadius>0&&sink.angle_deg>0&&sink.angle_deg<180))return null;
  const top=sink.end==='above';
  const innerLevel=(top?low:high)-originZ;
  const outerLevel=(top?high:low)-originZ;
  const x=bore.center_mm[0]-originX;
  const matches=[];
  for(const center of close(x,0)?[0]:[x,-x]){
    const sides=[-1,1].map(sign=>{
      const inner=[center+sign*innerRadius,innerLevel];
      const outer=[center+sign*radius,outerLevel];
      const line=distinct(view.lines,item=>
        (at(item.start,inner)&&at(item.end,outer))||(at(item.end,inner)&&at(item.start,outer)));
      if(!line||!uniqueLine(view,line.mid,line.span,-1))return null;
      return {line,inner,outer};
    });
    if(sides.some(side=>!side))continue;
    const picks=[[sides[0],top?'inner':'outer'],[sides[1],top?'outer':'inner']];
    const anchors=picks.map(([side,endpoint])=>{
      const point=side.line.points.find(item=>at(item.position,side[endpoint]));
      return point&&{kind:'point',outline_id:side.line.outlineId,point_id:point.id};
    });
    if(!anchors.every(anchor=>anchor?.outline_id))continue;
    const right=Math.max(...view.lines.flatMap(line=>[line.start[0],line.end[0]]));
    matches.push(add(view,'add_section_between_dimension','contour_extent',{
      axis:'y',first:anchors[0],second:anchors[1],expected_mm:height,
      offset_mm:right+23-picks[0][0][picks[0][1]][0],
    }));
  }
  return matches.length===1?matches[0]:null;
}

function countersinkCallout(view,plan,bore,sink){
  if(!plan.useCountersinkDimensions||!plan.min||!plan.max||
     (plan.creation.end_view==='bottom')!==(sink.end==='below'))return null;
  const slopes=bore.center_mm.map((value,i)=>Math.abs(value-(plan.min[i]+plan.max[i])/2));
  const circle=distinct(view.circles,item=>at(item.center_mm.map(Math.abs),slopes)&&close(item.diameter_mm,sink.diameter_mm));
  if(!circle)return null;
  const [x,y]=circle.center_mm;
  const sign=x<-0.001?-1:1;
  const label=value=>String(Number(value.toFixed(3))).replace('.',',');
  return {circle,step:add(view,'add_end_leader','end_leader',{
    center_x_mm:x,center_y_mm:y,diameter_mm:circle.diameter_mm,angle_deg:sign<0?145:35,
    offset_x_mm:sign*42,offset_y_mm:24,arrow_style:'filled',
    text:`Ø${label(circle.diameter_mm)} × ${label(sink.angle_deg)}°`,
  })};
}

function threadAnnotations(view,plan){
  const features=[],omissions=[],steps=[],circles=new Set();
  if(!plan.modelThreads?.length)return {features,omissions,steps,circles};
  const {min,max}=plan;
  const format=value=>String(Number(value.toFixed(3))).replace('.',',');
  for(const thread of plan.modelThreads){
    const {walls,diameter_mm:diameter,pitch_mm:pitch,side,direction}=thread;
    const wall=walls?.length===1?walls[0]:null;
    const metric=/^(?:резьба\s+метрическая|metric(?:\s+thread)?)(?:\s+(?:гост|iso|din)(?:\s+.*)?)?$/iu
      .test(thread.standard?.trim()??'');
    const leftHand=direction==='LeftHand';
    if(!metric||!['Inner','Outer'].includes(side)||(!leftHand&&direction!=='RightHand')||
       !Number.isFinite(diameter)||!Number.isFinite(pitch)||!(diameter>0&&pitch>0&&pitch<diameter)||
       !wall?.bounds_valid||!wall.center_mm||!wall.axis||Math.abs(wall.axis[2])<0.999999||
       !min||!max||!close(wall.max_mm[2],max[2])||
       (side==='Inner'?wall.diameter_mm>diameter+0.001:!close(wall.diameter_mm,diameter))){
      omissions.push(`Резьба ${thread.object_id??''} требует подтверждения метрической спецификации и открытой цилиндрической опоры`);
      continue;
    }
    const notation=thread.notation?.trim();
    if(notation){
      const native=notation.match(/^[MМ]\s*(\d+(?:[.,]\d+)?)(?:\s*[xх×]\s*(\d+(?:[.,]\d+)?))?(?:\s*[-–]\s*([0-9a-zA-Z]+))?\s*(LH)?$/iu);
      const number=value=>Number(value.replace(',','.'));
      if(!native||!close(number(native[1]),diameter)||(native[2]&&!close(number(native[2]),pitch))||(native[4]&&!leftHand)){
        omissions.push(`Обозначение резьбы ${thread.object_id} в базе требует сверки`);
        continue;
      }
    }
    const xy=wall.center_mm.slice(0,2).map((value,i)=>Math.abs(value-(min[i]+max[i])/2));
    const circle=distinct(view.circles,item=>at(item.center_mm.map(Math.abs),xy)&&close(item.diameter_mm,wall.diameter_mm));
    if(!circle||circles.has(circle)){
      omissions.push(`Резьба M${format(diameter)} требует однозначного круглого контура на виде ${view.name}`);
      continue;
    }
    const [x,y]=circle.center_mm;
    const sign=x<-0.001?-1:1;
    const display=notation?notation.replace(/^М/u,'M'):`M${format(diameter)} × ${format(pitch)}`;
    const text=display+(leftHand&&!/LH$/iu.test(display)?' LH':'');
    const full=thread.start_limit_type==='FromStart'&&thread.end_limit_type==='FromEnd'&&
      thread.start_limit_value===0&&thread.end_limit_value===0;
    steps.push(add(view,'add_end_leader','end_leader',{center_x_mm:x,center_y_mm:y,diameter_mm:wall.diameter_mm,
      angle_deg:sign<0?145:35,offset_x_mm:sign*32,offset_y_mm:20,text,arrow_style:'filled'}));
    circles.add(circle);
    features.push({source_thread_id:thread.object_id,notation:text,side,direction,diameter_mm:diameter,pitch_mm:pitch,
      ...(full&&{full_wall_length_mm:wall.max_mm[2]-wall.min_mm[2]})});
  }
  return {features,omissions,steps,circles};
}
function keywayAnnotations(view,source,withDiameter){
  const steps=[],features=[];
  if(view.lines.length>200)return {steps,features};
  const bounds=[0,1].map(axis=>{
    const values=view.lines.flatMap(line=>[line.start[axis],line.end[axis]]);
    return [Math.min(...values),Math.max(...values)];
  });
  for(const contour of source.contours.filter(usable)){
    const arc=contour.arc_in_projection_page_mm;
    if(!arc?.middle||!contour.outline_id)continue;
    const sweep=arcSweep(arc);
    if(sweep.span<Math.PI*1.25||sweep.span>=2*Math.PI-0.001||bounds.some(([low,high],axis)=>
      arc.center[axis]-arc.radius<=low+1||arc.center[axis]+arc.radius>=high-1))continue;
    for(const axis of [0,1]){
      const across=1-axis;
      if(!close(arc.start[axis],arc.end[axis])||!close((arc.start[across]+arc.end[across])/2,arc.center[across]))continue;
      const sign=Math.sign(arc.start[axis]-arc.center[axis]);
      const side=sign>0?'max':'min';
      if(!sign)continue;
      const walls=[arc.start,arc.end].map(mouth=>distinct(view.lines,line=>
        line.axis===axis&&uniqueLine(view,line.mid,line.span,axis)&&(at(line.start,mouth)||at(line.end,mouth))));
      if(walls.some(line=>!line)||walls[0]===walls[1])continue;
      const bottoms=walls.map((wall,i)=>at(wall.start,i===0?arc.start:arc.end)?wall.end:wall.start);
      const level=bottoms[0][axis],depth=sign*(level-arc.center[axis])-arc.radius;
      if(!close(level,bottoms[1][axis])||depth<=0.001||level<=bounds[axis][0]+1||level>=bounds[axis][1]-1)continue;
      const cap=distinct(view.lines,line=>line.axis===across&&uniqueLine(view,line.mid,line.span,across)&&
        ((at(line.start,bottoms[0])&&at(line.end,bottoms[1]))||(at(line.start,bottoms[1])&&at(line.end,bottoms[0]))));
      if(!cap)continue;
      const point=cap.points.find(item=>at(item.position,bottoms[0]));
      const opposite=axis===0?(sign<0?0:Math.PI):-sign*Math.PI/2;
      if(!cap.outlineId||!point||turn(sweep.forward?opposite-sweep.start:sweep.start-opposite)>sweep.span+1e-8)continue;
      const outside=(axis===0?1:-1)*sign*Math.sign(cap.end[across]-cap.start[across]);
      steps.push(add(view,'add_section_linear_dimension','section_linear',{...selector(cap),offset_mm:outside*11}));
      const arcAnchor={outline_id:contour.outline_id,kind:'arc',side:side==='max'?'min':'max'};
      const capAnchor={outline_id:cap.outlineId,kind:'point',point_id:point.id};
      const [first,second]=sign>0?[arcAnchor,capAnchor]:[capAnchor,arcAnchor];
      const expected=2*arc.radius+depth;
      const from=sign>0?arc.center:bottoms[0];
      const edge=arc.center[across]-arc.radius-14;
      steps.push(add(view,'add_section_between_dimension','contour_extent',{axis:axis===0?'x':'y',first,second,
        expected_mm:expected,offset_mm:axis===0?from[across]-edge:edge-from[across]}));
      if(withDiameter){
        const polar=across===0?[Math.PI,0]:[-Math.PI/2,Math.PI/2];
        if(polar.every(angle=>turn(sweep.forward?angle-sweep.start:sweep.start-angle)<=sweep.span+1e-8)){
          const diameterAnchors=['min','max'].map(side=>({outline_id:contour.outline_id,kind:'arc',side}));
          steps.push(add(view,'add_section_between_dimension','contour_extent',{
            axis:across===0?'x':'y',first:diameterAnchors[0],second:diameterAnchors[1],
            expected_mm:2*arc.radius,prefix:'diameter',
            offset_mm:(across===0?1:-1)*sign*(arc.radius+(across===0?13:22)),
          }));
        }
      }
      features.push({kind:'internal_keyway',view:view.name,width_mm:cap.span,
        bore_diameter_mm:2*arc.radius,depth_from_bore_mm:depth,opposite_wall_mm:expected});
      break;
    }
  }
  return {steps,features};
}
function contourExtent(view,size,axis,offset){
  const anchors=[];
  for(const contour of view.contours.filter(usable)){
    const line=contour.line_in_projection_page_mm,arc=contour.arc_in_projection_page_mm;
    if(line)for(const p of contour.attachment_points??[]){
      if(!at(p.position,line.start)&&!at(p.position,line.end))continue;
      anchors.push({position:p.position[axis],across:p.position[1-axis],anchor:{outline_id:contour.outline_id,kind:'point',point_id:p.id}});
    }
    if(arc?.middle){
      const {start,forward,span}=arcSweep(arc);
      for(const side of [-1,1]){
        const angle=axis===0?(side===1?0:Math.PI):side*Math.PI/2;
        if(turn(forward?angle-start:start-angle)>span+1e-8)continue;
        anchors.push({position:arc.center[axis]+side*arc.radius,across:arc.center[1-axis],anchor:{outline_id:contour.outline_id,kind:'arc',side:side<0?'min':'max'}});
      }
    }
  }
  if(anchors.length<2)return null;
  anchors.sort((a,b)=>a.position-b.position);
  const first=anchors[0],second=anchors.at(-1);
  if(first.anchor.outline_id===second.anchor.outline_id||!close(second.position-first.position,size))return null;
  return add(view,'add_section_between_dimension','contour_extent',{axis:axis===0?'x':'y',first:first.anchor,second:second.anchor,
    expected_mm:size,offset_mm:offset+(axis===0?first.across:-first.across)});
}
function segment(view,span,offset,mid,axis){
  const candidates=view.lines.filter(line=>close(line.span,span)&&(axis===undefined||line.axis===axis)&&(!mid||at(line.mid,mid)));
  const line=candidates.find(item=>uniqueLine(view,item.mid,item.span,item.axis)===item);
  return line&&add(view,'add_section_linear_dimension','section_linear',{...selector(line),offset_mm:offset});
}
function between(view,first,second,endA,endB,value,offset){
  if(!first||!second||first.axis<0||first.axis!==second.axis||!close(Math.abs(first.mid[1-first.axis]-second.mid[1-first.axis]),value))return null;
  return add(view,'add_section_between_dimension','section_between',{first:{...selector(first),end:endA},
    second:{...selector(second),end:endB},expected_mm:value,offset_mm:offset});
}
function extent(view,size,axis,offset,aligned=true){
  const lines=view.lines.filter(line=>line.axis===1-axis&&uniqueLine(view,line.mid,line.span,line.axis)===line);
  for(const a of lines)for(const b of lines){
    if(!close(b.mid[axis]-a.mid[axis],size))continue;
    for(const ea of ['start','end'])for(const eb of ['start','end'])
      if(close(a[ea][1-axis],b[eb][1-axis]))return between(view,a,b,ea==='end',eb==='end',size,offset);
    if(!aligned)return between(view,a,b,false,false,size,offset);
  }
  return null;
}
function hexagonFlats(view){
  const edges=view.lines.filter(line=>uniqueLine(view,line.mid,line.span,line.axis)===line);
  if(edges.length>100)return [];
  const loops=new Map();
  for(const [index,line] of edges.entries()){
    if(line.axis<0)continue;
    const visit=(point,path)=>{
      if(path.length===6){
        if(!at(point,line.start))return;
        const axes=path.map(edge=>minus(edge.end,edge.start));
        const turns=axes.map((a,i)=>{
          const b=axes[(i+1)%6];
          return Math.atan2(a[0]*b[1]-a[1]*b[0],a[0]*b[0]+a[1]*b[1]);
        });
        if(!turns.every(turn=>Math.abs(turn-turns[0])<0.001&&Math.abs(Math.abs(turn)-Math.PI/3)<0.001))return;
        const key=path.map(edge=>edge.index).sort((a,b)=>a-b).join();
        if(loops.has(key))return;
        const opposite=edges[path[3].index];
        const flat=1-line.axis;
        const width=Math.abs(line.mid[flat]-opposite.mid[flat]);
        for(const a of [false,true])for(const b of [false,true]){
          if(!close(line[a?'end':'start'][line.axis],opposite[b?'end':'start'][line.axis]))continue;
          const operation=between(view,line,opposite,a,b,width, (line.mid[flat]>opposite.mid[flat]?-1:1)*(line.span+14));
          if(operation){loops.set(key,operation);return;}
        }
        return;
      }
      for(const [i,next] of edges.entries()){
        if(path.some(edge=>edge.index===i)||!close(next.span,line.span))continue;
        if(at(point,next.start))visit(next.end,[...path,{index:i,start:next.start,end:next.end}]);
        else if(at(point,next.end))visit(next.start,[...path,{index:i,start:next.end,end:next.start}]);
      }
    };
    visit(line.end,[{index,start:line.start,end:line.end}]);
  }
  return [...loops.values()];
}
function circular(view,center,diameter,angle,offset){
  const circle=distinct(view.circles,c=>at(c.center_mm,center)&&close(c.diameter_mm,diameter));
  return circle&&add(view,'add_end_diameter_dimension','end_diameter',{diameter_mm:circle.diameter_mm,
    center_x_mm:circle.center_mm[0],center_y_mm:circle.center_mm[1],angle_deg:angle,offset_mm:offset});
}
function radial(view,match,angle,offset,opposite=false){
  const arc=distinct(view.arcs,match);
  return arc&&add(view,'add_end_radial_dimension','end_radial',{center_x_mm:arc.center[0],center_y_mm:arc.center[1],radius_mm:arc.radius,
    start_x_mm:arc.start[0],start_y_mm:arc.start[1],end_x_mm:arc.end[0],end_y_mm:arc.end[1],angle_deg:angle,offset_mm:offset,
    ...(opposite?{placement:'opposite'}:{})});
}

// The fixed support family is accepted only when all 17 attachments are present.
// Coordinates below are search keys in the measured projections, never substitute geometry.
function supportAnnotations(top,primary,second,k){
  const p=(x,y)=>[x*k,y*k];
  const line=(view,x,y,n,axis)=>uniqueLine(view,p(x,y),n*k,axis);
  const target=distinct(top.circles,c=>close(c.diameter_mm,10*k)&&at(c.center_mm,p(50,-20)));
  const mounting=top.circles.filter(c=>close(c.diameter_mm,10*k)&&
    close(Math.abs(c.center_mm[0]),50*k)&&close(Math.abs(c.center_mm[1]),20*k));
  return [extent(top,120*k,0,-61*k),segment(primary,60*k,24*k,p(35,0),1),
    segment(second,20*k,-17*k,p(60,-25),1),segment(primary,50*k,-16*k,p(-10,20),0),
    segment(second,10*k,-42*k,p(20,30),1),segment(primary,9*k,-20*k,p(30.5,-30),0),
    radial(top,a=>close(a.radius,10*k)&&at(a.center,p(-50,20)),135,18*k),
    radial(second,a=>close(a.radius,10*k)&&a.center[1]<-35*k&&a.start[0]>0&&a.end[0]<0,-115,12*k,true),
    between(second,line(second,17.5,35,5,0),line(second,34.9749371855,-35,50.050125629,0),true,true,70*k,-78*k),
    between(top,line(top,0,0,40,1),line(top,50,-20,10,1),false,false,50*k,41*k),
    between(top,line(top,0,0,40,0),line(top,50,20,10,0),true,false,20*k,-23*k),
    segment(primary,35*k,-35*k,p(-17.5,12.9903810568),0),segment(top,12*k,23*k,p(-50,0),1),
    circular(top,p(0,0),40*k,55,29*k),circular(top,p(0,0),12*k,-43,25*k),circular(top,p(50,20),10*k,40,18*k),
    target&&mounting.length===4&&add(top,'add_end_leader','end_leader',{diameter_mm:target.diameter_mm,
      center_x_mm:target.center_mm[0],center_y_mm:target.center_mm[1],text:'4 отв. диам. '+Number((10*k).toFixed(3)),
      angle_deg:-20,offset_x_mm:23*k,offset_y_mm:-12*k,arrow_style:'filled'})];
}

function rectangularContours(view){
  const lines=view.lines.filter(line=>line.axis>=0&&uniqueLine(view,line.mid,line.span,line.axis)===line);
  if(!lines.length||lines.length>200)return {features:[],unresolved:[],needsMeasurement:lines.length>200};
  const bounds=[0,1].map(axis=>{
    const values=lines.flatMap(line=>[line.start[axis],line.end[axis]]);
    return [Math.min(...values),Math.max(...values)];
  });
  const runs=[];
  for(const axis of [0,1]){
    const ordered=lines.filter(line=>line.axis===axis).sort((a,b)=>{
      const levels=a.mid[1-axis]-b.mid[1-axis];
      return close(levels,0)?range(a,axis)[0]-range(b,axis)[0]:levels;
    });
    for(const line of ordered){
      const [start,end]=range(line,axis),level=line.mid[1-axis],last=runs.at(-1);
      if(last?.axis===axis&&close(last.level,level)&&start<=last.end+0.001){
        last.start=Math.min(last.start,start);last.end=Math.max(last.end,end);last.parts.push(line);
      }else runs.push({axis,level,start,end,parts:[line]});
    }
  }
  const features=[];
  const unresolved=[];
  const record=(floor,left,right,mouth,missing)=>{
    const ids=Array.from(new Set([floor,left,right].filter(Boolean).flatMap(run=>run.parts.map(part=>part.outlineId))));
    if(unresolved.some(candidate=>candidate.outline_ids.join()===ids.join()&&candidate.missing===missing))return;
    unresolved.push({view:view.name,profile_axis:floor.axis===0?'x':'y',floor_interval_mm:[floor.start,floor.end],
      floor_level_mm:floor.level,wall_end_level_mm:mouth,outline_ids:ids,missing});
  };
  for(const floor of runs){
    const {axis,start,end,level}=floor;
    if(start<=bounds[axis][0]+0.001||end>=bounds[axis][1]-0.001||
       level<=bounds[1-axis][0]+0.001||level>=bounds[1-axis][1]-0.001)continue;
    const walls=runs.filter(r=>r.axis!==axis&&(close(r.level,start)||close(r.level,end))&&
      (close(r.start,level)||close(r.end,level)));
    for(const left of walls.filter(r=>close(r.level,start))){
      const mouth=close(left.start,level)?left.end:left.start;
      const right=distinct(walls,r=>close(r.level,end)&&close(r.start,left.start)&&close(r.end,left.end));
      if(!right){
        const opposite=walls.filter(r=>close(r.level,end));
        const oppositeEnd=opposite.length===1&&(close(opposite[0].start,level)?opposite[0].end:opposite[0].start);
        // The only connected run on this side turns outwards. This trace is
        // a solid step, not an open rectangle with a missing measured wall.
        if(opposite.length!==1||(oppositeEnd-level)*(mouth-level)>=0)
          record(floor,left,right,mouth,'opposite_wall');
        continue;
      }
      const roof=distinct(runs,r=>r.axis===axis&&close(r.level,mouth)&&close(r.start,start)&&close(r.end,end));
      const outside=bounds[1-axis].some(value=>close(value,mouth));
      const lips=outside&&runs.some(r=>r.axis===axis&&close(r.level,mouth)&&close(r.end,start))&&
        runs.some(r=>r.axis===axis&&close(r.level,mouth)&&close(r.start,end));
      if(roof&&axis===0&&mouth>level&&!outside)features.push({view,floor,roof,left,right,mouth});
      else if(!roof&&lips)features.push({view,floor,left,right,mouth});
      else if(!roof)record(floor,left,right,mouth,'roof_or_opening');
    }
  }
  return {features,unresolved,needsMeasurement:unresolved.length>0};
}

function wholeRun(run){
  return run.parts.find(line=>close(line.span,run.end-run.start));
}
function measureOpenDepth(feature,enabled,offset){
  const {view,left,right,floor,mouth}=feature;
  const depthAxis=1-floor.axis;
  if(!enabled)return null;
  const anchor=(run,value)=>{
    for(const line of run.parts){
      const point=line.points.find(p=>close(p.position[depthAxis],value)&&close(p.position[floor.axis],run.level));
      if(point&&line.outlineId)return {outline_id:line.outlineId,kind:'point',point_id:point.id};
    }
    return null;
  };
  const low=Math.min(mouth,floor.level),high=Math.max(mouth,floor.level);
  const first=anchor(left,low),second=anchor(right,high);
  return first&&second?add(view,'add_section_between_dimension','contour_extent',{
    axis:direction[depthAxis]==='horizontal'?'x':'y',first,second,expected_mm:high-low,offset_mm:offset
  }):null;
}
const range=(line,axis)=>[Math.min(line.start[axis],line.end[axis]),Math.max(line.start[axis],line.end[axis])];
const overlap=(a,b)=>Math.min(a[1],b[1])-Math.max(a[0],b[0]);
const endAt=(line,axis,value)=>close(line.end[axis],value);

function channelFloor(view,channelHeight){
  const horizontal=view.lines.filter(line=>line.axis===0&&uniqueLine(view,line.mid,line.span,0)===line);
  const outerLevel=Math.min(...view.lines.flatMap(line=>range(line,1)));
  const candidates=[];
  for(const floor of horizontal.filter(line=>line.mid[1]>outerLevel+0.001)){
    const roof=distinct(horizontal,line=>close(line.mid[0],floor.mid[0])&&close(line.span,floor.span)&&close(line.mid[1]-floor.mid[1],channelHeight));
    if(!roof)continue;
    for(const outside of horizontal.filter(line=>close(line.mid[1],outerLevel))){
      const f=range(floor,0),o=range(outside,0);
      if(overlap(f,o)<0.75*floor.span)continue;
      const common=f.find(x=>o.some(n=>close(n,x)));
      if(common===undefined||horizontal.some(line=>line.mid[1]>outerLevel+0.001&&line.mid[1]<floor.mid[1]-0.001&&overlap(f,range(line,0))>0.75*floor.span))continue;
      candidates.push({floor,annotation:between(view,outside,floor,endAt(outside,0,common),endAt(floor,0,common),floor.mid[1]-outerLevel,8)});
    }
  }
  if(!candidates.length||!candidates.every(item=>close(item.floor.mid[1],candidates[0].floor.mid[1])))return null;
  return candidates.sort((a,b)=>b.floor.span-a.floor.span)[0].annotation;
}

function counterboreLandAnnotations(view,plan){
  const lands=plan.counterboreLands??[];
  if(!lands.length)return [];
  const [,middleY,middleZ]=plan.min.map((value,i)=>(value+plan.max[i])/2);
  const confirmed=[];
  for(const land of lands){
    const {bottom,step,roof,center,radius,cut,low,high,side,points}=land;
    const elevation=z=>middleZ-z;
    const sampleY=middleY-points[2][1];
    const endpoints=worldZ=>view.lines.filter(line=>line.axis===1&&line.outlineId&&close(line.mid[0],elevation(worldZ))&&
      range(line,1)[0]<sampleY-.001&&range(line,1)[1]>sampleY+.001).flatMap(line=>
      line.points.filter(point=>{
        const [x,y]=point.position;
        const distance=(middleY-y-center[1])*side;
        return close(x,elevation(worldZ))&&(close(distance,low)||close(distance,high));
      }).map(point=>({line,point})));
    const matches=endpoints(step).flatMap(first=>endpoints(bottom).filter(second=>
      close(first.point.position[1],second.point.position[1])).map(second=>[first,second]));
    if(matches.length!==1)continue;
    const [first,second]=matches[0];
    const anchor=({line,point})=>({outline_id:line.outlineId,kind:'point',point_id:point.id});
    if(confirmed.some(other=>at(other.center,center)&&close(other.step,step)))continue;
    const chord=Math.sqrt(radius*radius-(cut-center[0])**2);
    confirmed.push({...land,profile:[[elevation(roof),elevation(step)],[middleY-center[1]-chord,middleY-center[1]+chord]],
      annotation:add(view,'add_section_between_dimension','contour_extent',{
        axis:'x',first:anchor(first),second:anchor(second),expected_mm:step-bottom,offset_mm:side*12,
      })});
  }
  return confirmed;
}

function counterboreSectionDiameter(candidate,view,plan,land){
  if(candidate.view!==view.name||candidate.profile_axis!=='x'||candidate.missing!=='roof_or_opening')return null;
  const origin=plan.min.map((value,i)=>(value+plan.max[i])/2);
  const cutY=plan.creation.additional_section?.through_model_point_mm?.[1]??origin[1];
  if(!close(cutY,land.center[1]))return null; // An offset slice measures a chord.
  const x=origin[0]-land.center[0],low=land.step-origin[2],high=land.roof-origin[2];
  const span=[x-land.radius,x+land.radius];
  if(!at(candidate.floor_interval_mm,span)||!close(candidate.floor_level_mm,high)||
     !close(candidate.wall_end_level_mm,low))return null;
  const walls=span.map(position=>uniqueLine(view,[position,(low+high)/2],high-low,1));
  if(!walls.every(wall=>wall?.outlineId&&candidate.outline_ids.includes(wall.outlineId)))return null;
  const [first,second]=walls;
  const annotation=between(view,first,second,endAt(first,1,high),endAt(second,1,high),2*land.radius,18);
  annotation.args.section_between.prefix='diameter';
  return annotation;
}

function matchesCounterboreProfile(feature,profile){
  const {floor,mouth,roof}=feature;
  if(!roof)return false;
  const across=[floor.level,mouth].sort((a,b)=>a-b);
  return at([floor.start,floor.end],profile[floor.axis])&&at(across,profile[1-floor.axis]);
}

function crossedChannelFloor(feature,plan){
  if(!plan.useContourExtents)return null;
  const {view,floor}=feature;
  const outer=-(plan.max[2]-plan.min[2])/2;
  const thickness=floor.level-outer;
  if(thickness<=0.001)return null;
  const overlapsFloor=line=>overlap([floor.start,floor.end],range(line,0))>0.001;
  if(view.lines.some(line=>line.axis===0&&line.mid[1]>outer+0.001&&line.mid[1]<floor.level-0.001&&overlapsFloor(line)))return null;
  const outside=distinct(view.lines,line=>line.axis===0&&close(line.mid[1],outer)&&
    range(line,0)[0]<=floor.start+0.001&&range(line,0)[1]>=floor.end-0.001);
  const inside=wholeRun(floor);
  if(!outside||!inside)return null;
  const point=(line,x)=>distinct(line.points,p=>at(p.position,[x,line.mid[1]]));
  const first=point(outside,range(outside,0)[0]),second=point(inside,floor.start);
  if(!first||!second)return null;
  return add(view,'add_section_between_dimension','contour_extent',{axis:'y',
    first:{outline_id:outside.outlineId,kind:'point',point_id:first.id},
    second:{outline_id:inside.outlineId,kind:'point',point_id:second.id},expected_mm:thickness,offset_mm:-10});
}

function steppedOutside(top,view,plan){
  const topLevel=Math.max(...view.lines.flatMap(line=>range(line,1)));
  const vertical=view.lines.filter(line=>line.axis===1&&uniqueLine(view,line.mid,line.span,1)===line);
  const candidates=[];
  for(const arc of top.arcs){
    const [x,y]=arc.center;
    if(!close(y,0)||arc.radius<=0||!top.circles.some(c=>at(c.center_mm,arc.center)&&c.diameter_mm<2*arc.radius))continue;
    if(!top.arcs.some(other=>other!==arc&&at(other.center,arc.center)&&close(other.radius,arc.radius)))continue;
    const side=xCoord=>distinct(vertical,line=>close(line.mid[0],xCoord)&&close(range(line,1)[1],topLevel));
    const left=side(x-arc.radius),right=side(x+arc.radius);
    if(!left||!right||!close(left.span,right.span))continue;
    if(!candidates.some(item=>close(item.center,x)&&close(item.radius,arc.radius)))candidates.push({center:x,radius:arc.radius,left,right});
  }
  if(candidates.length!==1)return null;
  const {center,radius,left,right}=candidates[0];
  const stepLevel=range(left,1)[0];
  const width=between(view,left,right,endAt(left,1,topLevel),endAt(right,1,topLevel),2*radius,-10);
  let diameter=null;
  if(plan.min?.length===3&&plan.max?.length===3){
    const originX=(plan.min[0]+plan.max[0])/2,originZ=(plan.min[2]+plan.max[2])/2;
    const faceMatches=[];
    for(const face of plan.faces||[]){
      const d=face.cylinder_diameter_mm;
      if(!(d>0&&d<2*radius)||!face.min_mm||!face.max_mm)continue;
      const [x0,y0,z0]=face.min_mm,[x1,y1,z1]=face.max_mm;
      const localX=originX-(x0+x1)/2;
      if(!close(localX,center)||!close(x1-x0,d)||!close(y1-y0,d)||!close(z1-originZ,stepLevel))continue;
      const upper=line=>close(range(line,1)[1],stepLevel);
      const l=distinct(vertical,line=>close(line.mid[0],center-d/2)&&upper(line));
      const r=distinct(vertical,line=>close(line.mid[0],center+d/2)&&upper(line));
      if(!l||!r||overlap(range(l,1),range(r,1))<=1||z0-originZ>Math.max(range(l,1)[0],range(r,1)[0])+0.001)continue;
      faceMatches.push(between(view,l,r,endAt(l,1,stepLevel),endAt(r,1,stepLevel),d,16));
    }
    if(faceMatches.length===1&&faceMatches[0]){
      diameter=faceMatches[0];
      diameter.args.section_between.prefix='diameter';
    }
  }
  return {width,diameter,center,radius};
}

function blindBoreTraces(view,plan,primary=false){
  if(!plan.min||!plan.max)return [];
  const center=plan.min.map((value,i)=>(value+plan.max[i])/2);
  const localAxis=primary?1:0;
  const vertical=1-localAxis;
  const cut=primary?plan.creation?.primary_section_point_mm:plan.creation?.additional_section?.through_model_point_mm;
  const cutCoordinate=(cut??center)[vertical];
  const inView=(position,elevation)=>primary?[elevation,position]:[position,elevation];
  const toElevation=z=>(primary?-1:1)*(z-center[2]);
  const traces=[];
  for(const bore of plan.modelFeatures?.bores??[]){
    const [stage]=bore.stages??[];
    if(bore.kind!=='blind_at_sampled_end'||bore.stages?.length!==1||
       stage.void_below!==false||stage.void_above!==true)continue;
    const position=center[localAxis]-bore.center_mm[localAxis];
    const radius=stage.diameter_mm/2;
    const offset=cutCoordinate-bore.center_mm[vertical];
    if(Math.abs(offset)>=radius-.001)continue;
    // The longitudinal coordinate is mirrored on both sections. The elevation
    // increases to the left on the primary section and up on the second cut.
    const halfChord=Math.sqrt(radius*radius-offset*offset);
    const [floorLevel,mouth]=stage.z_mm.map(toElevation);
    const floor=uniqueLine(view,inView(position,floorLevel),2*halfChord,localAxis);
    const fromFloor=primary?1:0;
    const wall=side=>distinct(view.lines,line=>line.axis===vertical&&line.outlineId&&
      close(line.mid[localAxis],position+side*halfChord)&&close(range(line,vertical)[fromFloor],floorLevel)&&
      (primary?range(line,vertical)[0]>=mouth-0.001:range(line,vertical)[1]<=mouth+0.001));
    const left=wall(-1),right=wall(1);
    if(!floor?.outlineId||!left||!right)continue;
    const fullWalls=[left,right].filter(line=>close(range(line,vertical)[1-fromFloor],mouth));
    if(!fullWalls.length)continue;
    traces.push({view:view.name,kind:'blind_bore_section_trace',diameter_mm:stage.diameter_mm,
      depth_mm:Math.abs(mouth-floorLevel),interval:[position-halfChord,position+halfChord],floor:floorLevel,mouth,
      profile_axis:['x','y'][localAxis],full_walls:fullWalls.length,
      outline_ids:[floor.outlineId,left.outlineId,right.outlineId],full:fullWalls[0]});
  }
  return traces;
}

function cylindricalSlotShoulder(candidate,primary,second,top,plan,slots){
  if(candidate.view!==primary.name||candidate.profile_axis!=='x'||candidate.missing!=='opposite_wall'||
     candidate.outline_ids.length!==2||!plan.min||!plan.max)return null;
  const origin=plan.min.map((value,i)=>(value+plan.max[i])/2);
  const [,y0,z0]=origin;
  const [floorLevel,outerLevel]=[candidate.wall_end_level_mm,candidate.floor_level_mm];
  const floorZ=z0-candidate.floor_interval_mm[0],baseZ=z0-candidate.floor_interval_mm[1];
  const cylinder=distinct(plan.faces??[],face=>{
    const center=face.cylinder_axis_origin_mm;
    return face.bounds_valid&&face.cylinder_diameter_mm>0&&Math.abs(face.cylinder_axis?.[2]??0)>0.999999&&
      !face.bore_axial_span_mm&&center&&close(baseZ,face.min_mm[2])&&
      close(face.max_mm[2],plan.max[2])&&close(Math.abs(outerLevel-(y0-center[1])),face.cylinder_diameter_mm/2);
  });
  if(!cylinder)return null;
  const center=cylinder.cylinder_axis_origin_mm;
  const projected=[origin[0]-center[0],y0-center[1]],radius=cylinder.cylinder_diameter_mm/2;
  const side=Math.sign(outerLevel-projected[1]);
  const slot=distinct(slots,feature=>!feature.roof&&feature.floor.axis===0&&close(feature.floor.level,floorZ-z0)&&
    close(feature.mouth,cylinder.max_mm[2]-z0));
  if(!slot)return null;
  const walls=[slot.floor.start,slot.floor.end];
  const wallX=walls.map(value=>origin[0]-value);
  const chord=walls.map(value=>Math.sqrt(radius*radius-(value-projected[0])**2));
  if(!chord.every(value=>value>0&&close(floorLevel,projected[1]+side*value)))return null;
  const cap=distinct(top.arcs,arc=>arc.middle&&at(arc.center,projected)&&close(arc.radius,radius)&&
    at(arc.middle,[projected[0],outerLevel])&&walls.every(value=>
      [arc.start,arc.end].some(point=>at(point,[value,floorLevel]))));
  if(!cap)return null;
  const worldY=y0-floorLevel;
  const hasSlotWall=(worldX,index)=>Boolean(distinct(plan.faces,face=>face.bounds_valid&&
    face.surface_type==='PlaneSurface'&&face.planar_void_axis===0&&face.planar_void_side===(index===0?-1:1)&&
    close(face.min_mm[0],worldX)&&close(face.max_mm[0],worldX)&&
    close(face.min_mm[2],floorZ)&&close(face.max_mm[2],cylinder.max_mm[2])&&
    (close(face.min_mm[1],worldY)||close(face.max_mm[1],worldY))));
  if(!wallX.every(hasSlotWall))return null;
  const primaryFloor=uniqueLine(primary,[candidate.floor_interval_mm.reduce((a,b)=>a+b)/2,outerLevel],floorZ-baseZ,0);
  const primaryReturn=uniqueLine(primary,[z0-floorZ,(outerLevel+floorLevel)/2],Math.abs(outerLevel-floorLevel),1);
  const continuation=uniqueLine(primary,[z0-(floorZ+cylinder.max_mm[2])/2,floorLevel],cylinder.max_mm[2]-floorZ,0);
  if(!continuation?.outlineId||!primaryFloor?.outlineId||!primaryReturn?.outlineId||
     ![primaryFloor,primaryReturn].every(line=>candidate.outline_ids.includes(line.outlineId)))return null;
  return {view:primary.name,kind:'cylindrical_slot_shoulder_trace',slot_view:second.name,
    slot_width_mm:slot.floor.end-slot.floor.start,slot_depth_mm:slot.mouth-slot.floor.level,
    outline_ids:candidate.outline_ids};
}

function exteriorShoulder(candidate,view,plan){
  if(candidate.view!==view.name||candidate.profile_axis!=='y'||candidate.missing!=='opposite_wall'||
     !plan.min||!plan.max)return null;
  const center=plan.min.map((value,i)=>(value+plan.max[i])/2);
  const sectionY=plan.creation?.additional_section?.through_model_point_mm?.[1]??center[1];
  const [low,high]=candidate.floor_interval_mm.map(z=>z+center[2]);
  const shoulderX=center[0]-candidate.floor_level_mm;
  const outerX=center[0]-candidate.wall_end_level_mm;
  const direction=Math.sign(outerX-shoulderX);
  if(!direction||!close(outerX,(direction<0?plan.min:plan.max)[0]))return null;
  const reaches=(face,axis,value)=>face.min_mm[axis]<=value+0.001&&face.max_mm[axis]>=value-0.001;
  const faces=(plan.faces??[]).filter(face=>face.bounds_valid===true&&face.min_mm&&face.max_mm);
  const cylinder=distinct(faces,face=>{
    const origin=face.cylinder_axis_origin_mm;
    const diameter=face.cylinder_diameter_mm;
    return face.surface_type==='CylinderSurface'&&diameter>0&&origin&&
      Math.abs(face.cylinder_axis?.[2]??0)>0.999999&&!face.bore_axial_span_mm&&
      close(origin[1],sectionY)&&close(shoulderX,origin[0]+direction*diameter/2)&&
      close(shoulderX,(direction<0?face.min_mm:face.max_mm)[0])&&
      close(face.max_mm[2],high)&&reaches(face,2,low);
  });
  const top=distinct(faces,face=>face.surface_type==='PlaneSurface'&&face.plane_normal?.[2]>0.999999&&
    close(face.min_mm[2],low)&&close(face.max_mm[2],low)&&reaches(face,1,sectionY)&&
    close((direction<0?face.min_mm:face.max_mm)[0],outerX)&&reaches(face,0,shoulderX));
  const upright=uniqueLine(view,[candidate.floor_level_mm,(low+high)/2-center[2]],high-low,1);
  if(!cylinder||!top||!upright?.outlineId||!candidate.outline_ids.includes(upright.outlineId))return null;
  // The base ends at the outside of the body in the open direction of the measured step.
  return {view:view.name,kind:'exterior_shoulder_trace',base_top_mm:low,shoulder_top_mm:high,
    outline_ids:candidate.outline_ids};
}

function primaryCounterboreTrace(candidate,primary,second,plan,bores,slots){
  if(candidate.view!==primary.name||candidate.profile_axis!=='y'||candidate.missing!=='roof_or_opening'||
     !bores.length)return null;
  const center=plan.min.map((value,i)=>(value+plan.max[i])/2);
  const cutX=plan.creation?.primary_section_point_mm?.[0]??center[0];
  const bore=distinct(bores,item=>{
    const y=center[1]-item.center_mm[1],radius=item.diameter_mm/2;
    return close(item.center_mm[0],cutX)&&close(candidate.floor_level_mm,-item.floor_level_mm)&&
      at(candidate.floor_interval_mm,[y-radius,y+radius]);
  });
  if(!bore)return null;
  const {floor_level_mm:shoulder,wall_end_level_mm:cut,floor_interval_mm:width}=candidate;
  const walls=width.map(y=>uniqueLine(primary,[(cut+shoulder)/2,y],shoulder-cut,0)?.outlineId);
  if(!walls.every(id=>id&&candidate.outline_ids.includes(id)))return null;
  if(close(cut,-bore.wall_end_level_mm))return {kind:'counterbore_in_both_sections',
    views:[primary.name,second.name],diameter_mm:bore.diameter_mm,depth_mm:bore.depth_mm,outline_ids:walls};
  const x=center[0]-cutX;
  const slot=distinct(slots,feature=>!feature.roof&&feature.floor.axis===0&&
    feature.floor.start<x-0.001&&feature.floor.end>x+0.001&&
    feature.floor.level>bore.floor_level_mm+0.001&&close(feature.mouth,bore.wall_end_level_mm)&&
    close(candidate.wall_end_level_mm,-feature.floor.level));
  if(!slot)return null;
  return {kind:'counterbore_interrupted_by_slot',views:[primary.name,second.name],
    diameter_mm:bore.diameter_mm,visible_wall_mm:shoulder-cut,slot_depth_mm:slot.mouth-slot.floor.level,
    outline_ids:walls,slot_floor_outline_ids:slot.floor.parts.map(line=>line.outlineId).filter(Boolean)};
}

function genericAnnotations(top,primary,second,plan,baseView){
  const [w,d,h]=plan.size;
  const steps=[],omissions=[],countersinkFeatures=[];
  const threads=threadAnnotations(top,plan);
  steps.push(...threads.steps);
  omissions.push(...threads.omissions);
  const annotatedMouths=new Set();
  const counterboreCenters=[];
  for(const bore of plan.modelFeatures?.bores??[]){
    for(const sink of bore.countersinks??[]){
      const leader=countersinkCallout(top,plan,bore,sink);
      const depth=countersinkDepth(second,plan,bore,sink);
      const name=`зенковки Ø${Number(sink.diameter_mm.toFixed(3))} в точке (${bore.center_mm.join(', ')})`;
      if(leader){
        steps.push(leader.step);
        annotatedMouths.add(leader.circle);
        counterboreCenters.push({center:leader.circle.center_mm,through:bore.kind==='open_at_sampled_ends'});
      }else omissions.push(`Выноска ${name} требует подтверждения видимого круглого входа`);
      if(depth)steps.push(depth);
      else omissions.push(`Глубина ${name} требует подтверждения обеих образующих на разрезе`);
      countersinkFeatures.push({kind:'countersink',center_mm:bore.center_mm,diameter_mm:sink.diameter_mm,
        angle_deg:sink.angle_deg,depth_mm:sink.z_mm[1]-sink.z_mm[0],
        callout:Boolean(leader),depth_dimension:Boolean(depth)});
    }
  }
  const references=new Set();
  const key=(view,line)=>[view.name??view,line.mid_x_mm,line.mid_y_mm,line.length_mm,line.direction].join(':');
  const addCheck=(annotation,label)=>{
    if(annotation){
      steps.push(annotation);
      const {view,section_linear:single,section_between:pair}=annotation.args;
      for(const line of (pair?[pair.first,pair.second]:single?[single]:[]))references.add(key(view,line));
    }
    else if(label)omissions.push(label);
  };
  const addLine=(view,line,offset)=>{
    if(!line||references.has(key(view,selector(line))))return;
    addCheck(add(view,'add_section_linear_dimension','section_linear',{...selector(line),offset_mm:offset}));
  };
  if(plan.creation?.additional_section?.through_model_point_mm){
    const [x0,,z0]=plan.min.map((v,i)=>(v+plan.max[i])/2);
    const targetY=plan.creation.additional_section.through_model_point_mm[1];
    for(const bore of plan.modelFeatures.bores.filter(item=>close(item.center_mm[1],targetY))){
      if(bore.kind!=='blind_at_sampled_end')continue;
      for(const stage of bore.stages){
        const x=bore.center_mm[0]-x0;
        const candidates=[x,-x].filter((value,i,array)=>i===0||!close(value,array[0])).flatMap(center=>{
          const key=side=>uniqueLine(second,[center+side*stage.diameter_mm/2,
            (stage.z_mm[0]+stage.z_mm[1])/2-z0],stage.depth_mm,1);
          const a=key(-1),b=key(1);
          return a&&b?[center<0?a:b]:[];
        });
        if(candidates.length===1)addLine(second,candidates[0],11);
        else omissions.push(`Глубина Ø${Number(stage.diameter_mm.toFixed(3))} в точке (${bore.center_mm.join(', ')}) требует подтверждения двух стенок на смещённом разрезе`);
      }
    }
  }
  const overallCircle=close(w,d)&&top.circles.find(circle=>close(circle.diameter_mm,w));
  addCheck(extent(second,h,1,-w/2-14,false)||segment(second,h,-12,undefined,1)||
    segment(primary,h,-12,undefined,0),'Ассоциативная высота');
  if(!overallCircle){
    addCheck(extent(top,w,0,plan.kind==='plate'?-10:-d/2-12)||segment(top,w,-12,undefined,0)||
      (plan.useContourExtents&&contourExtent(baseView,w,0,d/2+7)),'Ассоциативный габарит по X');
    addCheck(extent(top,d,1,w/2+12)||segment(top,d,12,undefined,1)||
      (plan.useContourExtents&&contourExtent(baseView,d,1,Math.min(w/2+32,104))),'Ассоциативный габарит по Y');
  }
  const holes=[];
  const displayed=[];
  const pitchGroups=drawingPitchGroups(baseView,plan).filter(group=>
    !group.circles.some(member=>[...threads.circles].some(circle=>at(circle.center_mm,member.center_mm)&&close(circle.diameter_mm,member.diameter_mm))));
  const isPitchHole=circle=>pitchGroups.some(group=>group.circles.some(member=>
    at(member.center_mm,circle.center_mm)&&close(member.diameter_mm,circle.diameter_mm)));
  for(const group of pitchGroups){
    addCheck(group.diameter);
    if(group.step)addCheck(group.step);
    addCheck(group.quantity);
  }
  // A native circular array also projects its guide circle. In a model
  // bounded only by axial cylinders and their end planes, a true projected
  // circle must have a matching cylindrical face.
  const axialFaces=plan.faces?.length&&plan.faces.every(face=>face.surface_type==='CylinderSurface'?
    close(Math.abs(face.cylinder_axis?.[2]),1):face.surface_type==='PlaneSurface'&&close(Math.abs(face.plane_normal?.[2]),1));
  const isPitchGuide=circle=>axialFaces&&pitchGroups.some(({diameter})=>{
    const pitch=diameter.args.pitch_circle;
    return at(circle.center_mm,[pitch.center_x_mm,pitch.center_y_mm])&&close(circle.diameter_mm,pitch.diameter_mm)&&
      !plan.faces.some(face=>close(face.cylinder_diameter_mm,circle.diameter_mm));
  });
  for(const circle of top.circles){
    if(isPitchHole(circle)||isPitchGuide(circle)||annotatedMouths.has(circle)||threads.circles.has(circle))continue;
    const outer=top.arcs.some(arc=>at(arc.center,circle.center_mm)&&arc.radius>circle.diameter_mm/2+0.5);
    if(outer)holes.push(circle);
    if(displayed.some(c=>at(c.center_mm,circle.center_mm)&&close(c.diameter_mm,circle.diameter_mm)))continue;
    displayed.push(circle);
  }
  const groups=[];
  for(const circle of holes){
    const group=groups.find(g=>close(g[0].diameter_mm,circle.diameter_mm));
    if(group)group.push(circle);else groups.push([circle]);
  }
  const used=new Set(),centerPairs=[];
  const leaderCenters=steps.flatMap(({args})=>args.view===top.name&&args.end_leader?
    [[args.end_leader.center_x_mm,args.end_leader.center_y_mm]]:[]);
  for(const group of groups.filter(g=>g.length>1&&g.length<=8)){
    const a=group[0];
    if(group.some(b=>b!==a&&at(a.center_mm,b.center_mm)))continue;
    if(group.some(b=>!distinct(top.circles,c=>at(c.center_mm,b.center_mm)&&close(c.diameter_mm,b.diameter_mm))))continue;
    const ranked=group.slice().sort((a,b)=>b.center_mm[1]-a.center_mm[1]);
    // Coaxial size groups can use different measured holes from the same group.
    // This leaves the attachment and text exact while avoiding a shared arrow start.
    const target=ranked.find(circle=>!leaderCenters.some(center=>at(center,circle.center_mm)))??ranked[0];
    const [x,y]=target.center_mm;
    leaderCenters.push([x,y]);
    addCheck(add(top,'add_end_leader','end_leader',{center_x_mm:x,center_y_mm:y,diameter_mm:target.diameter_mm,
      angle_deg:x<0?180:0,offset_x_mm:x<0?-24:24,offset_y_mm:8,arrow_style:'filled',
      text:`${group.length} × Ø${Number(target.diameter_mm.toFixed(3))}`}));
    group.forEach(circle=>used.add(circle));
    if(group.length===2)centerPairs.push(group);
  }
  const angles=[45,140,-140,110,160,-120,30,-20];
  const remaining=displayed.filter(circle=>!used.has(circle));
  for(const [index,circle] of remaining.slice(0,8).entries()){
    const atCountersink=counterboreCenters.some(item=>at(item.center,circle.center_mm));
    const angle=atCountersink?(circle.center_mm[0]<-0.001?-35:-145):angles[index];
    addCheck(circular(top,circle.center_mm,circle.diameter_mm,angle,15+5*(index%3)),'Неоднозначная привязка диаметра');
  }
  if(remaining.length>8)omissions.push('Дополнительные диаметры на виде сверху');
  const largestAtCenters=remaining.filter(circle=>!remaining.some(c=>at(c.center_mm,circle.center_mm)&&c.diameter_mm>circle.diameter_mm));
  if(largestAtCenters.length===2)centerPairs.push(largestAtCenters);
  for(const [first,secondCircle] of centerPairs){
    const a=first.center_mm,b=secondCircle.center_mm;
    const axis=close(a[0],b[0])?0:close(a[1],b[1])?1:-1;
    if(axis<0)continue;
    const l=uniqueLine(top,a,first.diameter_mm,axis),r=uniqueLine(top,b,secondCircle.diameter_mm,axis);
    addCheck(between(top,l,r,true,true,Math.abs(a[1-axis]-b[1-axis]),axis===0?-27:-38),'Привязка межосевого размера');
  }
  const localX=second.lines.flatMap(line=>[line.start[0],line.end[0]]);
  for(const side of plan.steppedChannel?.axis===0?[]:[-1,1]){
    const edge=side<0?Math.min(...localX):Math.max(...localX);
    const outlines=second.lines.filter(line=>line.axis===1&&close(line.mid[0],edge)&&line.span<h-0.001&&
      uniqueLine(second,line.mid,line.span,1)===line).sort((a,b)=>b.span-a.span);
    const line=outlines[0];
    if(line)addLine(second,line,side*Math.sign(line.end[1]-line.start[1])*9);
  }
  for(const circle of largestAtCenters.filter(c=>close(c.center_mm[1],0))){
    if(counterboreCenters.some(item=>item.through&&at(item.center,circle.center_mm)))continue;
    const [x]=circle.center_mm;
    const wallX=x+circle.diameter_mm/2;
    const wall=second.lines.filter(line=>line.axis===1&&close(line.mid[0],wallX)&&line.span<h-0.001&&
      uniqueLine(second,line.mid,line.span,1)===line).sort((a,b)=>b.span-a.span)[0];
    if(wall){
      const outerEdge=Math.max(...localX);
      const gap=outerEdge-wall.mid[0];
      // Keep the depth inside the available lane when the outer and inner
      // dimensions start from the same shoulder. Leave room for the number.
      const offset=gap>5&&gap<13?Math.max(2,gap-4):10;
      addLine(second,wall,Math.sign(wall.end[1]-wall.start[1])*offset);
    }
  }
  // A coaxial upper bore stage can look like an open rectangle at an interior
  // shoulder. Require matching solid-side evidence and both full section walls.
  const boreDepths=[];
  if(plan.min&&plan.max){
    const center=plan.min.map((value,i)=>(value+plan.max[i])/2);
    const sectionY=plan.creation?.additional_section?.through_model_point_mm?.[1]??center[1];
    for(const bore of plan.modelFeatures?.bores??[]){
      if((bore.stages?.length??0)<2)continue;
      const upper=bore.stages.at(-1),previous=bore.stages.at(-2);
      if(!previous||!upper.void_above||!(upper.diameter_mm>previous.diameter_mm)||
         !close(upper.z_mm[0],previous.z_mm[1])||!close(bore.center_mm[1],sectionY))continue;
      const x=center[0]-bore.center_mm[0];
      const radius=upper.diameter_mm/2;
      const low=upper.z_mm[0]-center[2],high=upper.z_mm[1]-center[2];
      const find=side=>uniqueLine(second,[x+side*radius,(low+high)/2],high-low,1);
      const left=find(-1),right=find(1);
      if(!left||!right)continue;
      addLine(second,left,Math.sign(left.end[1]-left.start[1])*-15);
      const offsetY=bore.center_mm[1]-center[1];
      const hasTopDiameter=displayed.some(circle=>close(circle.diameter_mm,upper.diameter_mm)&&
        close(circle.center_mm[0],x)&&close(Math.abs(circle.center_mm[1]),Math.abs(offsetY)));
      if(!hasTopDiameter){
        const diameter=between(second,left,right,endAt(left,1,high),endAt(right,1,high),upper.diameter_mm,12);
        if(diameter){
          diameter.args.section_between.prefix='diameter';
          addCheck(diameter);
        }
      }
      boreDepths.push({view:second.name,kind:'counterbore_depth',center_mm:bore.center_mm,diameter_mm:upper.diameter_mm,
        depth_mm:high-low,floor_interval_mm:[x-radius,x+radius],floor_level_mm:low,wall_end_level_mm:high,
        outline_ids:[left.outlineId,right.outlineId]});
      if(bore.kind==='blind_at_sampled_end'){
        const bottom=bore.stages[0];
        const floorZ=bottom.z_mm[0]-center[2];
        const floor=uniqueLine(second,[x,floorZ],bottom.diameter_mm,0);
        const mouthX=x+radius;
        const mouths=second.lines.filter(line=>line.axis===0&&close(line.mid[1],high)&&
          Math.max(line.start[0],line.end[0])>mouthX&&
          (close(line.start[0],mouthX)||close(line.end[0],mouthX))&&
          uniqueLine(second,line.mid,line.span,0)===line);
        if(floor&&mouths.length===1){
          const mouth=mouths[0];
          addCheck(between(second,mouth,floor,endAt(mouth,0,mouthX),
            endAt(floor,0,x+bottom.diameter_mm/2),high-floorZ,26),'Общая глубина ступенчатого канала');
        }
      }
    }
  }
  const channels=[rectangularContours(primary),rectangularContours(second)];
  const lands=counterboreLandAnnotations(primary,plan);
  const features=[...channels.flatMap(channel=>channel.features),...rectangularContours(top).features.filter(feature=>!feature.roof)]
    .filter(feature=>feature.view!==primary||!lands.some(land=>matchesCounterboreProfile(feature,land.profile)));
  const contourFeatures=[...boreDepths];
  for(const land of lands){
    const {annotation,center,radius,entryRadius,bottom,step}=land;
    const {first,second,expected_mm}=annotation.args.contour_extent;
    addCheck(annotation);
    contourFeatures.push({view:primary.name,kind:'counterbore_land_thickness',center_mm:center,diameter_mm:2*radius,
      entry_diameter_mm:2*entryRadius,z_mm:[bottom,step],thickness_mm:expected_mm,
      outline_ids:[first.outline_id,second.outline_id]});
  }
  const coveredPocketProfiles=[];
  const origin=plan.min?.map((value,i)=>(value+plan.max[i])/2);
  const sectionY=plan.creation?.additional_section?.through_model_point_mm?.[1]??origin?.[1];
  const sectionX=plan.creation?.primary_section_point_mm?.[0]??origin?.[0];
  for(const feature of plan.topRectangularCuts??[]){
    const {min_mm:low,max_mm:high,kind}=feature;
    const [x0,y0]=high.map((value,i)=>origin[i]-value);
    const [x1,y1]=low.map((value,i)=>origin[i]-value);
    const width=x1-x0,length=y1-y0;
    const planEdges=[
      uniqueLine(top,[(x0+x1)/2,y0],width,0),uniqueLine(top,[(x0+x1)/2,y1],width,0),
      uniqueLine(top,[x0,(y0+y1)/2],length,1),uniqueLine(top,[x1,(y0+y1)/2],length,1),
    ];
    const label=kind==='rectangular_window'?'Окно':'Карман';
    const site=label+' ('+low.slice(0,2).map((value,i)=>Number(((value+high[i])/2).toFixed(3))).join(', ')+')';
    if(!planEdges.every(Boolean)){
      omissions.push(site+': не подтверждены четыре стороны на виде сверху');
      continue;
    }
    addLine(top,planEdges[0],Math.sign(planEdges[0].end[0]-planEdges[0].start[0])*8);
    const edge=(x0+x1)/2<0?planEdges[2]:planEdges[3];
    const outward=edge===planEdges[2]?-1:1;
    addLine(top,edge,outward*Math.sign(edge.end[1]-edge.start[1])*8);
    const info={kind,view:top.name,width_mm:width,length_mm:length,outline_ids:planEdges.map(line=>line.outlineId)};
    if(kind==='rectangular_pocket'){
      const [floorZ,topZ]=[low[2]-origin[2],high[2]-origin[2]];
      const depth=topZ-floorZ;
      const contains=(coordinate,axis)=>coordinate>low[axis]+.001&&coordinate<high[axis]-.001;
      const projections=[
        {view:second,axis:0,span:[x0,x1],floor:floorZ,mouth:topZ,inside:contains(sectionY,1)},
        {view:primary,axis:1,span:[y0,y1],floor:-floorZ,mouth:-topZ,inside:contains(sectionX,0)},
      ];
      const traces=projections.flatMap(profile=>{
        const {view,axis,span,floor,mouth,inside}=profile;
        if(!inside)return [];
        const point=(along,level)=>axis===0?[along,level]:[level,along];
        const floorLine=uniqueLine(view,point((span[0]+span[1])/2,floor),span[1]-span[0],axis);
        const walls=span.map(value=>uniqueLine(view,point(value,(floor+mouth)/2),depth,1-axis));
        if(!floorLine?.outlineId||!walls.every(wall=>wall?.outlineId))return [];
        return [{...profile,floorId:floorLine.outlineId,wall:walls[1],
          outlineIds:[floorLine.outlineId,...walls.map(wall=>wall.outlineId)]}];
      });
      if(traces.length){
        const {view,axis,wall}=traces[0];
        const dir=1-axis;
        addLine(view,wall,Math.sign(wall.end[dir]-wall.start[dir])*7);
        coveredPocketProfiles.push(...traces);
        info.depth_mm=depth;
        info.section=view.name;
      }else omissions.push(site+': глубина требует разреза через обе стенки');
    }
    contourFeatures.push(info);
  }
  const closed=features.filter(feature=>feature.roof);
  const transverse=closed.filter(feature=>feature.view===primary);
  const longitudinal=closed.filter(feature=>feature.view===second);
  const crossed=plan.crossedChannels;
  let crossingProfiles=null;
  if(crossed){
    const [mx,my,mz]=plan.min.map((v,i)=>(v+plan.max[i])/2);
    const [x0,x1]=crossed.x_interval_mm,[y0,y1]=crossed.y_interval_mm,[z0,z1]=crossed.z_mm;
    const profile=(items,start,end,low,high)=>distinct(items,feature=>feature.floor.axis===0&&
      close(feature.floor.start,start)&&close(feature.floor.end,end)&&close(feature.floor.level,low)&&close(feature.mouth,high));
    const first=profile(transverse,mz-z1,mz-z0,my-y1,my-y0);
    const secondProfile=profile(longitudinal,mx-x1,mx-x0,z0-mz,z1-mz);
    if(first&&secondProfile)crossingProfiles={first,second:secondProfile,widths_mm:[y1-y0,x1-x0],height_mm:z1-z0};
    else omissions.push('Пересекающиеся каналы: два разреза не подтвердили оба прямоугольных сечения');
  }
  const matched=transverse.length===1&&longitudinal.length===1&&
    close(transverse[0].floor.start,-longitudinal[0].mouth)&&
    close(transverse[0].floor.end,-longitudinal[0].floor.level);
  for(const [index,feature] of features.entries()){
    const {view,floor,roof,left,right,mouth}=feature;
    if(coveredPocketProfiles.some(profile=>profile.view===view&&floor.parts.length===1&&
        floor.parts[0].outlineId===profile.floorId))continue;
    const width=floor.end-floor.start,depth=Math.abs(mouth-floor.level);
    if((matched&&feature===longitudinal[0])||feature===crossingProfiles?.second){
      const channel=plan.rectangularChannels?.length===1?plan.rectangularChannels[0]:null;
      if(feature===crossingProfiles?.second||(channel?.open_sides.length===0&&close(width,channel.max_mm[0]-channel.min_mm[0]))){
        const line=wholeRun(roof);
        if(line&&!references.has(key(view,selector(line))))addLine(view,line,-15*Math.sign(line.end[0]-line.start[0]));
        else addCheck(between(view,left.parts[0],right.parts[0],false,false,width,15),'Привязка длины закрытого канала');
      }
      contourFeatures.push({view:view.name,kind:'channel_longitudinal_trace',projected_span_mm:width,
        depth_mm:depth,segment_count:[floor,roof,left,right].reduce((sum,run)=>sum+run.parts.length,0)});
      continue;
    }
    const spacing=15+index*7;
    const widthLine=wholeRun(roof??floor);
    const depthLine=wholeRun(right);
    if(widthLine&&!references.has(key(view,selector(widthLine)))){
      const sign=Math.sign(widthLine.end[floor.axis]-widthLine.start[floor.axis]);
      addLine(view,widthLine,-sign*spacing);
    }else addCheck(between(view,left.parts[0],right.parts[0],false,false,width,spacing),'Привязка ширины прямоугольного контура');
    if(depthLine&&!references.has(key(view,selector(depthLine)))){
      const sign=Math.sign(depthLine.end[1-floor.axis]-depthLine.start[1-floor.axis]);
      addLine(view,depthLine,sign*(spacing+(roof?13:6)));
    }else if(roof){
      const [a,b]=[floor,roof].sort((x,y)=>x.level-y.level);
      addCheck(between(view,a.parts[0],b.parts[0],false,false,depth,spacing+6),'Привязка высоты канала');
    }else addCheck(measureOpenDepth(feature,plan.useContourExtents,spacing+6),'Привязка глубины открытого паза');
    contourFeatures.push({view:view.name,kind:roof?'closed_channel':'open_slot',width_mm:width,depth_mm:depth,
      segment_count:[floor,roof,left,right].filter(Boolean).reduce((sum,run)=>sum+run.parts.length,0)});
  }
  if(crossingProfiles){
    const floor=crossedChannelFloor(crossingProfiles.second,plan);
    addCheck(floor,'Толщина дна поперечных каналов требует отдельного обмера');
    contourFeatures.push({kind:'intersecting_channel_profiles',views:[primary.name,second.name],
      widths_mm:crossingProfiles.widths_mm,height_mm:crossingProfiles.height_mm,
      ...(floor&&{floor_thickness_mm:floor.args.contour_extent.expected_mm})});
  }else if(!plan.steppedChannel&&(matched||(closed.length===1&&closed[0].view!==second))){
    const section=matched?transverse[0]:closed[0];
    addCheck(channelFloor(second,section.floor.end-section.floor.start),'Толщина дна канала требует отдельного обмера');
  }
  let unresolvedContours=channels.flatMap(channel=>channel.unresolved).filter(candidate=>
    !coveredPocketProfiles.some(profile=>candidate.view===profile.view.name&&candidate.missing==='roof_or_opening'&&
      candidate.profile_axis===['x','y'][profile.axis]&&at(candidate.floor_interval_mm,profile.span)&&
      close(candidate.floor_level_mm,profile.floor)&&close(candidate.wall_end_level_mm,profile.mouth)&&
      candidate.outline_ids.length===profile.outlineIds.length&&
      profile.outlineIds.every(id=>candidate.outline_ids.includes(id)))&&
    !boreDepths.some(bore=>candidate.view===bore.view&&candidate.profile_axis==='x'&&
      candidate.missing==='roof_or_opening'&&at(candidate.floor_interval_mm,bore.floor_interval_mm)&&
      close(candidate.floor_level_mm,bore.floor_level_mm)&&close(candidate.wall_end_level_mm,bore.wall_end_level_mm)&&
      bore.outline_ids.every(id=>id&&candidate.outline_ids.includes(id))));
  const blindTraces=[...blindBoreTraces(second,plan),...blindBoreTraces(primary,plan,true)];
  unresolvedContours=unresolvedContours.filter(candidate=>{
    const diameters=lands.flatMap(land=>counterboreSectionDiameter(candidate,second,plan,land)??[]);
    if(diameters.length===1){
      const [annotation]=diameters;
      addCheck(annotation);
      contourFeatures.push({view:second.name,kind:'counterbore_section_diameter',
        diameter_mm:annotation.args.section_between.expected_mm,outline_ids:candidate.outline_ids});
      return false;
    }
    const blind=distinct(blindTraces,trace=>candidate.view===trace.view&&(
      (candidate.missing==='opposite_wall'&&trace.full_walls===1&&candidate.outline_ids.length>=2)||
      (candidate.missing==='roof_or_opening'&&trace.full_walls===2&&candidate.profile_axis===trace.profile_axis&&
       candidate.outline_ids.length===trace.outline_ids.length&&at(candidate.floor_interval_mm,trace.interval)&&
       close(candidate.floor_level_mm,trace.floor)&&close(candidate.wall_end_level_mm,trace.mouth))
    )&&candidate.outline_ids.every(id=>trace.outline_ids.includes(id)));
    if(blind){
      const view=blind.view===primary.name?primary:second;
      const axis=blind.full.axis;
      addLine(view,blind.full,Math.sign(blind.full.end[axis]-blind.full.start[axis])*-15);
      const {full,...trace}=blind;
      if(!contourFeatures.some(item=>item.kind===trace.kind&&item.outline_ids.join()===trace.outline_ids.join()))
        contourFeatures.push(trace);
      return false;
    }
    const shoulder=exteriorShoulder(candidate,second,plan)||
      cylindricalSlotShoulder(candidate,primary,second,top,plan,channels[1].features);
    if(shoulder){
      contourFeatures.push(shoulder);
      return false;
    }
    const intersection=primaryCounterboreTrace(candidate,primary,second,plan,boreDepths,channels[1].features);
    if(intersection)contourFeatures.push(intersection);
    return !intersection;
  });
  if(plan.steppedChannel){
    const profile=plan.steppedChannel;
    const axis=profile.axis;
    const view=axis===0?second:primary;
    const cutAxis=1-axis;
    const cut=axis===0?plan.creation.additional_section.through_model_point_mm:plan.creation.primary_section_point_mm;
    const center=plan.min.map((v,i)=>(v+plan.max[i])/2);
    const inside=(cut??center)[cutAxis]>profile.across_mm[0]&&(cut??center)[cutAxis]<profile.across_mm[1];
    const longitudinal=axis===0?0:1;
    const vertical=1-longitudinal;
    const trace=value=>center[axis]-value;
    const elevation=value=>(axis===0?1:-1)*(value-center[2]);
    const find=(a,b,z)=>{
      const midpoint=[];
      midpoint[longitudinal]=trace((a+b)/2);
      midpoint[vertical]=elevation(z);
      return uniqueLine(view,midpoint,b-a,longitudinal);
    };
    const [start,end]=profile.ends_mm;
    const [firstRoof,lastRoof]=profile.roofs_mm;
    const floor=inside&&find(start,end,profile.floor_mm);
    const first=inside&&find(start,profile.station_mm,firstRoof);
    const last=inside&&find(profile.station_mm,end,lastRoof);
    const stepMid=[];
    stepMid[longitudinal]=trace(profile.station_mm);
    stepMid[vertical]=elevation((firstRoof+lastRoof)/2);
    const riser=inside&&uniqueLine(view,stepMid,Math.abs(lastRoof-firstRoof),vertical);
    if(floor&&first&&last&&riser){
      const width=profile.across_mm[1]-profile.across_mm[0];
      const heights=profile.roofs_mm.map(z=>z-profile.floor_mm);
      const transverse=closed.filter(feature=>feature.view!==view);
      const confirmedHeights=[];
      for(const [i,roof] of [first,last].entries()){
        if(transverse.some(feature=>{
          const span=feature.floor.end-feature.floor.start,depth=Math.abs(feature.mouth-feature.floor.level);
          return (close(span,width)&&close(depth,heights[i]))||(close(depth,width)&&close(span,heights[i]));
        })){
          confirmedHeights.push(heights[i]);
          continue;
        }
        const outerStation=trace(profile.ends_mm[i]);
        const dimension=between(view,floor,roof,endAt(floor,longitudinal,outerStation),endAt(roof,longitudinal,outerStation),
          heights[i],i===0?17:-17);
        addCheck(dimension,'Привязка высоты ступени канала');
        if(dimension)confirmedHeights.push(heights[i]);
      }
      const fromEnd=profile.station_mm-start;
      const location=segment(view,fromEnd,-16,first.mid,longitudinal);
      addCheck(location,'Привязка положения ступени канала');
      const stockBottom=find(start,end,plan.min[2]);
      const bottom=profile.floor_mm-plan.min[2];
      const floorAnchor=trace(start);
      const thickness=stockBottom&&between(view,stockBottom,floor,endAt(stockBottom,longitudinal,floorAnchor),
        endAt(floor,longitudinal,floorAnchor),bottom,24);
      addCheck(thickness,'Толщина дна ступенчатого канала требует отдельного обмера');
      const confirmedLines=new Set([floor,first,last,riser].map(line=>line.outlineId));
      unresolvedContours=unresolvedContours.filter(item=>item.view!==view.name||
        !item.outline_ids.every(id=>confirmedLines.has(id)));
      contourFeatures.push({view:view.name,kind:'stepped_channel',width_mm:width,
        section_heights_mm:confirmedHeights,...(location&&{step_from_start_mm:fromEnd}),...(thickness&&{floor_thickness_mm:bottom})});
    }else omissions.push('Ступенчатый канал: разрез не подтвердил пол, обе высоты и контур ступени');
  }
  unresolvedContours=unresolvedContours.filter(item=>!(plan.sideBoreCoverage??[]).some(covered=>
    item.view===covered.view&&item.outline_ids.every(id=>covered.ids.includes(id))));
  if(unresolvedContours.length){
    const bySection=[['А–А',primary.name],['Б–Б',second.name]].flatMap(([label,name])=>{
      const count=unresolvedContours.filter(item=>item.view===name).length;
      return count?[label+': '+count]:[];
    });
    omissions.push('Неполные контуры требуют отдельного обмера ('+bySection.join(', ')+')');
  }
  if(channels.some(channel=>channel.needsMeasurement&&!channel.unresolved.length))
    omissions.push('Прямоугольные контуры на разрезах требуют отдельного обмера');
  const radii=[];
  const stepped=steppedOutside(top,second,plan);
  if(stepped){
    addCheck(stepped.width,'Линейная ширина фланца');
    addCheck(stepped.diameter,'Диаметр наружной ступени требует отдельного обмера');
  }
  for(const arc of top.arcs){
    if(stepped?.width&&close(arc.radius,stepped.radius)&&at(arc.center,[stepped.center,0]))continue;
    if(!top.circles.some(c=>at(c.center_mm,arc.center)&&c.diameter_mm<2*arc.radius)||radii.some(r=>close(r,arc.radius)))continue;
    const [x,y]=arc.center;
    let outward=Math.abs(y)>0.001?(y>0?90:(x<0?-120:-60)):(x>0?12:168);
    if(arc.middle){
      const {start,forward,span}=arcSweep(arc);
      const direction=forward?1:-1;
      const position=turn(direction*(outward*Math.PI/180-start));
      if(position>span){
        outward=turn(start+direction*span/2)*180/Math.PI;
      }
    }
    addCheck(radial(top,a=>at(a.center,arc.center)&&at(a.start,arc.start)&&at(a.end,arc.end),outward,y<0?6:10));
    radii.push(arc.radius);
  }
  return {steps,omissions:[...new Set(omissions)],contourFeatures,countersinkFeatures,threadFeatures:threads.features,
    unresolvedContours};
}

export function modelSpaceView(view){
  const scale=view.scale??1;
  if(scale===1)return view;
  const point=p=>p?.map(value=>value/scale);
  return {...view,contours:view.contours.map(contour=>{
    const line=contour.line_in_projection_page_mm,arc=contour.arc_in_projection_page_mm;
    const circle=contour.circle_in_projection_page_mm;
    return {...contour,
      ...(line&&{line_in_projection_page_mm:{start:point(line.start),end:point(line.end)}}),
      ...(arc&&{arc_in_projection_page_mm:{...arc,center:point(arc.center),start:point(arc.start),middle:point(arc.middle),end:point(arc.end),radius:arc.radius/scale}}),
      ...(circle&&{circle_in_projection_page_mm:{center_mm:point(circle.center_mm),diameter_mm:circle.diameter_mm/scale}}),
      ...(contour.attachment_points&&{attachment_points:contour.attachment_points.map(p=>({...p,position:point(p.position)}))})};
  })};
}

export function planSideBoreViews(plan){
  const sides=[];
  const boreFaces=sideBoreFaces(plan);
  if(!boreFaces.length||!plan.creation.additional_section)return sides;
  const [w,d,h]=plan.size,scale=plan.creation.view_scale??1;
  const a4=plan.creation.sheet_format==='A4',right=a4?205:415;
  const positions=a4?[[65,228],[65,65],[145,80]]:[[103,225],[103,55],[195,228],[195,73]];
  const parts=[
    {id:'base-view',bounds_mm:box(plan.creation.end_position_mm,w*scale,d*scale)},
    {id:'section-primary',bounds_mm:box(plan.creation.section_position_mm,h*scale,d*scale,19)},
    {id:'second-cut',bounds_mm:box(plan.creation.additional_section.position_mm,w*scale,h*scale,9)}];
  if(plan.creation.junction_section)parts.push({id:'channel-junction',
    bounds_mm:box(plan.creation.junction_section.position_mm,w*scale,h*scale,9)});
  for(const axis of ['X','Y']){
    const bores=boreFaces.filter(face=>face.bore_axial_axis===axis);
    if(!bores.length)continue;
    const needed=new Set(bores.filter(face=>!(face.bore_axis_void_above&&face.bore_axis_void_below))
      .map(face=>face.bore_axis_void_above?'positive':'negative'));
    if(!needed.size)needed.add('positive');
    for(const side of needed){
      const id=sideViewName({axis,side});
      for(const position_mm of positions){
        const view={id,bounds_mm:box(position_mm,(axis==='X'?d:w)*scale,h*scale)};
        if(checkDrawingLayout({sheet:[20,5,right,292],clearance_mm:5,
            reserved:[{id:'title',bounds_mm:[right-185,5,right,60]}],views:[...parts,view]}).has_conflicts)continue;
        parts.push(view);sides.push({axis,side,position_mm});
        break;
      }
    }
  }
  return sides;
}

const sideViewName=({axis,side})=>'side-'+axis.toLowerCase()+'-'+side;
function sideBoreFaces(plan){
  const result=[];
  for(const face of plan.faces??[]){
    const axis=['X','Y'].indexOf(face.bore_axial_axis);
    const center=face.cylinder_axis_origin_mm,span=face.bore_axial_span_mm;
    if(axis<0||!Array.isArray(span)||span.length!==2||!span.every(Number.isFinite)||span[1]<=span[0]||
      !Array.isArray(center)||center.length!==3||!center.every(Number.isFinite)||
      !Number.isFinite(face.cylinder_diameter_mm)||face.cylinder_diameter_mm<=0||
      !(face.bore_axis_void_above||face.bore_axis_void_below))continue;
    if(!result.some(other=>other.bore_axial_axis===face.bore_axial_axis&&
      close(other.cylinder_diameter_mm,face.cylinder_diameter_mm)&&at(other.bore_axial_span_mm,span)&&
      center.every((value,i)=>i===axis||close(value,other.cylinder_axis_origin_mm[i]))&&
      other.bore_axis_void_below===face.bore_axis_void_below&&other.bore_axis_void_above===face.bore_axis_void_above))
      result.push(face);
  }
  return result;
}

function worldToView(view,point,origin){
  const basis=view.projected_world_axes;
  if(!Array.isArray(basis)||basis.length!==3||basis.some(p=>!Array.isArray(p)||p.length!==2||
    p.some(n=>!Number.isFinite(n))))return null;
  const unit=Math.max(...basis.map(length));
  if(!(unit>0))return null;
  return [0,1].map(i=>basis.reduce((sum,b,j)=>sum+b[i]*(point[j]-origin[j])/unit,0));
}

function sideBoreDimensions(layout,plan){
  const steps=[],omissions=[],covered=[];
  if(!plan.min||!plan.max)return {steps,omissions,covered};
  const origin=plan.min.map((value,i)=>(value+plan.max[i])/2);
  const creation=plan.creation??{};
  const views=creation.side_views??[];
  for(const face of sideBoreFaces(plan)){
    const axis=face.bore_axial_axis,world=face.cylinder_axis_origin_mm,diameter=face.cylinder_diameter_mm;
    const mark='Ø'+Number(diameter.toFixed(4))+' по '+axis;
    const choices=views.filter(view=>view.axis===axis&&
      (view.side==='positive'?face.bore_axis_void_above:face.bore_axis_void_below));
    const actual=choices.flatMap(settings=>{
      const view=layout.views.find(v=>v.name===sideViewName(settings)&&v.contours?.length);
      if(!view)return [];
      const center=worldToView(view,world,origin);
      if(!center)return [];
      const angle=center[0]<0?135:45;
      const annotation=circular(describeView(modelSpaceView(view)),center,diameter,angle,14);
      return annotation?[annotation]:[];
    })[0];
    if(actual)steps.push(actual);
    else omissions.push('Диаметр бокового отверстия '+mark+' требует видимого круглого контура.');

    if(face.bore_axis_void_above&&face.bore_axis_void_below)continue;
    const section=layout.views.find(view=>view.name===(axis==='X'?'second-cut':'section-primary'));
    const settings=axis==='X'?creation.additional_section?.through_model_point_mm:creation.primary_section_point_mm;
    const cutAxis=axis==='X'?1:0;
    const match=settings&&close(settings[cutAxis],world[cutAxis])&&section?.contours?.length
      ?sideBoreDepth(section,face,origin):null;
    if(match){steps.push(match.step);covered.push(match.coverage);}
    else omissions.push('Глубина бокового отверстия '+mark+' требует разреза через ось канала.');
  }
  return {steps,omissions,covered};
}

function sideBoreDepth(section,face,origin){
  const coordinate=face.bore_axial_axis==='X'?0:1;
  const ends=face.bore_axial_span_mm;
  const floor=face.bore_axis_void_above?ends[0]:ends[1];
  const radius=face.cylinder_diameter_mm/2;
  const points=ends.map(value=>[-1,1].map(side=>worldToView(section,
    face.cylinder_axis_origin_mm.map((n,i)=>i===coordinate?value:i===2?n+side*radius:n),origin)));
  if(points.flat().some(p=>!p))return null;
  const view=describeView(modelSpaceView(section));
  const fromEndpoints=(start,end)=>distinct(view.lines,line=>(at(line.start,start)&&at(line.end,end))||
                                                           (at(line.end,start)&&at(line.start,end)));
  const walls=[0,1].map(side=>fromEndpoints(points[0][side],points[1][side]));
  const floorPoints=points[floor===ends[0]?0:1];
  const closing=fromEndpoints(floorPoints[0],floorPoints[1]);
  if(!closing||walls.some(wall=>!wall?.outlineId||wall.axis<0))return null;
  const support=walls[0];
  const annotation=segment(view,support.span,-16,support.mid,support.axis);
  return annotation&&{step:annotation,coverage:{view:view.name,ids:[...walls,closing].map(line=>line.outlineId)}};
}

export function compileDrawingAnnotations(layout,plan){
  const source=plan.axialBushing
    ?['end_view','section'].map(role=>distinct(layout.views,view=>view.role===role))
    :['base-view','section-primary','second-cut'].map(name=>layout.views.find(view=>view.name===name));
  if(source.some(view=>!view?.contours?.length))return null;
  const views=source.map(modelSpaceView);
  if(views.some(view=>!view?.contours?.length))return null;
  const [top,primary,second]=views.map(describeView);
  const hexagons=hexagonFlats(top);
  const side=sideBoreDimensions(layout,plan);
  let result;
  if(plan.axialBushing){
    const {outer_diameter_mm:outer,inner_diameter_mm:inner,height_mm:height}=plan.axialBushing;
    result={steps:[circular(top,[0,0],inner,45,22),circular(top,[0,0],outer,135,10),
      segment(primary,height,-10,[0,outer/2],0)],omissions:[]};
  }else if(plan.kind==='ribbed_support'){
    result={steps:supportAnnotations(top,primary,second,plan.factor),
      omissions:hexagons.length?[]:['Самостоятельный размер шестигранного гнезда']};
  }else result=genericAnnotations(top,primary,second,{...plan,sideBoreCoverage:side.covered},views[0]);
  result.steps.push(...hexagons);
  result.steps.push(...side.steps);
  result.omissions.push(...side.omissions);
  if(plan.useKeywayDimensions){
    const keyways=keywayAnnotations(top,views[0],plan.useKeywayDiameter);
    result.steps.push(...keyways.steps);
    if(keyways.features.length)result.keywayFeatures=keyways.features;
  }
  if(plan.useSectionChamfers&&second&&plan.kind!=='ribbed_support'){
    const sections=[primary,second].map(sectionChamferAnnotations);
    for(const item of sections){
      result.steps.push(...item.steps);
      for(const feature of item.features){
        if(!feature.has_width_support)result.omissions.push(`Ширина фаски на разрезе ${feature.view} требует двух характерных точек`);
      }
    }
    result.chamferFeatures=sections.flatMap(item=>item.features);
  }
  if(!result.steps.every(Boolean))return null;
  if(plan.crossedChannels){
    const junction=layout.views.find(view=>view.name==='channel-junction'&&view.contours?.length);
    if(junction){
      const trace=describeView(modelSpaceView(junction));
      const [low,high]=plan.crossedChannels.z_mm;
      const centerZ=(plan.min[2]+plan.max[2])/2;
      const centerX=(plan.min[0]+plan.max[0])/2;
      const [x0,x1]=plan.crossedChannels.x_interval_mm;
      const middleSpan=x1-x0;
      const x=centerX-(x0+x1)/2;
      const floor=uniqueLine(trace,[x,low-centerZ],middleSpan,0);
      const roof=uniqueLine(trace,[x,high-centerZ],middleSpan,0);
      if(floor&&roof&&plan.junctionVoidVerified)
        result.junctionEvidence={view:junction.name,through_model_point_mm:plan.creation.junction_section.through_model_point_mm,
          clear_opening_mm:high-low,outline_ids:[floor.outlineId,roof.outlineId]};
    }
    if(!result.junctionEvidence)result.omissions.push(junction?'Контуры разреза В–В не подтвердили проход через узел каналов':
      'Разрез через узел каналов не поместился или не поддерживается мостом');
  }
  const scale=plan.creation?.view_scale??1;
  if(scale!==1){
    for(const {args} of result.steps){
      for(const settings of Object.values(args).filter(value=>typeof value==='object')){
        for(const key of ['offset_mm','offset_x_mm','offset_y_mm']){
          if(settings[key]!==undefined)settings[key]*=scale;
        }
      }
      if(scale<1&&args.end_diameter)args.end_diameter.offset_mm=Math.max(14,args.end_diameter.offset_mm);
    }
  }
  result.contourMeasurements=views.flatMap(view=>view.contours.filter(usable).flatMap(contour=>{
      const line=contour.line_in_projection_page_mm,arc=contour.arc_in_projection_page_mm;
      const circle=contour.circle_in_projection_page_mm;
      const source={view:view.name,outline_id:contour.outline_id};
      if(line)return [{...source,length_mm:length(minus(line.end,line.start)),start_mm:line.start,end_mm:line.end}];
      if(arc)return [{...source,radius_mm:arc.radius,center_mm:arc.center,start_mm:arc.start,end_mm:arc.end,
        ...(arc.middle&&{arc_length_mm:arc.radius*arcSweep(arc).span})}];
      if(circle)return [{...source,diameter_mm:circle.diameter_mm,center_mm:circle.center_mm}];
      return [];
  }));
  return result;
}
