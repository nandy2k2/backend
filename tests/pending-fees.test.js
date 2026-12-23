const test = require('node:test'), assert = require('node:assert/strict');
const P = require('../services/pendingFees');
const today = '2026-12-23', s = { regno: 'R1', name: 'Asha', academicyear: '2026-27', programcode: 'BBA', semester: '4', category: 'SC', quota: 'Management', gender: 'Female', status: 1 };
const fee = (id, x = {}) => ({ _id: id, academicyear: '2026-27', programcode: 'BBA', semester: '4', feegroup: 'Tuition', feeeitem: 'Tuition fee', feecategory: 'SC', quota: '', gender: 'All', amount: 1000, classdate: new Date('2026-08-01'), ...x });
const led = x => ({ academicyear: '2026-27', semester: '4', feegroup: 'Tuition', feeitem: 'Tuition fee', amount: 1000, paid: 400, concession: 0, balance: 600, duedate: new Date('2026-08-01'), ...x });
const run = (ledger, fees, student = s, o = {}) => P.pendingFor(student, ledger, fees, { today, semesters: ['4'], ...o });

test('a matching ledger entry gives its balance once it is past due; it is never counted twice', () => {
  const r = run([led()], [fee('f1')]).items; assert.equal(r.length, 1); assert.deepEqual([r[0].source, r[0].pending, r[0].days], ['In ledger', 600, 144]);
  assert.equal(run([led({ duedate: new Date('2027-01-10') })], [fee('f1')]).items.length, 0, 'in the ledger but not due yet');
  assert.equal(run([led({ balance: 0, paid: 1000 })], [fee('f1')]).items.length, 0, 'fully paid');
  assert.equal(run([led({ feeitem: 'Renamed', feeid: 'f1', balance: 0 })], [fee('f1')]).items.length, 0, 'matched by fee id');
  assert.equal(run([led({ duedate: new Date('2026-12-22T18:30:00Z') })], []).items.length, 0, 'due today in India is not past due');
  const old = run([led({ academicyear: '2024-25', semester: '1' })], []).items; assert.equal(old[0].academicyear, '2024-25', 'all earlier years count');
});
test('no matching ledger entry: the full structure amount is pending', () => {
  const r = run([], [fee('f1'), fee('f2', { feeeitem: 'Lab fee', amount: 300, classdate: new Date('2027-02-01') })]).items;
  assert.deepEqual(r.map(i => [i.source, i.pending, i.days]), [['Not in ledger', 1000, 144], ['Not in ledger', 300, 0]]);
  const due = run([], [fee('f1')], s, { setups: new Map([['2026-27|bba|4', new Date('2026-12-13')]]) }).items[0]; assert.deepEqual([due.duedate, due.days], ['2026-12-13', 10], 'Fees date setup wins');
  assert.equal(run([led({ feetransferretired: true, balance: 0 })], [fee('f1')]).items.length, 1, 'a retired entry is not a match');
});
test('only fees for the student count, and unclear ones are reported instead of guessed', () => {
  const pick = (st, rows) => P.feesFor({ ...s, ...st }, rows);
  assert.deepEqual(pick({}, [fee('a'), fee('b', { feecategory: 'General', amount: 2000 }), fee('c', { gender: 'Male' }), fee('d', { status: 'Rejected' })]).fees.map(f => f._id), ['a']);
  assert.deepEqual(pick({}, [fee('all', { feecategory: 'All', amount: 1500 }), fee('sc')]).fees.map(f => f._id), ['sc'], 'the most specific row wins');
  const two = [fee('a'), fee('b', { feecategory: 'General', amount: 2000 })], none = pick({ category: '' }, two);
  assert.equal(none.fees.length, 0); assert.deepEqual(none.unclear, [{ feeitem: 'Tuition fee', missing: ['category'] }]);
  assert.equal(pick({ category: '' }, [fee('a'), fee('b', { feecategory: 'General' })]).fees.length, 1, 'same amount either way');
});
test('cancelled students keep ledger dues but get no structure fees; entries without a due date are counted apart', () => {
  const r = run([led(), led({ duedate: null, feeitem: 'X' })], [fee('f9', { feeeitem: 'Lab' })], { ...s, status1: 'Admission Cancelled' }); assert.equal(r.items.length, 1); assert.equal(r.notes.nodate, 1);
});
test('semesters and input checks', () => {
  assert.deepEqual(P.semestersOf('4', true), ['4', '3']); assert.deepEqual(P.semestersOf('Semester 2', true), ['Semester 2', 'Semester 1']); assert.deepEqual(P.semestersOf('3', true), ['3']); assert.deepEqual(P.semestersOf('4', false), ['4']);
  assert.throws(() => P.cleanBody({ filters: { colid: ['1'] } }), /not valid/); assert.throws(() => P.cleanBody({ source: 'x' }), /source/); assert.throws(() => P.cleanBody({ when: 'x' }), /due option/); assert.throws(() => P.cleanBody({ filters: { regno: [{ $ne: 1 }] } }), /not valid/);
});
