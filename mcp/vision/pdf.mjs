import {PDFiumLibrary} from '@hyzyla/pdfium';
import {PNG} from 'pngjs';
import {mkdtemp,readFile,writeFile,rm,stat} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';
let library;
export async function renderPdf(bytes,pageNumber,limit=3072){
  if(bytes.length>32*1024*1024)throw Error('PDF over 32 MiB');
  const pdf=await (await(library??=PDFiumLibrary.init())).loadDocument(bytes);
  try{
    const pages=pdf.getPageCount();
    if(pages!==1&&pageNumber===undefined)throw Error('PDF contains '+pages+' pages. Specify pdf_page starting at 1');
    const page=pageNumber??1;
    if(!Number.isInteger(page)||page<1||page>pages)throw Error('Invalid pdf_page');
    const p=pdf.getPage(page-1),{width,height}=p.getSize({scale:1});
    if(!(width>0&&height>0))throw Error('Invalid PDF page');
    const raw=await p.render({scale:limit/Math.max(width,height),render:'raw'});
    const data=Buffer.from(raw.data);
    return {width:raw.width,height:raw.height,data,pages,page};
  }finally{pdf.destroy();}
}
export async function prepareInput(store,a){
  if(!/\.pdf$/i.test(a.image_path)){
    if(a.pdf_page!==undefined)throw Error('pdf_page requires PDF');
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
    return result;
  }finally{await rm(temp,{recursive:true,force:true});}
}
