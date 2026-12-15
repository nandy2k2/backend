const test = require('node:test');
const assert = require('node:assert/strict');
const R = require('../services/enrollmentProfileRules');
const User = { schema: { paths: Object.fromEntries(['name', 'email', 'role', 'password', 'academicyear', 'semester', 'enrollmentprofilerevision'].map(field => [field, { instance: 'String' }])) } };
const owner = { _id: 'student', role: 'Student', academicyear: '2026-27', programcode: 'P1', name: 'Before' };
const catalog = R.fieldCatalog(User, [{ fieldname: 'hobby', label: 'Hobby', type: 'text' }, { fieldname: '__proto__' }, { fieldname: 'x.y' }]);
const fields = R.policies(catalog, catalog.map(f => ({ field: f.field, display: true, editable: true })));
const workflow = (kind, level, approverid, extra = {}) => ({ role: 'Student', kind, level, approverid, active: true, ...extra });
test('preferences cannot expose credentials or edit security and enrollment fields', () => {
  assert.equal(fields.find(f => f.field === 'password').display, false);
  assert.equal(fields.find(f => f.field === 'enrollmentprofilerevision').display, false);
  for (const name of ['role', 'email', 'academicyear', 'semester']) assert.equal(fields.find(f => f.field === name).editable, false);
  assert.equal(R.policies(catalog, [{ field: 'name', display: false, editable: true }]).find(f => f.field === 'name').editable, false);
  assert(!catalog.some(f => f.field === 'customFields.__proto__' || f.field === 'customFields.x.y'));
});
test('changes are narrow snapshots and include custom fields without overwriting their container', () => {
  const changes = R.changesFor({ ...owner, customFields: { hobby: 'Art', other: 'Unchanged' } }, { name: 'After', 'customFields.hobby': 'Music' }, fields);
  assert.deepEqual(changes.map(c => c.field), ['name', 'customFields.hobby']);
  assert.equal(changes[0].oldvalue, 'Before'); assert.equal(changes[1].oldvalue, 'Art');
  assert.throws(() => R.changesFor(owner, { email: 'another@example.com' }, fields), /cannot be edited/);
  assert.throws(() => R.changesFor(owner, { colid: 99 }, fields), /cannot be edited/);
  assert.deepEqual(R.changesFor(owner, { name: 'Before' }, fields), []);
});
test('typed fields reject invalid numbers, dates and enum options', () => {
  assert.throws(() => R.castValue({ type: 'number' }, 'no'), /Invalid number/);
  assert.throws(() => R.castValue({ type: 'date' }, '2026-02-30'), /Invalid date/);
  assert.throws(() => R.castValue({ type: 'select', options: ['Male'] }, 'Other'), /Select a valid/);
});
test('program-specific workflow overrides whole fallback workflow and freezes stages', () => {
  const t = R.selectWorkflow([workflow('Profile', 1, 'fallback'), workflow('Profile', 2, 'two', { programcode: 'P1' }), workflow('Profile', 1, 'one', { programcode: 'P1' })], owner, 'Profile');
  assert.deepEqual(t.levels.map(l => l.approverid), ['one', 'two']);
  assert.throws(() => R.selectWorkflow([], owner, 'Documents'), /configure/);
  assert.throws(() => R.selectWorkflow([workflow('Profile', 1, 'student')], owner, 'Profile'), /own profile/);
});
test('only current approver can decide; both tracks must finish before application', () => {
  let request = { status: 'Pending', ownerid: owner._id, tracks: [R.selectWorkflow([workflow('Profile', 1, 'one'), workflow('Profile', 2, 'two')], owner, 'Profile'), R.selectWorkflow([workflow('Documents', 1, 'docs')], owner, 'Documents')] };
  assert.throws(() => R.review(request, { _id: 'two' }, 'Profile', 'Approve'), /not assigned/);
  let result = R.review(request, { _id: 'one' }, 'Profile', 'Approve', 'Reviewed'); assert.equal(result.status, 'Pending');
  request = { ...request, ...result }; result = R.review(request, { _id: 'two' }, 'Profile', 'Approve'); assert.equal(result.status, 'Pending');
  request = { ...request, ...result }; result = R.review(request, { _id: 'docs' }, 'Documents', 'Approve'); assert.equal(result.status, 'Approved');
  assert.equal(request.status, 'Pending');
  assert.throws(() => R.review({ ...request, ...result }, { _id: 'docs' }, 'Documents', 'Approve'), /finalized/);
});
test('rejection requires reasons and terminates the entire request', () => {
  const request = { status: 'Pending', ownerid: owner._id, tracks: [R.selectWorkflow([workflow('Profile', 1, 'one')], owner, 'Profile')] };
  assert.throws(() => R.review(request, { _id: 'one' }, 'Profile', 'Reject', ''), /comments/);
  assert.equal(R.review(request, { _id: 'one' }, 'Profile', 'Reject', 'Incorrect').status, 'Rejected');
});
