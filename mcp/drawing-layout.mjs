// All rectangles are explicitly supplied in the same sheet coordinate system, in mm.
const rectangle=(r,label)=>{
  if(!Array.isArray(r)||r.length!==4||Array.from(r).some(v=>typeof v!=='number'||!Number.isFinite(v))||r[0]>=r[2]||r[1]>=r[3])
    throw Error(label+': expected [left,bottom,right,top] with positive area in sheet mm');
  return r;
};
const intersects=(a,b,c)=>a[0]-b[2]<c&&b[0]-a[2]<c&&a[1]-b[3]<c&&b[1]-a[3]<c;
const insideSheet=(b,s,c)=>b[0]-s[0]>=c&&b[1]-s[1]>=c&&s[2]-b[2]>=c&&s[3]-b[3]>=c;

export function checkDrawingLayout({sheet,views,reserved=[],clearance_mm=0}={}) {
  rectangle(sheet,'sheet');
  if(!Number.isFinite(clearance_mm)||clearance_mm<0)throw Error('clearance_mm must be finite and nonnegative');
  if(!Array.isArray(views)||views.length<1||views.length>20||!Array.isArray(reserved)||reserved.length>20)throw Error('Expected 1–20 views and at most 20 reserved zones');
  const ids=new Set();
  for(const [kind,items] of [['views',views],['reserved',reserved]])for(const item of items){
    if(!item||typeof item.id!=='string'||!item.id.trim()||ids.has(item.id))throw Error('Rectangle IDs must be nonempty and unique');
    ids.add(item.id);rectangle(item.bounds_mm,kind+'.'+item.id);
  }
  const issues=[];
  for(const view of views){
    const b=view.bounds_mm,c=clearance_mm;
    if(!insideSheet(b,sheet,c))
      issues.push({code:'OUTSIDE_USABLE_SHEET',view_id:view.id});
    for(const zone of reserved)if(intersects(b,zone.bounds_mm,c))issues.push({code:'RESERVED_ZONE_CONFLICT',view_id:view.id,zone_id:zone.id});
  }
  for(let i=0;i<views.length;i++)for(let j=i+1;j<views.length;j++)
    if(intersects(views[i].bounds_mm,views[j].bounds_mm,clearance_mm))issues.push({code:'VIEW_CONFLICT',view_ids:[views[i].id,views[j].id]});
  return {status:'succeeded',has_conflicts:issues.length>0,issues,scope:'Только переданные прямоугольники в координатах листа; положение размеров, выносок и фактическая геометрия CAD не проверяются.'};
}

const floatBits=new DataView(new ArrayBuffer(8));
function adjacentFloat(value,direction){
  if(!Number.isFinite(value))return value;
  if(value===0)return direction*Number.MIN_VALUE;
  floatBits.setFloat64(0,value);
  const step=(value>0)===(direction>0)?1n:-1n;
  floatBits.setBigUint64(0,floatBits.getBigUint64(0)+step);
  return floatBits.getFloat64(0);
}

function clearanceBoundary(edge,offset){
  const boundary=edge+offset;
  // A rounded sum can leave less clearance than the input requires.
  return Math.abs(boundary-edge)<Math.abs(offset)?adjacentFloat(boundary,Math.sign(offset)):boundary;
}

function originBefore(edge,size){
  const origin=edge-size;
  return origin+size>edge?adjacentFloat(origin,-1):origin;
}

function alignedViewIds(views,relations){
  return views.map(({id})=>[0,1].map(axis=>{
    const aligned=new Set([id]);
    for(const member of aligned){
      for(const relation of relations){
        if(relation.anchorAxis!==axis)continue;
        if(relation.before===member)aligned.add(relation.after);
        if(relation.after===member)aligned.add(relation.before);
      }
    }
    aligned.delete(id);
    return [...aligned];
  }));
}

