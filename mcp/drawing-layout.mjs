// All rectangles are explicitly supplied in the same sheet coordinate system, in mm.
export function checkDrawingLayout({sheet,views,reserved=[],clearance_mm=0}={}) {
  const rectangle=(r,label)=>{
    if(!Array.isArray(r)||r.length!==4||r.some(v=>typeof v!=='number'||!Number.isFinite(v))||r[0]>=r[2]||r[1]>=r[3])
      throw Error(label+': expected [left,bottom,right,top] with positive area in sheet mm');
    return r;
  };
  rectangle(sheet,'sheet');
  if(!Number.isFinite(clearance_mm)||clearance_mm<0)throw Error('clearance_mm must be finite and nonnegative');
  if(!Array.isArray(views)||views.length<1||views.length>20||!Array.isArray(reserved)||reserved.length>20)throw Error('Expected 1–20 views and at most 20 reserved zones');
  const ids=new Set();
  for(const [kind,items] of [['views',views],['reserved',reserved]])for(const item of items){
    if(!item||typeof item.id!=='string'||!item.id.trim()||ids.has(item.id))throw Error('Rectangle IDs must be nonempty and unique');
    ids.add(item.id);rectangle(item.bounds_mm,kind+'.'+item.id);
  }
  const intersects=(a,b,c)=>a[0]<b[2]+c&&a[2]>b[0]-c&&a[1]<b[3]+c&&a[3]>b[1]-c;
  const issues=[];
  for(const view of views){
    const b=view.bounds_mm,c=clearance_mm;
    if(b[0]<sheet[0]+c||b[1]<sheet[1]+c||b[2]>sheet[2]-c||b[3]>sheet[3]-c)
      issues.push({code:'OUTSIDE_USABLE_SHEET',view_id:view.id});
    for(const zone of reserved)if(intersects(b,zone.bounds_mm,c))issues.push({code:'RESERVED_ZONE_CONFLICT',view_id:view.id,zone_id:zone.id});
  }
  for(let i=0;i<views.length;i++)for(let j=i+1;j<views.length;j++)
    if(intersects(views[i].bounds_mm,views[j].bounds_mm,clearance_mm))issues.push({code:'VIEW_CONFLICT',view_ids:[views[i].id,views[j].id]});
  return {status:'succeeded',has_conflicts:issues.length>0,issues,scope:'Только переданные прямоугольники в координатах листа; положение размеров, выносок и фактическая геометрия CAD не проверяются.'};
}
