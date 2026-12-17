import {PDFiumLibrary} from '@hyzyla/pdfium';
import {PNG} from 'pngjs';
import {mkdtemp,readFile,writeFile,rm,stat} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';
import {vectorWindow133,pageContent133} from './window133.mjs';
import {strokes133} from './strokes133.mjs';
import {register135} from './register135.mjs';
import {vector134} from './vector134.mjs';
import {isPng,attachmentBytes} from '../pdm/stand.mjs';
let library;
export async function renderPdf(bytes,pageNumber,limit=3072,inspect=false){
  if(bytes.length>32*1024*1024)throw Error('PDF over 32 MiB');
  const pdf=await (await(library??=PDFiumLibrary.init())).loadDocument(bytes);
  try{
    const pages=pdf.getPageCount();
    if(pages!==1&&pageNumber===undefined)throw Error('PDF contains '+pages+' pages. Specify pdf_page starting at 1');
    const page=pageNumber??1;
    if(!Number.isInteger(page)||page<1||page>pages)throw Error('Invalid pdf_page');
    const p=pdf.getPage(page-1),{width,height}=p.getSize({scale:1});
    if(!(width>0&&height>0))throw Error('Invalid PDF page');
    let page_content;
    if(inspect){
      const kinds=new Set(),n=p.getObjectCount();
      for(let k=0;k<Math.min(1024,n);k++)kinds.add(p.getObject(k).type);
      page_content=n>1024||!n||kinds.has('form')?'unknown':
        kinds.has('image')?kinds.size===1?'raster':'mixed':'vector';
    }
    const raw=await p.render({scale:limit/Math.max(width,height),render:'raw'});
    const data=Buffer.from(raw.data);
    return {width:raw.width,height:raw.height,data,pages,page,...(inspect&&{page_content})};
  }finally{pdf.destroy();}
}
export async function prepareInput(store,a){
  if(!/\.pdf$/i.test(a.image_path)){
    if(a.pdf_page!==undefined)throw Error('pdf_page requires PDF');
    if(!/\.(png|bmp|jpe?g)$/i.test(a.image_path)){
      if(!path.isAbsolute(a.image_path)||a.image_path.startsWith('\\\\'))throw Error('Use an absolute local attachment path');
      const input=await attachmentBytes(a.image_path);
      if(!isPng(input))throw Error('Неподдерживаемые байты вложения. Прикрепи исходный PNG, JPEG или PDF.');
      return store.prepare(a.image_path,a.include_fragments,false,false,'model',input);
    }
    return store.prepare(a.image_path,a.include_fragments,false,false,'model');
  }
  if(!path.isAbsolute(a.image_path)||a.image_path.startsWith('\\\\')||(await stat(a.image_path)).size>32*1024*1024)
    throw Error('Use absolute local PDF up to 32 MiB');
  const bytes=await readFile(a.image_path),img=await renderPdf(bytes,a.pdf_page);
  const temp=await mkdtemp(path.join(os.tmpdir(),'tflex-pdf-'));
  try{
    const file=path.join(temp,'page-'+img.page+'.png');
    await writeFile(file,PNG.sync.write(img));
    const result=await store.prepare(file,a.include_fragments,false,false,'model');
    result.pdf={sha256:createHash('sha256').update(bytes).digest('hex'),page:img.page,pages:img.pages};
    if(pdfEnabled129()){
      activePDF={id:result.drawing_id,sha:result.source.sha256,width:img.width,height:img.height,
        bytes,pdf:{...result.pdf}};
      result.pdf.detail_tool='tflex_detect_labels';
    }
    return result;
  }finally{await rm(temp,{recursive:true,force:true});}
}

