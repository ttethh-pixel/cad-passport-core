import {bindReadings} from './read112.mjs';

const frameLimit=64;

export function issuePdfReading136(context,ref,result){
 const registration=result.registration135;
 if(registration?.status!=='LABEL_REVIEW')return;
 const fragment=result.fragments.find(f=>f.purpose==='pdf_label_review'&&f.frame_id===registration.frame_id);
 if(!fragment?.png||fragment.label_id!==registration.label_id)return;
 const frames=context.pdfReadings136??=new Map();
 const key=registration.frame_id;
 const existing=frames.get(key);
 if(existing?.submitted){
  result.pdf_reading136={review_only:true,status:'ALREADY_SUBMITTED'};
  return;
 }
 if(!existing&&frames.size>=frameLimit){
  result.pdf_reading136={review_only:true,status:'FRAME_LIMIT'};
  return;
 }
 if(!existing)frames.set(key,structuredClone({
  drawing_id:ref.drawing_id,revision:ref.revision,label_id:fragment.label_id,frame_id:key,
  pdf_sha256:result.pdf.sha256,pdf_page:result.pdf.page,crop_px:fragment.box,
  source_from_image:fragment.source_from_image,witnesses_px:registration.source_px,
  check_occlusion:registration.check_occlusion
 }));
 result.pdf_reading136={review_only:true,status:'AWAITING_READING',tool:'tflex_review_pdf_reading',
  label_id:fragment.label_id,frame_id:key,
  instruction:'Верни frame_id, label_id, value и unit. Если число неясно, верни value=null. При пересечении подписи сверь её с первым фрагментом, прежде чем передать число с checked_context=true.'};
}

export function submitPdfReading136(context,ref,answer){
 const receipt=context.pdfReadings136?.get(answer.frame_id);
 if(!receipt||receipt.label_id!==answer.label_id||receipt.drawing_id!==ref.drawing_id||receipt.revision!==ref.revision)
  throw Error('UNKNOWN_PDF_FRAME');
 if(receipt.submitted)throw Error('PDF_FRAME_ALREADY_SUBMITTED');
 if(answer.value===undefined)throw Error('MISSING_PDF_READING');
 if(answer.value!==null&&receipt.check_occlusion&&answer.checked_context!==true)
  throw Error('CHECK_PDF_OCCLUSION');
 const {accepted,rejected}=bindReadings([{label_id:receipt.label_id,kind:'linear'}],[{...answer,kind:'linear'}]);
 if(!accepted.length&&rejected[0]?.code!=='UNREADABLE')throw Error('INVALID_PDF_READING');
 receipt.submitted=true;
 const {submitted,...evidence}=receipt;
 return {review_only:true,status:accepted.length?'READING_FOR_REVIEW':'UNREADABLE',
  reading:accepted[0]??null,evidence,
  instruction:accepted.length?'Сверь число, единицу и назначение выносных в контексте детали.':'Запроси более чёткий фрагмент надписи.'};
}
