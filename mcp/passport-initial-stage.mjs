import {scopedAxialPassportSection} from './axial-section-plan.mjs';
import {declaredCadBasis,mm,observed,rectangularStockGeometry} from './passport-geometry.mjs';

const extents=['length','width','thickness'];

export function initialPassportStage(record) {
  const {body,audit,revision,drawing_id}=record;
  if (!(revision>=2) || !audit || !body?.passport) return null;
  const axial=scopedAxialPassportSection(record);
  if (axial) return {scope:'axial_base',feature_id:axial.feature_id,drawing_id,revision};
  const base=body.features?.find(feature=>feature.id==='base');
  const allowAssumptions=body.allow_assumptions===true;
  const passport=body.passport;
  const views=new Map(passport.views.map(view=>[view.id,view]));
  const issues=[...audit.missing,...audit.uncertain,...audit.issues];
  const reviewed=feature=>feature?.view_ids?.length&&feature.view_ids.every(id=>{
    const view=views.get(id);
    return view?.reviewed&&['view','section','detail'].includes(view.kind);
  })&&!issues.some(issue=>issue.feature_id===feature.id||
    issue.code==='FEATURE_VIEW_MISSING'&&issue.id===feature.id);
  const nominal=(feature,key,value)=>feature.parameters[key]?.requirement_ids?.some(id=>
    (passport.source_requirements??[]).some(row=>row.id===id&&row.feature_id===feature.id&&row.expected_value===value));
  if(!reviewed(base))return null;

  if(observed(base,'shape','rounded_rectangle')&&declaredCadBasis(base,'centered_xy_bottom_z')){
    const size_mm=extents.map(key=>mm(base,key,allowAssumptions));
    const radius_mm=mm(base,'radius',allowAssumptions);
    const [length,width,thickness]=size_mm;
    if(![...size_mm,radius_mm].every(value=>Number.isFinite(value)&&value>0)||
       !(radius_mm<Math.min(length,width)/2)||
       !extents.every((key,i)=>nominal(base,key,size_mm[i]))||!nominal(base,'radius',radius_mm))return null;
    const result={scope:'rounded_hex_base',feature_id:base.id,drawing_id,revision,size_mm,
      center_mm:[0,0,thickness/2],radius_mm};
    const mounts=body.features.find(row=>row.id==='mounts');
    if(!reviewed(mounts)||!observed(mounts,'pattern','four_rounded_corner_centers_through_z'))return result;
    const x=mm(mounts,'center_x',allowAssumptions),y=mm(mounts,'center_y',allowAssumptions);
    const diameter=mm(mounts,'diameter',allowAssumptions);
    if([x,y,diameter].every(Number.isFinite)&&diameter>0&&diameter/2<Math.min(radius_mm,x,y)&&
       Math.abs(x-(length/2-radius_mm))<=1e-6&&Math.abs(y-(width/2-radius_mm))<=1e-6&&
       nominal(mounts,'diameter',diameter))
      result.mounts={center_xy_mm:[x,y],diameter_mm:diameter};
    return result;
  }

  const stock=rectangularStockGeometry(base,allowAssumptions);
  if(!stock)return null;
  const {min_mm,size_mm}=stock;
  if(!extents.every((key,index)=>nominal(base,key,size_mm[index])))return null;
  const center_mm=min_mm.map((value,index)=>value+size_mm[index]/2);
  if(!center_mm.every(Number.isFinite))return null;
  return {scope:'rectangular_stock',feature_id:base.id,drawing_id,revision,size_mm,center_mm};
}
