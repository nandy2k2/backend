const test = require('node:test'), assert = require('node:assert/strict');
const { design, matchExam } = require('../services/examFormDesign'), Form = require('../Models/conductexamformds');
const field = (label, extra) => ({ label, fieldtype: 'Text', ...extra }), form = (fields, extra) => ({ formname: 'Main', tabs: [{ title: 'Details', fields }], ...extra });
test('the exam and exam code are saved with a form', () => { const row = new Form({ exam: 'Nov exam', examcode: 'E1' }); assert.equal(row.exam, 'Nov exam'); assert.equal(row.examcode, 'E1'); });
test('forms are matched by exam and exam code inside the institution', () => {
  const q = matchExam({ colid: 7, academicyear: '2026-27', programcode: 'P', exam: 'Sem 1 (Reg)', examcode: 'E1' });
  assert.equal(q.colid, 7); assert.equal(q.examcode, 'E1'); assert.ok(q.exam.test('sem 1 (reg)')); assert.ok(!q.exam.test('Sem 1 (Reg) 2'));
});
test('keys are made from questions, stay unique across sections and never take a saved key', () => {
  const { value, errors } = design({ formname: 'A', tabs: [{ title: 'One', fields: [field('Remarks')] }, { title: 'Two', fields: [field('Remarks'), field('Old', { fieldname: 'remarks' })] }] });
  assert.deepEqual(errors, {}); assert.deepEqual(value.tabs.flatMap(t => t.fields.map(f => f.fieldname)), ['remarks_2', 'remarks_3', 'remarks']); assert.equal(value.tabs[1].fields[1].order, 2);
});
test('blank, repeated and unsafe entries are refused at their position', () => {
  const { errors } = design({ formname: '', tabs: [{ title: '', fields: [field('A'), field('a'), field(''), field('Pick', { fieldtype: 'Dropdown', options: ['x'] }), field('Bad', { fieldname: '$where' }), field('T', { fieldtype: 'Html' })] }], documents: [{ documenttype: 'Photo' }, { documenttype: 'photo' }] });
  for (const key of ['formname', 'tabs.0', 'tabs.0.fields.1', 'tabs.0.fields.2', 'tabs.0.fields.3', 'tabs.0.fields.4', 'tabs.0.fields.5', 'documents.1']) assert.ok(errors[key], key);
  assert.ok(design({ formname: 'E', tabs: [] }).errors.form); assert.deepEqual(design({ formname: 'E', status: 'Inactive', tabs: [] }).errors, {});
});
test('a submitted form keeps its fields, types and documents', () => {
  const existing = { tabs: [{ fields: [{ fieldname: 'a', label: 'A', fieldtype: 'Text' }] }], documents: [{ documenttype: 'Photo' }] };
  assert.match(design(form([field('B')]), { existing, used: true }).errors.form, /A, Photo/);
  assert.ok(design(form([field('A', { fieldname: 'a', fieldtype: 'Date' })], { documents: [{ documenttype: 'Photo' }] }), { existing, used: true }).errors['tabs.0.fields.0']);
  assert.deepEqual(design(form([field('New wording', { fieldname: 'a' }), field('Extra')], { documents: [{ documenttype: 'Photo' }] }), { existing, used: true }).errors, {});
  assert.deepEqual(design(form([field('B')]), { existing, used: false }).errors, {});
});
