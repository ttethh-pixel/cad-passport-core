import test from 'node:test';
import assert from 'node:assert/strict';
import {parseDrawingPdfPage} from '../scripts/drawing-pdf-page.mjs';

const pdfInfo=(width,height,rotation=0,pages=1)=>{
  const pt=mm=>mm*72/25.4;
  return `Pages: ${pages}\nPage rot: ${rotation}\nMediaBox: -10 -20 ${pt(width)-10} ${pt(height)-20}\n`;
};

test('physical drawing PDF dimensions account for page rotation and translated MediaBox',()=>{
  const a3=parseDrawingPdfPage(pdfInfo(297,420,90),'A3');
  assert.equal(a3.rotation_degrees,90);
  assert.ok(Math.abs(a3.size_mm[0]-420)<0.001&&Math.abs(a3.size_mm[1]-297)<0.001);
  const a4=parseDrawingPdfPage(pdfInfo(210,297,-180),'A4');
  assert.equal(a4.rotation_degrees,180);
  assert.ok(Math.abs(a4.size_mm[0]-210)<0.001&&Math.abs(a4.size_mm[1]-297)<0.001);
});

test('wrong physical format and incomplete or multipage PDF reports fail closed',()=>{
  assert.throws(()=>parseDrawingPdfPage(pdfInfo(420,297,90),'A3'),/does not match/);
  assert.throws(()=>parseDrawingPdfPage(pdfInfo(420,297,0,2),'A3'),/one PDF page/);
  assert.throws(()=>parseDrawingPdfPage('Pages: 1\nMediaBox: 0 0 300 400\n','A4'),/rotation/);
  assert.throws(()=>parseDrawingPdfPage('Pages: 1\nPage rot: 0\nMediaBox: 50 0 10 20\n','A4'),/positive/);
});
