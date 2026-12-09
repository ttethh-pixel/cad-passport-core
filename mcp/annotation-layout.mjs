import {modelSpaceView} from './drawing-batch.mjs';
import {arcSweep,turn} from './circular-arc.mjs';

const add=(a,b)=>a.map((n,i)=>n+b[i]);
const sub=(a,b)=>a.map((n,i)=>n-b[i]);
const mul=(a,k)=>a.map(n=>n*k);
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1];
const normal=([x,y])=>[-y,x];
const magnitude=([x,y])=>Math.hypot(x,y);
const mid=(a,b)=>mul(add(a,b),0.5);
const clearance=0.55;
const frameInkAllowance=3;
const unit=degrees=>[Math.cos(degrees*Math.PI/180),Math.sin(degrees*Math.PI/180)];
const lengthText=n=>String(Number(n.toFixed(2))).replace('.',',');
const box=(point,x,y,halfWidth,halfHeight)=>[
  add(point,add(mul(x,-halfWidth),mul(y,-halfHeight))),
  add(point,add(mul(x,halfWidth),mul(y,-halfHeight))),
  add(point,add(mul(x,halfWidth),mul(y,halfHeight))),
  add(point,add(mul(x,-halfWidth),mul(y,halfHeight))),
];
const text=(point,label,axis=[1,0])=>({
  type:'text',
  points:box(point,axis,normal(axis),Math.max(2.6,[...label].length*1.2),2.2),
});
const stroke=(type,a,b)=>({type,points:[a,b]});
const arrow=(tip,axis)=>({type:'arrow',points:[
  tip,add(tip,add(mul(axis,3),mul(normal(axis),0.65))),
  add(tip,add(mul(axis,3),mul(normal(axis),-0.65))),
]});

function contacts(first,second,gap=clearance){
  const axes=[...first.points.map((p,i)=>normal(sub(first.points[(i+1)%first.points.length],p))),
    ...second.points.map((p,i)=>normal(sub(second.points[(i+1)%second.points.length],p)))];
  // A pair of parallel or collinear segments also needs a test along their length.
  if(first.points.length===2&&second.points.length===2)
    axes.push(sub(first.points[1],first.points[0]),sub(second.points[1],second.points[0]));
  return axes.every(axis=>{
    const length=magnitude(axis);
    if(length<1e-8)return true;
    const a=first.points.map(p=>dot(p,axis)),b=second.points.map(p=>dot(p,axis));
    return Math.min(Math.max(...a),Math.max(...b))+gap*length>=Math.max(Math.min(...a),Math.min(...b));
  });
}
const critical=part=>part.type==='text'||part.type==='arrow'||part.type==='leader';
function sharedDatum(head,line,ownParts){
  if(head.type!=='arrow'||line.type!=='extension')return false;
  const [start,end]=line.points;
  const [tip,left,right]=head.points;
  const direction=sub(end,start);
  const across=mul(normal(direction),1/magnitude(direction));
  const distance=p=>dot(sub(p,start),across);
  if(Math.abs(distance(tip))>1e-5||distance(left)*distance(right)<=0)return false;
  return ownParts.some(part=>part.type==='extension'&&
    part.points.every(p=>Math.abs(distance(p))<1e-5));
}

function conflicts(first,second){
  return first.flatMap(a=>second.flatMap(b=>{
    const relevant=b.type==='keepout'||(b.type==='centerline'?a.type==='text':critical(a)||critical(b));
    const obstacle=a.curvedLabel&&b.withInkAllowance?b.withInkAllowance:b;
    const gap=a.callout&&b.callout?4:clearance;
    return relevant&&contacts(a,obstacle,gap)&&!sharedDatum(a,b,first)&&!sharedDatum(b,a,second)?
      [[a.type,b.type]]:[];
  }));
}

function lineFor(view,selector){
  const matches=view.contours.flatMap(c=>{
    const line=c.line_in_projection_page_mm;
    if(!line||(c.service&&!c.from_model_operation))return [];
    const [x,y]=mid(line.start,line.end);
    if(Math.abs(x-selector.mid_x_mm)>0.001||Math.abs(y-selector.mid_y_mm)>0.001||
       Math.abs(magnitude(sub(line.start,line.end))-selector.length_mm)>0.001)return [];
    if(selector.direction==='horizontal'&&Math.abs(line.start[1]-line.end[1])>0.001)return [];
    if(selector.direction==='vertical'&&Math.abs(line.start[0]-line.end[0])>0.001)return [];
    return [line];
  });
  return matches.length===1?matches[0]:null;
}

