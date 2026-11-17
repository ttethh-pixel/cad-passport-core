// All rectangles are explicitly supplied in the same sheet coordinate system, in mm.
const rectangle=(r,label)=>{
  if(!Array.isArray(r)||r.length!==4||Array.from(r).some(v=>typeof v!=='number'||!Number.isFinite(v))||r[0]>=r[2]||r[1]>=r[3])
    throw Error(label+': expected [left,bottom,right,top] with positive area in sheet mm');
  return r;
};
export function checkDrawingLayout({sheet,views,reserved=[],clearance_mm=0}={}) {
  rectangle(sheet,'sheet');
  if(!Number.isFinite(clearance_mm)||clearance_mm<0)throw Error('clearance_mm must be finite and nonnegative');
  if(!Array.isArray(views)||views.length<1||views.length>20||!Array.isArray(reserved)||reserved.length>20)throw Error('Expected 1–20 views and at most 20 reserved zones');
  const ids=new Set();
  for(const [kind,items] of [['views',views],['reserved',reserved]])for(const item of items){
    if(!item||typeof item.id!=='string'||!item.id.trim()||ids.has(item.id))throw Error('Rectangle IDs must be nonempty and unique');
    ids.add(item.id);rectangle(item.bounds_mm,kind+'.'+item.id);
  }
  const intersects=(a,b,c)=>a[0]-b[2]<c&&b[0]-a[2]<c&&a[1]-b[3]<c&&b[1]-a[3]<c;
  const issues=[];
  for(const view of views){
    const b=view.bounds_mm,c=clearance_mm;
    if(b[0]-sheet[0]<c||b[1]-sheet[1]<c||sheet[2]-b[2]<c||sheet[3]-b[3]<c)
      issues.push({code:'OUTSIDE_USABLE_SHEET',view_id:view.id});
    for(const zone of reserved)if(intersects(b,zone.bounds_mm,c))issues.push({code:'RESERVED_ZONE_CONFLICT',view_id:view.id,zone_id:zone.id});
  }
  for(let i=0;i<views.length;i++)for(let j=i+1;j<views.length;j++)
    if(intersects(views[i].bounds_mm,views[j].bounds_mm,clearance_mm))issues.push({code:'VIEW_CONFLICT',view_ids:[views[i].id,views[j].id]});
  return {status:'succeeded',has_conflicts:issues.length>0,issues,scope:'Только переданные прямоугольники в координатах листа; положение размеров, выносок и фактическая геометрия CAD не проверяются.'};
}

