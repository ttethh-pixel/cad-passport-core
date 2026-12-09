import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {DrawingPassports} from '../mcp/drawing-passport.mjs';
import {facetedPassportCandidate} from '../mcp/faceted-passport-candidate.mjs';
import {matchPassportRecipe} from '../mcp/passport-recipe.mjs';
import {passportRecipes,projectPassportSteps} from '../mcp/passport-recipe-definitions.mjs';
import {bracketPassportModules,facetedPassportModules,hexSupportPassportModules} from '../mcp/recipes.mjs';
import {previewWorkflowCandidate,saveWorkflowCandidate} from '../mcp/workflows.mjs';

const mcpDirectory=fileURLToPath(new URL('../mcp/',import.meta.url));
const typedRecipes=new Map([
  [passportRecipes.bracket.name,{definition:passportRecipes.bracket,modules:bracketPassportModules}],
  [passportRecipes.hexSupport.name,{definition:passportRecipes.hexSupport,modules:hexSupportPassportModules}],
]);
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');

async function prepare(passportPath,root,bridge){
  const folder=path.dirname(passportPath);
  const id=path.basename(folder);
  const revision=Number(/^revision-(\d+)\.json$/u.exec(path.basename(passportPath))?.[1]);
  assert(Number.isSafeInteger(revision)&&revision>=2,'Use a filename revision-N.json with N >= 2.');
  const store=new DrawingPassports(path.dirname(folder));
  const record=await store.get(id,revision);
  const sheet=JSON.parse(await readFile(path.join(folder,'sheet.json'),'utf8'));
  assert(/^[a-f0-9]{64}$/u.test(record.source?.sha256), 'Passport source SHA-256 is missing.');
  assert.equal(await store.sourceHash(folder,{...sheet,sha256:undefined}),record.source.sha256);
  const before=await matchPassportRecipe(record,root,undefined,{stepwiseOnly:true});
  const typed=typedRecipes.get(before.candidate?.recipe_name);
  const faceted=typed?null:facetedPassportCandidate(record);
  assert(typed||faceted,'The saved passport does not match a supported example workflow.');
  const {definition,modules}=typed??{definition:faceted.definition,modules:facetedPassportModules};
  const expected=typed?before.candidate.steps:faceted.steps;
  const args=typed?projectPassportSteps(before.candidate).args:faceted.args;
  const manifest=await saveWorkflowCandidate(definition,root,[bridge,...modules.map(name=>path.join(mcpDirectory,name))]);
  const preview=await previewWorkflowCandidate(definition.name,args,root);
  assert.equal(preview.direct_run_allowed,false);
  assert.equal(preview.source_sha256,definition.source_sha256);
  assert.deepEqual(preview.steps,expected);
  assert.deepEqual(await matchPassportRecipe(record,root),before,'A candidate must preserve the current fallback.');
  const built_features=faceted?.built_features??record.body.features.map(feature=>feature.id);
  await writeFile(path.join(root,manifest.name+'.preview.json'),JSON.stringify({
    drawing_id:id,revision,source_sha256:manifest.source_sha256,dependency_digest:manifest.dependency_digest,
    args,steps:preview.steps,built_features,deferred_features:faceted?.deferred_features??[],
    ...(faceted&&{checks:faceted.checks}),
  },null,2)+'\n',{flag:'wx'});
  return {recipe:manifest.name,drawing_id:id,revision,passport_file:passportPath,
    source_sha256:record.source.sha256,recipe_sha256:manifest.source_sha256,
    dependency_digest:manifest.dependency_digest,bridge_sha256:manifest.dependencies[0].sha256,
    steps:expected.length,execution:before.candidate?'passport_stepwise':before.stepwise?.kind,
    ...(faceted&&{deferred_features:faceted.deferred_features}),status:'candidate'};
}

try{
  const [output,bridge,...passports]=process.argv.slice(2);
  if(!output||!bridge||!passports.length||
      ![output,bridge,...passports].every(file=>path.isAbsolute(file)))
    throw Error('Usage: prepare-example-passport-candidates.mjs <new output folder> <bridge DLL> <revision-N.json> [...] (absolute paths)');
  await mkdir(output);
  const routes=[];
  for(const passport of passports){
    const route=await prepare(passport,output,bridge);
    routes.push(route);
    console.log(JSON.stringify(route));
  }
  const report={status:'previewed',bridge_sha256:sha(await readFile(bridge)),routes};
  assert(routes.every(route=>route.bridge_sha256===report.bridge_sha256),'Bridge changed during preparation.');
  await writeFile(path.join(output,'preview-report.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'});
}catch(error){
  console.error(JSON.stringify({status:'failed',message:error.message}));
  process.exitCode=1;
}
