import {labelCrop} from './regions.mjs';

// Captions are questions for the reader, not evidence for assigning an axis.
export function caption123(src,sheet){
 const groups=sheet.captions119?.candidates??[];
 const local=sheet.dimensions?.local122;
 const fragments=[],requests=[];
 for(const group of groups){
   const id=group.view;
   const view=sheet.roles?.views?.find(v=>v.id===id);
   if(!view||view.axes?.length===2&&!view.section)continue;
   const nearby=local?.local_links?.filter(l=>l.view_id===id)??[];
   for(const label of group.labels){
     if(fragments.length===8||label.box[2]*label.box[3]>60000)continue;
     const frame=labelCrop(src,label,0);
     fragments.push({...frame,purpose:'view_caption',view_id:id});
     requests.push({view_id:id,caption_id:label.id,local_ids:nearby.map(l=>l.label_id),
       question:local?.questions?.find(q=>q.view_id===id)?.question??sheet.captions119.question});
   }
 }
 if(!requests.length)return {};
 return {fragments,caption_review123:{review_only:true,requests,
   instruction:'Прочитай подписи дословно. Укажи направление взгляда и обозначение сечения только при явной подписи. Для каждой локальной привязки проверь знак диаметра. Если подпись неясна, оставь оси неизвестными. Для чтения номиналов запроси tflex_detect_labels с label_ids группами до восьми.'}};
}
