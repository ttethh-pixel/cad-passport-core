import test from 'node:test';
import assert from 'node:assert/strict';
import {gap131} from '../mcp/vision/gap131.mjs';

function fixture({vertical=false,internal=false,shift=0,span=8,h=9}={}){
 const width=160,src={width,height:width,data:Buffer.alloc(width*width*4,255)};
 const point=(x,y)=>vertical?[y+shift,x+shift]:[x+shift,y+shift];
 const box=(x,y,w,h)=>[...point(x,y),...(vertical?[h,w]:[w,h])];
 function ink(x,y,density=1){
   const [u,v]=point(x,y),k=4*(u+width*v);
   src.data.fill(Math.round(255*(1-density)),k,k+3);
 }
 const view={id:'a',box:internal?box(20,15,84,70):box(50,55,50,45)};
 const label={id:'new',box:box(internal?51:20,41-h,internal?21:18,h),rotation:vertical?90:0};
 label.reading_box120=label.box;
 const sheet={roles:{views:[{id:view.id,axes:['X','Z']}]},material:{views:[view]},dimensions:{links:[],ambiguous:[]}};
 function head(x,d){
   ink(x+d,40,.5);ink(x+2*d,40,.6);
   for(const y of [39,41])ink(x+4*d,y,.3);
 }
 if(internal){
   for(let x=20;x<=103;x++){
     ink(x,40);
     if(x<23||x>100)for(let y=20;y<=60;y++)ink(x,y);
   }
   head(22,1);head(101,-1);
   const axis=vertical?'Z':'X';
   const link={label_id:'outer',kind:'overall',axis,view_id:'a',
     anchors:[point(20,5),point(103,5)],witness122:{verified:true}};
   sheet.dimensions.links.push(link);
   sheet.dimensions.interior122=[{...link,label_id:label.id,status:'review',
      reason:'SHAFT_INSIDE_PROJECTION',arrow_evidence:[true,true],anchors:[point(20,40),point(103,40)]}];
 }else{
   for(let x=18;x<=72;x++)ink(x,40);
   for(let y=36;y<=54;y++)for(const x of [50,50+span])ink(x,y);
   head(50,-1);head(50+span,1);
 }
 const run=(labels=[label])=>{
   gap131(src,sheet,labels);
   return sheet.dimensions.links.filter(l=>l.label_id===label.id);
 };
 return {sheet,point,ink,run,label};
}

test('external pair requires two tapered shoulders and two distinct witnesses',()=>{
 for(const vertical of [false,true])for(const shift of [0,15])for(const h of [8,11])for(const span of [7,12]){
   const {point,run}=fixture({vertical,shift,h,span});
   const [link]=run();
   assert.deepEqual(link.anchors,[point(50,40),point(50+span,40)]);
   assert.equal(link.status,'review');
   assert.equal(link.nominal_mm,null);
   assert.equal(run().length,1);
 }
 for(const breakPair of [
   ({ink})=>{for(let y=44;y<51;y++)ink(50,y,0)},
   ({ink})=>{for(let y=36;y<55;y++)ink(54,y)},
   ({ink})=>{for(const y of [39,41])ink(46,y,0)},
   ({ink})=>ink(45,40,0),
   ({sheet})=>{sheet.roles.views[0].axes=null},
   ({ink})=>{for(let x=20;x<31;x++)ink(x,40,0)}
 ]){
   const f=fixture();breakPair(f);
   assert.deepEqual(f.run(),[]);
 }
 const f=fixture();
 assert.deepEqual(f.run([f.label,{...f.label,id:'other'}]),[]);
 assert.deepEqual(fixture({span:2}).run(),[]);
});

test('internal shaft stays ambiguous and requires independent external evidence',()=>{
 for(const vertical of [true,false]){
   const {sheet,point,run}=fixture({vertical,internal:true});
   const [link]=run();
   assert.deepEqual(link.anchors,[point(23,40),point(100,40)]);
   assert.equal(link.kind,'step');
   assert.deepEqual(sheet.dimensions.ambiguous,[link.label_id]);
   assert.equal(link.nominal_mm,null);
 }
 for(const invalidate of [
   ({sheet})=>{sheet.dimensions.links[0].witness122.verified=false},
   ({sheet})=>{sheet.dimensions.interior122[0].nominal_mm=1},
   ({ink})=>ink(38,40,0),
   ({ink})=>{for(const y of [39,41])ink(97,y,0)}
 ]){
   const f=fixture({internal:true});invalidate(f);assert.deepEqual(f.run(),[]);
 }
});
