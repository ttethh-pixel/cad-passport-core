import test from 'node:test';
import assert from 'node:assert/strict';
import {tips126} from '../mcp/vision/tips126.mjs';
import {rowLinks126} from '../mcp/vision/chain126.mjs';
import {scoped126} from '../mcp/vision/scoped126.mjs';
import {checkLocal126} from '../mcp/vision/local126.mjs';

function shafts(vertical=false,outer=false,half=false){
 const src={width:180,height:180,data:Buffer.alloc(180*180*4,255)};
 function ink(u,v){
   const k=4*(vertical?v+180*u:u+180*v);
   src.data.fill(0,k,k+3);
 }
 const box=vertical?[10,78,21,24]:[78,10,24,21];
 const labels=[{id:'L',rotation:vertical?90:0,box,reading_box120:box}];
 for(const sign of [-1,1]){
   if(half&&sign>0)continue;
   const x=90+sign*(outer?22:55),dir=outer?sign:-sign;
   for(let y=9;y<60;y++)ink(x,y);
   for(let n=0;n<26;n++){
     const height=n<=15?Math.floor(n/3):0;
     for(let q=-height;q<=height;q++)ink(x+n*dir,20+q);
   }
 }
 const sheet={roles:{views:[{id:'V',axes:['X','Y']}]},dimensions:{links:[],ambiguous:[]},
    material:{views:[{id:'V',box:vertical?[50,20,80,140]:[20,50,140,80]}]}};
 return {src,labels,sheet};
}
test('opposed heads survive rotation and outside placement, never write a nominal',()=>{
 for(const v of [false,true])for(const outer of [false,true]){
   const {src,labels,sheet}=shafts(v,outer);
   const [l]=tips126(src,labels,sheet);
   assert(l);assert.equal(l.axis,v?'Y':'X');
   assert.equal(l.status,'review');assert.equal(l.nominal_mm,null);
   assert(Math.abs(l.span_px-(outer?44:110))<=2);
   sheet.dimensions.links.push(l);
   assert.deepEqual(tips126(src,labels,sheet),[]);
 }
});
test('one arrow or a second equally plausible view blocks a new link',()=>{
 for(const half of [true,false]){
   const {src,labels,sheet}=shafts(false,false,half);
   if(!half)sheet.material.views.push({...sheet.material.views[0]});
   assert.deepEqual(tips126(src,labels,sheet),[]);
 }
});
test('ambiguity remains active and overlapping candidates cannot be separated',()=>{
 const {labels,sheet}=shafts();
 const link={view_id:'V',axis:'X',kind:'step',status:'review',origin:'paired_shaft',label_id:'L',
   arrow_evidence:[true,true],anchors:[[35,20],[145,20]]};
 const old={...link,anchors:[[45,50],[140,50]]};
 const d=sheet.dimensions;
 d.links=[link];d.ambiguous=['L'];d.alternatives126=[{label_id:'L',reason:'shared_arrows',hits:[old]}];
 assert(scoped126(sheet,labels).has('L'));
 assert.deepEqual(d.ambiguous,['L']);
 old.anchors[0][1]=20;
 assert.equal(scoped126(sheet,labels).size,0);
});
test('symmetric circles without a crossing centre or second label stay unresolved',()=>{
 const sheet={material:{views:[{id:'V',box:[40,0,100,100]}]},roles:{views:[{id:'V',axes:['X','Z']}]},dimensions:{links:[]}};
 const rows=[{direction:0,view_id:'V',label_ids:['A','B'],points_px:[[65,50],[90,50],[115,50]],radii_px:[6,6]}];
 const labels=[{id:'A',rotation:0,reading_box120:[15,40,16,11]},{id:'B',rotation:0,reading_box120:[145,40,16,11]}];
 const g={segments:[]};
 assert.equal(rowLinks126(rows,labels,sheet,g).length,0);
 g.segments.push({id:'S',layer:'axis',axis:'y',a:[90,10],b:[90,90]});
 assert.equal(rowLinks126(rows,labels,sheet,g).length,2);
 assert.equal(rowLinks126(rows,labels.slice(1),sheet,g).length,0);
 rows[0].points_px[1][0]=94;
 assert.equal(rowLinks126(rows,labels,sheet,g).length,0);
});
test('chain check requires shared surfaces and units, never edits the input',()=>{
 const tasks={items:[[0,10],[10,40],[0,40]].map(([x,y],k)=>({label_id:'L'+k,caption_id:'C',view_id:'V',role:'top',
   possible_axis:'X',anchors_px:[[x,10],[y,10]],status:'review'}))};
 const a=[['A','B','5'],['B','C','15'],['A','C','21']].map(([from,to,text],k)=>({
   label_id:'L'+k,caption_id:'C',view_id:'V',role:'top',axis:'X',kind:'linear',unit:'mm',from,to,text}));
 const before=structuredClone(a);
 assert(checkLocal126(tasks,a).chains[0].conflict);
 assert.deepEqual(a,before);
 a[2].text='20';assert(!checkLocal126(tasks,a).chains[0].conflict);
 a[1].from='D';assert.equal(checkLocal126(tasks,a).chains.length,0);
 a[1].unit='cm';assert(checkLocal126(tasks,a).rows[1].codes.includes('VERIFY_UNITS'));
 a[2].text='Ø20';assert(checkLocal126(tasks,a).rows[2].codes.includes('VERIFY_SYMBOL'));
 assert(checkLocal126(tasks,[a[0],a[0]]).rows.every(r=>r.codes.includes('DUPLICATE')));
 assert.throws(()=>checkLocal126(tasks,[{...a[0],view_id:'foreign'}]));
});
