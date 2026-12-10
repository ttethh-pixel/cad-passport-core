import {scopedAxialPassportSection} from './axial-section-plan.mjs';
import {rectangularStockGeometry} from './passport-geometry.mjs';

const extents=['length','width','thickness'];

export function initialPassportStage(record) {
  const {body,audit,revision,drawing_id}=record;
  if (!(revision>=2) || !audit || !body?.passport) return null;
  const axial=scopedAxialPassportSection(record);
  if (axial) return {scope:'axial_base',feature_id:axial.feature_id,drawing_id,revision};
  const base=body.features?.find(feature=>feature.id==='base');
  const stock=rectangularStockGeometry(base,body.allow_assumptions===true);
  if (!stock) return null;

  const passport=body.passport;
  const views=new Map(passport.views.map(view=>[view.id,view]));
  if (!base.view_ids?.length || base.view_ids.some(id=>{
    const view=views.get(id);
    return !view?.reviewed || !['view','section','detail'].includes(view.kind);
  })) return null;
  if ([...audit.missing,...audit.uncertain,...audit.issues].some(issue=>
    issue.feature_id===base.id || issue.code==='FEATURE_VIEW_MISSING' && issue.id===base.id)) return null;

  const requirements=new Map((passport.source_requirements??[])
    .filter(row=>row.feature_id===base.id).map(row=>[row.id,row]));
  const {min_mm,size_mm}=stock;
  if (!extents.every((key,index)=>base.parameters[key].requirement_ids?.some(id=>
        requirements.get(id)?.expected_value===size_mm[index]))) return null;
  const center_mm=min_mm.map((value,index)=>value+size_mm[index]/2);
  if (!center_mm.every(Number.isFinite)) return null;
  return {scope:'rectangular_stock',feature_id:base.id,drawing_id,revision,size_mm,center_mm};
}
