// Registry metadata snapshot, not a substitute for release-time standards review.
const checkedOn = '2026-11-19';
const official = id => `https://protect.gost.ru/gost/details/${id}`;
const rows = [
  ['title_block', 'ГОСТ 2.104-2006', '2006-09-01', '2024-03-01', '53cdd9bb-5de1-4f45-a6e9-17cd681e4abd'],
  ['title_block', 'ГОСТ Р 2.104-2023', '2024-03-01', null, '69d422a2-3c0e-4561-a521-0c99f9cf4417'],
  ['formats', 'ГОСТ 2.301-68', '1971-01-01', '2027-10-01', 'aa681f87-ff49-4115-ad25-169e15d2af06'],
  ['formats', 'ГОСТ Р 2.301-2026', '2027-10-01', null, 'ca4c6e2d-fcde-4d46-b851-b0cbd10a7e53', true],
  ['views_sections', 'ГОСТ 2.305-2008', '2009-07-01', '2027-10-01', 'cbeccb9a-67df-45fa-9c67-c391a43bbbc9'],
  ['views_sections', 'ГОСТ Р 2.305-2026', '2027-10-01', null, '1922e193-7fd8-4e15-8e2b-93912a456452', true],
  ['dimensions', 'ГОСТ 2.307-2011', '2012-01-01', '2027-10-01', '62de9da6-e1a7-4023-955e-7dd9777eaab6'],
  ['dimensions', 'ГОСТ Р 2.307-2026', '2027-10-01', null, 'eddb3107-58be-4811-b237-5ab1d0d4c4d5', true],
  ['geometric_tolerances', 'ГОСТ 2.308-2011', '2012-01-01', '2024-03-01', '74a9a2cc-1ea0-4750-8acc-5f860dd72347'],
  ['geometric_tolerances', 'ГОСТ Р 2.308-2023', '2024-03-01', null, '41ac4e79-c383-42de-bae3-88f76054b981'],
  ['scales', 'ГОСТ 2.302-68', '1971-01-01', '2027-10-01', 'b8e1f82a-8ad2-4133-8c49-2570711b7e22'],
  ['scales', 'ГОСТ Р 2.302-2026', '2027-10-01', null, 'c8a1ab70-2670-4e27-b74e-59b7c3f7e060', true],
  ['lines', 'ГОСТ 2.303-68', '1971-01-01', '2027-10-01', '09645eb7-ee23-467a-a319-25b3112a7227'],
  ['lines', 'ГОСТ Р 2.303-2026', '2027-10-01', null, '74a6410b-9422-4c9c-b9ee-2798a92f2d6a', true],
  ['fonts', 'ГОСТ 2.304-81', '1982-01-01', '2027-10-01', '2acb3258-c28c-4e4a-b7ac-208043f2d95e'],
  ['fonts', 'ГОСТ Р 2.304-2026', '2027-10-01', null, 'f744cc7d-56c7-4930-98c0-afeedd135827', true],
  ['hatching', 'ГОСТ 2.306-68', '1971-01-01', '2027-10-01', '150d6790-3ea9-4022-b6bc-3282b62f230d'],
  ['hatching', 'ГОСТ Р 2.306-2026', '2027-10-01', null, '298e1ad4-7fd2-4399-a2db-790bd52dd2eb', true],
  ['roughness', 'ГОСТ 2.309-73', '1975-01-01', '2027-10-01', '757ee9f1-6974-4c87-b285-45b3719ca5e7'],
  ['roughness', 'ГОСТ Р 2.309-2026', '2027-10-01', null, '3f5698ca-65e9-410f-ab4c-db649ac28f0f', true],
  ['threads', 'ГОСТ 2.311-68', '1971-01-01', '2027-10-01', '75b396ab-4b3e-4305-a871-9809188c6bc4'],
  ['threads', 'ГОСТ Р 2.311-2026', '2027-10-01', null, 'b7c30962-8dcd-46b3-a5a5-b947d0f7f8bc', true],
  ['technical_requirements', 'ГОСТ 2.316-2008', '2009-07-01', '2024-03-01', '9e24515e-8f42-477b-b538-262eb1ae4d44'],
  ['technical_requirements', 'ГОСТ Р 2.316-2023', '2024-03-01', null, '25054f20-f35a-45ff-8d1f-1c198c35ea06'],
];
const unresolved = [];
const scopeNotes = {
  lines: 'Основные виды и назначения линий; специальные изображения, включая резьбу, регулируются отдельно.',
  fonts: 'Шрифты и надписи в конструкторской документации; применимость к конкретному документу требует проверки.',
  hatching: 'Графические обозначения материалов; фактическая штриховка и материал детали не подтверждаются метаданными.',
  roughness: 'Обозначение шероховатости; значение шероховатости требует утверждённого источника.',
  threads: 'Изображение и обозначение резьбы; параметры и допуски конкретной резьбы требуют отдельных стандартов и источников.',
  technical_requirements: 'Правила выполнения надписей, технических требований и таблиц; содержание требований и специальные стандарты требуют отдельной проверки.',
};
const transitionSources = {
  title_block: 'https://protect.gost.ru/gost/changesdetails/07946e61-3e9e-416f-b9a1-d64b31280b8b',
  geometric_tolerances: 'https://protect.gost.ru/gost/changesdetails/f7ca7dba-63a0-4c21-a2b9-3a2106cec487',
  formats: 'https://protect.gost.ru/gost/changesdetails/9f519c44-ce69-42bb-bd57-6054be2b3df6',
  scales: 'https://protect.gost.ru/gost/changesdetails/ac9dbda9-eb66-4e1f-873d-08d263c13af6',
  views_sections: 'https://protect.gost.ru/gost/changesdetails/bdf6e504-1c83-4cd8-9768-63d6397766d7',
  dimensions: 'https://protect.gost.ru/gost/changesdetails/248bd8ed-e9d8-49ba-a269-06eddedeaf54',
  lines: 'https://protect.gost.ru/gost/changesdetails/74a62324-c0f8-421d-a49a-7136257f9f0e',
  fonts: 'https://protect.gost.ru/gost/changesdetails/129283d4-ae9b-4e2e-abd0-af1627846674',
  hatching: 'https://protect.gost.ru/gost/changesdetails/35d164b0-48d0-4b6f-8c3b-c1c200be976b',
  roughness: 'https://protect.gost.ru/gost/changesdetails/4713d771-a547-4e98-895f-8df985d59974',
  threads: 'https://protect.gost.ru/gost/changesdetails/8c17658a-0be5-405e-85bb-f054e3c5cc17',
  technical_requirements: 'https://protect.gost.ru/gost/changesdetails/2e54a2f2-e2f1-4243-9aca-c2a925b993e5',
};

