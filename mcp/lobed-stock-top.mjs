import {doubleCounterboreShape,doubleCounterbores} from './double-counterbore.mjs';
import {tangentLobedBasePassport,tangentLobedBaseShape} from './tangent-lobed-base.mjs';
import {exactKeys,mm,observed} from './passport-geometry.mjs';

export const cylindricalTopBossShape='cylindrical_top_boss';
export const openBossSlotShape='open_boss_slot';
const bossMeasures=['center_x','center_y','z_min','z_max','diameter'];
const bossKeys=['shape',...bossMeasures];
const slotKeys=['shape','axis','width','depth'];
const minimumLand=.01;
const cutterOverrun=1;
const byShape=(features,shape)=>features.filter(feature=>feature.parameters?.shape?.value===shape);

function typedFeature(feature,shape,keys) {
  return typeof feature.id==='string'&&feature.id.trim()&&
    observed(feature,'shape',shape)&&exactKeys(feature,keys)&&
    keys.every(key=>feature.required?.includes(key));
}

function readBoss(feature,allowAssumptions) {
  if(!typedFeature(feature,cylindricalTopBossShape,bossKeys))return null;
  const [x,y,z_min,z_max,diameter]=bossMeasures.map(key=>mm(feature,key,allowAssumptions));
  const height=z_max-z_min,radius=diameter/2,z=z_min+height/2;
  if(![x,y,z_min,z_max,diameter,height,x-radius,x+radius,y-radius,y+radius].every(Number.isFinite)||
     !(z_min<z&&z<z_max&&height>minimumLand&&diameter>minimumLand&&
       x-radius<x&&x+radius>x&&y-radius<y&&y+radius>y))return null;
  return {feature_id:feature.id,x,y,z_min,z_max,diameter};
}

function readSlot(feature,boss,allowAssumptions) {
  if(!typedFeature(feature,openBossSlotShape,slotKeys)||feature.id===boss.feature_id)return null;
  const axis=feature.parameters.axis?.value;
  if(!['X','Y'].includes(axis)||!observed(feature,'axis',axis))return null;
  const width=mm(feature,'width',allowAssumptions),depth=mm(feature,'depth',allowAssumptions);
  const floor=boss.z_max-depth,roof=boss.z_max+cutterOverrun;
  const transverse=axis==='X'?boss.y:boss.x;
  if(![width,depth,floor,roof].every(Number.isFinite)||
     !(width>minimumLand&&depth>minimumLand&&(boss.diameter-width)/2>minimumLand&&
       floor-boss.z_min>minimumLand&&floor<boss.z_max&&roof>boss.z_max&&
       transverse-width/2<transverse&&transverse+width/2>transverse&&
       boss.diameter+2*cutterOverrun>boss.diameter))return null;
  return {feature_id:feature.id,width,depth,axis};
}

function passportBoss(features,allowAssumptions) {
  const bosses=byShape(features,cylindricalTopBossShape);
  return bosses.length===1?readBoss(bosses[0],allowAssumptions):null;
}

export function lobedTopPassport(features,allowAssumptions) {
  const boss=passportBoss(features,allowAssumptions);
  const slots=byShape(features,openBossSlotShape);
  if(!boss||slots.length>1)return null;
  const slot=slots.length?readSlot(slots[0],boss,allowAssumptions):null;
  return slots.length&&!slot?null:{boss,slot};
}

export function qualifiedLobedTop(features,allowAssumptions) {
  const boss=passportBoss(features,allowAssumptions);
  const base=tangentLobedBasePassport(features,allowAssumptions);
  if(!boss||!base||boss.x!==0||boss.y!==0||boss.z_min!==base.max_mm[2])return null;
  const [baseFeature]=byShape(features,tangentLobedBaseShape);
  const halfWidth=mm(baseFeature,'left_width',allowAssumptions)/2;
  const maxRadius=Math.min(-base.min_mm[0],base.max_mm[0],halfWidth);
  if(!(maxRadius-boss.diameter/2>minimumLand))return null;

  const uncut={base,boss,slot:null,upperBore:null};
  const slots=byShape(features,openBossSlotShape);
  const slot=slots.length===1?readSlot(slots[0],boss,allowAssumptions):null;
  if(!slot)return uncut;
  const bores=doubleCounterbores(features,allowAssumptions);
  if(bores.length!==byShape(features,doubleCounterboreShape).length)return uncut;
  const matches=bores.filter(bore=>bore.x===boss.x&&bore.y===boss.y&&bore.upper_z===boss.z_max);
  if(matches.length!==1)return uncut;
  const {x,y,high_diameter:diameter,high_depth:depth}=matches[0];
  if(!(slot.depth<depth&&(boss.diameter-diameter)/2>minimumLand))return uncut;
  return {base,boss,slot,upperBore:{x,y,diameter,depth}};
}

export function lobedTopBossSteps(spec,target_ref) {
  const {x,y,z_min,z_max,diameter}=spec;
  const height=z_max-z_min;
  return [
    {key:'top_boss_tool',id:'create_cylinder',args:{
      axis:'Z',diameter_mm:diameter,height_mm:height,center_mm:[x,y,z_min+height/2],
    }},
    {key:'top_boss',id:'boolean',args:{type:'Unite',target_ref,tool_ref:{$step:'top_boss_tool'}}},
  ];
}

export function lobedTopSlotSteps(spec,boss,target_ref) {
  const {axis,width,depth}=spec;
  const length=boss.diameter+2*cutterOverrun;
  const [x_mm,y_mm]=axis==='X'?[length,width]:[width,length];
  return [
    {key:'top_slot_tool',id:'create_block',args:{
      x_mm,y_mm,z_mm:depth+cutterOverrun,center_mm:[boss.x,boss.y,boss.z_max+(cutterOverrun-depth)/2],
    }},
    {key:'top_slot',id:'boolean',args:{type:'Subtract',target_ref,tool_ref:{$step:'top_slot_tool'}}},
  ];
}
