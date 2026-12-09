import {facetedPassportModules} from '../mcp/recipes.mjs';
import assert from 'node:assert/strict';
import path from 'node:path';
import {readFile,writeFile} from 'node:fs/promises';
import {facetedPassportCandidate} from '../mcp/faceted-passport-candidate.mjs';
import {saveWorkflowCandidate,previewWorkflowCandidate} from '../mcp/workflows.mjs';

try {
  const [passportPath,output,bridge]=process.argv.slice(2);
  if(![passportPath,output,bridge].every(file=>file&&path.isAbsolute(file)))
    throw Error('Usage: prepare-faceted-passport-candidate.mjs <absolute passport JSON> <absolute output folder> <absolute bridge DLL>');
  const record=JSON.parse(await readFile(passportPath,'utf8'));
  const candidate=facetedPassportCandidate(record);
  if(!candidate)throw Error('PASSPORT_FACETED_CANDIDATE_UNAVAILABLE');
  const {definition,args,steps,checks,built_features,deferred_features}=candidate;
  const helpers=[bridge,...facetedPassportModules.map(name=>path.resolve('mcp',name))];
  const manifest=await saveWorkflowCandidate(definition,output,helpers);
  const preview=await previewWorkflowCandidate(definition.name,args,output);
  assert.equal(preview.direct_run_allowed,false);
  assert.equal(preview.source_sha256,definition.source_sha256);
  assert.deepEqual(preview.steps,steps);
  await writeFile(path.join(output,'faceted-preview.json'),JSON.stringify({
    status:'previewed',drawing_id:record.drawing_id,revision:record.revision,
    candidate_id:manifest.name,dependency_digest:manifest.dependency_digest,source_sha256:definition.source_sha256,args,preview,checks,built_features,deferred_features,
  },null,2)+'\n',{flag:'wx'});
  process.stdout.write(JSON.stringify({candidate:definition.name,steps:steps.length,built_features,deferred_features})+'\n');
} catch(error) {
  process.stderr.write(JSON.stringify({status:'failed',message:error.message})+'\n');
  process.exitCode=1;
}