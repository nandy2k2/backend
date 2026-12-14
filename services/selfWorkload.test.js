const test = require('node:test'), assert = require('node:assert/strict');
const logic = require('./selfWorkload');
test('optional workflow: no match means direct activation, disabled rules are ignored', () => {
  assert.equal(logic.chooseWorkflow([], { academicyear: '2026-27', programcode: 'BSC' }), null);
  assert.equal(logic.chooseWorkflow([{ active: 'No', name: 'Disabled' }], {}), null);
  assert.equal(logic.chooseWorkflow([{ active: 'Yes', academicyear: '2025-26' }], { academicyear: '2026-27' }), null);
});
test('server chooses the most specific workflow and rejects equally specific ambiguity', () => {
  const flows = [{ name: 'All', active: 'Yes' }, { name: 'Program', active: 'Yes', programcodes: ['BSC'] }, { name: 'Year', active: 'Yes', academicyear: '2026-27' }, { name: 'Both', active: 'Yes', academicyear: '2026-27', programcodes: ['BSC'] }];
  assert.equal(logic.chooseWorkflow(flows, { academicyear: '2026-27', programcode: 'BSC' }).name, 'Both');
  assert.throws(() => logic.chooseWorkflow([{ active: 'Yes' }, { active: 'Yes' }], {}), /equally specific/);
});
test('every prior approval must exist for this attempt before publication', () => {
  const row = { status: 'Approved', approvalmode: 'Workflow', attempt: 1, levels: [{ userid: 'a' }], history: [{ event: 'Reviewed', decision: 'Approved', actorid: 'a', level: 1, attempt: 1 }] };
  assert.equal(logic.ready(row), true); assert.equal(logic.ready({ ...row, status: 'Pending approval' }), false);
  assert.equal(logic.ready({ ...row, attempt: 2 }), false); assert.equal(logic.ready({ ...row, history: [] }), false);
  assert.equal(logic.ready({ status: 'Approved', approvalmode: 'Not required' }), true);
});
test('intermediate approval advances only, rejection and self-review cannot publish', () => {
  const row = { facultyid: 'f', status: 'Pending approval', step: 0, levels: [{ userid: 'a', email: 'a@test' }, { userid: 'b', email: 'b@test' }] };
  assert.equal(logic.approve(row, 'a', 'Approved').status, 'Pending approval');
  assert.equal(logic.approve(row, 'a', 'Rejected').status, 'Rejected');
  assert.throws(() => logic.approve(row, 'b', 'Approved'));
  assert.throws(() => logic.approve({ ...row, facultyid: 'a' }, 'a', 'Approved'));
});
test('workload payload uses the authenticated faculty, never requester fields', () => {
  const c = { academicyear: '2026-27', regulation: 'R1', program: 'BSc', programcode: 'BSC', semester: '1', type: 'Major', subject: 'Computer Science', course: 'Computing', coursecode: 'C1', coursetype: 'Theory', modules: ['Module 1'], hoursperweek: 4, facultyemail: 'forged@test' };
  const result = logic.payload({ colid: 30 }, c, { name: 'Faculty', email: 'real@test', department: 'Science' }, { email: 'approver@test' });
  assert.equal(result.facultyemail, 'real@test'); assert.equal(result.colid, 30); assert.equal(result.module, 'Module 1'); assert.equal(result.status, 'Active'); assert.equal(result.user, 'approver@test');
});
test('hours and modules are validated without coercing empty/boolean values', () => {
  assert.equal(logic.hours('4.5'), 4.5); assert.equal(logic.hours(0), 0);
  for (const v of ['', null, true, -1, 169, 'x']) assert.throws(() => logic.hours(v));
  assert.deepEqual(logic.modules(['M1', 'M1', ' M2 ']), ['M1', 'M2']); assert.throws(() => logic.modules([{}]));
});
test('dynamic filters cannot alter role, faculty identity or institution scope', () => {
  for (const field of ['colid', 'role', 'facultyid']) assert.throws(() => logic.filters([{ field, values: ['other'] }]));
  assert.throws(() => logic.filters([{ field: 'status', values: [{ $ne: '' }] }]));
});