function extentPoint(view,anchor,axis){
  const outline=view.contours.find(c=>c.outline_id===anchor.outline_id);
  if(anchor.kind==='point')return outline?.attachment_points?.find(p=>p.id===anchor.point_id)?.position;
  const arc=outline?.arc_in_projection_page_mm;
  if(arc)return add(arc.center,mul(axis,arc.radius*(anchor.side==='min'?-1:1)));
}

function linearGeometry(kind,args,view,origin){
  let a,b,axis,value;
  if(kind==='section_linear'){
    const line=lineFor(view,args);
    if(!line)return null;
    ({start:a,end:b}=line);
    const difference=sub(b,a);
    axis=mul(difference,1/magnitude(difference));
    value=args.length_mm;
  }else if(kind==='section_between'){
    const first=lineFor(view,args.first),second=lineFor(view,args.second);
    if(!first||!second)return null;
    a=first[args.first.end?'end':'start'];
    b=second[args.second.end?'end':'start'];
    value=args.expected_mm;
    const direction=sub(first.end,first.start);
    const parallel=mul(direction,1/magnitude(direction));
    const perpendicular=mul(normal(parallel),-1);
    const separation=sub(b,a);
    axis=Math.abs(Math.abs(dot(separation,perpendicular))-value)<0.001?perpendicular:mul(parallel,-1);
    if(Math.abs(Math.abs(dot(separation,axis))-value)>0.001)return null;
  }else{
    axis=args.axis==='x'?[1,0]:[0,1];
    a=extentPoint(view,args.first,axis);
    b=extentPoint(view,args.second,axis);
    if(!a||!b)return null;
    value=args.expected_mm;
  }
  const across=normal(axis);
  a=mul(a,view.scale);
  b=mul(b,view.scale);
  const q=add(a,mul(across,-(args.offset_mm??0)));
  const r=add(q,mul(axis,dot(sub(b,a),axis)));
  const [at,to]=dot(sub(r,q),axis)>=0?[q,r]:[r,q];
  const readable=axis[0]<-0.01||axis[1]<-0.99?mul(axis,-1):axis;
  const label=(args.prefix==='diameter'?'Ø':'')+lengthText(value);
  const outside=magnitude(sub(r,q))<2*3+label.length*2.4;
  const insideArrow=outside?-1:1;
  return [text(add(add(origin,mid(q,r)),mul(normal(readable),2.7)),label,readable),
    arrow(add(origin,at),mul(axis,insideArrow)),arrow(add(origin,to),mul(axis,-insideArrow)),
    stroke('dimension',add(origin,q),add(origin,r)),
    ...[[a,q],[b,r]].filter(([p,s])=>magnitude(sub(p,s))>0.01)
      .map(([p,s])=>stroke('extension',add(origin,p),add(origin,s)))];
}

function curvedGeometry(kind,args,origin,scale){
  const center=add(origin,mul([args.center_x_mm,args.center_y_mm],scale));
  const axis=unit(args.angle_deg);
  const radius=(args.radius_mm??args.diameter_mm/2)*scale;
  const tip=add(center,mul(axis,radius));
  if(kind==='end_leader'){
    const offset=[args.offset_x_mm,args.offset_y_mm];
    if(magnitude(offset)<1)return null;
    const shelf=add(tip,offset);
    const side=Math.sign(offset[0])||1;
    const width=Math.max(5,[...args.text].length*2.4);
    return [arrow(tip,mul(offset,1/magnitude(offset))),stroke('leader',tip,shelf),
      stroke('leader',shelf,add(shelf,[side*width,0])),
      text(add(shelf,[side*width/2,2.6]),args.text)].map(part=>({...part,callout:true}));
  }
  const label=(kind==='end_radial'?'R':'Ø')+lengthText(args.radius_mm??args.diameter_mm);
  const outward=args.placement==='opposite'?mul(axis,-1):axis;
  const position=add(center,mul(outward,radius+Math.max(2,args.offset_mm)));
  const heads=[arrow(tip,axis)];
  if(kind==='end_diameter')heads.push(arrow(add(center,mul(axis,-radius)),mul(axis,-1)));
  return [{...text(add(position,[0,2.2]),label),curvedLabel:true},...heads,stroke(kind==='end_radial'?'leader':'dimension',tip,position)];
}

