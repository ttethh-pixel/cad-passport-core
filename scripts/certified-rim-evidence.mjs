import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {validateRecipePass} from './checked-recipe-evidence.mjs';

const sha256=bytes=>createHash('sha256').update(bytes).digest('hex');
const json=async file=>JSON.parse(await readFile(file));
const mode='four_circular_cylinders_trimmed_at_pairwise_mitres';
export const rimVolumeFormula='V = W·D·H − 2(W+D)(1−π/4)r² + 4(5/3−π/2)r³. Формула применима к четырём цилиндрическим сопряжениям с диагональными эллиптическими стыками.';

export async function loadCertifiedRimPairs(directory) {
  const folder=path.resolve(directory), summary=await json(path.join(folder,'summary.json'));
  assert.equal(summary.status,'all_six_cycles_certified');
  assert.equal(summary.scales.length,6);
  const pairs=new Map(), documents=new Set(), instances=new Set(), mutations=new Set();
  let bridge,source,version;
  for(const scale of [1,.5,2]) {
    const size=[10,8,6].map(n=>n*scale), origin=size.map(n=>-n/2),r=.5*scale;
    const expectedVolume=size[0]*size[1]*size[2]-2*(size[0]+size[1])*(1-Math.PI/4)*r*r+4*(5/3-Math.PI/2)*r**3;
    const rows=[];
    for(const cycle of [1,2]) {
      const entry=summary.scales.find(s=>s.scale===scale&&s.cycle===cycle);
      assert.ok(entry&&entry.construction_status==='single_cycle_observed'&&entry.passes===1&&entry.certificates.length===2);
      const id=`top-rim-v9-${String(scale).replace('.','-')}`;
      const base=path.join(folder,`${id}-cycle-${cycle}`);
      const suiteBytes=await readFile(path.join(base,'scenes.json')), suite=JSON.parse(suiteBytes);
      assert.equal(suite.scenes.length,1);
      const scene=suite.scenes[0];
      assert.equal(scene.id,id);
      assert.deepEqual(scene.steps.map(s=>s.id||s.tool),['activate_test_document','create_block','tflex_list_edges','fillet_edges']);
      assert.deepEqual(scene.steps[1].args,{x_mm:size[0],y_mm:size[1],z_mm:size[2],center_mm:[0,0,0],name:'source'});
      assert.deepEqual(scene.steps[2].args,{target_ref:{$step:'source'}});
      assert.deepEqual(scene.steps[2].selector,{planes:[{axis:'Z',side:'max'}],expected_count:4,tolerance_mm:.001*scale});
      assert.deepEqual(scene.steps[3].args,{edge_refs:{$query:'rim'},radius_mm:r,name:'finished'});
      assert.deepEqual(scene.expected.size_mm,size);
      assert.deepEqual(scene.expected.min_mm,origin);
      assert.deepEqual(scene.expected.max_mm,origin.map(n=>-n));
      assert.equal(scene.expected.body_count,1);
      assert.equal(scene.result_step,'finish');
      assert.equal(scene.expected.kind,undefined);
      assert.equal(scene.expected.tolerance_mm,.001*scale);
      assert.ok(Math.abs(scene.expected.volume_mm3-expectedVolume)<1e-9);
      assert.equal(scene.expected.tolerance_mm3,.003*scale**3);
      const evidenceFile=path.join(base,'run','evidence.json'), evidenceBytes=await readFile(evidenceFile),state=JSON.parse(evidenceBytes);
      assert.equal(state.status,'single_cycle_observed');
      assert.equal(state.suite_sha256,sha256(suiteBytes));
      assert.equal(state.passes.length,1);
      assert.ok(state.checks.every(check=>check.passed===true));
      const pass=state.passes[0];
      for(const uuid of await validateRecipePass(state,scene,pass)) {assert.ok(!mutations.has(uuid));mutations.add(uuid);}
      for(const doc of [pass.document_id,pass.reopened_document_id]) {assert.ok(!documents.has(doc));documents.add(doc);}
      assert.ok(!instances.has(state.ownership.instance_id));instances.add(state.ownership.instance_id);
      assert.equal(state.loaded_bridge_sha256,bridge??=state.loaded_bridge_sha256);
      assert.equal(state.source_sha256,source??=state.source_sha256);
      assert.equal(state.tflex_version,version??=state.tflex_version);
      assert.equal(sha256(await readFile(state.expected_bridge.path)),bridge.toLowerCase());
      for(const file of state.sources)assert.equal(sha256(await readFile(file.path)),file.sha256);
      const certificates=[];
      for(const [doc, measurement] of [[pass.document_id,pass.before_save],[pass.reopened_document_id,pass.after_open]]) {
        const evidence=entry.certificates.find(([id])=>id===doc)?.[1];
        assert.equal(evidence?.matched,true);
        const bytes=await readFile(path.join(base,`topology-${doc}.json`)),observation=JSON.parse(bytes),topology=observation.topology;
        assert.equal(sha256(bytes),evidence.sha256);
        assert.equal(observation.matched,true);
        assert.equal(topology.status,'observed');
        assert.equal(topology.certificate.matched,true);
        assert.equal(topology.certificate.geometry_mode,mode);
        assert.deepEqual(topology.certificate.failures,[]);
        assert.equal(topology.certificate.scale,scale);
        assert.deepEqual(topology.certificate.origin_mm,origin);
        assert.equal(topology.certificate.linear_tolerance_mm,.00001);
        assert.equal(topology.document_id,doc);
        assert.equal(topology.instance_id,state.ownership.instance_id);
        assert.equal(topology.revision_before,topology.revision_after);
        assert.deepEqual(topology.target_ref,measurement.ref);
        certificates.push({document_id:doc,sha256:evidence.sha256,mode});
      }
      rows.push({scene,pass:{...pass,pass:cycle},state,origin:'certified_independent_rim',evidence_file:evidenceFile,evidence_sha256:sha256(evidenceBytes),certificates});
    }
    assert.deepEqual(rows[0].scene,rows[1].scene);
    pairs.set(scale,rows);
  }
  return pairs;
}
