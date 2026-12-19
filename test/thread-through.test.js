import test from 'node:test';
import assert from 'node:assert/strict';
import {readTypedObservation,normalizeSourceObservation} from 'cad-passport-core';

test('common reader retains an explicit through-thread modifier without guessing the fit or pitch',()=>{
  assert.deepEqual(readTypedObservation('M6×1-6H THRU'),{kind:'thread',type:'metric',nominal_diameter_mm:6,pitch_mm:1,fit:'6H',through:true});
  assert.deepEqual(readTypedObservation('М8×1,25–6H СКВОЗНОЕ'),{kind:'thread',type:'metric',nominal_diameter_mm:8,pitch_mm:1.25,fit:'6H',through:true});
  assert.deepEqual(readTypedObservation('M8×1.25-6g ISO 261 THROUGH'),{kind:'thread',type:'metric',nominal_diameter_mm:8,pitch_mm:1.25,fit:'6g',standard:'ISO 261',through:true});
  assert.deepEqual(readTypedObservation('M6 THRU'),{kind:'thread',type:'metric',nominal_diameter_mm:6,through:true});
  assert.equal(readTypedObservation('M6×1-6H THRU?'),null);
  assert.equal(readTypedObservation('M6×1-6H THRU BLIND'),null);
  assert.equal(readTypedObservation('15 THRU'),null);
});

test('canonical reading preserves source, rejects a conflicting typed fit or through field',()=>{
  const source={id:'m',raw:'M6×1-6H THRU',role:'size',kind:'thread'};
  const result=normalizeSourceObservation(source);
  assert.equal(result.status,'read');
  assert.deepEqual(result.original,source);
  assert.deepEqual(result.fields,[{role:'nominal',value:6,unit:'mm'},{role:'pitch',value:1,unit:'mm'},{role:'fit',value:'6H',unit:'text'},{role:'through',value:true,unit:'boolean'}]);
  assert.equal(normalizeSourceObservation({...source,fields:[{role:'fit',value:'6g',unit:'text'}]}).status,'conflict');
  assert.equal(normalizeSourceObservation({...source,fields:[{role:'through',value:false,unit:'boolean'}]}).status,'conflict');
});
