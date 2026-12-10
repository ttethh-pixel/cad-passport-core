import test from 'node:test';
import assert from 'node:assert/strict';
import {initialPassportStage} from '../mcp/passport-initial-stage.mjs';
import {planHexSupportBase} from '../mcp/hex-support-plan.mjs';

function plateWithPendingHole() {
  const nominal=(value,key)=>({value,unit:'mm',status:'confirmed',source_box:[1,2,3,4],requirement_ids:[key]});
  const coordinate=value=>({value,unit:'mm',status:'derived',note:'Начало координат на нижней плоскости и в центре плиты.'});
  const observed=value=>({value,status:'confirmed',source_box:[1,2,3,4]});
  return {drawing_id:'sheet',revision:2,
    body:{features:[
      {id:'base',view_ids:['plan','front'],parameters:{shape:observed('rectangle'),
        coordinate_basis:observed('world_xyz'),length:nominal(60,'length'),width:nominal(30,'width'),
        thickness:nominal(8,'thickness'),x_min:coordinate(-30),y_min:coordinate(-15),z_min:coordinate(0)}},
      {id:'hole',parameters:{},required:['depth']},
    ],passport:{views:[{id:'plan',kind:'view',reviewed:true},{id:'front',kind:'section',reviewed:true}],
      source_requirements:[['length',60],['width',30],['thickness',8]]
        .map(([id,expected_value])=>({id,expected_value,feature_id:'base'})),
      gaps:[{question:'Какая глубина отверстия?'}]}},
    audit:{complete_for_listed_features:false,missing:[{feature_id:'hole',parameter:'depth'}],uncertain:[],
      issues:[{code:'GAP',question:'Какая глубина отверстия?'}]}};
}

test('an unresolved hole does not prevent starting the measured rectangular stock',()=>{
  assert.deepEqual(initialPassportStage(plateWithPendingHole()),{
    scope:'rectangular_stock',drawing_id:'sheet',revision:2,feature_id:'base',
    size_mm:[60,30,8],center_mm:[0,0,4],
  });
});

test('a contradictory nominal or an unreviewed stock view blocks the stock step',()=>{
  const contradiction=plateWithPendingHole();
  contradiction.body.passport.source_requirements[0].expected_value=68;
  assert.equal(initialPassportStage(contradiction),null);
  const unreviewed=plateWithPendingHole();
  unreviewed.body.passport.views[0].reviewed=false;
  assert.equal(initialPassportStage(unreviewed),null);
  const uncertainty=plateWithPendingHole();
  uncertainty.audit.uncertain.push({feature_id:'base',parameter:'length'});
  assert.equal(initialPassportStage(uncertainty),null);
});

test('a reviewed rounded foundation starts before the mounting hole group',()=>{
  const record=plateWithPendingHole();
  const {features,passport}=record.body;
  const base=features[0];
  base.parameters.shape.value='rounded_rectangle';
  base.parameters.coordinate_basis.value='centered_xy_bottom_z';
  for(const key of ['x_min','y_min','z_min'])delete base.parameters[key];
  base.parameters.radius={value:5,unit:'mm',status:'confirmed',source_box:[1,2,3,4],requirement_ids:['radius']};
  passport.source_requirements.push({id:'radius',feature_id:'base',expected_value:5});
  const first=initialPassportStage(record);
  assert.equal(first.scope,'rounded_hex_base');
  assert.equal(first.radius_mm,5);
  assert.equal(first.mounts,undefined);
  const observed=(value,unit)=>({value,status:'confirmed',source_box:[1,2,3,4],...(unit&&{unit})});
  features.push({id:'mounts',view_ids:['plan','front'],parameters:{
    pattern:observed('four_rounded_corner_centers_through_z'),center_x:observed(25,'mm'),
    center_y:observed(10,'mm'),diameter:{...observed(4,'mm'),requirement_ids:['hole_diameter']},
  }});
  passport.source_requirements.push({id:'hole_diameter',feature_id:'mounts',expected_value:4});
  assert.deepEqual(initialPassportStage(record).mounts,{center_xy_mm:[25,10],diameter_mm:4});
  features.at(-1).parameters.center_x.value=10;
  assert.equal(initialPassportStage(record).mounts,undefined);
  passport.source_requirements.pop();
  passport.source_requirements.pop();
  assert.equal(initialPassportStage(record),null);

  const dimensions={base_length:60,base_width:30,base_thickness:8,base_corner_radius:5};
  const stock=planHexSupportBase(dimensions);
  const drilled=planHexSupportBase({...dimensions,mount_x:25,mount_y:10,mount_diameter:4},{includeMounts:true});
  assert.deepEqual(drilled.steps.slice(0,stock.steps.length),stock.steps);
  assert.equal(drilled.steps.filter(row=>row.args.type==='Subtract').length,4);
});
