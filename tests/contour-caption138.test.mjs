import assert from 'node:assert/strict';
import test from 'node:test';
import {contourCaptionViews138} from '../mcp/vision/contour-caption138.mjs';

function source(){
 const width=220,height=164,data=new Uint8Array(width*height*4).fill(255);
 const pixel=(x,y)=>data.set([110,235,235,255],4*(y*width+x));
 const horizontal=(x,y,length)=>{for(let i=0;i<length;i++)pixel(x+i,y)};
 const vertical=(x,y,length)=>{for(let i=0;i<length;i++)pixel(x,y+i)};
 return {width,height,data,horizontal,vertical};
}
test('finds a pale connected contour without importing it as a global view',()=>{
 const src=source();
 src.horizontal(16,28,74);src.horizontal(16,71,74);
 src.vertical(16,28,44);src.vertical(89,28,44);
 const views=[{id:'p',box:[140,95,24,36]}];
 const extra=contourCaptionViews138(src,views);
 assert.deepEqual(extra,[{id:'shape138-16-28',box:[16,28,74,44],review_only:true}]);
 assert.equal(views.length,1);
 assert.deepEqual(contourCaptionViews138(src,[...views,{box:[35,45,24,32]}]),[]);
});
test('excludes colour at the margins and an open line without the opposite boundary',()=>{
 const src=source();
 src.horizontal(0,0,200);src.horizontal(0,150,200);
 src.vertical(0,0,151);src.vertical(199,0,151);
 src.horizontal(24,38,74);src.vertical(24,38,45);
 assert.deepEqual(contourCaptionViews138(src,[]),[]);
});
