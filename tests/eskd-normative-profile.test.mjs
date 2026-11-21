import { test } from 'node:test';
import assert from 'node:assert/strict';
import { selectEskdProfile } from '../mcp/eskd-normative-profile.mjs';

const profile = (issueDate, extra = {}) => selectEskdProfile({ country: 'RU', issueDate, ...extra });
const rule = (p, topic) => p.rules.find(item => item.topic === topic);

test('Russian editions switch at introduction, not at publication', () => {
  for (const topic of ['formats', 'views_sections', 'dimensions', 'scales']) {
    assert.match(rule(profile('2027-09-30'), topic).designation, /-(68|2008|2011)$/);
    assert.match(rule(profile('2027-10-01'), topic).designation, /-2026$/);
    assert.equal(rule(profile('2027-10-01'), topic).earlyApplication, false);
  }
  assert.match(rule(profile('2026-11-19', { early2026: true }), 'formats').designation, /-2026$/);
  assert.equal(rule(profile('2026-11-19', { early2026: true }), 'formats').earlyApplication, true);
});

test('unverified country, historical gap and missing sources fail closed', () => {
  assert.ok(selectEskdProfile({ country: 'BY', issueDate: '2026-11-19' }).rules.every(r => r.applicability === 'unverified'));
  assert.equal(rule(profile('2024-02-29'), 'title_block').designation, 'ГОСТ 2.104-2006');
  assert.equal(rule(profile('2024-03-01'), 'title_block').designation, 'ГОСТ Р 2.104-2023');
  assert.equal(rule(profile('2000-01-01'), 'title_block').designation, null);
  assert.equal(rule(profile('1981-12-31'), 'fonts').source, null);
  assert.equal(rule(profile('1981-12-31'), 'fonts').applicability, 'unverified');
  assert.throws(() => profile('2026-02-29'), /real ISO date/);
});

test('graphics and thread editions switch on the verified transition date', () => {
  for (const [topic,oldEdition] of Object.entries({lines:'ГОСТ 2.303-68',fonts:'ГОСТ 2.304-81',hatching:'ГОСТ 2.306-68',roughness:'ГОСТ 2.309-73',threads:'ГОСТ 2.311-68'})) {
    const before=rule(profile('2027-09-30'),topic), after=rule(profile('2027-10-01'),topic);
    assert.equal(before.designation,oldEdition);
    assert.match(after.designation,/-2026$/);
    assert.ok(before.source && before.transitionSource && after.source && after.scopeNote);
    assert.equal(rule(profile('2026-11-19',{early2026:true}),topic).earlyApplication,true);
    assert.equal(after.earlyApplication,false);
    assert.equal(after.applicability,'preliminary');
  }
  assert.equal(rule(profile('2024-02-29'),'technical_requirements').designation,'ГОСТ 2.316-2008');
  assert.equal(rule(profile('2024-03-01'),'technical_requirements').designation,'ГОСТ Р 2.316-2023');
  assert.equal(rule(profile('2026-11-19',{early2026:true}),'technical_requirements').designation,'ГОСТ Р 2.316-2023');
  assert.equal(profile('2026-11-19').releaseReady,false);
});

test('template designation cannot prove conformity', () => {
  const mismatch = profile('2026-11-19', { template: { edition: 'ГОСТ 2.104-2006' } });
  assert.equal(mismatch.template.status, 'conflict');
  assert.equal(mismatch.releaseReady, false);
  const matching = profile('2026-11-19', { template: { edition: 'ГОСТ Р 2.104-2023', verified: true } });
  assert.equal(matching.template.status, 'unverified');
  assert.equal(matching.conformity, 'unverified');
});
