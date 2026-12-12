import {facetedPassportCandidate} from './faceted-passport-candidate.mjs';
import {bracketCandidate} from './bracket-passport.mjs';
import {axialPassportSection} from './axial-section-plan.mjs';
import {lobedFlangePassport} from './lobed-flange-plan.mjs';
import {radialBorePassport} from './radial-bore-passport.mjs';
import {directedBoreBlock,directedBorePassport} from './directed-bore-plan.mjs';
import {boreEntryChamfers} from './bore-entry-chamfer.mjs';
import {doubleCounterbores} from './double-counterbore.mjs';
import {tangentLobedBasePassport} from './tangent-lobed-base.mjs';
import {qualifiedLobedTop} from './lobed-stock-top.mjs';
import {undersideReliefPassport} from './underside-relief.mjs';
import {mountingBorePassport} from './mounting-bore-passport.mjs';
import {mm,near,observed,exactKeys,rectangularStockGeometry,declaredCadBasis} from './passport-geometry.mjs';
import {loadWorkflow} from './workflows.mjs';
import {passportRecipes,projectPassportSteps} from './passport-recipe-definitions.mjs';
import {rectangularPocketChecks} from './model-verification.mjs';
import {CIRCULAR_HOLE_ARRAY_FIELDS,inspectC2cadPassport} from './c2cad-passport-rules.mjs';

import {hexSupportCandidate} from './hex-support-passport.mjs';

const within=(n,min,max)=>Number.isFinite(n)&&n>=min&&n<=max;

function hole(f,allowAssumptions){
  if(!observed(f,'axis','Z')||!observed(f,'mode','through'))return null;
  const x=mm(f,'x',allowAssumptions),y=mm(f,'y',allowAssumptions),d=mm(f,'diameter',allowAssumptions);
  return [x,y,d].every(Number.isFinite)&&within(d,2,24)?{x,y,d}:null;
}

const holeBounds=({x,y,d},depth)=>{
  const r=d/2;
  return {min_mm:[x-r,y-r,0],max_mm:[x+r,y+r,depth]};
};

function plate(features,allowAssumptions){
  const base=features.find(f=>f.id==='base');
  if(!base||!observed(base,'shape','rectangle')||features.length!==3)return null;
  const holes=features.filter(f=>/^hole_[12]$/.test(f.id)).sort((a,b)=>a.id.localeCompare(b.id)).map(f=>hole(f,allowAssumptions));
  if(holes.length!==2||holes.some(h=>!h))return null;
  const l=mm(base,'length',allowAssumptions),w=mm(base,'width',allowAssumptions),t=mm(base,'thickness',allowAssumptions);
  if(!within(l,25,100)||!within(w,20,80)||!within(t,4,24))return null;
  if(holes.some(({x,y,d})=>Math.abs(x)+d/2+1>=l/2||Math.abs(y)+d/2+1>=w/2))return null;
  const [a,b]=holes;
  if(Math.hypot(a.x-b.x,a.y-b.y)<(a.d+b.d)/2+1)return null;
  return {id:passportRecipes.plate.name,source_sha256:passportRecipes.plate.source_sha256,args:{l,w,t,stock_z:t/2,drill_h:t+2,
    a_x:a.x,a_y:a.y,a_d:a.d,b_x:b.x,b_y:b.y,b_d:b.d},size:[l,w,t],
    holes:holes.map(h=>holeBounds(h,t)),
    bores:holes.map((h,i)=>({feature_id:'hole_'+(i+1),...h,top:t})),
    volume:t*(l*w-Math.PI*(a.d*a.d+b.d*b.d)/4)};
}

