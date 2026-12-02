import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { open, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { McpClient, payload } from '../tests/mcp-client.mjs';
import { validateOwnership } from './coverage-runner.mjs';
import { passportRecipes } from '../mcp/passport-recipe-definitions.mjs';
import { saveWorkflowCandidate, previewWorkflowCandidate } from '../mcp/workflows.mjs';
import { resolveWorkflowRefs } from '../mcp/workflow-refs.mjs';

const [registration, expectedSha, build] = process.argv.slice(2);
if (!path.isAbsolute(registration ?? '') || !/^[a-f0-9]{64}$/i.test(expectedSha ?? '') || !path.isAbsolute(build ?? '')) {
  throw Error('Usage: qualify-passport-recipe-candidates.mjs <absolute owned.json> <bridge SHA-256> <absolute stable bridge.dll>');
}

const owned = validateOwnership(JSON.parse(await readFile(registration, 'utf8')));
const directory = path.dirname(registration);
const journal = await open(path.join(directory, 'mcp.jsonl'), 'wx');
const client = new McpClient(path.resolve('mcp/engineer-server.mjs'), { env: { TFLEX_RESEARCH_MODE: '1' }, timeout: 30000 });
const report = { status: 'failed', instances: [], instance_id: owned.instance_id, cleanup: null };
let document, connected = false, pending = null;

const sha = async file => createHash('sha256').update(await readFile(file)).digest('hex');
const near = (actual, expected, tolerance = 0.01) =>
  Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance;
const equal = (actual, expected) => Array.isArray(actual) && actual.length === expected.length &&
  actual.every((value, index) => near(value, expected[index]));
const bounds = (entity, min, max) => equal(entity.min_mm, min) && equal(entity.max_mm, max);

async function log(data) {
  await journal.write(JSON.stringify({ time: new Date().toISOString(), ...data }) + '\n');
  await journal.sync();
}

async function invoke(name, args = {}) {
  const raw = await client.request('tools/call', { name, arguments: args });
  const data = payload(raw);
  await log({ name, args, data, error: raw.isError === true });
  return { data, error: raw.isError === true };
}

async function call(name, args) {
  const reply = await invoke(name, args);
  assert.equal(reply.error, false, JSON.stringify(reply.data).slice(0, 2000));
  assert.equal(reply.data.status, 'succeeded', name);
  return reply.data;
}

async function run(id, args = {}) {
  const request = { id, args, operation_id: randomUUID(),
    ...(document && { document_id: document.document_id, expected_revision: document.revision }) };
  await log({ intent: request });
  pending = request.operation_id;
  const reply = await invoke('tflex_run', request);
  if (!['running', 'outcome_unknown'].includes(reply.data.status)) pending = null;
  assert.equal(reply.error, false, JSON.stringify(reply.data).slice(0, 2500));
  assert.equal(reply.data.status, 'succeeded', id);
  document = reply.data.context?.document;
  return reply.data;
}

const plate = (l,w,t,a_x,a_y,a_d,b_x,b_y,b_d) => ({
  args:{l,w,t,stock_z:t/2,drill_h:t+2,a_x,a_y,a_d,b_x,b_y,b_d},
  min:[-l/2,-w/2,0], max:[l/2,w/2,t],
  volume:t*(l*w-Math.PI*(a_d**2+b_d**2)/4),
  holes:[[a_x,a_y,a_d,t],[b_x,b_y,b_d,t]],
});
const flange = (d,t,hd,h,bore,mount,radius) => ({
  args:{d,t,hd,hub_h:h+1,hub_z:t+(h-1)/2,stock_z:t/2,bore,mount,drill_h:t+2,radius,negative_radius:-radius},
  min:[-d/2,-d/2,0], max:[d/2,d/2,t+h],
  volume:Math.PI*((d**2-bore**2-4*mount**2)*t+(hd**2-bore**2)*h)/4,
  holes:[[0,0,bore,t+h],...[ [radius,0],[0,radius],[-radius,0],[0,-radius] ]
    .map(([x,y]) => [x,y,mount,t])],
});
const fixtures = {
  plate:[plate(40,30,10,-10,0,6,10,0,8),plate(72,48,16,-18,6,9,15,-9,12)],
  flange:[flange(80,8,40,12,20,6,30),flange(96,14,48,18,24,8,35)],
};

async function inspect(test) {
  const context = await call('tflex_get_context');
  assert.equal(context.document.document_id,document.document_id);
  assert.equal(context.document.revision,document.revision);
  const [top,...others] = context.operations.filter(op => op.top_level);
  assert(top && !others.length);
  const {measurement} = await call('tflex_measure',{target_ref:top.ref});
  assert.equal(measurement.valid,true);
  assert.equal(measurement.body_count,1);
  assert(bounds(measurement,test.min,test.max));
  assert(near(measurement.volume_mm3,test.volume,.02));
  const {faces} = await call('tflex_list_faces',{
    target_ref:top.ref,surface_type:'CylinderSurface',include_bore_evidence:true,
  });
  const holes = test.holes.map(([x,y,diameter,topZ]) => {
    const matches = faces.filter(face => near(face.cylinder_diameter_mm,diameter) &&
      equal(face.cylinder_axis_origin_mm?.slice(0,2),[x,y]) &&
      equal(face.bore_axial_span_mm,[0,topZ]) && face.bore_axis_void_above && face.bore_axis_void_below);
    assert.equal(matches.length,1,'unique through wall at '+[x,y,diameter,topZ]);
    return matches[0];
  });
  return {measurement,holes,operation_id:top.ref.id};
}

try {
  await client.initialize();
  const connection = await call('tflex_connect',{process_id:owned.process_id});
  assert.equal(connection.instance_id,owned.instance_id);
  assert.equal(connection.versions.bridge_sha256.toLowerCase(),expectedSha.toLowerCase());
  assert.equal(await sha(build),expectedSha.toLowerCase());
  connected = true;
  report.bridge = connection.versions;
  report.scope = 'Technical candidate evidence using native individual MCP operations. No approval changes.';
  const root = path.join(directory,'recipes');
  const dependencies = [build,...['catalog','engineer-server','workflows','workflow-refs',
    'passport-recipe-definitions','passport-recipe'].map(name=>path.resolve('mcp',name+'.mjs'))];
  for (const [family,tests] of Object.entries(fixtures)) {
    const definition = passportRecipes[family];
    const record = await saveWorkflowCandidate(definition,root,dependencies);
    assert.equal(record.source_sha256,definition.source_sha256);
    const checks = [];
    for (const [index,test] of tests.entries()) {
      const preview = await previewWorkflowCandidate(definition.name,test.args,root);
      assert.equal(preview.direct_run_allowed,false);
      assert.deepEqual((await call('tflex_list_documents')).documents,[]);
      await run('create_document',{prototype:'stock_3d_part'});
      const activated = await run('activate_test_document');
      const refs = {};
      let context = activated.context;
      for (const step of preview.steps) {
        const result = await run(step.id,resolveWorkflowRefs(step.args,context,refs,new Map()));
        context = result.context;
        refs[step.key] = result.created_ref;
      }
      const built = await inspect(test);
      const filename = path.join(directory,definition.name+'-'+index+'.grb');
      await run('save_document',{path:filename});
      const hash = await sha(filename);
      await run('close_test_document');
      await run('open_document',{path:filename});
      const reopened = await inspect(test);
      assert.equal(reopened.operation_id,built.operation_id);
      assert.equal(await sha(filename),hash);
      await run('close_test_document');
      const evidence = {name:'Native solid and hole exits were verified before save and after reopen',
        passed:true,fixture:index,grb_sha256:hash,built,reopened};
      checks.push(evidence);
      report.instances.push({recipe_id:definition.name,fixture:index,grb_sha256:hash,
        volume_mm3:reopened.measurement.volume_mm3,body_count:reopened.measurement.body_count});
    }
    const evidence = {status:'passed',tflex_version:connection.versions.tflex_version,
      scope:report.scope,run_id:path.basename(directory),source_sha256:record.source_sha256,
      dependency_digest:record.dependency_digest,checks};
    await writeFile(path.join(directory,definition.name+'-evidence.json'),JSON.stringify(evidence,null,2),{flag:'wx'});
  }
  assert.deepEqual((await call('tflex_list_documents')).documents,[]);
  report.cleanup = 'document_saved_closed';
  report.status = 'passed';
} catch (error) {
  report.error = String(error);
  process.exitCode = 1;
  if (connected && !pending) {
    try {
      const documents = (await call('tflex_list_documents')).documents;
      if (document && documents.length === 1 && documents[0].document_id === document.document_id) {
        document = (await call('tflex_get_context')).document;
        await run('save_document', { path: path.join(directory, 'diagnostic.grb') });
        await run('close_test_document');
      }
      if (!(await call('tflex_list_documents')).documents.length) report.cleanup = 'document_saved_closed';
    } catch (cleanup) {
      report.cleanup_error = String(cleanup);
    }
  }
} finally {
  report.pending_uuid = pending;
  client.close();
  await journal.close();
  await writeFile(path.join(directory, 'report.json'), JSON.stringify(report, null, 2), { flag: 'wx' });
  console.log(JSON.stringify({ status: report.status, cleanup: report.cleanup,
    error: report.error, cleanup_error: report.cleanup_error, pending_uuid: pending }));
}