function pitchStepGeometry(args,view,origin){
  const [first,second]=args.outlines.slice(0,2).map(id=>
    view.contours.find(contour=>contour.outline_id===id)?.circle_in_projection_page_mm?.center_mm);
  if(!first||!second)return null;
  const center=[args.center_x_mm,args.center_y_mm];
  const [x,y]=sub(first,center);
  const start=Math.atan2(y,x)*180/Math.PI;
  const sheetCenter=add(origin,mul(center,view.scale));
  const radius=args.diameter_mm*view.scale/2+args.offset_mm;
  const point=(angle,distance=radius)=>add(sheetCenter,mul(unit(angle),distance));
  const count=Math.ceil(args.expected_deg/12);
  const angles=Array.from({length:count+1},(_,i)=>start+i*args.expected_deg/count);
  const end=angles.at(-1);
  const middle=(start+end)/2;
  const tangent=normal(unit(middle));
  return [text(point(middle,radius+2.8),lengthText(args.expected_deg)+'°',tangent[0]<0?mul(tangent,-1):tangent),
    arrow(point(start),normal(unit(start))),arrow(point(end),mul(normal(unit(end)),-1)),
    stroke('extension',add(origin,mul(first,view.scale)),point(start)),
    stroke('extension',add(origin,mul(second,view.scale)),point(end)),
    ...angles.slice(1).map((angle,i)=>stroke('dimension',point(angles[i]),point(angle)))];
}

function candidates(kind,args,refineClearance,arc){
  const options=[args];
  if(kind==='end_leader'){
    for(const distance of [7,14,21,28]){
      for(const side of [1,-1])options.push({...args,offset_y_mm:args.offset_y_mm+side*distance});
      for(const side of [1,-1])options.push({...args,offset_x_mm:args.offset_x_mm+side*distance});
    }
    for(const angle of [25,-25,50,-50,80,-80])
      for(const height of [0,8,-8,16,-16])
        options.push({...args,angle_deg:args.angle_deg+angle,offset_y_mm:args.offset_y_mm+height});
  }else if(kind.startsWith('end_')){
    for(const distance of [6,12,18,24])options.push({...args,offset_mm:args.offset_mm+distance});
    if(kind==='end_radial'&&arc&&args.placement!=='opposite'){
      const {start,forward,span}=arcSweep(arc);
      for(const delta of [20,-20,40,-40,65,-65,90,-90]){
        const angle=args.angle_deg+delta;
        const position=turn((forward?1:-1)*(angle*Math.PI/180-start));
        if(position<0.03||position>span-0.03)continue;
        for(const distance of [0,6,12])options.push({...args,angle_deg:angle,offset_mm:args.offset_mm+distance});
      }
    }
    if(kind==='end_diameter')for(const angle of [20,-20,40,-40,65,-65,90,-90])
      for(const distance of [0,8,16])
        options.push({...args,angle_deg:args.angle_deg+angle,offset_mm:args.offset_mm+distance});
  }else{
    const offset=args.offset_mm??0;
    for(const distance of [5,10,15,20,27,34,42]){
      const sign=Math.sign(offset)||1;
      options.push({...args,offset_mm:offset+sign*distance});
      if(distance<Math.abs(offset)-3)options.push({...args,offset_mm:offset-sign*distance});
    }
    if(refineClearance){
      const seen=new Set(options.map(option=>option.offset_mm));
      const sign=Math.sign(offset)||1;
      for(let distance=1;distance<=42&&distance<Math.abs(offset)-3;distance++){
        const nearer=offset-sign*distance;
        if(!seen.has(nearer))options.push({...args,offset_mm:nearer});
      }
    }
  }
  return options;
}

function frameContacts(parts,frame){
  return parts.filter(part=>{
    // T-FLEX rendered ink can extend beyond the predicted critical strokes.
    const margin=critical(part)?frameInkAllowance:0;
    return part.points.some(([x,y])=>x<frame[0]+margin||x>frame[2]-margin||
      y<frame[1]+margin||y>frame[3]-margin);
  });
}

