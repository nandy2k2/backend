const test = require('node:test'), assert = require('node:assert/strict');
const setup = require('../services/crm2FormSetup');

test('fields are validated, named like Dynamic admission form and ordered for the applicant pages', () => {
  const out = setup.normaliseFields([
    { label: 'Full Name', type: 'text', isrequired: true, page: 'Personal', section: 'Basic' },
    { label: 'Category', type: 'dropdown', options: 'General, SC, ST, OBC, SC', page: 'Personal', section: 'Basic' },
    { label: 'Address', type: 'addresspanel', isrequired: true },
    { label: 'Old field', fieldname: 'old_field', type: 'text', isactive: 'No' }
  ]);
  assert.deepEqual(out.map(f => f.fieldname), ['full_name', 'category', 'address_panel', 'old_field']);
  assert.deepEqual(out.map(f => f.order), [10, 20, 30, 40]);
  assert.deepEqual(out[1].options, ['General', 'SC', 'ST', 'OBC']);
  assert.equal(out[0].isrequired, 'Yes'); assert.equal(out[2].isrequired, 'No'); // blocks are never "required" themselves
  assert.equal(out[2].page, 'Page 1'); assert.equal(out[2].section, 'Additional Details');
  assert.equal(out[3].isactive, 'No');
  assert.equal(setup.cleanName('Father_ Name!'), 'father_name_'); // same as the existing cleanFieldName
});

test('bad builder input is refused with a clear message', () => {
  assert.throws(() => setup.normaliseFields([{ label: '', type: 'text' }]), /enter a label/);
  assert.throws(() => setup.normaliseFields([{ label: 'A', type: 'colour' }]), /unknown type/);
  assert.throws(() => setup.normaliseFields([{ label: 'Pick', type: 'dropdown' }]), /at least one option/);
  assert.throws(() => setup.normaliseFields([{ label: 'Name' }, { label: 'name' }]), /unique/);
  assert.throws(() => setup.normaliseFields([{ label: 'A', type: 'addresspanel' }, { label: 'B', type: 'addresspanel', fieldname: 'addr2' }]), /only once/);
  assert.throws(() => setup.normaliseFields([{ label: 'A', isactive: 'No' }]), /active field/);
  assert.throws(() => setup.normaliseFields('x'), /at least one field/);
});

test('form cards count fields, pages, criteria lines and program assignments', () => {
  const { rows, summary } = setup.summarise(
    [{ _id: 1, formid: 'ug', title: 'UG form', isactive: 'Yes' }, { _id: 2, formid: 'pg', title: 'PG form', isactive: 'Yes' }, { _id: 3, formid: 'old', title: 'Old', isactive: 'No' }],
    [{ _id: 'ug', fields: 12, required: 5, pages: ['Page 1', 'Page 2'] }],
    [{ formid: 'ug', mandatorycriteria: 'Class 12 at least 50%\n\nMaths in Class 12', validationcriteria: 'Name matches ID' }],
    [{ formid: 'ug', academicyear: '2026-27', programcode: 'BBA' }, { formid: 'ug', academicyear: '2025-26', programcode: 'BBA' }, { formid: 'ug', academicyear: '2026-27', programcode: 'BCA' }]
  );
  const ug = rows.find(r => r.formid === 'ug');
  assert.deepEqual([ug.fields, ug.required, ug.pages, ug.mandatory, ug.additional, ug.programs, ug.assignments], [12, 5, 2, 2, 1, 2, 3]);
  assert.deepEqual(ug.years, ['2026-27', '2025-26']);
  assert.deepEqual(summary, { forms: 2, inactive: 1, fields: 12, withcriteria: 1, programs: 3, unassigned: 1 });
});

test('assignment plan creates only offered, new program-years and reports shared ones', () => {
  const programs = [{ year: '2026-27', programcode: 'BBA', program: 'BBA' }, { year: '2026-27', programcode: 'BCA', program: 'BCA' }, { year: '2025-26', programcode: 'BBA', program: 'BBA' }];
  const existing = [{ academicyear: '2026-27', programcode: 'BBA', formid: 'ug' }, { academicyear: '2026-27', programcode: 'BCA', formid: 'other', formtitle: 'Other form' }];
  const plan = setup.assignmentPlan(['2026-27', '2025-26'], ['BBA', 'BCA'], programs, existing, 'ug');
  assert.deepEqual(plan.create.map(c => `${c.academicyear}|${c.programcode}`), ['2026-27|BCA', '2025-26|BBA']);
  assert.deepEqual(plan.already, [{ academicyear: '2026-27', programcode: 'BBA' }]);
  assert.deepEqual(plan.notoffered, [{ academicyear: '2025-26', programcode: 'BCA' }]);
  assert.deepEqual(plan.shared, [{ academicyear: '2026-27', programcode: 'BCA', forms: ['Other form'] }]);
  assert.throws(() => setup.assignmentPlan([], ['BBA'], programs, [], 'ug'), /academic year/);
});

test('validation criteria are trimmed and length-limited', () => {
  assert.deepEqual(setup.normaliseCriteria({ mandatorycriteria: ' A \n', validationcriteria: '' }), { mandatorycriteria: 'A', validationcriteria: '' });
  assert.throws(() => setup.normaliseCriteria({ mandatorycriteria: 'x'.repeat(20001) }), /too long/);
});
