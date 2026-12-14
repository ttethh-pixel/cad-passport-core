// @hyzyla/pdfium 3.0.1 exposes the page and WASM handles as implementation
// details. Use only this adapter and fail closed on incompatible bindings.
const api=['Create','Destroy','GetBuffer','GetStride','FillRect'].map(k=>'_FPDFBitmap_'+k).concat('_FPDF_RenderPageBitmap');

function sample(page,W,H,[x,y,w,h],scale){
 const width=w*scale,height=h*scale,m=page.module;
 if(!Number.isSafeInteger(page.pageIdx)||page.pageIdx<=0||!api.every(k=>typeof m?.[k]==='function'))throw Error('PDF_WINDOW_API');
 const bitmap=m._FPDFBitmap_Create(width,height,1);
 if(!bitmap)throw Error('PDF_WINDOW_ALLOCATION');
 try{
  if(m._FPDFBitmap_GetStride(bitmap)!==width*4)throw Error('PDF_WINDOW_STRIDE');
  m._FPDFBitmap_FillRect(bitmap,0,0,width,height,0xffffffff);
  // FPDF_ANNOT, FPDF_LCD_TEXT and FPDF_REVERSE_BYTE_ORDER, as for renderPdf.
  m._FPDF_RenderPageBitmap(bitmap,page.pageIdx,-x*scale,-y*scale,W*scale,H*scale,0,0x13);
  const start=m._FPDFBitmap_GetBuffer(bitmap),end=start+4*width*height;
  if(!Number.isSafeInteger(start)||start<=0||!(m.HEAPU8 instanceof Uint8Array)||end>m.HEAPU8.length)
   throw Error('PDF_WINDOW_BUFFER');
  return {width,height,data:Buffer.from(m.HEAPU8.subarray(start,end))};
 }finally{m._FPDFBitmap_Destroy(bitmap)}
}

function checkRegistration(base,tile,[x,y,w,h]){
 if(base.data?.length!==base.width*base.height*4)return false;
 let changed=0,ink=0;
 for(let j=0;j<h;j++)for(let i=0;i<w;i++){
  const at=4*((y+j)*base.width+x+i),k=4*(j*w+i);
  let diff=0,dark=0;
  for(let c=0;c<3;c++){
   diff=Math.max(diff,Math.abs(base.data[at+c]-tile.data[k+c]));
   dark=Math.max(dark,255-base.data[at+c]);
  }
  if(dark>64)ink++;
  if(diff>32)changed++;
 }
 return ink>=8&&changed<=ink*.025;
}

// Whole-page dimensions refer to the exact integer device grid of the
// prepared drawing, not PDF points. This preserves page rotation/CropBox.
export function vectorWindow133(page,base,box){
 const {width:W,height:H}=base;
 if(!Array.isArray(box)||box.length!==4||![W,H,...box].every(Number.isSafeInteger))throw Error('PDF_WINDOW_BOX');
 const [x,y,w,h]=box;
 if(W<=0||H<=0||Math.max(W,H)>16384||x<0||y<0||w<=0||h<=0||x+w>W||y+h>H||w*h>240000)
  throw Error('PDF_WINDOW_BOX');
 const scale=Math.min(8,Math.floor(Math.sqrt(1000000/(w*h))));
 if(!checkRegistration(base,sample(page,W,H,box,1),box))throw Error('PDF_WINDOW_REGISTRATION');
 const tile=sample(page,W,H,box,scale);
 return {tile,scale,source_from_image:[[1/scale,0,x],[0,1/scale,y]]};
}

export function pageContent133(page){
 const n=page.getObjectCount();
 if(n<1||n>1024)return 'unknown';
 const kinds=new Set();
 for(let i=0;i<n;i++)kinds.add(page.getObject(i).type);
 if(kinds.has('form'))return 'unknown';
 if(kinds.has('image'))return kinds.size===1?'raster':'mixed';
 return [...kinds].every(k=>['text','path','shading'].includes(k))?'vector':'unknown';
}
