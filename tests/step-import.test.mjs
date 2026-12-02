import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {describeOperation,validateOperation} from '../mcp/catalog.mjs';

test('STEP import exposes the single-solid result and a source path',()=>{
  const id='import_step';
  assert.equal(describeOperation(id).result_kind,'solid');
  assert.deepEqual(validateOperation(id,{path:'C:/Models/stock.step'}),{path:'C:/Models/stock.step'});
  assert.throws(()=>validateOperation(id,{}));
  assert.throws(()=>validateOperation(id,{path:'C:/Models/stock.step',replace_existing:true}));
});

test('STEP fixture retains the digest used for native validation',async()=>{
  const proof=JSON.parse(await readFile(new URL('../docs/STEP-STOCK-EVIDENCE.json',import.meta.url)));
  const bytes=await readFile(new URL('../'+proof.fixture,import.meta.url));
  assert.equal(createHash('sha256').update(bytes).digest('hex'),proof.source_sha256);
});
