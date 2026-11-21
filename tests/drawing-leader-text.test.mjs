import test from 'node:test';
import assert from 'node:assert/strict';
import {assessLeaderText} from '../mcp/drawing-leader-text.mjs';

test('user literal retains its source and is never treated as a model-updating value', () => {
  const source = {kind:'user_instruction', reference:'Задание 1', locator:'строка 3'};
  const result = assessLeaderText({text:'Контрольный контур', source, update_mode:'literal'});
  assert.deepEqual(result.source, source);
  assert.equal(result.source_eligible, true);
  assert.equal(result.automatic_update, 'no');
  assert.deepEqual(result.issues, []);
});

test('measurement and template are not sources of required leader text; binding claim is not proof', () => {
  for (const kind of ['model_measurement','template_auto']) {
    const result = assessLeaderText({text:'Сталь', source:{kind, reference:'GRB', locator:'поле'},
      update_mode:'model_parameter', model_binding_evidence:'требует проверки после изменения'});
    assert.equal(result.source_eligible, false);
    assert.equal(result.automatic_update, 'not_verified');
    assert.deepEqual(result.issues, ['missing_or_unapproved_text_source','automatic_update_not_verified']);
  }
  assert.throws(() => assessLeaderText({text:'', update_mode:'literal'}), /Supply leader text/);
});
