import {verifyFacetedStage} from '../mcp/faceted-passport-checks.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {facetedPassportCandidate} from '../mcp/faceted-passport-candidate.mjs';

import {facetedPassportFixture as passport} from './faceted-passport-fixture.mjs';

test('faceted candidate projects live-style references and recalculates numeric input without changing source',()=>{
  const first=facetedPassportCandidate(passport()),second=facetedPassportCandidate(passport(2));
  assert.ok(first&&second);
  assert.equal(first.definition.source_sha256,second.definition.source_sha256);
  assert.equal(second.args.top_boss_tool_diameter_mm,116);
  assert.deepEqual(first.deferred_features,['outline']);
  assert.deepEqual(first.built_features,['base','boss','bore','slot','relief','mount']);
  const step=key=>first.steps.find(row=>row.key===key).args;
  assert.deepEqual(step('top_boss').target_ref,{$step:'base_stock'});
  assert.deepEqual(step('top_slot').target_ref,{$step:'upper_seat'});
  assert.deepEqual(step('mounts').target_ref,{$step:'underside_relief'});
  assert.deepEqual(step('mounting_seats').target_ref,{$step:'mounts'});
});

test('faceted candidate preserves topology distinctions and rejects unresolved construction inputs',()=>{
  const record=passport();
  const first=facetedPassportCandidate(record);
  record.body.features.find(row=>row.id==='slot').parameters.axis.value='X';
  const otherAxis=facetedPassportCandidate(record);
  assert.notEqual(otherAxis.definition.name,first.definition.name);
  assert.equal(otherAxis.definition.source_sha256,first.definition.source_sha256);
  assert.equal(otherAxis.args.top_slot_tool_x_mm,first.args.top_slot_tool_y_mm);
  assert.notEqual(otherAxis.args.top_slot_tool_x_mm,first.args.top_slot_tool_x_mm);
  const mount=record.body.features.find(row=>row.id==='mount');
  for(const key of ['seat_side','seat_diameter','seat_depth'])delete mount.parameters[key];
  mount.required=Object.keys(mount.parameters);
  assert.notEqual(facetedPassportCandidate(record).definition.source_sha256,first.definition.source_sha256);
  record.body.features.find(row=>row.id==='outline').parameters.shape.value='unknown_required_slot';
  assert.equal(facetedPassportCandidate(record),null);

  const invalid=passport();
  invalid.body.features.find(row=>row.id==='slot').parameters.width.status='assumed';
  assert.equal(facetedPassportCandidate(invalid),null);
  const unreviewed=passport();
  unreviewed.body.passport.views[0].reviewed=false;
  assert.equal(facetedPassportCandidate(unreviewed),null);
});
test('faceted stages reject stale targets, mismatched witnesses and missing stock arcs',async()=>{
  const {checks}=facetedPassportCandidate(passport());
  const target={kind:'operation',document_id:'doc',revision:4,id:9};
  const context={document:{document_id:'doc',revision:4},operations:[{top_level:true,ref:target}]};
  const stock=checks.after.base_stock;
  const faces=stock.stockFaces.map(({expected},face_index)=>({
    surface_type:expected.surface_type,min_mm:expected.min_mm,max_mm:expected.max_mm,
    ref:{...target,kind:'face',body_index:0,face_index},
  }));
  const measured={valid:true,body_count:1,min_mm:stock.body.min_mm,max_mm:stock.body.max_mm};
  const deps={
    measure:async()=>({status:'succeeded',measurement:measured}),
    faces:async()=>({status:'succeeded',faces}),
    sampleMaterial:async(_,points)=>({status:'succeeded',target_ref:target,samples:
      points.map((point_mm,i)=>({point_mm,enclosure:checks.before.through_tool.material[i].enclosure}))}),
  };
  assert.equal(await verifyFacetedStage(stock,context,target,deps),null);
  const before=checks.before.through_tool;
  assert.equal(await verifyFacetedStage(before,context,target,deps),null);
  assert.equal(await verifyFacetedStage(before,context,{...target,revision:3},deps),'target_mismatch');
  assert.equal(await verifyFacetedStage(before,context,target,{
    ...deps,sampleMaterial:async(_,points)=>{
      const read=await deps.sampleMaterial(target,points);
      read.samples[0].enclosure='inside';
      return read;
    },
  }),'material_mismatch');
  assert.equal(await verifyFacetedStage(before,context,target,{
    ...deps,sampleMaterial:async(_,points)=>{
      const read=await deps.sampleMaterial(target,points);
      read.target_ref={...target,revision:3};
      return read;
    },
  }),'material_mismatch');
  faces[0].ref={...faces[0].ref,id:10};
  assert.equal(await verifyFacetedStage(stock,context,target,deps),'stock_arc_mismatch');
});