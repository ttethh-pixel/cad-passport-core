import test from 'node:test';
import assert from 'node:assert/strict';
import {holeDatum144} from '../mcp/vision/hole-datum144.mjs';
import {verifyDimensionBindings} from '../mcp/vision/dimension-bindings.mjs';

const edge=(id,axis,mm,span,extensions)=>({
 id,mm,kind:'linear',view_id:'view',flags:[],
 line:{axis,span,length:span[1]-span[0],extensions,
  anchors:span.map(value=>axis==='x'?[value,5]:[5,value])}
});
const edges=[
 edge('fullx','x',70,[100,450],['left','right']),
 edge('fully','y',40,[100,300],['top','bottom']),
 edge('offx','x',20,[350,450],['centre-x','right']),
 edge('offy','y',14,[230,300],['centre-y','bottom'])
];
const geometry={circles:[{center:[350,230],radius:20,support:.92}]};
const labels=[{through:true,field:'value',value:8,ref:'bore',box:[300,180,20,10]}];
const views=[{kind:'view',reviewed:true,id:'view',box:[0,0,500,400]}];
const draft={size_mm:[70,40,12],ops:[['block',70,40,12],['hole',8,0,0]]};
const assess=(current=edges,shape=geometry,marks=labels,proposal=draft)=>holeDatum144(proposal,{edges:current},shape,marks,views);

test('nested witness endpoints propose the signed offset from the stock centre',()=>{
 const result=assess();
 assert.equal(result.review_only,true);
 assert.deepEqual(result.coordinates.map(x=>x.value_mm),[15,-6]);
 assert.deepEqual(result.coordinates.map(x=>x.expression),[
  ['sub',['half','fullx'],'offx'],['sub','offy',['half','fully']]
 ]);
});

test('missing shared edge, competing annotations or another bore leave the datum unresolved',()=>{
 assert.equal(assess([...edges.slice(0,3),edge('offy','y',14,[230,300],['centre-y','other'])]),null);
 assert.equal(assess([...edges,{...edges[2],id:'competitor'}]),null);
 assert.equal(assess(edges,{circles:[...geometry.circles,{center:[300,220],radius:20,support:.92}]}),null);
 assert.equal(assess(edges,{circles:[{...geometry.circles[0],center:[350,215]}]}),null);
 assert.equal(assess(edges,geometry,[{...labels[0],value:12}]),null);
 assert.equal(assess(edges,geometry,labels,{...draft,ops:[draft.ops[0],['hole',8,0,0,'X']]}),null);
});

test('text-shaped circles outside an independently closed stock contour do not compete with its bore',()=>{
 const withOutline=edges.map((e,i)=>i<2?{...e,line:{...e.line,arrow_evidence:[true,true],
  local_outer_support:{contacts:i===0?[[100,100],[450,100]]:[[100,100],[100,300]]}}}:e);
 const glyph={center:[40,70],radius:6,support:.95};
 const glyphMark={ref:'printed-number',field:'value',value:9,unit:'mm',box:[30,60,20,20]};
 const shape={circles:[...geometry.circles,glyph]};
 assert.equal(assess(withOutline,shape,[...labels,glyphMark])?.circle_px.center[0],350);
 assert.equal(assess(withOutline,shape,labels),null);
 const inside={...glyph,center:[300,180]};
 assert.equal(assess(withOutline,{circles:[...geometry.circles,inside]},[...labels,{...glyphMark,box:[290,170,20,20]}]),null);
 assert.equal(assess(edges,shape,[...labels,glyphMark]),null);
});

test('separate extensions at opposite ends may identify the same continuous exterior datum',()=>{
 const changed=edges.map((e,i)=>({ ...e,line:{...e.line,arrow_evidence:[true,true],
  ...(i===0&&{extensions:['left-top','right-top'],local_outer_support:{contacts:[[100,100],[450,100]]}}),
  ...(i===1&&{extensions:['top-left','bottom-left'],local_outer_support:{contacts:[[100,100],[100,300]]}}),
  ...(i===2&&{extensions:['centre-x','right-bottom'],anchors:[[350,340],[450,340]]}),
  ...(i===3&&{extensions:['centre-y','bottom-right'],anchors:[[480,230],[480,300]]})}}));
 const s=(id,a,b)=>({id,axis:a[0]===b[0]?'y':'x',a,b});
 const segments=[s('right-edge',[450,100],[450,300]),s('bottom-edge',[100,300],[450,300]),
  s('right-top',[450,5],[450,90]),s('right-bottom',[450,310],[450,340]),
  s('bottom-left',[5,300],[90,300]),s('bottom-right',[460,300],[490,300])];
 const proof=assess(changed,{...geometry,segments});
 assert.deepEqual(proof?.coordinates.map(x=>x.value_mm),[15,-6]);
 assert.equal(assess(changed,{...geometry,segments:segments.filter(s=>s.id!=='right-edge')}),null);
 assert.equal(assess(changed,{...geometry,segments:segments.map(s=>s.id==='right-bottom'?{...s,a:[450,340],b:[450,380]}:s)}),null);
 assert.equal(assess(changed,{...geometry,segments:segments.map(s=>s.id==='bottom-right'?{...s,a:[460,310],b:[490,310]}:s)}),null);
});

