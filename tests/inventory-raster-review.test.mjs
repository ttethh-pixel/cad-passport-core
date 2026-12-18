import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {auditPlateInventory,reviewRasterInventory,rasterInventoryReceipt,completeRasterInventory} from '../mcp/vision/inventory-raster-review.mjs';
import {gapKind,gapCards,answerGapReview,gapReviewIssues,gapReviewScope} from '../mcp/vision/gap-review.mjs';
import {semantic} from '../mcp/vision/coverage.mjs';
const {PNG}=createRequire(new URL('../mcp/package.json',import.meta.url))('pngjs');

function fixture(){
 const src=new PNG({width:260,height:240});src.data.fill(255);
 const pixel=(x,y)=>src.data.fill(0,(x+y*src.width)*4,(x+y*src.width)*4+3);
 const line=(a,b)=>{let n=Math.ceil(Math.hypot(b[0]-a[0],b[1]-a[1]));for(let i=0;i<=n;i++)pixel(Math.round(a[0]+(b[0]-a[0])*i/n),Math.round(a[1]+(b[1]-a[1])*i/n));};
 const rect=(x,y,w,h)=>{const pts=[[x,y],[x+w,y],[x+w,y+h],[x,y+h]];for(let i=0;i<4;i++)line(pts[i],pts[(i+1)%4]);};
 const ring=(x,y,r)=>{for(let t=0;t<72;t++)pixel(Math.round(x+r*Math.cos(t*Math.PI/36)),Math.round(y+r*Math.sin(t*Math.PI/36)));};
 rect(60,60,100,60);rect(60,180,100,20);ring(110,90,10);ring(95,35,3);
 const boxes=[[90,30,12,12],[20,90,12,12],[85,137,15,10],[178,105,20,12],[192,177,15,12],[185,65,40,15]];
 const reads=boxes.map((box,i)=>({id:`m${i+1}`,text:String(i+1),role:i===2||i===3?'location':'size',box}));
 const graph={edges:[]},segments=[];
 const dim=(i,axis,anchors)=>{
  const seg=(p,q,suffix)=>{const id=`${i}-${suffix}`;segments.push({id,a:p,b:q,axis});return id;};
  const [p,q]=anchors,[x,y]=p,[u,v]=q,shift=axis==='x'?[0,8]:[8,0];
  graph.edges.push({id:`m${i}`,line:{anchors,axis,segment:seg(p,q,'shaft'),extensions:[seg(p,[x+shift[0],y+shift[1]],'a'),seg(q,[u+shift[0],v+shift[1]],'b')],arrow_evidence:[true,true]}});
 };
 dim(1,'x',[[60,48],[160,48]]);dim(2,'y',[[42,60],[42,120]]);dim(3,'x',[[60,132],[110,132]]);
 dim(4,'y',[[168,90],[168,120]]);dim(5,'y',[[182,180],[182,200]]);
 const proof={view_id:'V1',callout_ref:'m6',circle_px:{center:[110,90],radius:10},leader:{tip_px:[120,90],end_px:[185,84],segment_id:'leader'},
  coordinates:[{axis:'x',overall_ref:'m1',offset_ref:'m3',supports:{overall:[[60,48],[160,48]]}},
   {axis:'y',overall_ref:'m2',offset_ref:'m4',supports:{overall:[[42,60],[42,120]]}}],
  stock_projection:{thickness_ref:'m5',pair:{second:{origin:[60,180],target:[160,180]}}},
  bore_projection:{view_id:'V2',front_y_px:[180,200],wall_x_px:[100,120]}};
 const geometry={segments,circles:[{center:[95,35],radius:3,support:1},{center:[110,90],radius:10,support:1}]};
 const map={sha256:'synthetic',complete:true,labels:[],zones:[{id:'z1',status:'read',inspection:{source_sha256:'synthetic'}}],
  evidence:[{id:'glyph',kind:'circle_candidate',center:[95,35],radius:3,box:[92,32,7,7],zone:'z1',status:'unsupported'},
   {id:'profile',kind:'profile',box:[58,58,105,65],zone:'z1',status:'unresolved'},
   {id:'hole',kind:'hole',box:[98,78,25,25],zone:'z1',status:'unresolved'}],claims:[]};
 const views=[{id:'V1',kind:'view',reviewed:true,box:[0,0,240,150]},{id:'V2',kind:'view',reviewed:true,box:[0,160,240,70]}];
 const gap={question:'No material or surface finish is stated on the sheet.',box:[0,0,260,240]};
 const passport={views,gaps:[gap],engineering:{construction:[{feature_id:'stock',type:'block'},{feature_id:'cut',type:'hole',through:true}],unresolved:[gap.question]}};
 const r={drawing_id:'drawing',revision:7,source:{sha256:'synthetic'},body:{features:[],passport},ocr:{candidates:reads,managed_reading:{coverage:map}}};
 return {src,r,map,graph,geometry,proof,pixel};
}

