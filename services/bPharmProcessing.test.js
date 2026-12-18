const test = require('node:test');
const assert = require('node:assert/strict');
const { calculate, flatten } = require('./bPharmProcessing');
const { report, validateScope, matches } = require('./bPharmProcessingReport');
const context = { colid: 30, coursemapid: 'C', academicyear: '2026', regulation: 'R', programcode: 'P', program: 'B Pharm', semester: '1', coursecode: 'BP1', course: 'Course', coursetype: 'Theory' };
const setups = [
  { ...context, _id: 'A', component: 'Internal', subcomponent: 'Mid', noofquestions: 2, subcomponenttotal: 20, weightage: 40, componenttotal: 100, componentweightage: 30 },
  { ...context, _id: 'B', component: 'Internal', subcomponent: 'Quiz', noofquestions: 2, subcomponenttotal: 50, weightage: 60, componenttotal: 100, componentweightage: 30 },
  { ...context, _id: 'D', component: 'External', subcomponent: 'Final', noofquestions: 2, subcomponenttotal: 100, weightage: 100, componenttotal: 100, componentweightage: 70 }
];
const student = { _id: 'U', name: 'Alice', regno: 'SAME', ...context };
const marks = setups.map((setup, index) => ({ ...setup, _id: `M${index}`, setupid: setup._id, studentid: 'U', student: 'Alice', revision: 1, total: 999, marks: [[10, 5], [10, 20], [40, 40]][index] }));
test('normalizes subcomponent scores, aggregates components and applies course weightages', () => {
  const result = calculate(setups, marks, [student])[0];
  assert.equal(result.status, 'Complete'); assert.equal(result.weightedtotal, 75.8);
  assert.equal(result.subcomponents[0].rawtotal, 15); assert.equal(result.subcomponents[0].weightedmarks, 30);
  assert.equal(result.components.find(row => row.component === 'Internal').weightedmarks, 66);
  assert.equal(result.components.find(row => row.component === 'Internal').contribution, 19.8);
});
test('same course code on different mapped courses stays separate and date filters use Indian calendar days', () => {
  const copies = setups.map(row => ({ ...row, _id: `${row._id}2`, coursemapid: 'C2', coursetype: 'Practical' }));
  const copiedMarks = marks.map(row => ({ ...row, _id: `${row._id}2`, setupid: `${row.setupid}2`, coursemapid: 'C2' }));
  const groups = calculate([...setups, ...copies], [...marks, ...copiedMarks], [student]);
  assert.equal(groups.length, 2); assert.ok(groups.every(row => row.weightedtotal === 75.8));
  const scope = validateScope({ academicyear: '2026', view: 'courses', filters: [{ field: 'processedat', operator: 'eq', value: '2026-12-18' }] });
  assert.equal(matches({ processedat: '2026-12-17T19:00:00Z' }, scope.filters), true);
  assert.equal(matches({ processedat: '2026-12-17T18:00:00Z' }, scope.filters), false);
  assert.throws(() => validateScope({ academicyear: '2026', view: 'courses', filters: [{ field: 'processedat', operator: 'eq', value: '2026-02-30' }] }), /date/);
});
test('blank marks remain pending, entered zero is complete, duplicate regnos stay separate', () => {
  const pending = calculate(setups, marks.map((row, index) => index ? row : { ...row, marks: [10, null] }), [student])[0];
  assert.equal(pending.status, 'Pending'); assert.equal(pending.weightedtotal, null); assert.equal(pending.subcomponents[0].weightedmarks, null);
  assert.equal(pending.availableweightedtotal, 66.8);
  const results = calculate(setups, marks.map(row => ({ ...row, marks: [0, 0] })), [student, { ...student, _id: 'V', name: 'Bob' }]);
  assert.equal(results.length, 2); assert.equal(results[0].weightedtotal, 0); assert.equal(results[0].status, 'Complete'); assert.equal(results[1].status, 'Pending');
});
test('bad totals, inconsistent settings and missing setup never produce a final score', () => {
  const badWeights = calculate(setups.map((row, index) => index ? row : { ...row, weightage: 30 }), marks, [student])[0];
  assert.equal(badWeights.status, 'Configuration error'); assert.equal(badWeights.weightedtotal, null);
  const badMaximum = calculate(setups.map((row, index) => index === 1 ? { ...row, componenttotal: 50 } : row), marks, [student])[0];
  assert.equal(badMaximum.status, 'Configuration error');
  const badMarks = calculate(setups, marks.map((row, index) => index ? row : { ...row, marks: [20, 5] }), [student])[0];
  assert.equal(badMarks.status, 'Invalid marks'); assert.equal(badMarks.weightedtotal, null);
  const orphan = calculate([], marks, [student])[0]; assert.equal(orphan.status, 'Configuration error'); assert.equal(orphan.weightedtotal, null);
});
test('historical marks remain visible after promotion and source changes invalidate snapshots', () => {
  const original = calculate(setups, marks, [student])[0];
  const snapshots = [{ coursemapid: 'C', studentid: 'U', fingerprint: original.fingerprint, processedat: new Date(), processedby: 'admin@test' }];
  const promoted = calculate(setups, marks, [{ ...student, semester: '2' }], snapshots)[0];
  assert.equal(promoted.weightedtotal, 75.8); assert.equal(promoted.processingstatus, 'Processed');
  const changed = calculate(setups, marks.map((row, index) => index === 1 ? { ...row, marks: [11, 20] } : row), [student], snapshots)[0];
  assert.equal(changed.processingstatus, 'Outdated'); assert.equal(changed.weightedtotal, 76.16);
});
test('view filters select rows without changing any sibling contributions', () => {
  const groups = calculate(setups, marks, [student]);
  const scope = validateScope({ academicyear: '2026', view: 'subcomponents', filters: [{ field: 'subcomponent', operator: 'eq', value: 'Mid' }] });
  const data = report(groups, scope); assert.equal(data.rows.length, 1); assert.equal(data.rows[0].weightedmarks, 30);
  assert.equal(groups[0].weightedtotal, 75.8); assert.equal(flatten(groups, 'components').find(row => row.component === 'Internal').weightedmarks, 66);
  assert.throws(() => validateScope({ academicyear: '2026', view: 'courses', filters: [{ field: 'colid', operator: 'eq', value: 999 }] }), /Unknown/);
});