// Plans rectangles supplied by the caller; it never changes the document or a required format.
export function suggestDrawingLayout({views,formats,required_format,scales=[1,0.5,0.25],clearance_mm=3,relations=[]}={}) {
  if(!Array.isArray(views)||views.length<1||views.length>8||!Array.isArray(formats)||formats.length<1||formats.length>8||!Array.isArray(scales)||!scales.length||scales.length>8||Array.from(scales).some(x=>!Number.isFinite(x)||x<=0)||!Number.isFinite(clearance_mm)||clearance_mm<0)throw Error('Invalid layout inputs');
  if(Array.from(views).some(v=>!v||typeof v.id!=='string'||!v.id.trim()||!Array.isArray(v.size_mm)||v.size_mm.length!==2||Array.from(v.size_mm).some(n=>!Number.isFinite(n)||n<=0)||!Number.isFinite(v.padding_mm??0)||(v.padding_mm??0)<0)||new Set(views.map(v=>v.id)).size!==views.length)throw Error('Views require unique IDs, positive sizes and nonnegative padding');
  if(views.some(v=>v.anchor_mm!==undefined&&(!Array.isArray(v.anchor_mm)||v.anchor_mm.length!==2||Array.from(v.anchor_mm).some((n,i)=>!Number.isFinite(n)||n<0||n>v.size_mm[i]))))throw Error('Anchor must lie within its view bounds');
  if(Array.from(formats).some(f=>!f||typeof f.id!=='string'||!f.id.trim())||new Set(formats.map(f=>f.id)).size!==formats.length)throw Error('Format IDs must be unique');
  if(required_format!==undefined&&!formats.some(f=>f.id===required_format))throw Error('Required format must be supplied');
  const viewById=new Map(views.map(v=>[v.id,v]));
  if(!Array.isArray(relations)||relations.length>16||Array.from(relations).some(r=>!r||!viewById.has(r.view_id)||!viewById.has(r.relative_to)||r.view_id===r.relative_to||!['left','right','above','below'].includes(r.position)))throw Error('Invalid view relations');
  for(const r of relations)for(const id of [r.view_id,r.relative_to]){
    if(viewById.get(id).anchor_mm===undefined)throw Error('Related views require anchor_mm within each view bounds');
  }
  const orderedRelations=relations.map(({view_id,relative_to,position})=>{
    const axis=position==='left'||position==='right'?0:1;
    const relativeFirst=position==='right'||position==='above';
    return {before:relativeFirst?relative_to:view_id,after:relativeFirst?view_id:relative_to,axis,anchorAxis:1-axis};
  });
  const aligned=alignedViewIds(views,orderedRelations);
  const orderedScales=[...new Set(scales)].sort((a,b)=>b-a);
  function solve(format,scale){
    const reserved=format.reserved??[];rectangle(format.usable_bounds_mm,'usable_bounds_mm');
    if(!Array.isArray(reserved)||reserved.length>20)throw Error('Invalid reserved zones');
    const ids=new Set(views.map(v=>v.id));for(const zone of reserved){
      if(!zone||typeof zone.id!=='string'||!zone.id.trim()||ids.has(zone.id))throw Error('Rectangle IDs must be nonempty and unique');
      ids.add(zone.id);rectangle(zone.bounds_mm,'reserved.'+zone.id);
    }
    const area=format.usable_bounds_mm;
    const items=views.map((v,index)=>{
      const padding=v.padding_mm??0;
      return {
        id:v.id,
        size:v.size_mm.map(size=>size*scale+2*padding),
        anchor:v.anchor_mm?.map(coordinate=>coordinate*scale+padding)??null,
        aligned:aligned[index],
      };
    }).sort((a,b)=>b.size[0]*b.size[1]-a.size[0]*a.size[1]);
    const itemById=new Map(items.map(item=>[item.id,item]));
    const placed=[];let examined=0,truncated=false;
    function origins(axis,size,obstacles){
      const lower=edge=>clearanceBoundary(edge,clearance_mm);
      const upper=edge=>originBefore(clearanceBoundary(edge,-clearance_mm),size);
      return [lower(area[axis]),upper(area[axis+2]),
        ...obstacles.flatMap(rect=>[lower(rect[axis+2]),upper(rect[axis])])];
    }

    function candidates(item,axis,obstacles){
      const values=origins(axis,item.size[axis],obstacles);
      // Alignment can constrain the origin through any view in the same
      // projection along this axis, including views that are not placed yet.
      for(const id of item.aligned[axis]){
        const other=placed.find(view=>view.id===id);
        if(other){
          values.push(other.anchor_mm[axis]-item.anchor[axis]);
        }else{
          const peer=itemById.get(id);
          for(const origin of origins(axis,peer.size[axis],obstacles)){
            values.push(origin+peer.anchor[axis]-item.anchor[axis]);
          }
        }
      }
      return [...new Set(values.filter(Number.isFinite))].sort((a,b)=>a-b);
    }

    function search(i){
      if(i===items.length)return true;
      const obstacles=[...reserved.map(r=>r.bounds_mm),...placed.map(p=>p.bounds_mm)];
      const item=items[i];
      const xs=candidates(item,0,obstacles),ys=candidates(item,1,obstacles);
      for(const y of ys)for(const x of xs){
        if(examined===20000){truncated=true;return false;}
        examined++;
        const rect=[x,y,x+item.size[0],y+item.size[1]];
        if(rect.some(n=>!Number.isFinite(n))||rect[0]>=rect[2]||rect[1]>=rect[3]||
          !insideSheet(rect,area,clearance_mm)||obstacles.some(o=>intersects(rect,o,clearance_mm)))continue;
        const current={id:item.id,bounds_mm:rect,anchor_mm:item.anchor?[x+item.anchor[0],y+item.anchor[1]]:null};
        const fits=orderedRelations.every(({before,after,axis,anchorAxis})=>{
          const first=before===item.id?current:placed.find(p=>p.id===before);
          const second=after===item.id?current:placed.find(p=>p.id===after);
          return !first||!second||(second.bounds_mm[axis]-first.bounds_mm[axis+2]>=clearance_mm&&
            Math.abs(second.anchor_mm[anchorAxis]-first.anchor_mm[anchorAxis])<1e-7);
        });
        if(!fits)continue;
        placed.push(current);if(search(i+1))return true;placed.pop();if(truncated)return false;
      }return false;
    }
    return {found:search(0),placed:[...placed],examined,truncated};
  }
  function options(format){const attempts=[];for(const scale of orderedScales){const r=solve(format,scale);attempts.push({scale,examined:r.examined,truncated:r.truncated});if(r.found)return {format:format.id,scale,views:views.map(v=>r.placed.find(p=>p.id===v.id)),attempts};}return {format:format.id,scale:null,views:[],attempts};}
  const results=formats.map(options),required=required_format===undefined?null:results.find(x=>x.format===required_format);
  const chosen=required_format===undefined?results.find(x=>x.scale!==null)||null:(required.scale===null?null:required);
  return {status:'succeeded',required_format:required_format??null,chosen,alternatives:results.filter(x=>x.scale!==null&&x.format!==chosen?.format),results,
    outcome:chosen?'candidate_found':'candidate_not_found',
    note:'Эвристический поиск по предоставленным рамкам и оценкам габаритов. Выравниваются только явно заданные привязки; правильность видов и привязок, CAD, точная рамка, все обозначения и читаемость не проверяются. Отсутствие результата не доказывает невозможность. Другой формат при обязательном формате только предложение для согласования.'};
}

