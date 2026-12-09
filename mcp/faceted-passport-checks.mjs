import {lobedBaseFaces} from './tangent-lobed-base.mjs';
import {lobedTopFaceChecks,lobedTopSlotMaterial} from './lobed-top-checks.mjs';
import {doubleCounterboreMaterial} from './double-counterbore.mjs';
import {undersideReliefFits,undersideReliefMaterial} from './underside-relief.mjs';
import {mountingBoreMaterial} from './mounting-bore-passport.mjs';

const close=(a,b,tol)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=tol;
const xyzClose=(a,b,tol)=>Array.isArray(a)&&a.length===3&&a.every((n,i)=>close(n,b[i],tol));
const sameOwner=(a,b)=>a&&b&&['document_id','revision','id'].every(key=>a[key]===b[key])&&
  (a.body_index??0)===(b.body_index??0);

function bossSamples({base,boss},cut){
  const {x,y,z_min,z_max,diameter}=boss;
  const dz=Math.min(.25,(z_max-z_min)/4,base.max_mm[2]/4);
  const points=[[x,y,z_min+dz],[x+diameter*.25,y,z_max-dz],[x-diameter*.25,y,z_max-dz]];
  return [
    ...(cut?[{point_mm:[x,y,z_max+dz],enclosure:'outside'}]:
      [{point_mm:[x,y,z_min-dz],enclosure:'inside'}]),
    ...points.map(point_mm=>({point_mm,enclosure:cut?'inside':'outside'})),
  ];
}

export function facetedStageChecks({base,boss,bore,slot,upperBore,relief,mounting},boreEnd,mountEnd){
  const slotBefore=lobedTopSlotMaterial(boss,slot,upperBore,{cut:false});
  const slotAfter=lobedTopSlotMaterial(boss,slot,upperBore);
  if(!slotBefore?.length||!slotAfter?.length)return null;
  return {
    before:{
      top_boss_tool:{body:base,material:bossSamples({base,boss},false)},
      through_tool:{material:doubleCounterboreMaterial(bore,false)},
      top_slot_tool:{boss,upperBore,material:slotBefore},
      relief_tool:{relief,material:undersideReliefMaterial(relief,false)},
      mount_0:{material:mountingBoreMaterial(mounting,false)},
    },
    after:{
      base_stock:{body:base,stockFaces:lobedBaseFaces(base)},
      top_boss:{material:bossSamples({base,boss},true)},
      [boreEnd]:{material:doubleCounterboreMaterial(bore,true)},
      top_slot:{material:slotAfter},
      underside_relief:{material:undersideReliefMaterial(relief,true)},
      [mountEnd]:{material:mountingBoreMaterial(mounting,true)},
    },
  };
}

export async function verifyFacetedStage(check,context,target,{measure,faces,sampleMaterial}){
  const results=(context.operations??[]).filter(row=>row.top_level===true);
  const current=results[0]?.ref;
  if(results.length!==1||target?.kind!=='operation'||current?.kind!=='operation'||
     target.document_id!==context.document?.document_id||target.revision!==context.document?.revision||
     !sameOwner(current,target))
    return 'target_mismatch';
  if(check.body||check.relief){
    const measured=await measure(target);
    const model=measured.measurement;
    if(measured.status!=='succeeded'||model?.valid!==true||model.body_count!==1||
       (check.body&&(!xyzClose(model.min_mm,check.body.min_mm,.01)||!xyzClose(model.max_mm,check.body.max_mm,.01)))||
       (check.relief&&!undersideReliefFits(check.relief,model)))
      return 'bounds_mismatch';
  }
  if(check.stockFaces||check.boss){
    const read=await faces(target);
    if(read.status!=='succeeded'||!Array.isArray(read.faces))return 'faces_unconfirmed';
    const currentFaces=read.faces.filter(face=>face.ref?.kind==='face'&&sameOwner(face.ref,target));
    if(check.stockFaces?.some(({expected})=>currentFaces.filter(face=>
      face.surface_type===expected.surface_type&&xyzClose(face.min_mm,expected.min_mm,.035)&&
      xyzClose(face.max_mm,expected.max_mm,.035)).length!==1))
      return 'stock_arc_mismatch';
    if(check.boss){
      const [outer]=lobedTopFaceChecks({boss:check.boss,slot:null},currentFaces,target);
      const {upperBore,boss}=check;
      const boreMatched=currentFaces.some(face=>face.surface_type==='CylinderSurface'&&
        face.cylinder_axis?.length===3&&Math.hypot(face.cylinder_axis[0],face.cylinder_axis[1])<=1e-5&&
        close(Math.abs(face.cylinder_axis[2]),1,1e-5)&&close(face.cylinder_diameter_mm,upperBore.diameter,.01)&&
        close(face.cylinder_axis_origin_mm?.[0],upperBore.x,.01)&&
        close(face.cylinder_axis_origin_mm?.[1],upperBore.y,.01)&&
        close(face.min_mm?.[2],boss.z_max-upperBore.depth,.01)&&close(face.max_mm?.[2],boss.z_max,.01));
      if(!outer?.checks.length||outer.checks.some(row=>row.status!=='matched')||!boreMatched)
        return 'slot_bore_mismatch';
    }
  }
  if(check.material){
    const read=await sampleMaterial(target,check.material.map(sample=>sample.point_mm));
    if(read.status!=='succeeded'||read.target_ref?.kind!==target.kind||!sameOwner(read.target_ref,target)||
       !Array.isArray(read.samples)||read.samples.length!==check.material.length||
       read.samples.some((row,i)=>row.enclosure!==check.material[i].enclosure||
         !xyzClose(row.point_mm,check.material[i].point_mm,1e-8)))
      return 'material_mismatch';
  }
  return null;
}