const near=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<1e-6;
const same=(a,b)=>Array.isArray(a)&&a.length===b.length&&a.every((n,i)=>near(n,b[i]));
const step=key=>({$step:key});
const points=op=>op?.args?.center_mm;
const aligned=(op,center,height)=>op?.id==='create_cylinder'&&op.args.axis==='Z'&&
  same(points(op),center)&&near(op.args.height_mm,height)&&op.args.diameter_mm>0;
const cut=(op,target,tool)=>op?.id==='boolean'&&op.args.type==='Subtract'&&
  op.args.target_ref?.$step===target&&op.args.tool_ref?.$step===tool&&op.args.tool_refs===undefined;

function ringPattern(steps,construction){
 const wrong=()=>{throw Error('NAMED_RING_REQUIRES_CENTRED_RING_AND_CIRCULAR_THROUGH_PATTERN');};
 const [ring,pattern]=construction;
 if(construction.length!==2||ring?.type!=='ring'||pattern?.type!=='pattern'||pattern.axis!=='Z'||pattern.through!==true)wrong();
 const [outer,bore,innerCut,...rest]=steps;
 const count=rest.length/2;
 if(!Number.isInteger(count)||count<3||count>16)wrong();
 const height=outer?.args?.height_mm;
 if(!Number.isFinite(height)||height<=0||!aligned(outer,[0,0,0],height)||!aligned(bore,[0,0,0],height+2)||
    bore.args.diameter_mm>=outer.args.diameter_mm||!cut(innerCut,outer.key,bore.key))wrong();
 const first=rest[0],r=points(first)?.[0],diameter=first?.args?.diameter_mm;
 if(!Number.isFinite(r)||r<=0||!Number.isFinite(diameter)||diameter<=0||
    2*r-diameter<=bore.args.diameter_mm||2*r+diameter>=outer.args.diameter_mm)wrong();
 const centres=[];
 let target=innerCut.key;
 for(let i=0;i<count;i++){
  const [tool,subtract]=rest.slice(i*2,i*2+2);
  const angle=2*Math.PI*i/count,center=[r*Math.cos(angle),r*Math.sin(angle),0];
  if(!aligned(tool,center,height+2)||!near(tool.args.diameter_mm,diameter)||!cut(subtract,target,tool.key))wrong();
  centres.push(center);
  target=subtract.key;
 }
 return {ring,pattern,outer:outer.args.diameter_mm,inner:bore.args.diameter_mm,diameter,centres,
   z:[-height/2,height/2],target};
}

export function namedRingPattern(steps,construction){
 const data=ringPattern(steps,construction),[lo,hi]=data.z,r=data.outer/2,inner=data.inner/2;
 return [
  {key:'named_ring_section',id:'create_polygon_profile',args:{plane:'Front',bind_section_coordinates:true,
   points_mm:[[r,lo],[r,hi],[inner,hi],[inner,lo]]}},
  {key:'named_ring_stock',id:'revolve_profile',args:{profile_ref:step('named_ring_section'),
   axis_start_mm:[0,0,lo],axis_end_mm:[0,0,hi],angle_deg:360}},
  {key:'named_ring_cutter',id:'create_cylinder',args:{axis:'Z',center_mm:data.centres[0],
   diameter_mm:data.diameter,height_mm:hi-lo+2,flange_ref:step('named_ring_stock'),flange_span_mm:data.z}},
  {key:'named_ring_array',id:'circular_array',args:{target_ref:step('named_ring_cutter'),axis_origin_mm:[0,0,0],count:data.centres.length}},
  {key:data.target,id:'boolean',args:{target_ref:step('named_ring_stock'),tool_ref:step('named_ring_array'),type:'Subtract'}}
 ];
}

export function namedRingPatternChecks(steps,construction){
 const data=ringPattern(steps,construction),[lo,hi]=data.z,r=data.outer/2;
 const min_mm=[-r,-r,lo],max_mm=[r,r,hi],tolerance_mm=.02;
 const bore=(center,d)=>({kind:'bore_z',expected:{center_xy_mm:center.slice(0,2),diameter_mm:d,z_span_mm:data.z,
  void_below:true,void_above:true,tolerance_mm}});
 return [
  {feature_id:data.ring.feature_id,checks:[
   {kind:'bounds',expected:{min_mm,max_mm,tolerance_mm}},
   {kind:'face',expected:{min_mm,max_mm,tolerance_mm,surface_type:'CylinderSurface',cylinder_axis:'Z',
    cylinder_diameter_mm:data.outer,cylinder_center_uv_mm:[0,0]}},
   bore([0,0],data.inner)
  ]},
  {feature_id:data.pattern.feature_id,checks:data.centres.map(center=>bore(center,data.diameter))}
 ];
}
