// Analytic triangular arrowheads, rasterised with 4x4 coverage. No sheet data.
import {detect128} from '../../mcp/vision/opposing128.mjs';
import {merge} from './merge128.mjs';
function scene(vertical,span,length,height,phase,style){
 const size=136,src={width:size,height:size,data:new Uint8Array(size*size*4).fill(255)};
 const lo=65-span/2+phase,hi=lo+span,center=59+phase;
 for(let y=49;y<=69;y++)for(let x=12;x<=121;x++){
   let hits=0;
   for(let a=0;a<4;a++)for(let b=0;b<4;b++){
     const u=x+(a-1.5)/4,v=y+(b-1.5)/4;
     const left=u<lo,t=left?lo-u:u-hi;
     const h=Math.abs(v-center);
     if(t<0||t>length+10)continue;
     if(h<.55){hits++;continue}
     if(t>length||style==='stem'||style==='one'&&!left)continue;
     if(h<height*(style==='box'?1:t/length))hits++;
   }
   const k=4*(vertical?y+x*size:x+y*size);
   src.data.fill(Math.round(255*(1-hits/16)),k,k+3);
 }
 const l={box:vertical?[44,15,31,101]:[15,44,101,31],rotation:vertical?90:0};
 const p=detect128(src,l,process.argv.includes("--merge")?merge:undefined);
 const err=p?Math.max(...p.points.map((q,i)=>Math.hypot(q[Number(vertical)]-(i?hi:lo),q[Number(!vertical)]-center))):null;
 return [Number(!!p),err?.toFixed(4)??'',Number(err!==null&&err<=Math.min(5,.1*span))];
}
console.log('vertical,span,length,half_height,phase,style,detected,max_error_px,within_ten_percent');
for(const v of [false,true])for(const span of [8,12,18,24])for(const len of [9,12,16,21])
 for(const h of [2,3,4,5])for(const phase of [0,.33,.5])for(const type of ['pair','stem','one','box'])
   console.log([v,span,len,h,phase,type,...scene(v,span,len,h,phase,type)].join(','));
