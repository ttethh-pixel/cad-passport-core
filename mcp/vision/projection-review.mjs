import {projectionHypotheses} from './projections.mjs';

const ratio=a=>a.map(x=>x/Math.max(...a));
const sorted=a=>[...a].sort((x,y)=>x-y);
const rounded=x=>Math.round(x*1000)/1000;
const valid=a=>Array.isArray(a)&&a.length===3&&a.every(n=>Number.isFinite(n)&&n>0);

// A relative match alone can never establish a physical dimension.
// A valid independent scale is applied to the entire layout, never to each view.
export function checkProportions(report,size,scale){
 if(!valid(size))throw Error('Expected three positive finite dimensions in mm');
 if(scale!==undefined&&(!Number.isFinite(scale)||scale<=0))throw Error('Invalid px_per_mm');
 const candidates=report.layout_candidates.filter(t=>t.status==='candidate');
 const ext=candidates[0]?.extent_px;
 if(candidates.length!==1||!valid(ext))return {status:'insufficient',warnings:['CHECK_VIEW_ASSIGNMENT']};
 const px=sorted(ext),mm=sorted(size);
 const predicted=scale===undefined?ratio(mm).map(x=>x*px[2]):mm.map(x=>x*scale);
 const errors=px.map((x,i)=>Math.abs(predicted[i]-x));
 const mismatch=errors.some((d,i)=>d>Math.max(4,px[i]*.05));
 const warnings=[];
 if(mismatch)warnings.push(scale===undefined?'CHECK_PROPORTIONS':'CHECK_PHYSICAL_SIZE_OR_SCALE');
 else if(ratio(size).some((x,i)=>Math.abs(x*px[2]-ext[i])>Math.max(4,.05*ext[i])))warnings.push('CHECK_AXIS_ORDER');
 if(scale===undefined)warnings.push('SCALE_UNVERIFIED');
 return {status:'review',warnings,sorted_extent_px:px,sorted_size_mm:mm,
  residual_px:errors.map(rounded),...(scale!==undefined&&{px_per_mm:scale})};
}

export function summarizeViews(report){
 const options=report.layout_candidates.filter(t=>t.status==='candidate');
 const candidate=options.length===1?options[0]:null;
 const layout=candidate&&valid(candidate.extent_px)?{
  ratios_XYZ:ratio(candidate.extent_px).map(rounded),
  views:Object.fromEntries(['front','plan','side'].map(key=>{
   const v=report.views.find(v=>v.id===candidate[key]);
   return [key,{id:v.id,box_px:v.box,axes:v.axes}];
  }))}:null;
 const walls=report.features.filter(f=>f.evidence.length).slice(0,8).map(f=>({
  view:f.view,center_px:f.center,diameter_px:rounded(f.radius*2),
  adjacent:f.evidence.map(e=>e.view),hint:f.kind_hint
 }));
 return {layout,walls,warnings:report.warnings,
  scope:'Исходные пиксели и отношения сторон. Проверь ориентацию и масштаб по надписям. Пары линий не доказывают наличие отверстия.'};
}
export function viewReport(layers,src){
 const report=projectionHypotheses(layers);
 const summary=summarizeViews(report);
 if(src)summary.sheet_px=[src.width,src.height];
 return {...report,summary};
}
