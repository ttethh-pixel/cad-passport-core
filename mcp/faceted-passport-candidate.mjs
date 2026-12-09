import {facetedStageChecks} from './faceted-passport-checks.mjs';
import {qualifiedLobedTop,lobedTopBossSteps,lobedTopSlotSteps} from './lobed-stock-top.mjs';
import {doubleCounterbores,doubleCounterboreSteps} from './double-counterbore.mjs';
import {undersideReliefPassport,undersideReliefFits,undersideReliefSteps} from './underside-relief.mjs';
import {mountingBorePassport,mountingBoreSteps} from './mounting-bore-passport.mjs';
import {lobedBaseSteps} from './tangent-lobed-base.mjs';
import {definePassportWorkflow,projectPassportSteps} from './passport-recipe-definitions.mjs';

export const isFacetedPassportWorkflow=name=>/^passport_faceted_[xy]_[xy]_(?:stepped|plain)_[hln]{1,8}$/.test(name??'');

export function facetedPassportCandidate(record) {
  const {body,audit,revision}=record;
  const views=body?.passport?.views?.filter(view=>['view','section','detail','isometry'].includes(view.kind));
  if(!Number.isInteger(revision)||revision<2||!views?.length||views.some(view=>!view.reviewed)||body.passport.gaps?.length||
     !audit||audit.issues?.length||audit.missing?.length||audit.uncertain?.length)
    return null;

  const features=body.features??[], allow=body.allow_assumptions===true;
  const top=qualifiedLobedTop(features,allow);
  const bores=doubleCounterbores(features,allow);
  const relief=undersideReliefPassport(features,allow),mounting=mountingBorePassport(features,allow);
  if(!top?.slot||bores.length!==1||!relief||!mounting)return null;
  const {base,boss,slot}=top,[bore]=bores;
  if(bore.lower_z!==base.min_mm[2]||!undersideReliefFits(relief,{
    valid:true,body_count:1,min_mm:base.min_mm,max_mm:base.max_mm,
  }))return null;

  const built=[base.feature_id,boss.feature_id,bore.feature_id,slot.feature_id,relief.feature_id,
    ...mounting.holes.map(hole=>hole.feature_id)];
  const requirements=new Set(body.passport.source_requirements?.map(row=>row.feature_id));
  if(new Set(built).size!==built.length||built.some(id=>!requirements.has(id)))return null;
  const defer=features.filter(feature=>!built.includes(feature.id));
  if(defer.some(feature=>feature.parameters?.shape?.value!=='unverified_outline'))return null;

  const boreSteps=doubleCounterboreSteps(bore,{$step:'top_boss'});
  const mountSteps=mountingBoreSteps(mounting,{$step:'underside_relief'});
  const checks=facetedStageChecks({base,boss,bore,slot,upperBore:top.upperBore,relief,mounting},
    boreSteps.at(-1).key,mountSteps.at(-1).key);
  if(!checks)return null;
  const steps=[
    ...lobedBaseSteps(base),
    ...lobedTopBossSteps(boss,{$step:'base_stock'}),
    ...boreSteps,
    ...lobedTopSlotSteps(slot,boss,{$step:boreSteps.at(-1).key}),
    ...undersideReliefSteps(relief,{$step:'top_slot'}),
    ...mountSteps,
  ];
  if(steps.length>32)return null;
  const projected=projectPassportSteps({steps});
  const variant=[slot.axis.toLowerCase(),relief.axis.toLowerCase(),bore.low_entry_depth?'stepped':'plain',
    mounting.holes.map(hole=>hole.seat?.side[0]??'n').join('')].join('_');
  return {
    definition:definePassportWorkflow('passport_faceted_'+variant,'Фасонная деталь с расточками и пазами',
      Object.keys(projected.args),projected.steps),
    size_mm:[...base.size_mm.slice(0,2),boss.z_max-base.min_mm[2]],
    args:projected.args,steps,checks,built_features:built,deferred_features:defer.map(feature=>feature.id),
  };
}
