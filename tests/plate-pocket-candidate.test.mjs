import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {loadWorkflow,previewWorkflowCandidate,saveWorkflowCandidate} from '../mcp/workflows.mjs';

test('the plate candidate compiles all seven linked steps and stays unavailable before review',async(t)=>{
  const root=await mkdtemp(path.join(tmpdir(),'tflex-plate-candidate-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const example=JSON.parse(await readFile(new URL('../examples/plate-two-bores-blind-pocket.candidate.json',import.meta.url)));
  const {candidate,example_parameters}=example;
  await saveWorkflowCandidate(candidate,root);
  const preview=await previewWorkflowCandidate(candidate.name,example_parameters,root);
  assert.equal(preview.steps.length,7);
  assert.deepEqual(preview.steps[1].args.center_mm,[-26,-12,6]);
  assert.deepEqual(preview.steps[3].args.center_mm,[23,11,6]);
  assert.equal(preview.steps[1].args.diameter_mm,8);
  assert.equal(preview.steps[3].args.diameter_mm,12);
  assert.equal(preview.steps[5].args.center_mm[2]-preview.steps[5].args.z_mm/2,7);
  assert.deepEqual(preview.steps.at(-1).args.target_ref,{$step:'second_bore'});
  assert.equal(preview.direct_run_allowed,false);
  await assert.rejects(loadWorkflow(candidate.name,example_parameters,root),/WORKFLOW_NOT_VERIFIED/);
});
