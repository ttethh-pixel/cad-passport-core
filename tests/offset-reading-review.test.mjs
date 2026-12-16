import test from 'node:test';
import assert from 'node:assert/strict';
import {offsetReadingConflicts} from '../mcp/vision/offset-reading-review.mjs';

const v={id:'V1',box:[0,0,360,260]};
const src={width:550,height:360};
const diameter={kind:'diameter',field:'value',through:true,value:8,box:[200,98,35,12]};
const geometry={circles:[{center:[125,130],radius:20,support:.99}]};
function e(id,axis,mm,span,ext,box,flags=[]){
 return {id,kind:'linear',mm,view_id:'V1',box,flags,line:{axis,span,length:span[1]-span[0],extensions:ext,
  anchors:span.map(x=>axis==='x'?[x,45]:[44,x])}};
}
const dims=[
 e('width','x',50,[60,310],['left','right'],[190,25,28,14]),
 e('height','y',34,[50,220],['top','bottom'],[20,132,20,15]),
 e('offset','y',20,[130,220],['centre','bottom'],[30,174,22,12],['SCALE_OUTLIER']),
 e('tip','y',18,[126,139],[null,null],[42,132,6,7]),
 e('another','y',18,[55,145],['foreign','shelf'],[325,103,12,10])
];
const go=(edges=dims,marks=[diameter])=>offsetReadingConflicts({edges},geometry,marks,[v],src);
test('Локальная вырезка показывает спорную надпись и соседний наконечник, не подменяет номинал',()=>{
 const before=structuredClone(dims);
 const [q]=go();
 assert.equal(q.ref,'offset');assert.deepEqual(q.near_tip_refs,['tip']);
 assert.deepEqual(q.endpoints_px,[[44,130],[44,220]]);
 assert(q.review_only);assert.equal(q.value,undefined);assert.deepEqual(dims,before);
});
test('Мелкая верная надпись и выноска за контуром остаются пригодными',()=>{
 const correct=e('offset','y',18,[130,220],['centre','bottom'],[30,174,4,6]);
 const external={...diameter,box:[328,98,30,12]};
 assert.deepEqual(go([dims[0],dims[1],correct,dims[3]], [external]),[]);
 assert.deepEqual(go([dims[0],dims[1],correct,dims[3]], [{...external,box:[365,98,30,12]}]),[]);
 assert.equal(go([dims[0],dims[1],dims[2]], [{...external,box:[365,98,30,12]}]).length,0);
});
test('Одинаковое число с чужой опоры не служит исправлением',()=>{
 const [q]=go();
 assert.deepEqual(q.scale_sources,['width','height']);
 assert(!JSON.stringify(q).includes('another'));
 const bad={...dims[2],line:{...dims[2].line,extensions:['centre','foreign']}};
 assert.deepEqual(go([dims[0],dims[1],bad,dims[3],dims[4]]),[]);
});
