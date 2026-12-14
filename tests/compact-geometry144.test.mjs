import assert from 'node:assert/strict';
import test from 'node:test';
import {expandCompactGeometry144} from '../scripts/pilot-144/compact-geometry.mjs';

test('compact fallback preserves operations and questions and does not fill absent dimensions',()=>{
  const raw={d:'Круглый фланец',a:'Ось цилиндра Z',s:[80,80,10],
    o:[['cylinder',80,10],['hole',12,0,0]],q:['Подтвердить единицы']};
  assert.deepEqual(expandCompactGeometry144(raw),{description:raw.d,datum:raw.a,
    size_mm:raw.s,ops:raw.o,unresolved:raw.q});
  assert.equal(expandCompactGeometry144({...raw,s:[80,80,null]}),null);
  assert.equal(expandCompactGeometry144({...raw,o:[...raw.o,['unsupported',1]]}),null);
});
