import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, writeFile, rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {requireStockFrame, resolveStockFrame, inspectInstalledFrame, stockFirstSheetName, stockSubsequentSheetName} from '../mcp/drawing-frame-template.mjs';

async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'tflex-frame-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  const frames = path.join(root, 'Библиотеки', 'Служебные', 'Форматки');
  await mkdir(frames, {recursive: true});
  const file = path.join(frames, stockFirstSheetName);
  const bridge = (...directory) => path.join(root, ...directory, 'TflexAssistantBridge.dll');
  return {frames, file, bridge};
}

test('resolves the supported first sheet from either installation layout without claiming conformity', async t => {
  const {file, bridge} = await fixture(t); await writeFile(file, 'fixture');
  for (const dll of [bridge('Program'), bridge('API', 'TflexAssistantBridge')]) {
    assert.equal(await requireStockFrame(dll), file);
    const result = await resolveStockFrame(dll, {sheet_role: 'first', required_standard: 'ГОСТ 2.104-2006'});
    assert.equal(result.path, file); assert.equal(result.name, stockFirstSheetName);
    assert.equal(result.stated_standard, 'ГОСТ 2.104-2006');
    assert.equal(result.standard_source, 'filename_only');
    assert.equal(result.template_content_verified, false);
    assert.equal(result.standard_conformity, 'unverified'); assert.equal(result.status, 'draft');
  }
});

test('absent, empty and unknown-installation templates fail closed', async t => {
  const {file, bridge} = await fixture(t);
  await assert.rejects(requireStockFrame(bridge('Program')), /DRAWING_FRAME_TEMPLATE_UNAVAILABLE/);
  await writeFile(file, '');
  await assert.rejects(requireStockFrame(bridge('Program')), /DRAWING_FRAME_TEMPLATE_UNAVAILABLE/);
  await assert.rejects(requireStockFrame(bridge('Other')), /DRAWING_FRAME_TEMPLATE_UNAVAILABLE/);
});

test('later sheets and different required editions never silently fall back to the first sheet', async t => {
  const {frames, file, bridge} = await fixture(t);
  await writeFile(file, 'fixture');
  const subsequent=path.join(frames,stockSubsequentSheetName);
  await writeFile(subsequent,'fixture');
  const installed=await inspectInstalledFrame(bridge('Program'),'subsequent');
  assert.equal(installed.path,subsequent);
  assert.equal(installed.standard_conformity,'unverified');
  await assert.rejects(resolveStockFrame(bridge('Program'), {sheet_role:'subsequent'}), /последующий лист/);
  await assert.rejects(resolveStockFrame(bridge('Program'), {sheet_role: 'later'}), /последующий лист/);
  await assert.rejects(resolveStockFrame(bridge('Program'), {required_standard: 'ГОСТ Р 2.104-2023'}), /редакция не подтверждена/);
});
