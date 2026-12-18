const test = require('node:test');
const assert = require('node:assert/strict');
const { definitions, payloadFromFields, templateFor, viewRow } = require('./institutionCoordinatorSections');
for (const [key, def] of Object.entries(definitions)) test(`${key} bulk template matches importer and round-trips editable data`, () => {
  const template = templateFor(def, { lessons: [{ _id: '507f1f77bcf86cd799439011' }] });
  assert.deepEqual(Object.keys(template), ['id', ...def.fields.map(field => field.name)]);
  for (const field of def.fields.filter(field => field.required)) assert.ok(template[field.name], `${key}.${field.name} sample missing`);
  const { payload } = payloadFromFields(def, template);
  const row = viewRow(def, { _id: 'entry', ...payload });
  const again = payloadFromFields(def, row).payload;
  assert.deepEqual(again, payload);
  if (key === 'assessment') assert.equal(payload.weightage, .2);
});
test('validation rejects invalid marks, dates, JSON and links', () => {
  const sample = templateFor(definitions.assessment);
  assert.throws(() => payloadFromFields(definitions.assessment, { ...sample, passmarks: 60 }), /Pass marks/);
  assert.throws(() => payloadFromFields(definitions.assessment, { ...sample, weightagepercentage: 101 }), /Weightage/);
  assert.throws(() => payloadFromFields(definitions.assignments, { ...templateFor(definitions.assignments), duedate: '2026-02-30' }), /Due date/);
  assert.throws(() => payloadFromFields(definitions.material, { ...templateFor(definitions.material), url: 'javascript:alert(1)' }), /http/);
  assert.throws(() => payloadFromFields(definitions.sequence, { ...templateFor(definitions.sequence), flashcards: 'invalid' }), /JSON/);
});
