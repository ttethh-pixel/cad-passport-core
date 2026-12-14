import {createHash, randomUUID} from 'node:crypto';
import {readFile, writeFile} from 'node:fs/promises';
import {dirname, resolve} from 'node:path';
import {performance} from 'node:perf_hooks';
import {verifyChainCad141} from '../../mcp/vision/chain-cad-verify141.mjs';

const [registryPath, planPath, outputDirectory, ownershipPath] = process.argv.slice(2);
if (!registryPath || !planPath || !outputDirectory || !ownershipPath) {
  throw Error('node native/chain141/run.mjs registry.json plan.json existing-lab-directory owned-cad.json');
}
const parse = async path => JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''));
const [instance, plan, ownership] = await Promise.all([parse(registryPath), parse(planPath), parse(ownershipPath)]);
if (ownership.owned !== true || ownership.registered_by !== 'coverage-runner' ||
    ownership.process_id !== instance.pid || ownership.instance_id !== instance.instance_id) {
  throw Error('Expected registration for the owned CAD process');
}
const bridgePath = resolve(dirname(ownership.executable_path), 'TflexAssistantBridge.dll');
const fileHash = async path => createHash('sha256').update(await readFile(path)).digest('hex');
const bridgeHash = await fileHash(bridgePath);
if (plan.direction !== 'horizontal') throw Error('The isolated bridge supports horizontal chains');
const url = new URL(instance.url);
if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || url.pathname !== '/command' ||
    url.username || url.password || url.search || url.hash) {
  throw Error('CAD registry must point to the local bridge');
}
const session = randomUUID();
const recordPath = name => resolve(outputDirectory, name);
const write = (name, data) => writeFile(recordPath(name), JSON.stringify(data, null, 2) + '\n', {flag:'wx'});
const durationSeconds = start => Number(((performance.now() - start) / 1000).toFixed(3));
const seconds = {};
async function request(action, args = {}) {
  const response = await fetch(url, {
    method: 'POST',
    headers: {'Content-Type':'application/json'},
    body: JSON.stringify({command:'engineering',args:{...args,action,instance_id:instance.instance_id,secret:instance.secret,session_id:session}}),
    signal: AbortSignal.timeout(90000)
  });
  const result = await response.json();
  if (!response.ok || result.status === 'failed' || result.error) {
    throw Error(result.error || ('HTTP ' + response.status));
  }
  return result;
}

async function stage(name, action, args) {
  const start = performance.now();
  try {
    const result = await request(action, args);
    await write(name + '.json', result);
    return result;
  } catch (error) {
    await write(name + '-error.json', {error:error.message});
    throw error;
  } finally {
    seconds[name] = durationSeconds(start);
  }
}

function verification(expected, reopened, name) {
  const start = performance.now();
  const result = verifyChainCad141(expected, reopened);
  seconds[name] = durationSeconds(start);
  return result;
}

const result = {plan_sha256:createHash('sha256').update(await readFile(planPath)).digest('hex'),seconds,controls:{}};
let connected = false;
try {
  const response = await request('connect', {instance_id:instance.instance_id});
  connected = true;
  if (response.status !== 'succeeded' || response.pid !== instance.pid || response.instance_id !== instance.instance_id ||
      !Array.isArray(response.documents) || response.documents.length !== 0 ||
      resolve(response.versions?.bridge_loaded_path || '.').toLowerCase() !== bridgePath.toLowerCase() ||
      response.versions.bridge_sha256.toLowerCase() !== bridgeHash) {
    throw Error('Expected an empty owned CAD process with the isolated bridge loaded');
  }
  result.cad = {version:response.versions.tflex_version,exe_sha256:ownership.executable_sha256,bridge_sha256:bridgeHash,initial_documents:0};
  const path = recordPath('chain141.grb');
  const build = await stage('build', 'chain141_build', {plan,path});
  result.original_sha256 = await fileHash(path);
  if (build.closed !== true || build.sha256 !== result.original_sha256) throw Error('Original GRB was not saved and closed');
  const expected = {
    document_id:build.document_id,
    stations:plan.stations.map(row => ({id:row.id,ref:build.stations.find(ref => ref.id === row.id)?.ref})),
    dimensions:plan.dimensions.map(row => ({...row,ref:build.dimensions.find(ref => ref.label_id === row.label_id)?.ref}))
  };
  await write('expected.json', expected);
  const reopened = await stage('reopened', 'chain141_read', {path,build});
  if (reopened.sha256 !== result.original_sha256) throw Error('Opened CAD file hash changed');
  result.original = verification(expected, reopened, 'verification');
  for (const variant of ['missing','foreign','shift']) {
    const output = recordPath('chain141-' + variant + '.grb');
    try {
      const mutation = await stage(variant + '-mutation','chain141_mutate',{path,output,build,variant});
      const changed = await stage(variant + '-reopened','chain141_read',{path:output,build});
      if (mutation.closed !== true || mutation.sha256 !== changed.sha256 || changed.sha256 !== await fileHash(output)) {
        throw Error('Mutation was not saved, closed and opened from its own GRB');
      }
      result.controls[variant] = verification(expected, changed, variant + '-verification');
    } catch (error) {
      result.controls[variant] = {error:error.message};
    }
  }
  if (result.original_sha256 !== await fileHash(path)) throw Error('Original GRB changed during negative controls');
  const after = await request('documents');
  if (after.documents?.length !== 0) throw Error('Laboratory CAD documents remained open');
} catch (error) {
  result.error = error.message;
} finally {
  if (connected) {
    try {
      await request('disconnect');
    } catch (error) {
      result.disconnect_error = error.message;
    }
  }
  await write('summary.json',result);
}
console.log(JSON.stringify(result,null,2));
const issueCodes = variant => result.controls[variant]?.issues?.map(issue => issue.code) ?? [];
const shift = result.controls.shift?.measurements ?? [];
const totals = shift.filter(row => plan.dimensions.some(dimension => dimension.label_id === row.label_id && dimension.kind === 'total'));
if (result.error || result.disconnect_error || result.original?.status !== 'CAD_CHAIN_FOR_REVIEW' ||
    result.original.measurements.length !== plan.dimensions.length ||
    Object.values(result.controls).some(control => control.status !== 'CHECK_CAD_CHAIN') ||
    !issueCodes('missing').includes('MISSING_STATION') ||
    !issueCodes('foreign').includes('WRONG_CAD_DIMENSION_BASIS') ||
    shift.filter(row => Math.abs(Math.abs(row.error_mm)-5) <= 0.001).length !== 2 ||
    totals.length !== 1 || !totals[0].matches) {
  process.exitCode = 1;
}
