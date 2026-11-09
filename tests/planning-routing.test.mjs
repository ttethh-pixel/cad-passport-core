import test from 'node:test';
import assert from 'node:assert/strict';
import {findRecipeGuides,describeRecipeGuide} from '../mcp/recipe-guides.mjs';
import {findOperations} from '../mcp/catalog.mjs';

for(const [query,scenario,feature] of [
  ['сквозное отверстие','cube5-through-hole2','hole'],
  ['blind hole','cube5-blind-hole2','hole'],
  ['вогнутый контур','concave-polygon-extrude','create_polygon_profile'],
  ['скругление одного ребра','block-single-edge-fillet','fillet_edges'],
  ['single edge fillet','block-single-edge-fillet','fillet_edges'],
]){
  test('planning card for '+query,async()=>{
    const search=await findRecipeGuides({query,limit:1});
    assert.equal(search.match_kind,'all_terms');
    const [match]=search.recipes;
    assert.ok(match.id.startsWith('guide:'+scenario+':'));
    const {result}=await describeRecipeGuide(match.id,undefined,'planning');
    assert.ok(result.steps.some(step=>step.id===feature));
    assert.equal(result.direct_run_allowed,false);
    assert.ok(result.checks.oracle_formula);
  });
}

for(const [query,operation,pattern] of [
  ['смещённое отверстие','boolean','offset_bore'],
  ['offset hole','boolean','offset_bore'],
  ['counterbore','boolean','stepped_bore'],
  ['наклонное ребро','transform_operation','vertical_triangular_rib'],
  ['inclined rib','transform_operation','vertical_triangular_rib'],
]){
  test('fallback route for '+query,async()=>{
    const recipe=await findRecipeGuides({query,limit:1});
    assert.ok(['partial','none'].includes(recipe.match_kind));
    const [first]=findOperations({query,limit:1}).operations;
    assert.equal(first.id,operation);
    assert.ok(first.matching_patterns.some(row=>row.id===pattern&&row.steps.length>=2));
  });
}

for(const query of ['физическая резьба','круговой массив']){
  test('partial recipe is not a confirmed route for '+query,async()=>{
    const result=await findRecipeGuides({query,limit:1});
    assert.ok(['partial','none'].includes(result.match_kind));
  });
}
