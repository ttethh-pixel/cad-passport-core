import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {operations, validateOperation} from '../mcp/catalog.mjs';

test('both committed operation manuals list every catalog ID once and in catalog order', async () => {
  const read = file => readFile(new URL('../docs/' + file, import.meta.url), 'utf8');
  const [overview, details] = await Promise.all([read('OPERATIONS-STATUS.md'), read('OPERATIONS.md')]);
  const expected = operations.map(operation => operation.id);
  const ids = (source, pattern) => [...source.matchAll(pattern)].map(match => match[1]);
  assert.deepEqual(ids(overview, /^\| ([a-z][a-z0-9_]*) \|/gm), expected);
  assert.deepEqual(ids(details, /^## ([a-z][a-z0-9_]*) —/gm), expected);
  assert.ok(overview.includes('**' + expected.length + ' операций**'));
  assert.ok(details.includes('| section_angular.second.end | boolean |'));
  assert.ok(details.includes('| end_radial.start_x_mm | number |'));
});

test('all named parameters, including nested support and array fields, have guidance', () => {
  function inspect(schema, path) {
    for (const [key, property] of Object.entries(schema.properties || {})) {
      const field = path + '.' + key;
      assert.ok(property.description?.trim(), field);
      inspect(property, field);
    }
    if (schema.items) inspect(schema.items, path + '[]');
  }
  for (const operation of operations) inspect(operation.inputSchema, operation.id);
});

test('catalog examples pass the operation validator and unavailable examples name the recorded failure', () => {
  const unavailable = [];
  for (const operation of operations) {
    if (!operation.examples.length) {
      assert.ok(operation.example_unavailable_reason, operation.id);
      unavailable.push(operation.example_unavailable_reason);
    }
    for (const example of operation.examples) {
      assert.deepEqual(validateOperation(operation.id, example.args), example.args, operation.id);
    }
  }
  assert.ok(unavailable.some(reason => reason.includes('TEST_FILLET_RESIZE_DISABLED')));
  assert.ok(unavailable.some(reason => reason.includes('verification_failed')));
});

test('new document and flange drawing retain their defaults and restrict opt-in prototype and top view', () => {
  assert.deepEqual(validateOperation('create_document', {}), {});
  assert.doesNotThrow(() => validateOperation('create_document', {prototype:'stock_3d_part'}));
  assert.throws(() => validateOperation('create_document', {prototype:'D:/Models/part.grb'}), /not allowed/);
  assert.deepEqual(validateOperation('create_flange_drawing', {}), {});
  assert.doesNotThrow(() => validateOperation('create_flange_drawing', {end_view:'bottom'}));
  assert.doesNotThrow(() => validateOperation('create_flange_drawing', {end_view:'top',section_kind:'simple'}));
  for (const section of [{}, {section_kind:'aligned'}]) {
    assert.throws(() => validateOperation('create_flange_drawing', {...section,end_view:'top'}), /TOP_END_VIEW_REQUIRES_SIMPLE_SECTION/);
  }
});