function flange(features,allowAssumptions){
  const base=features.find(f=>f.id==='flange'), hub=features.find(f=>f.id==='hub');
  if(!base||!hub||!observed(base,'shape','circle')||!observed(hub,'shape','circle')||features.length!==7)return null;
  const center=features.find(f=>f.id==='center_bore');
  const bore=center&&hole(center,allowAssumptions);
  const holes=features.filter(f=>/^hole_[1-4]$/.test(f.id)).map(f=>{
    const values=hole(f,allowAssumptions);
    return values&&{feature_id:f.id,...values};
  });
  if(!bore||!near(bore.x,0)||!near(bore.y,0)||holes.length!==4||holes.some(h=>!h))return null;
  const d=mm(base,'diameter',allowAssumptions),t=mm(base,'thickness',allowAssumptions),
    hd=mm(hub,'diameter',allowAssumptions),ht=mm(hub,'exposed_height',allowAssumptions);
  if(!within(d,50,120)||!within(t,5,20)||!within(hd,20,65)||!within(ht,5,35)||bore.d+2>=hd)return null;
  const radius=Math.max(...holes.map(h=>Math.hypot(h.x,h.y))),mount=holes[0].d;
  if(holes.some(h=>!near(h.d,mount))||radius+mount/2+1>=d/2||radius-mount/2-1<=hd/2)return null;
  if(![[radius,0],[-radius,0],[0,radius],[0,-radius]].every(([x,y])=>holes.some(h=>near(x,h.x)&&near(y,h.y))))return null;
  return {id:passportRecipes.flange.name,source_sha256:passportRecipes.flange.source_sha256,args:{d,t,hd,hub_h:ht+1,hub_z:t+(ht-1)/2,stock_z:t/2,
    bore:bore.d,mount,drill_h:t+2,radius,negative_radius:-radius},size:[d,d,t+ht],
    holes:[holeBounds(bore,t+ht),...holes.map(h=>holeBounds(h,t))],
    bores:[{feature_id:center.id,...bore,top:t+ht},...holes.map(h=>({...h,top:t}))],
    volume:Math.PI*((d*d-bore.d*bore.d-4*mount*mount)*t+(hd*hd-bore.d*bore.d)*ht)/4};
}

function planRectangularPlate(features,allowAssumptions){
  const base=features.find(feature=>feature.id==='base');
  const stock=rectangularStockGeometry(base,allowAssumptions);
  if(!stock)return null;
  const {min_mm:min,size_mm:size}=stock;
  const read=(feature,key)=>mm(feature,key,allowAssumptions);
  const max=min.map((value,i)=>value+size[i]);
  const pockets=[],bores=[],cutters=[];
  const inside=(low,high)=>low.every((value,i)=>value>min[i]+.01&&high[i]<max[i]-.01&&high[i]-value>.1);
  const addBore=(id,{x,y,d})=>{
    const radius=d/2;
    const low=[x-radius,y-radius],high=[x+radius,y+radius];
    if(!inside(low,high))return false;
    cutters.push({low,high});
    bores.push({feature_id:id,x,y,d});
    return true;
  };
  const patterns=new Map(inspectC2cadPassport(features).features
    .filter(rule=>rule.rule==='circular_hole_array').map(rule=>[rule.feature_id,rule]));
  for(const feature of features){
    if(feature===base)continue;
    const pattern=patterns.get(feature.id);
    if(pattern){
      if(Object.keys(feature.parameters).some(key=>!CIRCULAR_HOLE_ARRAY_FIELDS.includes(key))||
          pattern.route?.axis!=='Z')return null;
      if(!pattern.derived.centers_uv_mm.every(([x,y])=>addBore(feature.id,
        {x,y,d:pattern.route.params.diameter_mm})))return null;
      continue;
    }
    if(/^hole_\d+$/.test(feature.id)&&declaredCadBasis(feature,'world_xy')&&
       exactKeys(feature,['axis','mode','x','y','diameter','coordinate_basis'])){
      const bore=hole(feature,allowAssumptions);
      if(!bore||!addBore(feature.id,bore))return null;
      continue;
    }
    if(!/^(pocket|slot)(?:_\d+)?$/.test(feature.id)||
       !exactKeys(feature,['axis','shape','mode','coordinate_basis','x_min','y_min','x_max','y_max','top_z','depth'])||
       !observed(feature,'axis','Z')||!observed(feature,'shape','rectangle')||
       !observed(feature,'mode','blind')||!observed(feature,'coordinate_basis','world_xyz'))return null;
    const low=['x_min','y_min'].map(key=>read(feature,key));
    const high=['x_max','y_max'].map(key=>read(feature,key));
    const top=read(feature,'top_z'),depth=read(feature,'depth');
    if(!inside(low,high)||!near(top,max[2])||!(depth>.1&&depth<size[2]-.01))return null;
    cutters.push({low,high});
    pockets.push({feature_id:feature.id,min_xy_mm:low,max_xy_mm:high,top_z_mm:top,floor_z_mm:top-depth,
      checks:rectangularPocketChecks(low,high,top-depth,top)});
  }
  if(!cutters.length||cutters.length>24)return null;
  for(const [index,a] of cutters.entries()){
    if(cutters.slice(index+1).some(b=>a.low.every((value,i)=>value<=b.high[i]+.01&&b.low[i]<=a.high[i]+.01)))
      return null;
  }
  return {kind:pockets.length?'rectangular_plate_with_pockets':'rectangular_plate_through_bores',
    min_mm:min,max_mm:max,bores,pockets};
}