function pdfPageTransform(pdf){
  const {width_pt:width,height_pt:height,origin,rotation_degrees:degrees,coordinate_space:space}=pdf;
  if(!Number.isFinite(width)||width<=0||!Number.isFinite(height)||height<=0||
    !['bottom_left','top_left'].includes(origin)||!Number.isSafeInteger(degrees)||degrees%90!==0||
    (space!==undefined&&space!=='unrotated_page'))return null;
  const rotation=((degrees%360)+360)%360;
  if(rotation!==0&&space!=='unrotated_page')return null;
  const dimensions=rotation===90||rotation===270?[height,width]:[width,height];
  return {rotation,dimensions,transform([left,y1,right,y2]){
    const [bottom,top]=origin==='top_left'?[height-y2,height-y1]:[y1,y2];
    switch(rotation){
      case 90: return [bottom,width-right,top,width-left];
      case 180: return [width-right,height-top,width-left,height-bottom];
      case 270: return [height-top,left,height-bottom,right];
      default: return [left,bottom,right,top];
    }
  }};
}

// PDF measurements are in points, relative to the chosen page box at 100% print scale.
// Rotated pages require explicit unrotated dimensions and boxes to avoid applying /Rotate twice.
export function reconcileDrawingLayout({sheet, frame, title_block, views, annotations, pdf, tolerance_mm=0.1}={}) {
  rectangle(sheet,'sheet');
  if(!Number.isFinite(tolerance_mm)||tolerance_mm<0)throw Error('tolerance_mm must be finite and nonnegative');
  const missing=[];
  const issues=[];
  const candidates=[];
  const contacts=[];
  const measured=[];
  const ids=new Set();
  function add(item,kind){
    if(!item||typeof item.id!=='string'||!item.id.trim()) { missing.push({object:kind,reason:'object_unavailable'});return; }
    if(ids.has(item.id))throw Error('Object IDs must be unique');
    ids.add(item.id);
    if(!['measured','nominal','unverified'].includes(item.status)) {missing.push({object:item.id,reason:'measurement_status_unavailable'});return;}
    if(!Array.isArray(item.bounds_mm)) {missing.push({object:item.id,reason:'bounds_unavailable'});return;}
    rectangle(item.bounds_mm,kind+'.'+item.id);
    if(item.status!=='measured')missing.push({object:item.id,reason:item.status+'_bounds'});
    measured.push({id:item.id,kind,bounds_mm:item.bounds_mm,status:item.status});
  }
  add(frame,'frame');add(title_block,'title_block');
  if(!Array.isArray(views)||!views.length)missing.push({object:'views',reason:'objects_unavailable'});
  else {if(views.length>100)throw Error('At most 100 views');for(const view of views)add(view,'view');}
  if(!Array.isArray(annotations)||!annotations.length)missing.push({object:'annotations',reason:'objects_unavailable'});
  else {if(annotations.length>500)throw Error('At most 500 annotations');for(const annotation of annotations)add(annotation,'annotation');}
  const objects=measured.filter(o=>o.kind==='view'||o.kind==='annotation');
  const field=measured.find(o=>o.kind==='frame');
  const title=measured.find(o=>o.kind==='title_block');
  for(const object of [field,title].filter(Boolean))if(!insideSheet(object.bounds_mm,sheet,0))
    issues.push({code:'OUTSIDE_PAGE_CANDIDATE',object_id:object.id});
  if(field&&title&&!insideSheet(title.bounds_mm,field.bounds_mm,0))
    issues.push({code:'TITLE_OUTSIDE_FRAME_CANDIDATE',object_id:title.id,frame_status:field.status});
  for(const object of objects){
    if(!insideSheet(object.bounds_mm,sheet,0))issues.push({code:'OUTSIDE_PAGE_CANDIDATE',object_id:object.id});
    if(field&&!insideSheet(object.bounds_mm,field.bounds_mm,0))issues.push({code:'OUTSIDE_FRAME_CANDIDATE',object_id:object.id,frame_status:field.status});
  }
  function compare(a,b){
    const intersection=[Math.max(a.bounds_mm[0],b.bounds_mm[0]),Math.max(a.bounds_mm[1],b.bounds_mm[1]),Math.min(a.bounds_mm[2],b.bounds_mm[2]),Math.min(a.bounds_mm[3],b.bounds_mm[3])];
    if(intersection[0]>intersection[2]||intersection[1]>intersection[3])return;
    const entry={object_ids:[a.id,b.id],bounds_mm:intersection,bounds_statuses:[a.status,b.status]};
    (intersection[0]===intersection[2]||intersection[1]===intersection[3]?contacts:candidates).push(entry);
  }
  for(let i=0;i<objects.length;i++){
    if(title)compare(objects[i],title);
    for(let j=i+1;j<objects.length;j++)compare(objects[i],objects[j]);
  }
  let pdf_comparison={status:'unverified',reason:'pdf_page_unavailable'};
  if(pdf!=null){
    const page=pdfPageTransform(pdf);
    if(!page){
      pdf_comparison={status:'unverified',reason:'pdf_page_or_transform_unavailable'};
    }else{
      const mm=25.4/72;
      const actual=page.dimensions.map(size=>size*mm);
      const expected=[sheet[2]-sheet[0],sheet[3]-sheet[1]];
      const differences=actual.map((n,i)=>n-expected[i]);
      const pageMatches=differences.every(n=>Math.abs(n)<=tolerance_mm);
      if(!pageMatches)issues.push({code:'PDF_PAGE_SIZE_MISMATCH',difference_mm:differences});
      const matches=[];
      if(Array.isArray(pdf.objects)&&pdf.objects.length>602)throw Error('At most 602 PDF objects');
      const pdfIds=new Set();
      if(Array.isArray(pdf.objects))for(const object of pdf.objects){
        if(!object||typeof object.id!=='string'||!object.id.trim()||pdfIds.has(object.id))throw Error('PDF objects require unique IDs');
        pdfIds.add(object.id);
        rectangle(object.bounds_pt,'pdf.'+object.id);
        const bounds_mm=page.transform(object.bounds_pt).map((point,index)=>point*mm+sheet[index%2]);
        const cad=measured.find(item=>item.id===object.id);
        if(!cad){matches.push({id:object.id,status:'cad_object_unavailable'});continue;}
        const delta=bounds_mm.map((n,i)=>n-cad.bounds_mm[i]);
        const same=delta.every(n=>Math.abs(n)<=tolerance_mm);
        if(!same)issues.push({code:'PDF_BOUNDS_DIFFER',object_id:object.id,difference_mm:delta});
        matches.push({id:object.id,status:same?'bounds_match':'bounds_differ',pdf_bounds_mm:bounds_mm,difference_mm:delta});
      }
      pdf_comparison={status:'preliminary',page_matches:pageMatches,page_size_mm:actual,difference_mm:differences,rotation_degrees:page.rotation,objects:matches};
      if(!Array.isArray(pdf.objects)||!pdf.objects.length)missing.push({object:'pdf_objects',reason:'objects_unavailable'});
      else for(const item of measured)if(!pdf.objects.some(o=>o.id===item.id))missing.push({object:item.id,reason:'pdf_bounds_unavailable'});
    }
  }
  if(pdf_comparison.status==='unverified')missing.push({object:'pdf',reason:pdf_comparison.reason});
  missing.push({object:'visible_geometry_and_print_readability',reason:'requires_independent_visual_inspection'}, {object:'associativity_after_reopen',reason:'not_assessed'});
  return {status:'unverified',issues,candidate_overlaps:candidates,candidate_contacts:contacts,unverified:missing,pdf_comparison,scope:'Сравнение переданных габаритов; пересечения — кандидаты, отсутствие кандидатов не подтверждает отсутствие видимых наложений. CAD, PDF и печатная читаемость не инспектируются.'};
}
