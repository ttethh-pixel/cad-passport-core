import test from 'node:test';
import assert from 'node:assert/strict';
import {retention} from '../mcp/vision/retain195.mjs';
const stock=['block',50,50,10],hole=['hole',3,0,0],boss=['boss',2,[[0,0],[1,0],[1,1]],'max'];
test('ring implicit hole and cylinder with central through hole agree, without mutating commands',()=>{
 const ring=[['ring',50,3,10]],explicit=[['cylinder',50,10],[...hole,'Z']];
 const copy=structuredClone(explicit);
 assert.equal(retention(ring,explicit).risk,false);
 assert.equal(retention(explicit,ring).risk,false);
 assert.deepEqual(explicit,copy);
 assert.equal(retention(ring,[stock]).missing[0].op,1);
});
test('group, phase, multiplicity and count remain visible when the group is expanded',()=>{
 const circle=n=>[stock,['pattern',3,0,0,n,20]];
 const expanded=[stock,...[[10,0],[0,10],[-10,0],[0,-10]].map(p=>['hole',3,...p])];
 assert.equal(retention(circle(4),expanded).risk,false);
 assert.equal(retention(expanded,circle(4)).risk,false);
 assert.ok(retention(circle(4),circle(8)).codes.includes('PATTERN_CHANGED'));
 assert.ok(retention(circle(4),expanded.slice(0,-1)).codes.includes('PATTERN_CHANGED'));
 assert.equal(retention([stock,hole,hole],[stock,hole]).missing.length,1);
 assert.equal(retention([stock,hole,['hole',3,.03,0]],[stock,['hole',3,.015,0],hole]).risk,false);
});
test('check entry, axis, blind depth and lost bosses',()=>{
 const a=[stock,['blind',3,0,0,2,'max'],boss];
 const r=retention(a,[stock,['blind',3.8,0,1,4,'min','X']]);
 assert.deepEqual(r.changed[0].fields,['axis','diameter','center','depth','entry']);
 assert.equal(r.missing[0].kind,'boss');
 assert.ok(retention(a,[stock,hole,boss]).risk);
 assert.ok(retention([stock,hole,boss],[stock,boss,hole]).codes.includes('MATERIAL_ORDER_CHANGED'));
});
test('shifted or reversed vertex order keeps a pocket, different geometry does not',()=>{
 const pocket=p=>[stock,['pocket',2,p,'max']];
 const a=pocket(boss[2]);
 assert.equal(retention(a,pocket([[1,0],[0,0],[1,1]])).risk,false);
 assert.equal(retention(a,pocket([[1,0],[0,0],[1,2]])).risk,true);
 assert.equal(retention(a,[stock,boss]).missing[0].kind,'pocket');
 assert.equal(retention([stock],[stock,hole]).added.length,1);
 assert.equal(retention([stock],[stock,hole]).risk,false);
});
test('invalid references, unsupported commands and lost inner profiles fail closed',()=>{
 for(const x of [null,[],[stock,['hole','d',0,0]],[stock,['unknown']]])assert.ok(retention(x,[stock]).risk);
 assert.ok(retention([['turn',[[0,8,4],[8,8,4]]]],[stock]).risk);
});