test('diameter leader must leave the rim and end beside its own text',()=>{
 const marks=[{...labels[0],box:[415,181,30,18]}];
 const ray={id:'real-leader',axis:'oblique',a:[366,218],b:[416,200],length:53};
 const unrelated={...ray,id:'unrelated',a:[380,217]};
 const shape={...geometry,segments:[ray,unrelated]};
 const result=assess(edges,shape,marks);
 assert.equal(result.leader.segment_id,'real-leader');
 assert.deepEqual(result.leader.tip_px,[366,218]);
 assert.equal(assess(edges,{...shape,segments:[unrelated]},marks).leader,null);
 assert.equal(assess(edges,shape,[{...marks[0],box:[469,179,26,15]}]).leader,null);
});

test('second view agrees on width using an independently dimensioned thickness',()=>{
 const web=edge('depth','y',12,[220,280],['upper','lower']);
 const front={kind:'view',reviewed:true,id:'front',box:[560,170,500,180]};
 const segments=[
  {axis:'y',a:[620,220],b:[620,280]},
  {axis:'y',a:[970,220],b:[970,280]},
  {axis:'x',a:[620,220],b:[980,220]},
  {axis:'x',a:[620,280],b:[980,280]}
 ];
 const ft={...web,view_id:front.id};
 const get=(s=segments)=>holeDatum144(draft,{edges:[...edges,ft]},{...geometry,segments:s},labels,[...views,front]);
 const result=get().stock_projection;
 assert.equal(result.thickness_ref,'depth');
 assert.equal(result.pair.first.view_id,'view');
 assert.equal(result.pair.second.px_per_mm,5);
 assert.deepEqual(result.pair.second.origin,[620,220]);
 assert.deepEqual(result.pair.second.target,[970,220]);
 assert.equal(get(segments.slice(0,3)).stock_projection,null);
 assert.equal(get(segments.map(s=>s.axis==='y'?{...s,b:[s.b[0],s.b[1]-20]}:s)).stock_projection,null);
});

test('thick contour strokes use the median physical walls, not the extreme vertical raster span',()=>{
 const front={kind:'view',reviewed:true,id:'front',box:[560,170,500,180]};
 const thickness={...edge('depth','y',12,[220,280],['upper','lower']),view_id:front.id};
 const vertical=[{axis:'y',a:[620,218],b:[620,282]},{axis:'y',a:[970,218],b:[970,282]}];
 const horizontal=[218,219,220,221,222,278,279,280,281,282].map(y=>({axis:'x',a:[620,y],b:[970,y]}));
 const get=s=>holeDatum144(draft,{edges:[...edges,thickness]},{...geometry,segments:s},labels,[...views,front]).stock_projection;
 assert.equal(get([...vertical,...horizontal])?.pair.second.px_per_mm,5);
 assert.deepEqual(get([...vertical,...horizontal])?.front_y_px,[220,280]);
 assert.equal(get([...vertical,...horizontal.slice(0,5)]),null);
 assert.equal(get([...vertical,...horizontal.map(s=>({...s,b:[940,s.b[1]]}))]),null);
});

test('side projection requires regular hidden strokes at both predicted walls',()=>{
 const front={kind:'view',reviewed:true,id:'front',box:[560,170,500,180]};
 const thickness={...edge('depth','y',12,[220,280],['upper','lower']),view_id:front.id};
 const segments=[
  {axis:'y',a:[620,220],b:[620,280]}, {axis:'y',a:[970,220],b:[970,280]},
  {axis:'x',a:[620,220],b:[970,220]}, {axis:'x',a:[620,280],b:[970,280]}
 ];
 const width=1100,height=420;
 const evaluate=(paint)=>{
  const src={width,height,data:Buffer.alloc(width*height*4,255)};
  const draw=(x,y)=>src.data.fill(0,(y*width+x)*4,(y*width+x)*4+3);
  paint(draw);
  return holeDatum144(draft,{edges:[...edges,thickness]},{...geometry,segments},labels,[...views,front],src).bore_projection;
 };
 const dash=(draw,x)=>{for(let y=224;y<=275;y++)if((y-224)%12<8)draw(x,y);};
 assert.deepEqual(evaluate(draw=>{dash(draw,850);dash(draw,890);}).wall_x_px,[850,890]);
 assert.equal(evaluate(draw=>dash(draw,850)),null);
 assert.equal(evaluate(draw=>{dash(draw,850);for(let y=224;y<=275;y++)draw(890,y);}),null);
 assert.equal(evaluate(draw=>{dash(draw,845);dash(draw,890);}),null);
 const compact=(draw,x)=>{for(let y=224;y<=275;y++)if((y-224)%6<4)draw(x,y);};
 assert.deepEqual(evaluate(draw=>{compact(draw,850);compact(draw,890);})?.wall_x_px,[850,890]);
 assert.equal(evaluate(draw=>{compact(draw,850);for(let y=224;y<=275;y++)if((y-224)%5<4)draw(890,y);}),null);
 assert.equal(evaluate(draw=>{compact(draw,850);for(let y=224;y<=275;y++)if((y-224)%6<(y<250?4:2))draw(890,y);}),null);
});