function report(items,obstacles,frame){
  const intersections=[];
  for(const [index,item] of items.entries()){
    for(const other of [...obstacles,...items.slice(0,index)]){
      const components=conflicts(item.parts,other.parts);
      if(components.length)intersections.push({annotations:[item.id,other.id],components});
    }
    for(const part of frameContacts(item.parts,frame))
      intersections.push({annotations:[item.id,'sheet-frame'],components:[[part.type,'frame']]});
  }
  return intersections;
}

function localOutlineBounds(view){
  const points=view.contours.flatMap(contour=>{
    if(contour.service&&!contour.from_model_operation)return [];
    const line=contour.line_in_projection_page_mm;
    const arc=contour.arc_in_projection_page_mm;
    const circle=contour.circle_in_projection_page_mm;
    if(line)return [line.start,line.end];
    if(arc)return [arc.start,arc.middle,arc.end].filter(Boolean);
    if(circle)return [sub(circle.center_mm,[circle.diameter_mm/2,circle.diameter_mm/2]),
      add(circle.center_mm,[circle.diameter_mm/2,circle.diameter_mm/2])];
    return [];
  });
  if(!points.length)return null;
  return [0,1].map(i=>[Math.min(...points.map(p=>p[i])),Math.max(...points.map(p=>p[i]))]);
}

function keepsExternalLine(base,variant,bounds,origin){
  const [original,replacement]=[base,variant].map(parts=>parts.find(p=>p.type==='dimension'));
  if(!original||!replacement||!bounds)return true;
  return bounds.every(([low,high],axis)=>{
    const [before,after]=[original,replacement].map(line=>line.points.map(p=>p[axis]-origin[axis]));
    if(Math.max(...before)<low-1)return Math.max(...after)<low-1;
    if(Math.min(...before)>high+1)return Math.min(...after)>high+1;
    return true;
  });
}

