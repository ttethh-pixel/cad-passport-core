import {mkdir, readdir, readFile, realpath, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {previewWorkflowCandidate, saveWorkflowCandidate} from '../mcp/workflows.mjs';

const project = fileURLToPath(new URL('../', import.meta.url));
const name = 'cube_blind_bore';
const title = 'Куб с центральным глухим отверстием';
const example = 'examples/cube-blind-bore.workflow.json';
const history = 'docs/RECIPE-WORKFLOW-CANDIDATE-EVIDENCE.json';
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

async function prepare(output, bridgePath) {
  const workflow = JSON.parse(await readFile(path.join(project, example), 'utf8'));
  const historicalBytes = await readFile(path.join(project, history));
  const historical = JSON.parse(historicalBytes).source_v2;
  const bridge = await realpath(bridgePath);
  const mcp = path.join(project, 'mcp');
  const modules = (await readdir(mcp, {withFileTypes:true}))
    .filter(entry => entry.isFile() && /\.(?:mjs|js)$/i.test(entry.name));
  const dependencies = [bridge, ...modules.map(entry => path.join(mcp, entry.name))].sort();

  await mkdir(output);
  try {
    const candidate = await saveWorkflowCandidate({name, title, ...workflow}, output, dependencies);
    const cases = [];
    const {size_mm, diameter_mm, depth_mm} = workflow.inputSchema.properties;
    for (const size of size_mm.enum) {
      for (const diameter of diameter_mm.enum) {
        for (const depth of depth_mm.enum) {
          const parameters = {size_mm: size, diameter_mm: diameter, depth_mm: depth};
          const preview = await previewWorkflowCandidate(name, parameters, output);
          if (preview.direct_run_allowed || preview.source_sha256 !== candidate.source_sha256)
            throw Error('Candidate changed during preflight');
          const radius = diameter / 2;
          cases.push({parameters, steps: preview.steps, expected: {
            body_count: 1, size_mm: [size, size, size], volume_mm3: size ** 3 - Math.PI * radius ** 2 * depth,
            bore_bounds: {min_mm: [-radius, -radius, size / 2 - depth], max_mm: [radius, radius, size / 2]},
          }});
        }
      }
    }
    const report = {
      status: 'schema_preflight_only', direct_run_allowed: false, candidate: name,
      source_sha256: candidate.source_sha256, dependency_digest: candidate.dependency_digest,
      dependencies: candidate.dependencies, bridge_sha256: candidate.dependencies.find(item => item.path === bridge).sha256,
      historical_reference: {file: history, file_sha256: digest(historicalBytes),
        source_sha256: historical.source_sha256, same_source: candidate.source_sha256 === historical.source_sha256},
      required_observations: ['native_before_save', 'native_after_reopen', 'unique_cylindrical_wall',
        'document_and_instance_lifetime', 'loaded_bridge_sha256', 'artifact_and_journal_sha256', 'named_review'],
      cases,
    };
    await writeFile(path.join(output, 'review-input.json'), JSON.stringify(report, null, 2), {flag:'wx'});
    return {status: report.status, candidate: name, source_sha256: candidate.source_sha256, cases: cases.length, output};
  } catch (error) {
    await writeFile(path.join(output, 'preparation-error.json'),
      JSON.stringify({status:'failed', message: error.message}, null, 2), {flag:'wx'});
    throw error;
  }
}

try {
  const [output, bridge, ...extra] = process.argv.slice(2);
  if (!output || !bridge || extra.length) throw Error('Usage: node scripts/prepare-cube-blind-bore.mjs <new-review-directory> <target-bridge.dll>');
  console.log(JSON.stringify(await prepare(path.resolve(output), bridge)));
} catch (error) {
  console.error(JSON.stringify({status:'failed', message:error.message}));
  process.exitCode = 1;
}