test('a raster receipt accounts only for verified ink and preserves observation identity',async()=>{
 const {src,r,map,graph,geometry,proof,pixel}=fixture();
 const review=auditPlateInventory(r,map,proof,geometry,graph,src);
 assert.deepEqual(review.rows.map(row=>row.id),['glyph','profile','hole']);assert.equal(review.whole_sheet.uncovered,0);
 const store={addModelReadings:async(id,rev,rows,{readingSession})=>{r.ocr.managed_reading=readingSession;return {revision:++r.revision};}};
 const scope=()=>({drawing_id:r.drawing_id,source_sha256:r.source.sha256,revision:r.revision});
 const check=()=>({proofs:{plate:proof,plate_basis_verified:true},bindings:[]});
 const run=()=>reviewRasterInventory(store,r,scope(),{},src,check,geometry,graph);
 assert.equal((await run()).status,'INVENTORY_RASTER_REVIEWED');
 assert.equal((await run()).cached,true);assert.equal(r.revision,8);
 const current=r.ocr.managed_reading.coverage;assert(completeRasterInventory(r));
 assert(rasterInventoryReceipt(r,current,current.evidence[0]));
 current.evidence[0].box[0]++;assert(!rasterInventoryReceipt(r,current,current.evidence[0]));assert(!completeRasterInventory(r));
 const extra=fixture();for(let x=130;x<145;x++)extra.pixel(x,102);
 const unresolved=auditPlateInventory(extra.r,extra.map,extra.proof,extra.geometry,extra.graph,extra.src);
 assert(!unresolved.rows.some(row=>row.id==='profile'));assert(unresolved.whole_sheet.uncovered>0);
 const outside=fixture();for(let x=230;x<240;x++)outside.pixel(x,150);
 const outsideStore={addModelReadings:async(id,rev,rows,{readingSession})=>{outside.r.ocr.managed_reading=readingSession;return {revision:++outside.r.revision};}};
 await reviewRasterInventory(outsideStore,outside.r,{drawing_id:outside.r.drawing_id,source_sha256:outside.r.source.sha256,revision:outside.r.revision,include_image:false},
  {},outside.src,()=>({proofs:{plate:outside.proof,plate_basis_verified:true},bindings:[]}),outside.geometry,outside.graph);
 assert(semantic(outside.r).some(issue=>issue.code==='UNACCOUNTED_RASTER'));
});

test('a gap is never cleared by mixed text or merely by an operator claim',async()=>{
 const {src,r,map,graph,geometry,proof}=fixture();
 assert.equal(gapKind('No material or hole diameter is stated on the sheet.'),undefined);
 assert.equal(gapKind('The side view has different scale from the main view. Hole depth is unknown.'),undefined);
 assert.equal(gapKind('The side view has different scale from the main view (hole depth unknown).'),undefined);
 assert.equal(gapKind('The second view is drawn at a different px/mm than the main view (129 px for 12 mm vs ~7.07 px/mm); nominal 12 mm is taken from the reading, not from pixels.').kind,'projection_scale');
 assert.deepEqual(gapKind('На чертеже не указаны материал и шероховатость.'),{kind:'nominal_geometry',fields:['material','surface finish']});
 assert.equal(gapKind('На чертеже не указаны материал и глубина отверстия.'),undefined);
 const scope=()=>({drawing_id:r.drawing_id,source_sha256:r.source.sha256,revision:r.revision});
 const store={addModelReadings:async(id,rev,rows,{readingSession})=>{r.ocr.managed_reading=readingSession;return {revision:++r.revision};},
  save:async(body,unused,{readingSession})=>{r.body={features:body.features,passport:body.passport};r.ocr.managed_reading=readingSession;return {revision:++r.revision};}};
 const cross_view={verified:true,reason:'TWO_VIEW_SUPPORTS',match:{first:{px_per_mm:5},second:{px_per_mm:5}}};
 const verified={cross_view,issues:[{code:'GAP'}]};
 let card=gapCards(r,verified,src,false).questions[0];assert.equal(card.can_confirm,false);
 const answer=(choice='Да')=>answerGapReview(store,r,{...scope(),question_id:card.id,choice,operator_confirmed:true},{},verified,src);
 assert.equal((await answer()).status,'GAP_PROOF_REQUIRED');
 await reviewRasterInventory(store,r,scope(),{},src,()=>({proofs:{plate:proof,plate_basis_verified:true},bindings:[]}),geometry,graph);
 card=gapCards(r,verified,src,false).questions[0];assert.equal(card.can_confirm,true);
 assert.equal(gapCards(r,{...verified,issues:[{code:'UNREAD_TEXT'}]},src,false).questions[0].can_confirm,false);
 await answer('По чертежу не определить');assert.equal(r.body.passport.gaps.length,1);
 const revision=r.revision;assert.equal((await answer('По чертежу не определить')).cached,true);assert.equal(r.revision,revision);
 assert.equal((await answer()).status,'GAP_REVIEW_RECORDED');assert.equal(r.body.passport.gaps.length,0);
 assert.deepEqual(gapReviewScope(r),{kind:'nominal_geometry_only',unknown_fields:['material','surface finish']});
 r.ocr.candidates[0].text='changed';assert.equal(gapReviewIssues(r)[0].code,'GAP_REVIEW_STALE');
});