test('a position reading proves only its signed coordinate formula on the reviewed view',()=>{
 const mark=(ref,value)=>({candidate_id:ref,ref,value,unit:'mm',field:'value'});
 const marks=[mark('fullx',70),mark('fully',40),mark('offx',20),mark('offy',14),
  {...mark('bore',8),through:true,box:[415,181,30,18]}];
 const shape={...geometry,segments:[{id:'rim',axis:'oblique',a:[366,218],b:[416,200],length:53}]};
 const source={width:500,height:400};
 const locationEdges=edges.map(e=>e.id.startsWith('off')?{...e,role:'location',
  line:{...e.line,arrow_evidence:[true,false]}}:e);
 const param=ref=>({candidate_ids:[ref],source_ref:ref,status:'confirmed',unit:'mm',value:marks.find(m=>m.ref===ref).value});
 const make=()=>({
  ocr:{geometry_review:true},body:{features:[
   {id:'stock',view_ids:['view'],parameters:{x:param('fullx'),y:param('fully')}},
   {id:'hole',view_ids:['view'],parameters:{x:param('offx'),y:param('offy'),w:param('fullx'),h:param('fully'),dia:param('bore')}},
  ],passport:{views:structuredClone(views),engineering:{
   size_mm:[70,40,12],coordinate_system:{origin:'Центр прямоугольной заготовки',axes:'X=вправо, Y=вверх, Z=вдоль оси отверстия'},
   construction:[{type:'block',feature_id:'stock',size:['stock.x','stock.y',12]},
    {type:'hole',feature_id:'hole',axis:'Z',through:true,diameter:'hole.dia',
     center:[['sub',['half','hole.w'],'hole.x'],['sub','hole.y',['half','hole.h']]]}],
  }}}
 });
 const prove=(r,loc=locationEdges)=>{
  const proofs={};
  verifyDimensionBindings(r,{edges:edges.slice(0,2)},shape,marks,source,proofs,undefined,{edges:loc});
  return proofs.coordinate_locations??[];
 };
 const approved=prove(make());
 assert.deepEqual(approved.map(p=>[p.parameter,p.axis,p.from]),[['hole.x','X','max'],['hole.y','Y','min']]);
 const unbound=make();unbound.body.passport.engineering.coordinate_system={origin:'Origin from model text',axes:'XYZ'};
 const partial={};
 const blockers=verifyDimensionBindings(unbound,{edges:edges.slice(0,2)},shape,marks,source,partial,undefined,{edges:locationEdges});
 assert(partial.plate?.leader);assert.equal(partial.plate_basis_verified,undefined);
 assert(!blockers.some(i=>['stock.x','stock.y','hole.dia'].includes(i.parameter)));
 assert.equal(blockers.filter(i=>i.reason==='CENTRE_AXIS_OR_DATUM_MISMATCH').length,2);
 assert.equal(partial.coordinate_locations,undefined);
 for(const change of [
  (r,ir,[stock])=>{stock.size[0]='hole.x'},
  (r,ir,[stock])=>{stock.size[2]='hole.x'},
  (r,ir,[,hole])=>{hole.diameter='hole.x'},
  (r,ir,[,hole])=>{hole.center.reverse()},
  (r,ir,[,hole])=>{hole.center[0]='hole.x'},
  (r,ir,[,hole])=>{hole.center[0].splice(1,2,'hole.x',['half','hole.w'])},
  (r,ir)=>{delete ir.coordinate_system.origin},
  (r,ir)=>{ir.frames=[{view_id:'view',axes:['-X','Y']}]},
  (r)=>{r.body.passport.views[0].reviewed=false},
 ]){
  const r=make(),ir=r.body.passport.engineering;
  change(r,ir,ir.construction);
  assert(!prove(r).some(p=>p.parameter==='hole.x'));
 }
 const other=[...locationEdges];
 other[2]={...other[2],line:{...other[2].line,extensions:['centre-x','foreign']}}; // same nominal, wrong datum
 assert(!prove(make(),other).some(p=>p.parameter==='hole.x'));
});
