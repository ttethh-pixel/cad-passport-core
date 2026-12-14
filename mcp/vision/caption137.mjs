import {createHash} from 'node:crypto';
import {PNG} from 'pngjs';
import {clip,cropTransform,labelCrop} from './regions.mjs';

const roles=['front','back','top','bottom','left','right','section','isometric','unreadable'];
const validBox=(box,src)=>Array.isArray(box)&&box.length===4&&box.every(Number.isSafeInteger)&&
 box[0]>=0&&box[1]>=0&&box[2]>0&&box[3]>0&&box[0]+box[2]<=src.width&&box[1]+box[3]<=src.height;

function around(source,boxes,padding){
 return clip(Math.min(...boxes.map(b=>b[0]))-padding,Math.min(...boxes.map(b=>b[1]))-padding,
  Math.max(...boxes.map(b=>b[0]+b[2]))+padding,Math.max(...boxes.map(b=>b[1]+b[3]))+padding,source);
}

function focusKey(sheet,frame){
 return createHash('sha256').update(JSON.stringify([
  sheet.drawing_id,sheet.revision,sheet.source?.sha256,frame.purpose,frame.view_id,frame.label_id,frame.crop,frame.rotation
 ])).update(Buffer.from(frame.png,'base64')).digest('hex');
}

function contextFrame(source,view_id,crop){
 if(crop[2]*crop[3]>1000000)return null;
 const image=new PNG({width:crop[2],height:crop[3]});
 PNG.bitblt(source,image,...crop,0,0);
 return {purpose:'caption_context137',label_id:'view-'+view_id,view_id,crop,rotation:0,factor:1,
  ...cropTransform(crop,0,1),png:PNG.sync.write(image).toString('base64')};
}

function manualRegion(src,region){
 const [x,y,w,h]=region;
 const margin=Math.max(16,Math.min(120,Math.ceil(h/2)));
 return clip(x-margin,y+h-margin,x+w+margin,y+h+3*margin,src);
}

// This stage asks the reader to identify a literal and its neighbouring view.
export function caption137(src,sheet,{view_id,caption_id}={}){
 const requests=sheet.caption_review123?.requests??[];
 const frames=sheet.fragments??[];
 const questions=[];
 for(const view of sheet.roles?.views??[]){
  const related=requests.filter(r=>r.view_id===view.id);
  const region=sheet.material?.views?.find(v=>v.id===view.id)?.box;
  if(!validBox(region,src)||(!related.length&&(view.role!=='unknown'||view.axes||view.section||view.isometric)))continue;
  const observations=[...(sheet.caption_evidence124?.accepted??[]),...(sheet.caption_evidence124?.pending??[])]
   .filter(r=>r.view_id===view.id);
  const candidates=[];
  for(const request of related){
   const [frame,...duplicates]=frames.filter(f=>f.view_id===view.id&&f.label_id===request.caption_id&&f.purpose==='view_caption');
   if(duplicates.length||!validBox(frame?.crop,src)||!validBox(frame?.box,src))continue;
   candidates.push({caption_id:request.caption_id,label_box_px:frame.box,crop_px:frame.crop,
    readings:observations.filter(r=>r.caption_id===request.caption_id&&typeof r.text==='string')
     .map(r=>({literal:r.text,reason:r.reason??'EXACT_LITERAL'}))});
  }
  const local_ids=[...new Set([
   ...related.flatMap(r=>r.local_ids??[]),
   ...(sheet.dimensions?.local122?.local_links??[]).filter(l=>l.view_id===view.id).map(l=>l.label_id)
  ])];
  if(!candidates.length&&!local_ids.length)continue;
  const detail_region_px=candidates.length?around(src,[region,...candidates.map(c=>c.crop_px)],12):manualRegion(src,region);
  questions.push({view_id:view.id,view_region_px:region,detail_region_px,local_ids,candidates,
   peer_views:(view.shared??[]).map(({axis,with:peer})=>({sheet_axis:axis,view_id:peer})),
   role_options:[...roles],
   question:candidates.length>1?'Какая из надписей относится к этому виду? Прочитай каждую дословно и проверь соответствие по общему фрагменту.':
    candidates.length?'Прочитай надпись дословно и проверь, относится ли она к показанному виду. При опечатке или несогласии со смежной проекцией оставь роль на проверке.':
    'Надпись ещё не выделена. Предоставь исходный лист или область в исходном разрешении; укажи, видна ли подпись этого вида.',
   status:candidates.length>1?'COMPETING_CAPTIONS':candidates.length?'CHECK_CAPTION':'REQUEST_SOURCE_DETAIL'});
 }
 const result={caption137:{review_only:true,questions}};
 if(view_id===undefined&&caption_id===undefined)return questions.length?result:{};
 const hits=questions.filter(q=>(view_id===undefined||q.view_id===view_id)&&
  (caption_id===undefined||q.candidates.some(c=>c.caption_id===caption_id)));
 if(hits.length!==1)throw Error('Select one caption view from caption137.questions');
 const [question]=hits;
 const group=caption_id===undefined?question.candidates:question.candidates.filter(c=>c.caption_id===caption_id);
 if(group.length>8)throw Error('Select one caption_id from the chosen view');
 result.caption137.focused_view_id=question.view_id;
 const context=contextFrame(src,question.view_id,question.detail_region_px);
 if(context){
  context.frame_id=focusKey(sheet,context);
  result.caption137.context_frame_id=context.frame_id;
 }
 result.fragments=context?[context]:[];
 for(const candidate of group){
  const crop=labelCrop(src,{id:candidate.caption_id,box:candidate.label_box_px,reading_box120:candidate.crop_px});
  const frame={...crop,purpose:'caption_literal137',view_id:question.view_id};
  frame.frame_id=focusKey(sheet,frame);
  candidate.frame_id=frame.frame_id;
  result.fragments.push(frame);
 }
 return result;
}
