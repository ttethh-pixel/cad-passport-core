import {execFile} from 'node:child_process';
import {promisify} from 'node:util';

const execute=promisify(execFile);
const dimensions={A3:[420,297],A4:[210,297]};
const pointsToMm=25.4/72;

export function parseDrawingPdfPage(stdout,format){
  const expected=dimensions[format];
  if(!expected)throw new Error('Unsupported drawing PDF format: '+format);
  const pages=Number(stdout.match(/^Pages:[ \t]*(\d+)[ \t]*\r?$/m)?.[1]);
  const rotation=Number(stdout.match(/^(?:Page rot|Page\s+1\s+rot):[ \t]*(-?\d+)[ \t]*\r?$/m)?.[1]);
  const mediaBox=stdout.match(/^(?:Page\s+1\s+)?MediaBox:[ \t]*([^\r\n]+)$/m)?.[1]
    .trim().split(/\s+/).map(Number);
  if(pages!==1||!mediaBox||mediaBox.length!==4||!mediaBox.every(Number.isFinite)||
    !Number.isSafeInteger(rotation)||rotation%90!==0)
    throw new Error('Expected one PDF page with a readable MediaBox and rotation');
  const [left,bottom,right,top]=mediaBox;
  if(right<=left||top<=bottom)throw new Error('PDF MediaBox must have positive dimensions');
  const rotation_degrees=((rotation%360)+360)%360;
  const unrotated=[(right-left)*pointsToMm,(top-bottom)*pointsToMm];
  const size_mm=rotation_degrees===90||rotation_degrees===270?[unrotated[1],unrotated[0]]:unrotated;
  if(!size_mm.every((length,index)=>Math.abs(length-expected[index])<=0.1))
    throw new Error('Physical PDF size does not match '+format);
  return {pages,size_mm,media_box_pt:mediaBox,rotation_degrees};
}

export async function checkDrawingPdfInspector(){
  await execute('pdfinfo',['-v'],{timeout:10000,windowsHide:true});
}

export async function measureDrawingPdfPage(file,format){
  const {stdout}=await execute('pdfinfo',['-box',file],{timeout:10000,windowsHide:true});
  return parseDrawingPdfPage(stdout,format);
}
