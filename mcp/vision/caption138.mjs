import {contourCaptionViews138} from './contour-caption138.mjs';
import {labelCrop} from './regions.mjs';

const capacity=8;

// Add only literal reading requests. Normal caption frames take precedence.
export function caption138(src,sheet,extra,labels,findRegions){
 const supplementalViews=contourCaptionViews138(src,sheet.material?.views??[]);
 const augmented=captionSheet138(sheet,supplementalViews);

 const ordinary=extra.caption_review123?.requests??[];
 const requests=[...ordinary],fragments=[...extra.fragments??[]];
 const supplements=[];
 for(const view of augmented.roles.views){
  if(view.role!=='unknown'||view.axes||view.section||view.isometric||
     view.evidence?.prior==='possible_axonometric'||ordinary.some(q=>q.view_id===view.id))continue;
  const region=augmented.material.views.find(v=>v.id===view.id);
  if(!region?.box)continue;
  const candidates=findRegions(src,{...augmented,caption_review123:{requests}},view.id,labels);
  if(!candidates.length||candidates.length>3||fragments.length+candidates.length>capacity)continue;
  const local_ids=(sheet.dimensions?.local122?.local_links??[])
   .filter(l=>l.view_id===view.id).map(l=>l.label_id);
  for(const candidate of candidates){
   const box=candidate.box;
   const caption_id=candidate.label_id;
   if(typeof caption_id!=='string'||!Array.isArray(box)||box.length!==4||!box.every(Number.isSafeInteger)||
      box[0]<0||box[1]<0||box[2]<=0||box[3]<=0||box[2]*box[3]>60000||box[0]+box[2]>src.width||box[1]+box[3]>src.height)continue;
   if(requests.some(q=>q.caption_id===caption_id))continue;
   const frame=labelCrop(src,{id:caption_id,box,reading_box120:box},0);
   if(!frame.png)continue;
   fragments.push({...frame,purpose:'view_caption',view_id:view.id});
   requests.push({view_id:view.id,caption_id,local_ids,question:'Прочитай строку дословно. На общем кадре проверь, относится ли строка к этому виду.'});
   supplements.push({view_id:view.id,caption_id,box_px:box,view_box_px:region.box,source:region.review_only?'coloured_contour':'local_text_region',evidence:candidate.evidence??null});
  }
 }
 if(!supplements.length)return extra;
 return {...extra,fragments,caption_review123:{review_only:true,requests,
  instruction:extra.caption_review123?.instruction??'Прочитай подписи дословно. Не назначай ось при неизвестном виде.'},
  caption138:{review_only:true,candidates:supplements,views:supplementalViews.filter(v=>supplements.some(c=>c.view_id===v.id))}};
}

export function captionSheet138(sheet,views=[]){
 if(!views.length)return sheet;
 return {...sheet,material:{...sheet.material,views:[...sheet.material.views,...views]},
  roles:{...sheet.roles,views:[...sheet.roles.views,...views.map(v=>({id:v.id,role:'unknown',axes:null}))]}};
}
