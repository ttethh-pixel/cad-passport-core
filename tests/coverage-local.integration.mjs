/** Local source audit: requires the generated vendor index, intentionally absent from GitHub. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {isEngineeringCapability} from '../mcp/coverage.mjs';

test('local engineering queue exactly covers eligible installed API groups and references real source symbols',async()=>{
 const registry=JSON.parse(await readFile(new URL('../mcp/coverage-registry.json',import.meta.url),'utf8'));
 const queue=JSON.parse(await readFile(new URL('../docs/engineering-queue.json',import.meta.url),'utf8'));
 const eligible=registry.capability_groups.filter(isEngineeringCapability);
 assert.equal(queue.group_count,eligible.length);
 assert.deepEqual(queue.entries.map(e=>e.key).sort(),eligible.map(g=>g.key).sort());
 const symbolKeys=new Set(registry.symbols.map(s=>s.key));
 for(const entry of queue.entries)for(const key of entry.api_source_keys)assert.ok(symbolKeys.has(key),'Source symbol must exist: '+key);
 assert.equal(registry.summary.classification_completeness.classified,registry.symbols.length);
 assert.equal(new Set(registry.symbols.map(s=>s.key)).size,registry.symbols.length);
});
