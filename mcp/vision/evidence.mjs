import {parseMark} from './batch.mjs';

// A hint, never an instruction to ignore a measurement.
export function classifyRegions(candidates){
  const hints=new Map();
  const symbols=candidates.filter(z=>/^(?:\d{1,2}|[A-ZА-Я])$/iu.test(z.text));
  for(const c of candidates){
    if(/(?:general tolerance|issued? date|approval person|document type|identification number|масштаб|разраб\.|проверил|^ISO\s*\d|^ГОСТ|^scale$|^\d+\s*:\s*\d+$)/iu.test(c.text))hints.set(c.id,'metadata');
    if(!/^(?:\d{1,2}|[A-ZА-Я])$/iu.test(c.text))continue;
    const [x,y,w,h]=c.box;
    for(const axis of [0,1]){
      const row=symbols.filter(z=>
        Math.abs(z.box[1-axis]-[x,y][1-axis])<Math.min(w,h)*.45)
        .sort((a,b)=>a.box[axis]-b.box[axis]);
      if(row.length<4||new Set(row.map(z=>z.text)).size<4)continue;
      const delta=row.slice(1).map((z,i)=>z.box[axis]-row[i].box[axis]);
      if(Math.min(...delta)>2*Math.max(w,h)&&Math.max(...delta)<1.18*Math.min(...delta))hints.set(c.id,'possible_grid');
    }
  }
  return candidates.map(c=>({id:c.id,box:c.box,text:c.text,role:c.role,hint:hints.get(c.id)??(c.text==='?'?'review':'inspect'),
    ...(['size','location'].includes(c.role)&&{mark:parseMark(c.text)})}));
}

export function parameters(record,rows,retainConflicts=false){
  if(!Array.isArray(rows)||!rows.length||rows.length>250)throw Error('Expected 1–250 rows');
  const candidates=new Map(record.ocr.candidates.map(c=>[c.id,c]));
  const groups=new Map(),requirements=[],issues=[],seen=new Map();
  const key=s=>typeof s==='string'&&/^[\p{L}_][\p{L}\d_-]{0,79}$/u.test(s)&&!(s in Object.prototype);
  const duplicates=new Set(),keys=new Set();
  for(const row of rows){
    const id=row?.feature+'.'+row?.parameter;
    if(keys.has(id))duplicates.add(id);
    keys.add(id);
  }
  for(const [index,row] of rows.entries()){
    const c=candidates.get(row?.candidate_id);
    if(!c||Array.isArray(row)||Object.keys(row).some(k=>!['candidate_id','feature','parameter','view','locator','value','field','checked'].includes(k))||!['size','location'].includes(c.role)||!key(row.feature)||!key(row.parameter)||!key(row.view)||
       typeof row.locator!=='string'||!row.locator.trim()||row.locator.length>500||!Number.isFinite(row.value)||
       (row.checked!==undefined&&typeof row.checked!=='boolean'))throw Error('INVALID_BINDING row '+(index+1));
    const {feature,view,locator,value}=row,pk=feature+'.'+row.parameter;
    let parameter=row.parameter;
    const conflict=retainConflicts===true&&duplicates.has(pk);
    if(conflict){
      parameter='conflict_'+(index+1)+'_'+row.parameter;
      while(keys.has(feature+'.'+parameter))parameter='_'+parameter;
      issues.push({code:'DUPLICATE_PARAMETER',index,original:pk,temporary:parameter,source:c.id});
    }
    if(!conflict&&seen.has(pk))throw Error('DUPLICATE_PARAMETER '+pk+' rows '+seen.get(pk)+' and '+(index+1)+'; resolve both readings explicitly');
    seen.set(pk,index+1);
    const f=groups.get(feature)??{id:feature,label:feature,view_ids:[],required:[],parameters:{}};
    groups.set(feature,f);
    if(!f.view_ids.includes(view))f.view_ids.push(view);
    const mark=parseMark(c.text),field=row.field??'value_mm';
    if(!['value_mm','depth_mm','quantity','pitch_diameter_mm'].includes(field))throw Error('Unsupported quantity');
    const angle=/^([0-9]+(?:[.,]\d+)?)\s*°$/u.exec(c.text);
    const match=angle&&field==='value_mm'?Number(angle[1].replace(',','.'))===value:mark&&mark[field]===value&&(field!=='quantity'||/^\s*\d+\s*[xх×]/iu.test(c.text));
    if(!match)issues.push({code:'CHECK_VALUE',index,source:c.text,field,value});
    const id='req_'+feature.length+'_'+feature+'_'+parameter;
    requirements.push({id,feature_id:feature,description:locator+' · '+c.text,box:c.box});
    f.required.push(parameter);
    f.parameters[parameter]={value,status:!conflict&&match&&row.checked===true&&c.role==='size'?'confirmed':'ambiguous',
      source_box:c.box,candidate_ids:[c.id],requirement_ids:[id],locator:locator.trim(),note:c.text,
      unit:angle?'deg':field==='quantity'?'pcs':'mm',quantity:angle?'angle':field==='quantity'?'count':'length'};
  }
  return {features:[...groups.values()],source_requirements:requirements,issues};
}
