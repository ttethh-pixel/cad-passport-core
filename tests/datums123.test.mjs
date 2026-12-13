import test from 'node:test';
import assert from 'node:assert/strict';
import {datums123} from '../mcp/vision/datums123.mjs';

const segment=(id,x,y,end,layer)=>({id,axis:'y',a:[x,y],b:[x,end],layer});
function drawing(){
 const sheet={dimensions:{links:[{label_id:'L1',view_id:'V1',axis:'X',kind:'step',
   anchors:[[80,12],[20,12]],extensions:['e1','e2'],nominal_mm:48}]},
   material:{views:[{id:'V1',box:[20,40,100,60]}]}};
 const g={segments:[segment('e1',80,9,54,'extension'),segment('e2',20,9,37,'extension'),
    segment('slot',80,57,74,'inner'),segment('left',20,40,100,'outer')],circles:[]};
 return {sheet,g};
}

test('preserves anchor order, no mutation or nominal leakage',()=>{
 const {sheet,g}=drawing(),before=structuredClone({sheet,g});
 const [l]=datums123(null,sheet,g);
 assert.deepEqual([l.from,l.to,l.axis],['edge','outer','X']);
 assert.deepEqual(l.evidence.map(e=>e.segment),['slot','left']);
 assert.deepEqual(l.evidence.map(e=>e.extension),['e1','e2']);
 assert.equal('nominal_mm' in l,false);
 assert.deepEqual({sheet,g},before);
});

test('circle centre, symmetry line and coincident edge conflict',()=>{
 const {sheet,g}=drawing();
 g.circles=[{id:'C',center:[80,60],radius:10}];
 assert.equal(datums123(null,sheet,g)[0].from,'unknown');
 g.segments[2].layer='axis';
 assert.equal(datums123(null,sheet,g)[0].from,'axis');
 g.segments.splice(2,1);
 const [l]=datums123(null,sheet,g);
 assert.equal(l.from,'axis');
 assert.equal(l.evidence[0].source,'circle_center');
 g.circles[0].center=[80,160];
 assert.equal(datums123(null,sheet,g)[0].from,'unknown');
});

test('midpoint, outer rectangle, hidden contour and remote witness are insufficient',()=>{
 const {sheet,g}=drawing();
 g.segments[0].b[1]=22;
 g.segments[3].layer='hidden';
 const [l]=datums123(null,sheet,g);
 assert.deepEqual([l.from,l.to],['unknown','unknown']);
 sheet.dimensions.links[0].anchors[0][0]=70;
 assert.equal(datums123(null,sheet,{})[0].from,'unknown');
});

test('rotating the sheet does not reverse the dimension',()=>{
 const {sheet,g}=drawing(),link=sheet.dimensions.links[0];
 for(const s of g.segments){s.axis='x';s.a.reverse();s.b.reverse()}
 for(const p of link.anchors)p.reverse();
 sheet.material.views[0].box=[40,20,60,100];
 link.axis='Z';
 const [l]=datums123(null,sheet,g);
 assert.deepEqual([l.from,l.to,l.axis],['edge','outer','Z']);
});

test('offset shaft needs raster evidence including the return edge',()=>{
 const {sheet}=drawing();
 const src={width:160,height:120,data:new Uint8Array(160*120*4).fill(255)};
 const draw=(x,y)=>{const n=4*(y*160+x);src.data.fill(0,n,n+3)};
 for(let y=9;y<=95;y++)draw(20,y);
 assert.equal(datums123(src,sheet,{})[0].to,'unknown');
 for(let x=20;x<55;x++)draw(x,40);
 assert.equal(datums123(src,sheet,{})[0].to,'outer');
 src.data.fill(255);
 assert.equal(datums123(src,sheet,{})[0].to,'unknown');
});

test('ambiguous assignments stay unresolved, radial links ignored',()=>{
 const {sheet,g}=drawing();
 sheet.dimensions.ambiguous=['L1'];
 sheet.dimensions.links.push({...sheet.dimensions.links[0],kind:'diameter',label_id:'L2'});
 const result=datums123(null,sheet,g);
 assert.equal(result.length,1);
 assert.deepEqual([result[0].from,result[0].to],['unknown','unknown']);
 assert.deepEqual(datums123(null,null,null),[]);
});

test('a repeated centreline pattern differs from hidden edges of equal dash length',()=>{
 const {sheet}=drawing();
 sheet.dimensions.links[0].anchors[0][0]=70;
 const src={width:160,height:120,data:new Uint8Array(160*120*4).fill(255)};
 function infer(runs){
  src.data.fill(255);
  const draw=y=>{const n=4*(160*y+70);src.data.fill(0,n,n+3)};
  for(let y=12;y<=38;y++)draw(y);
  let v=43;
  for(const len of runs){
   for(let k=0;k<len;k++)draw(v++);
   v+=3;
  }
  return datums123(src,sheet,{})[0].from;
 }
 assert.equal(infer([10,2,10,2,10]),'axis');
 assert.equal(infer([8,8,8,8,8]),'unknown');
});