// Plans rectangles supplied by the caller; it never changes the document or a required format.
export function suggestDrawingLayout({views,formats,required_format,scales=[1,0.5,0.25],clearance_mm=3,relations=[]}={}) {
  if(!Array.isArray(views)||views.length<1||views.length>8||!Array.isArray(formats)||formats.length<1||formats.length>8||!Array.isArray(scales)||!scales.length||scales.length>8||scales.some(x=>!Number.isFinite(x)||x<=0)||!Number.isFinite(clearance_mm)||clearance_mm<0)throw Error('Invalid layout inputs');
  if(views.some(v=>!v||typeof v.id!=='string'||!v.id.trim()||!Array.isArray(v.size_mm)||v.size_mm.length!==2||v.size_mm.some(n=>!Number.isFinite(n)||n<=0)||!Number.isFinite(v.padding_mm??0)||(v.padding_mm??0)<0)||new Set(views.map(v=>v.id)).size!==views.length)throw Error('Views require unique IDs, positive sizes and nonnegative padding');
  if(views.some(v=>v.anchor_mm!==undefined&&(!Array.isArray(v.anchor_mm)||v.anchor_mm.length!==2||v.anchor_mm.some((n,i)=>!Number.isFinite(n)||n<0||n>v.size_mm[i]))))throw Error('Anchor must lie within its view bounds');
  if(formats.some(f=>!f||typeof f.id!=='string'||!f.id.trim())||new Set(formats.map(f=>f.id)).size!==formats.length)throw Error('Format IDs must be unique');
  if(required_format!==undefined&&!formats.some(f=>f.id===required_format))throw Error('Required format must be supplied');
  const viewById=new Map(views.map(v=>[v.id,v]));
  if(!Array.isArray(relations)||relations.length>16||relations.some(r=>!r||!viewById.has(r.view_id)||!viewById.has(r.relative_to)||r.view_id===r.relative_to||!['left','right','above','below'].includes(r.position)))throw Error('Invalid view relations');
  for(const r of relations)for(const id of [r.view_id,r.relative_to]){
    const v=viewById.get(id),a=v.anchor_mm;
    if(!Array.isArray(a)||a.length!==2||a.some((n,i)=>!Number.isFinite(n)||n<0||n>v.size_mm[i]))throw Error('Related views require anchor_mm within each view bounds');
  }
  const orderedScales=[...new Set(scales)].sort((a,b)=>b-a);
  function solve(format,scale){
    const reserved=format.reserved??[];rectangle(format.usable_bounds_mm,'usable_bounds_mm');
    if(clearance_mm>0&&format.usable_bounds_mm.some(value=>value+clearance_mm===value||value-clearance_mm===value))throw Error('Layout clearance is below numeric precision at the supplied coordinates');
    if(!Array.isArray(reserved)||reserved.length>20)throw Error('Invalid reserved zones');
    const ids=new Set(views.map(v=>v.id));for(const zone of reserved){
      if(!zone||typeof zone.id!=='string'||!zone.id.trim()||ids.has(zone.id))throw Error('Rectangle IDs must be nonempty and unique');
      ids.add(zone.id);rectangle(zone.bounds_mm,'reserved.'+zone.id);
    }
    const area=format.usable_bounds_mm,items=views.map(v=>({id:v.id,w:v.size_mm[0]*scale+2*(v.padding_mm??0),h:v.size_mm[1]*scale+2*(v.padding_mm??0),anchor:v.anchor_mm?[(v.padding_mm??0)+v.anchor_mm[0]*scale,(v.padding_mm??0)+v.anchor_mm[1]*scale]:null})).sort((a,b)=>b.w*b.h-a.w*a.h);
    const placed=[];let examined=0,truncated=false;
    const overlap=(a,b)=>a[0]<b[2]+clearance_mm&&a[2]>b[0]-clearance_mm&&a[1]<b[3]+clearance_mm&&a[3]>b[1]-clearance_mm;
    function search(i){
      if(i===items.length)return true;
      const obstacles=[...reserved.map(r=>r.bounds_mm),...placed.map(p=>p.bounds_mm)];
      const item=items[i];
      const xs=[area[0]+clearance_mm,...obstacles.flatMap(r=>[r[2]+clearance_mm,r[0]-clearance_mm-item.w])];
      const ys=[area[1]+clearance_mm,...obstacles.flatMap(r=>[r[3]+clearance_mm,r[1]-clearance_mm-item.h])];
      for(const rel of relations){
        const otherId=rel.view_id===item.id?rel.relative_to:rel.relative_to===item.id?rel.view_id:null;
        const other=placed.find(p=>p.id===otherId);if(!other)continue;
        if(['left','right'].includes(rel.position))ys.push(other.anchor_mm[1]-item.anchor[1]);
        else xs.push(other.anchor_mm[0]-item.anchor[0]);
      }
      // An unplaced related view may need its projection anchor to start at a sheet
      // or obstacle boundary. Seed corresponding positions for the current view too.
      for(const rel of relations){
        const otherId=rel.view_id===item.id?rel.relative_to:rel.relative_to===item.id?rel.view_id:null;
        if(!otherId||placed.some(p=>p.id===otherId))continue;
        const other=items.find(p=>p.id===otherId);if(!other)continue;
        if(['left','right'].includes(rel.position)){
          const candidates=[area[1]+clearance_mm,area[3]-clearance_mm-other.h,...obstacles.flatMap(r=>[r[3]+clearance_mm,r[1]-clearance_mm-other.h])];
          ys.push(...candidates.map(y=>y+other.anchor[1]-item.anchor[1]));
        }else{
          const candidates=[area[0]+clearance_mm,area[2]-clearance_mm-other.w,...obstacles.flatMap(r=>[r[2]+clearance_mm,r[0]-clearance_mm-other.w])];
          xs.push(...candidates.map(x=>x+other.anchor[0]-item.anchor[0]));
        }
      }
      for(const y of [...new Set(ys)].sort((a,b)=>a-b))for(const x of [...new Set(xs)].sort((a,b)=>a-b)){
        if(++examined>20000){truncated=true;return false;}
        const rect=[x,y,x+item.w,y+item.h];
        if(rect.some(n=>!Number.isFinite(n))||rect[0]>=rect[2]||rect[1]>=rect[3]||rect[0]<area[0]+clearance_mm||rect[1]<area[1]+clearance_mm||rect[2]>area[2]-clearance_mm||rect[3]>area[3]-clearance_mm||obstacles.some(o=>overlap(rect,o)))continue;
        const current={id:item.id,bounds_mm:rect,anchor_mm:item.anchor?[x+item.anchor[0],y+item.anchor[1]]:null};
        const fits=relations.every(rel=>{
          const first=rel.view_id===item.id?current:placed.find(p=>p.id===rel.view_id);
          const second=rel.relative_to===item.id?current:placed.find(p=>p.id===rel.relative_to);
          if(!first||!second)return true;
          const a=first.bounds_mm,b=second.bounds_mm;
          if(rel.position==='right')return a[0]>=b[2]+clearance_mm&&Math.abs(first.anchor_mm[1]-second.anchor_mm[1])<1e-7;
          if(rel.position==='left')return a[2]+clearance_mm<=b[0]&&Math.abs(first.anchor_mm[1]-second.anchor_mm[1])<1e-7;
          if(rel.position==='above')return a[1]>=b[3]+clearance_mm&&Math.abs(first.anchor_mm[0]-second.anchor_mm[0])<1e-7;
          return a[3]+clearance_mm<=b[1]&&Math.abs(first.anchor_mm[0]-second.anchor_mm[0])<1e-7;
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