export function placeDrawingAnnotations(steps,layout,creation){
  const frame=layout.frame_bounds_candidate?.bounds_mm??layout.sheet_bounds_mm;
  if(!Array.isArray(frame)||frame.length!==4||!frame.every(Number.isFinite))return {steps,evidence:{status:'unavailable'}};
  const origin={'base-view':creation.end_position_mm,'section-primary':creation.section_position_mm,
    ...(creation.additional_section&&{[creation.additional_section.name]:creation.additional_section.position_mm}),
    ...(creation.junction_section&&{'channel-junction':creation.junction_section.position_mm})};
  if(!creation.additional_section){
    for(const view of layout.views){
      if(view.role==='end_view')origin[view.name]=creation.end_position_mm;
      if(view.role==='section')origin[view.name]=creation.section_position_mm;
    }
  }
  const obstacles=(layout.labels??[]).flatMap((label,index)=>
    label.position_mm?.every(Number.isFinite)?[{id:'caption-'+index,parts:[text(label.position_mm,label.text)]}]:[]);
  for(const mark of layout.section_marks??[]){
    const points=mark.points_mm??[];
    if(points.length<2)continue;
    const ends=[points[0],points.at(-1)];
    if(!ends.every(point=>point?.length===2&&point.every(Number.isFinite)))continue;
    const delta=sub(ends[1],ends[0]);
    const span=magnitude(delta);
    if(span<0.001)continue;
    const axis=mul(delta,1/span);
    // The rendered arrow and its letter extend beyond the reported trace endpoint.
    obstacles.push({id:mark.object_id,parts:ends.map((point,i)=>({
      type:'reserved',points:box(add(point,mul(axis,i===0?-10:10)),axis,normal(axis),13,14),
    }))});
  }
  const title=layout.title_block_bounds_candidate?.bounds_mm;
  if(title?.length===4){
    const [x,y,r,t]=title;
    // Native diameter and radius labels can extend beyond the estimated ink.
    const margin=frameInkAllowance;
    obstacles.push({id:'title-block',parts:[{type:'keepout',points:[[x,y],[r,y],[r,t],[x,t]],
      withInkAllowance:{points:[[x-margin,y-margin],[r+margin,y-margin],[r+margin,t+margin],[x-margin,t+margin]]}}]});
  }
  for(const [index,{args:{view,pitch_circle:circle}}] of steps.entries()){
    if(!circle?.show_centerline||!origin[view])continue;
    const scale=layout.views.find(item=>item.name===view)?.scale;
    if(![0.5,1,2].includes(scale))continue;
    const center=add(origin[view],mul([circle.center_x_mm,circle.center_y_mm],scale));
    const radius=circle.diameter_mm*scale/2;
    const points=Array.from({length:48},(_,i)=>add(center,mul(unit(i*7.5),radius)));
    obstacles.push({id:`pitch-centerline-${index+1}`,parts:points.map((point,i)=>
      stroke('centerline',point,points[(i+1)%points.length]))});
  }
  const unassessed=[];
  const groups=steps.flatMap((step,index)=>{
    const {view,...settings}=step.args;
    const [kind,args]=Object.entries(settings)[0];
    const source=layout.views.find(item=>item.name===view);
    if(![0.5,1,2].includes(source?.scale)||!origin[view]||kind==='section_angular'){
      unassessed.push(index+1);
      return [];
    }
    const modelView=modelSpaceView(source);
    const radialArcs=kind==='end_radial'?modelView.contours.flatMap(contour=>{
      const arc=contour.arc_in_projection_page_mm;
      if(!arc?.middle||(contour.service&&!contour.from_model_operation))return [];
      return [[arc.center,[args.center_x_mm,args.center_y_mm]], [arc.start,[args.start_x_mm,args.start_y_mm]],
        [arc.end,[args.end_x_mm,args.end_y_mm]]].every(([a,b])=>magnitude(sub(a,b))<0.001)&&
        Math.abs(arc.radius-args.radius_mm)<0.001?[arc]:[];
    }):[];
    const geometryKind=kind==='pitch_circle'?'end_diameter':kind;
    const geometry=candidate=>geometryKind.startsWith('end_')?curvedGeometry(geometryKind,candidate,origin[view],source.scale):
      kind==='pitch_step'?pitchStepGeometry(candidate,modelView,origin[view]):linearGeometry(kind,candidate,modelView,origin[view]);
    const original=geometry(args);
    const keepout=obstacles.find(item=>item.id==='title-block');
    const refineClearance=original&&(frameContacts(original,frame).length>0||
      keepout&&conflicts(original,keepout.parts).length>0);
    const variants=candidates(geometryKind,args,refineClearance,radialArcs.length===1?radialArcs[0]:null).flatMap(candidate=>{
      const parts=candidate===args?original:geometry(candidate);
      return parts?[{id:index+1,parts,step:{...step,args:{view,[kind]:candidate}}}]:[];
    });
    if(!variants.length){
      unassessed.push(index+1);
      return [];
    }
    if(geometryKind.startsWith('end_')||kind==='pitch_step')return [variants];
    const bounds=localOutlineBounds(source);
    return [variants.filter(variant=>keepsExternalLine(variants[0].parts,variant.parts,bounds,origin[view]))];
  });
  const selected=groups.map(group=>group[0]);
  const before=report(selected,obstacles,frame);
  for(let pass=0;pass<3;pass++){
    let changed=false;
    for(const [index,group] of groups.entries()){
      const others=[...obstacles,...selected.filter((_,i)=>i!==index)];
      const score=item=>report([item],others,frame).reduce((cost,conflict)=>
        cost+(conflict.annotations.includes('title-block')||conflict.annotations.includes('sheet-frame')?100:1),0);
      const current=selected[index];
      let best=current,bestScore=score(current);
      if(bestScore===0)continue;
      for(const candidate of group){
        const count=score(candidate);
        if(count>=bestScore)continue;
        best=candidate;
        bestScore=count;
        if(count===0)break;
      }
      selected[index]=best;
      changed||=best!==current;
    }
    if(!changed)break;
  }
  const adjusted=steps.slice();
  for(const item of selected)adjusted[item.id-1]=item.step;
  return {steps:adjusted,evidence:{
    status:'estimated_preflight',assessed:groups.length,unassessed,
    before,after:report(selected,obstacles,frame),
    adjusted_operations:selected.filter((item,i)=>item!==groups[i][0]).map(item=>item.id),
  }};
}