function planAxialBushing(features,allowAssumptions){
  if(features.length!==2)return null;
  const base=features.find(feature=>feature.id==='base');
  const bore=features.find(feature=>feature.id==='center_bore');
  if(!base||!bore||!exactKeys(base,['shape','diameter','thickness'])||
     !exactKeys(bore,['axis','mode','x','y','diameter'])||
     !observed(base,'shape','circle')||!observed(bore,'axis','Z')||!observed(bore,'mode','through'))return null;
  const outer=mm(base,'diameter',allowAssumptions),height=mm(base,'thickness',allowAssumptions);
  const inner=mm(bore,'diameter',allowAssumptions);
  if(![outer,height,inner].every(value=>Number.isFinite(value)&&value>0)||inner>=outer||
     mm(bore,'x',allowAssumptions)!==0||mm(bore,'y',allowAssumptions)!==0)return null;
  return {kind:'axial_bushing_through_bore',outer_diameter_mm:outer,inner_diameter_mm:inner,height_mm:height};
}

export async function matchPassportRecipe(record, root, environment, {stepwiseOnly=false}={}){
  const {body,audit,revision,drawing_id}=record;
  const p=body?.passport;
  const views=p?.views?.filter(v=>['view','section','detail','isometry'].includes(v.kind));
  if(revision<2||!views?.length||views.some(v=>!v.reviewed)||p.gaps?.length||!audit||audit.issues?.length||audit.missing?.length||audit.uncertain?.length)
    return {status:'succeeded',match:null,reason:'passport_not_ready'};
  const features=body.features||[];
  const independentlyListed=new Set(p.source_requirements?.map(r=>r.feature_id));
  if(features.some(f=>!independentlyListed.has(f.id)))
    return {status:'succeeded',match:null,reason:'source_requirements_missing'};
  const allowAssumptions=body.allow_assumptions===true;
  const bracket=bracketCandidate(features,allowAssumptions);
  const typed=bracket||hexSupportCandidate(features,allowAssumptions);
  if(typed){
    const fallback={status:'succeeded',match:null,reason:typed.reason,
      ...(typed.detail&&{detail:typed.detail})};
    if(!typed.candidate)return fallback;
    const {candidate}=typed;
    const definition=bracket?passportRecipes.bracket:passportRecipes.hexSupport;
    fallback.candidate={...candidate,drawing_id,revision,recipe_name:definition.name};
    if(candidate.relief||stepwiseOnly||(!bracket&&environment?.nativeMassProperties===false))return fallback;
    const {args}=projectPassportSteps(candidate);
    let workflow;
    try {
      workflow=await loadWorkflow(definition.name,args,root,environment);
    } catch(error) {
      if(/^WORKFLOW_[A-Z_]+(?::|$)/.test(error.message))return fallback;
      throw error;
    }
    if(workflow.source_sha256!==definition.source_sha256)return fallback;
    return {status:'succeeded',match:{id:'recipe:'+definition.name,title:workflow.title,
      source_sha256:workflow.source_sha256,args,drawing_id,revision,
      size:candidate.size_mm,kind:candidate.kind,verify_features:features.map(feature=>feature.id),
      ...(!bracket&&{volume:candidate.expected_volume_mm3})}};
  }
  const stepwise=planRectangularPlate(features,allowAssumptions);
  if(stepwise)return {status:'succeeded',match:null,reason:'typed_plate_operations',
    stepwise:{...stepwise,drawing_id,revision}};
  const directedBlock=directedBoreBlock(features,allowAssumptions);
  if(directedBlock)return {status:'succeeded',match:null,reason:'typed_directed_bore_block',
    stepwise:{kind:'directed_bore_block',drawing_id,revision,...directedBlock}};
  const opposed=doubleCounterbores(features,allowAssumptions);
  const top=qualifiedLobedTop(features,allowAssumptions);
  const scopedStages=[];
  if(top?.boss)scopedStages.push({drawing_id,revision,scope:'lobed_top_boss',feature_id:top.boss.feature_id});
  scopedStages.push(...opposed.map(({feature_id})=>({drawing_id,revision,scope:'double_counterbore',feature_id})));
  if(top?.slot)scopedStages.push({drawing_id,revision,scope:'lobed_top_slot',feature_id:top.slot.feature_id});
  const relief=undersideReliefPassport(features,allowAssumptions);
  if(relief)scopedStages.push({drawing_id,revision,scope:'underside_relief',feature_id:relief.feature_id});
  const mounting=mountingBorePassport(features,allowAssumptions);
  if(mounting)scopedStages.push({drawing_id,revision,scope:'mounting_bores',feature_id:mounting.feature_id});
  const directed=directedBorePassport(features,allowAssumptions);
  scopedStages.push(...directed.map(({feature_id})=>({drawing_id,revision,scope:'directed_bore',feature_id})));
  const lobedBase=tangentLobedBasePassport(features,allowAssumptions);
  if(lobedBase){
    if(!stepwiseOnly&&environment?.nativeMassProperties!==false&&environment?.arcLineProfile!==false){
      const candidate=facetedPassportCandidate(record);
      if(candidate){
        const {definition,args,built_features,deferred_features,size_mm}=candidate;
        try{
          const workflow=await loadWorkflow(definition.name,args,root,environment);
          if(workflow.source_sha256===definition.source_sha256)return {status:'succeeded',match:{
            id:'recipe:'+definition.name,title:workflow.title,source_sha256:workflow.source_sha256,args,
            drawing_id,revision,size:size_mm,kind:'faceted_lobed_stock',
            verify_features:built_features,deferred_features,
          }};
        }catch(error){
          if(!/^WORKFLOW_[A-Z_]+(?::|$)/.test(error.message))throw error;
        }
      }
    }
    const ordered=top?.slot&&opposed.length===1?scopedStages.filter(stage=>stage.scope!=='directed_bore').map(({scope,feature_id})=>({scope,feature_id})):null;
    const built=ordered?[lobedBase.feature_id,top.boss.feature_id,opposed[0].feature_id,top.slot.feature_id,
      ...(relief?[relief.feature_id]:[]),...(mounting?mounting.holes.map(hole=>hole.feature_id):[])]:[lobedBase.feature_id];
    return {status:'succeeded',match:null,reason:'typed_tangent_lobed_base',
      ...(scopedStages.length&&{scoped_stages:scopedStages}),
      stepwise:{kind:'tangent_lobed_base',drawing_id,revision,feature_id:lobedBase.feature_id,
        partial:features.some(feature=>!built.includes(feature.id)),
        ...(ordered&&{ordered_stages:ordered,built_features:built})}};
  }
  const axial=axialPassportSection(features,allowAssumptions);
  if(axial){
    const flange=lobedFlangePassport(features,axial.stations_mm,allowAssumptions);
    const radial=radialBorePassport(features,axial.stations_mm,allowAssumptions);
    // The attached flange must leave the radial cutting plane clear.
    const chamfers=boreEntryChamfers(features,axial.stations_mm,flange,allowAssumptions);
    const radialStage=radial&&(!flange||radial.axial_position_mm+radial.witness_offset_mm<flange.dimensions.axial_start_mm);
    return {status:'succeeded',match:null,reason:'typed_axial_section_operations',
      ...(scopedStages.length&&{scoped_stages:scopedStages}),stepwise:{kind:'axial_section',feature_id:axial.feature_id,stations_mm:axial.stations_mm,
        partial:features.length>1,drawing_id,revision,...(flange&&{flange}),...(radialStage&&{radial}),...(chamfers.length&&{chamfers})}};
  }
  const axialBushing=planAxialBushing(features,allowAssumptions);
  if(axialBushing)return {status:'succeeded',match:null,reason:'typed_axial_bushing_operations',
    stepwise:{...axialBushing,drawing_id,revision}};
  const match=plate(features,allowAssumptions)||flange(features,allowAssumptions);
  if(!match&&scopedStages.length)return {status:'succeeded',match:null,reason:opposed.length?'typed_double_counterbore_stage':relief?'typed_underside_relief_stage':mounting?'typed_mounting_bores_stage':'typed_directed_bore_stage',
    scoped_stages:scopedStages};
  if(!match)return {status:'succeeded',match:null,reason:'no_supported_geometry'};
  // Unknown or extra requirements must never silently disappear in a simple recipe.
  const expected={
    base:['shape','length','width','thickness'],flange:['shape','diameter','thickness'],hub:['shape','diameter','exposed_height'],
    hole:['axis','mode','x','y','diameter']
  };
  if(features.some(f=>{
    const keys=expected[f.id]||expected.hole;
    const supplied=Object.keys(f.parameters||{});
    return supplied.length!==keys.length||supplied.some(k=>!keys.includes(k))||
      (f.required||[]).some(k=>!keys.includes(k));
  }))return {status:'succeeded',match:null,reason:'additional_geometry'};
  const unavailable=(reason='workflow_not_verified')=>({status:'succeeded',match:null,reason,
    stepwise:{kind:match.id===passportRecipes.plate.name?'rectangular_plate_two_through_holes':
      'flanged_bushing_four_through_holes',args:match.args,drawing_id,revision,
      ...(match.bores&&{bores:match.bores})},
  });
  if(stepwiseOnly)return unavailable('stepwise_requested');
  if(environment?.nativeMassProperties===false)return unavailable('cad_api_mass_properties_unavailable');
  try {
    const workflow=await loadWorkflow(match.id,match.args,root,environment);
    if(workflow.source_sha256!==match.source_sha256)return unavailable();
    return {status:'succeeded',match:{...match,id:'recipe:'+match.id,title:workflow.title,
      source_sha256:workflow.source_sha256,drawing_id,revision}};
  } catch(error) {
    if(/^WORKFLOW_DEPENDENCIES_CHANGED(?::|$)/.test(error.message))
      return unavailable('workflow_dependencies_changed');
    if(/^WORKFLOW_BRIDGE_CHANGED(?::|$)/.test(error.message))
      return unavailable('workflow_bridge_changed');
    if(/WORKFLOW_NOT_VERIFIED|WORKFLOW_STALE|WORKFLOW_EVIDENCE_CHANGED/.test(error.message))
      return unavailable();
    throw error;
  }
}
