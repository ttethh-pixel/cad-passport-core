import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import {mkdtemp, mkdir, writeFile, rm} from 'node:fs/promises';
import {createDocsRootResolver} from '../mcp/docs-roots.mjs';
import {callDocsTool, configureDocsFromConnect} from '../mcp/tflex-docs.js';

const packageRoot = 'E:\\assistant';
const resolver = env => createDocsRootResolver({packageRoot, env, paths: path.win32});
test('no-CAD roots have no assumed installation; relative configuration uses package root', () => {
  assert.deepEqual(resolver({}).resolve().roots, [packageRoot]);
  const r = resolver({TFLEX_ROOT: '..\\CAD', TFLEX_API_ROOT: 'vendor-docs'}).resolve();
  assert.deepEqual(r.roots, ['E:\\CAD\\Program', 'E:\\CAD\\API', 'E:\\assistant\\vendor-docs', packageRoot]);
  assert.equal(r.discovery, 'not_connected');
});
test('configured executable supports either drive and both separator styles', () => {
  for (const drive of ['C', 'D']) {
    const r = resolver({TFLEX_EXE_PATH: `${drive}:/Program Files/T-FLEX CAD/Program/Tflex.exe`});
    assert.deepEqual(r.resolve().roots.slice(0, 2), [`${drive}:\\Program Files\\T-FLEX CAD\\Program`, `${drive}:\\Program Files\\T-FLEX CAD\\API`]);
  }
});
test('explicit docs roots and caller roots override installed discovery', () => {
  const r = resolver({TFLEX_DOCS_ROOTS: 'docs;D:\\reference', TFLEX_ROOT: 'C:\\CAD'});
  r.configureFromConnect({versions: {bridge_loaded_path: 'D:\\CAD\\Program\\Bridge.dll'}});
  assert.deepEqual(r.resolve().roots, ['E:\\assistant\\docs', 'D:\\reference']);
  assert.deepEqual(r.resolve(['custom']).roots, ['E:\\assistant\\custom']);
  assert.equal(r.resolve().provenance[0].source, 'TFLEX_DOCS_ROOTS');
});
test('next valid connect replaces learned drive and invalid metadata clears discovery without guessing', () => {
  const r = resolver({});
  for (const drive of ['C', 'D']) {
    r.configureFromConnect({versions: {bridge_loaded_path: `${drive}:\\CAD\\pRoGrAm\\Bridge.dll`}});
    assert.equal(r.resolve().roots[0], `${drive}:\\CAD\\pRoGrAm`);
    assert.equal(r.resolve().provenance[0].source, 'authenticated_connect');
  }
  for (const response of [null, {}, {versions: null}, {versions: []}, {versions: {bridge_loaded_path: 42}},
    {versions: {bridge_loaded_path: 'relative/Program/Bridge.dll'}},
    {versions: {bridge_loaded_path: 'D:\\custom\\Bridge.dll'}},
    {versions: {bridge_loaded_path: 'D:\\CAD\\Program\\bad\0.dll'}}]) {
    assert.doesNotThrow(() => r.configureFromConnect(response));
    assert.deepEqual(r.resolve().roots, [packageRoot]);
    assert.equal(r.resolve().discovery, 'bridge_program_unavailable');
  }
  assert.deepEqual(resolver({TFLEX_ROOT: 'C:relative', TFLEX_EXE_PATH: 12, TFLEX_DOCS_ROOTS: '\0'}).resolve().roots, [packageRoot]);
});
test('docs search finds real learned Program/API docs without establishing a CAD session', async t => {
  const folder = await mkdtemp(path.join(os.tmpdir(), 'tflex-docs-'));
  t.after(async () => {configureDocsFromConnect(null); await rm(folder, {recursive: true, force: true});});
  await mkdir(path.join(folder, 'Program'));
  await mkdir(path.join(folder, 'API'));
  await writeFile(path.join(folder, 'API', 'vendor.xml'), '<member name="T:DocsRootProbeUnique">search-marker</member>');
  // Isolate this test from machine-level explicit documentation configuration.
  const names = ['TFLEX_DOCS_ROOTS', 'TFLEX_ROOT', 'TFLEX_EXE_PATH', 'TFLEX_API_ROOT'];
  const saved = Object.fromEntries(names.map(name => [name, process.env[name]]));
  for (const name of names) delete process.env[name];
  t.after(() => {for (const name of names) {if (saved[name] === undefined) delete process.env[name]; else process.env[name] = saved[name];}});
  configureDocsFromConnect({versions: {bridge_loaded_path: path.join(folder, 'Program', 'Bridge.dll')}});
  const result = await callDocsTool('tflex_docs', {action: 'lookup', query: 'DocsRootProbeUnique'});
  assert.equal(result.count, 1);
  assert.equal(result.results[0].path, path.join(folder, 'API', 'vendor.xml'));
  assert.equal(result.documentation.discovery, 'bridge_program');
  assert.deepEqual((await callDocsTool('tflex_docs', {action: 'search', query: 'search-marker', roots: [path.join(folder, 'API')]})).roots, [path.join(folder, 'API')]);
});