// The active session retains only the last explicitly supplied PDF.
// Never infer a path from a raster, project folder or library.
let activePDF;
export function pdfEnabled129(){
  return ['pdf','combined'].includes(process.env.TFLEX_STUDY_129);
}
export function hasPdf129(record){
  return pdfEnabled129()&&!!activePDF&&activePDF.id===record.drawing_id&&
    activePDF.sha===record.source?.sha256&&activePDF.width===record.source.width&&activePDF.height===record.source.height;
}
export async function detailPdf129(record,box,focus,source,request,labels){
  if(!hasPdf129(record))throw Error('Explicit PDF for this drawing is unavailable. Supply the original PDF or a detailed image.');
  const doc=activePDF;
  if(!Array.isArray(box)||box.length!==4||!box.every(Number.isSafeInteger))throw Error('Expected integer pdf_box [x,y,width,height]');
  const [x,y,w,h]=box;
  if(x<0||y<0||w<=0||h<=0||x+w>doc.width||y+h>doc.height||w*h>240000)
    throw Error('Select a smaller in-page pdf_box');
  if(process.env.TFLEX_STUDY_132==='combined'&&['pdf','combined'].includes(process.env.TFLEX_STUDY_133))
    return detailWindow133(doc,box,focus,source,request,labels,[record.drawing_id,record.revision,doc.pdf.sha256,doc.pdf.page]);
  // Render the same selected page in its original orientation and crop box.
  // PDFium handles page rotation identically in both passes.
  const ratio=Math.min(2,Math.sqrt(23500000/(doc.width*doc.height)));
  const full=await renderPdf(doc.bytes,doc.pdf.page,Math.floor(Math.max(doc.width,doc.height)*ratio),true);
  const sx=full.width/doc.width,sy=full.height/doc.height;
  if(sx<1.4||sy<1.4||Math.abs(sx-sy)>.01)throw Error('PDF registration uncertain. Supply a detailed image.');
  const left=Math.floor(x*sx),top=Math.floor(y*sy);
  const width=Math.ceil((x+w)*sx)-left,height=Math.ceil((y+h)*sy)-top;
  if(width*height>1000000||left+width>full.width||top+height>full.height)throw Error('Invalid PDF detail extent');
  const tile=new PNG({width,height});
  PNG.bitblt(full,tile,left,top,width,height,0,0);
  return {review_only:true,pdf:doc.pdf,page_content:full.page_content,
    fragments:[{purpose:'pdf_detail',box,width,height,rotation:0,
      source_from_image:[[1/sx,0,left/sx],[0,1/sy,top/sy]],
      png:PNG.sync.write(tile).toString('base64')}],
    instruction:'Сверь с исходным листом. Состав страницы не доказывает качество конкретного фрагмента. Если линии сливаются, запроси отдельный снимок. Не измеряй миллиметры по пикселям.'};
}

async function detailWindow133(doc,box,focus,source,request,labels,ref){
 const base={review_only:true,pdf:doc.pdf,page_content:'unknown'};
 const hold=reason=>({...base,window133:{method:'source_detail',reason},fragments:[],
  instruction:'Не удалось подтвердить векторный фрагмент. Запроси чёткий исходник или отдельный снимок, не назначай размер по пикселям.'});
 if(source?.width!==doc.width||source?.height!==doc.height)return hold('PDF_WINDOW_REGISTRATION');
 try{
  const pdf=await (await library).loadDocument(doc.bytes);
  try{
   const page=pdf.getPage(doc.pdf.page-1);
   base.page_content=pageContent133(page);
   if(base.page_content!=='vector')return hold('PDF_NOT_VECTOR');
   const {tile,scale,source_from_image}=vectorWindow133(page,source,box);
   const {width,height}=tile;
   const result={...base,window133:{method:'vector_window',scale},
    fragments:[{purpose:'pdf_detail',box,width,height,rotation:0,scale,source_from_image,
     png:PNG.sync.write(tile).toString('base64')}],
    instruction:'Проверь обе выносные и надпись на исходнике. Расстояние в пикселях не задаёт номинал.'};
   try{result.strokes133=strokes133(tile,source_from_image,focus)}
   catch{result.strokes133={review_only:true,status:'UNRESOLVED'}}
   if(process.env.TFLEX_STUDY_133==='combined'&&['vector','combined'].includes(process.env.TFLEX_STUDY_134))
    result.vector134=vector134(page,source,box,scale,result.strokes133);
   if(process.env.TFLEX_STUDY_134==='combined'&&['pdf','combined'].includes(process.env.TFLEX_STUDY_135)&&result.vector134){
    const {fragment,...review}=register135({page,src:source,tile,box,k:scale,request,labels,pair:result.vector134,ref});
    result.registration135=review;
    if(fragment){
     result.fragments.push(fragment);
     result.instruction='Сверь отдельную надпись с первым фрагментом и обеими выносными. При сомнении запроси снимок. Не назначай размер по пикселям.'+
      (review.check_occlusion?' Надпись пересечена графикой, проверь её дополнительно.':'');
    }
   }
   return result;
  }finally{pdf.destroy()}
 }catch(e){return hold(/^PDF_WINDOW_[A-Z]+$/.test(e.message)?e.message:'PDF_WINDOW_UNAVAILABLE')}
}
