import test from 'node:test';
import assert from 'node:assert/strict';
import {initialPassportStage} from '../mcp/passport-initial-stage.mjs';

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
