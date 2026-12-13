// node tools/check_plans.mjs <path-to-harness/mcp>
import {readFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import {resolve} from 'node:path'
import assert from 'node:assert/strict'

if (!process.argv[2]) throw Error('Specify the MCP directory')
const moduleAt = file => import(pathToFileURL(resolve(process.argv[2], file)))
const {validatePackageSteps} = await moduleAt('cad-packages.mjs')
const {selectorRef} = await moduleAt('build-plan.mjs')
const {compileBuildPlan} = await moduleAt('workflows.mjs')
const read = path => JSON.parse(readFileSync(new URL('../passports/'+path, import.meta.url),'utf8').replace(/^\uFEFF/,''))

for (const name of ['axis','body','die','handle','punch','rod']) {
  const {recipe} = read(name+'/passport.json')
  const steps = validatePackageSteps(read(name+'/'+recipe.file))
  assert.equal(steps.length,recipe.step_count)
  let done = 0
  const batches = recipe.batches ?? [{first:1,last:steps.length}]
  for (const {first,last,incoming_step,result_step} of batches) {
    assert.equal(first,done+1)
    if (incoming_step) assert.equal(incoming_step,steps[first-2].key)
    if (result_step) assert.equal(result_step,steps[last-1].key)
    // Stand-in is confined to offline validation. Never execute this reference in CAD.
    const batch = JSON.parse(JSON.stringify(steps.slice(first-1,last)), (_,v) =>
      incoming_step && v?.$step===incoming_step ? {kind:'operation',id:1,document_id:'offline',revision:0} : v)
    compileBuildPlan({steps:batch},{resolveSelector:selectorRef})
    done = last
  }
  assert.equal(done,steps.length)
  console.log(name,done,batches.length)
}