function date(value, field) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value) throw new TypeError(`${field}: expected a real ISO date`);
  return value;
}

/** Pure offline selection. Never certifies a drawing or a template. */
export function selectEskdProfile({ country, issueDate, early2026 = false, template = null } = {}) {
  if (typeof country !== 'string' || !country.trim()) throw new TypeError('country is required');
  date(issueDate, 'issueDate');
  if (typeof early2026 !== 'boolean') throw new TypeError('early2026 must be boolean');
  if (template !== null && (typeof template !== 'object' || Array.isArray(template))) throw new TypeError('template must be an object');
  const isRussia = country.trim().toUpperCase() === 'RU';
  const topics = [...new Set(rows.map(row => row[0])), ...unresolved];
  const rules = topics.map(topic => {
    const candidates = rows.filter(row => row[0] === topic);
    const current = isRussia && candidates.find(row => row[2] <= issueDate && (!row[3] || issueDate < row[3]));
    // Early application is explicitly configured and cannot precede this verified registry snapshot.
    const early = isRussia && early2026 && issueDate >= checkedOn && candidates.find(row => row[5] && issueDate < row[2]);
    const chosen = early || current;
    if (!chosen) return { topic, designation: null, edition: null, effectiveFrom: null, effectiveUntilExclusive: null, clause: null, source: null, applicability: 'unverified', reason: isRussia ? 'No verified applicable entry for this date or topic.' : 'Country profile is not verified.' };
    return { topic, designation: chosen[1], edition: chosen[1].match(/-(\d{2,4})$/)?.[1] ?? null, effectiveFrom: chosen[2], effectiveUntilExclusive: chosen[3], clause: null, source: official(chosen[4]), transitionSource: chosen[3] ? transitionSources[topic] : null, sourceCheckedOn: checkedOn, applicability: 'preliminary', earlyApplication: Boolean(early), ...(scopeNotes[topic] ? {scopeNote: scopeNotes[topic]} : {}), reason: 'Registry snapshot only; recheck applicability, amendments and scope at release.' };
  });
  const title = rules.find(rule => rule.topic === 'title_block');
  let templateAssessment = { status: 'unverified', reason: 'No independently reviewed template evidence.' };
  if (template) {
    const claimed = typeof template.edition === 'string' ? template.edition.trim() : '';
    if (claimed && title.designation && claimed !== title.designation) templateAssessment = { status: 'conflict', reason: 'Template designation differs from the selected title-block standard; adaptation requires independent review.' };
    else templateAssessment = { status: 'unverified', reason: 'A matching designation or filename does not establish conformity; reviewed template or adaptation required.' };
  }
  return { country: country.trim().toUpperCase(), issueDate, early2026, registrySnapshotDate: checkedOn, rules, template: templateAssessment, conformity: 'unverified', releaseReady: false, limitations: ['Offline metadata does not verify current legal status, all amendments, detailed rules or drawing compliance.', 'A verified ГОСТ Р 2.104-2023 template and its geometry are not supplied.'] };
}
