const test = require('node:test'), assert = require('node:assert/strict');
const R = require('../services/managementOverview');
const student = { _id: 's', role: 'Student', regno: 'S1', institution: 'College', academicyear: '2026-27', programcode: 'P1', semester: '1' };
const base = { users: [student, { _id: 'f', role: 'FACULTY', institution: 'College', department: 'Science' }, { _id: 'a', role: 'Accounts' }], programs: [{ _id: 'p', programcode: 'P1', program: 'Science', year: '2026-27', institution: 'College' }, { _id: 'duplicate', programcode: 'P1', program: 'Science', year: '2025-26', institution: 'College' }], ledger: [] };
const fee = (id, date, balance = 100) => ({ _id: id, duedate: date, balance, regno: 'S1', academicyear: '2026-27', programcode: 'P1', semester: '1' });
test('totals count students and Faculty role only; program totals do not duplicate yearly rows', () => {
  const r = R.report(base, { asof: '2026-12-15' }); assert.equal(r.summary.students, 1); assert.equal(r.summary.faculties, 1); assert.equal(r.summary.programs, 1);
});
test('aging boundaries cover future, today, overdue ranges and missing/invalid dates', () => {
  const asof = '2026-12-15';
  for (const [date, index] of [['2026-12-16', 0], ['2026-12-15', 0], ['2026-12-14', 1], ['2026-11-15', 1], ['2026-11-14', 2], ['2026-10-15', 3], ['2026-09-15', 4], ['2026-01-01', 5], [null, 6], ['invalid', 6]]) assert.equal(R.aging({ duedate: date }, asof).aging, R.BUCKETS[index]);
  assert.equal(R.day('2026-12-14T20:00:00Z'), '2026-12-15');
  assert.throws(() => R.report(base, { asof: '2026-02-30' }), /valid aging date/);
});
test('aging amounts reconcile to positive outstanding, credits separate, retired fees excluded', () => {
  const r = R.report({ ...base, ledger: [fee('a', '2026-12-14', 100.10), fee('b', '2026-12-20', 200.20), fee('c', null, 30), fee('credit', null, -50), fee('paid', null, 0), { ...fee('retired', null, 400), feetransferretired: true }] }, { asof: '2026-12-15' });
  assert.equal(r.summary.due, 330.30); assert.equal(r.summary.overdue, 100.10); assert.equal(r.summary.credits, 50); assert.equal(r.fees.length, 3); assert.equal(Math.round(r.aging.reduce((s, b) => s + b.amount, 0) * 100), 33030);
});
test('filters narrow matching students, programs and ledger while faculty uses institution only', () => {
  const r = R.report({ ...base, ledger: [fee('a', null), { ...fee('b', null), semester: '2' }, { ...fee('c', null), academicyear: '2025-26' }] }, { asof: '2026-12-15', academicyear: '2026-27', programcode: 'P1', semester: '1', institution: 'College' });
  assert.equal(r.fees.length, 1); assert.equal(r.summary.students, 1); assert.equal(r.summary.programs, 1); assert.equal(r.summary.faculties, 1); assert.equal(r.fees[0].institution, 'College');
});
test('ambiguous student enrollment numbers do not invent an institution for ledger rows', () => {
  const r = R.report({ ...base, users: [student, { ...student, _id: 's2', institution: 'Other' }], ledger: [fee('a', null)] }, { institution: 'College', asof: '2026-12-15' });
  assert.equal(r.fees.length, 0);
});
test('zero records produce every aging bucket and valid empty totals', () => {
  const r = R.report({ users: [], programs: [], ledger: [] }, { asof: '2026-12-15' }); assert.equal(r.summary.due, 0); assert.equal(r.aging.length, 7); assert.equal(r.summary.students, 0);
});
