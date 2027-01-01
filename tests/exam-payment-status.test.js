const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
process.env.JWT_SECRET ||= 'test';
const { build, classesOf, payment, fill, excludedOf } = require('../services/examPaymentStatus'), api = require('../controllers/examPaymentStatus');
const id = n => String(n).padStart(24, 'a'), Y = '2026-27', C = { program: 'BSc', programcode: 'BSC', semester: '1', regulation: 'R26' };
const U = (regno, more) => ({ regno, name: `Student ${regno}`, academicyear: Y, email: `${regno}@x.in`, ...C, ...more }), R = (regno, more) => ({ regno, student: `Student ${regno}`, coursecode: 'C1', course: 'Course 1', ...C, ...more });
const F = (n, regno, totalfee, more) => ({ _id: id(n), regno, student: `Student ${regno}`, examtype: 'Regular', totalfee, courses: [{ coursecode: 'C1' }], createdAt: '2026-10-01', ...C, ...more }), L = (n, regno, amount, paid, more) => ({ regno, feeid: `${id(n)}-Regular-ExamFeeTotal`, amount, paid, balance: amount - paid, academicyear: Y, ...more });
const run = d => { const r = build({ academicyear: Y, classes: [{ programcode: 'BSC', semester: '1', regulations: ['R26'], program: 'BSc' }], ...d }); return { r, by: Object.fromEntries(r.map(s => [s.regno, s])) }; };
test('every student of the class is listed once with one status', () => {
  const { r, by } = run({ users: [...'12345678'].map(n => U(n)).concat(U('9', { status1: 'Admission Cancelled' }), U('10', { semester: '3' }), U('11', { excluded: 'Yes' }), U('12', { regulation: 'R20' })),
    rolls: ['1', '1', '2', '3', '4', '5', '6', '20'].map((n, i) => R(n, { coursecode: `C${i}` })), forms: [F(1, '1', 500), F(2, '2', 500), F(3, '3', 500), F(4, '4', 0), F(5, '5', 500), F(8, '8', 500)], ledger: [L(1, '1', 500, 500), L(2, '2', 500, 200), L(3, '3', 500, 0), L(8, '8', 500, 500)] });
  assert.deepEqual(r.map(s => [s.regno, s.status]), [['1', 'Paid'], ['2', 'Partly paid'], ['3', 'Not paid'], ['4', 'No fee due'], ['5', 'Fee not in ledger'], ['6', 'Form not submitted'], ['7', 'Not on exam roll'], ['8', 'Paid'], ['9', 'Admission cancelled'], ['20', 'Form not submitted']]);
  assert.equal(by[2].balance, 300); assert.equal(by[5].balance, 500); assert.match(by[8].notes[0], /not on the exam roll/); assert.match(by[20].notes[0], /Not found in the student list/); assert.deepEqual(by[1].courses.slice(0, 2), ['C0', 'C1']);
  assert.equal(excludedOf([U('11', { excluded: 'Yes' })], [{ programcode: 'BSC', semester: '1', regulations: [] }], Y, r), 1);
});
test('a promoted student stays in the class of the exam, and capitals or spaces in a registration number do not split a student', () => {
  const { r } = run({ users: [U('ab 1', { semester: '2' })], rolls: [R(' AB 1')], forms: [F(1, 'Ab 1', 100)], ledger: [L(1, 'AB 1', 100, 100)] }); assert.equal(r.length, 1); assert.deepEqual([r[0].semester, r[0].status], ['1', 'Paid']);
});
test('payments: a repeated form counts once, two types add up, concessions and cancelled entries are respected', () => {
  assert.deepEqual((({ status, fee, balance }) => ({ status, fee, balance }))(payment([F(1, '1', 500), F(2, '1', 500, { createdAt: '2026-10-09' })], [L(1, '1', 500, 500), L(2, '1', 500, 0)])), { status: 'Paid', fee: 500, balance: 0 });
  const two = payment([F(1, '1', 500), F(2, '1', 300, { examtype: 'ATKT' })], [L(1, '1', 500, 500), L(2, '1', 300, 0)]); assert.deepEqual([two.status, two.fee, two.balance], ['Partly paid', 800, 300]);
  assert.equal(payment([F(1, '1', 500)], [{ ...L(1, '1', 500, 0), concession: 500, balance: 0 }]).status, 'No fee due'); assert.equal(payment([F(1, '1', 500)], [L(1, '1', 500, 500, { status: 'Cancelled' })]).status, 'Fee not in ledger');
});
test('unlinked exam fees and a paid mark without a form are pointed out', () => {
  const { by } = run({ users: [U('1'), U('2')], rolls: [R('1', { paymentstatus: 'Paid' })], ledger: [{ regno: '2', feeid: 'EXAM-1', amount: 400, paid: 400, balance: 0, academicyear: Y }] }); assert.match(by[1].notes.join(), /exam roll says paid/); assert.match(by[2].notes.join(), /400 paid/);
});
test('classes come from exam courses, then the regular exam roll, and never from backlog entries', () => {
  assert.deepEqual(classesOf({ exam: { type: 'Regular' }, courses: [C], rolls: [R('1', { semester: '3' }), R('2', { programcode: 'BCOM', semester: '3' }), R('3', { programcode: 'BA', atkt: 'Yes' })] }).map(c => `${c.programcode}${c.semester}`), ['BSC1', 'BCOM3']);
  assert.deepEqual(classesOf({ exam: { type: 'Supplementary' }, courses: [C] }), []); assert.equal(fill('{student} owes {balance} for {exam}', { student: 'Asha', balance: 1500 }, 'Winter'), 'Asha owes 1,500 for Winter');
});
test('the API needs a login, and the menu, route, help and AI help list the page', async t => {
  const express = require('express'), app = express(); app.use('/p', api); const srv = app.listen(0); t.after(() => srv.close()); for (const p of ['options', 'report', 'student']) assert.equal((await fetch(`http://127.0.0.1:${srv.address().port}/p/${p}`)).status, 401);
  for (const f of ['App.js', 'pages/menuall.js', 'pages/HelpDocumentationPages.jsx']) assert(fs.readFileSync(path.resolve(__dirname, '../../ep3-main/src', f), 'utf8').includes('/conduct-exam-examroll-paid-report-2'), f);
  assert(JSON.stringify(require('../services/aiHelpPages.json')).includes('/conduct-exam-examroll-paid-report-2')); assert(fs.readFileSync(path.resolve(__dirname, '../services/aiHelpKnowledge.js'), 'utf8').includes('examroll_paid_report_2'));
});

test('a student marked as paid by the office counts as paid, and the ledger figures stay as they are', () => {
  const users = ['1', '2', '3', '4'].map(n => U(n)), forms = ['1', '2', '3'].map(n => F(Number(n), n, 500)), ledger = [L(1, '1', 500, 0), L(3, '3', 500, 500)], m = (regno, x) => ({ regno, markedby: 'office@x.in', markedat: '2026-11-01', reference: '', note: '', ledgerid: '', ...x });
  const { by } = run({ users, forms, rolls: [], ledger, marks: [m('1'), m('2', { reference: 'EX-9', ledgerid: 'x', entry: { amount: 400, paid: 400, balance: 0 } }), m('3'), m('4', { reference: 'EX-8', ledgerid: 'y', entry: null })] });
  assert.deepEqual(Object.values(by).map(s => s.status), ['Paid', 'Paid', 'Paid', 'Paid']); assert.deepEqual([by[1].paid, by[1].balance], [0, 500]); assert.match(by[1].notes.join(), /was: Not paid.*still shows 500 due/); assert.deepEqual([by[2].fee, by[2].paid, by[2].balance, by[2].marked.linked], [400, 400, 0, true]);
  assert.equal(by[3].marked, null, 'a real payment needs no mark'); assert.match(by[4].notes.join(), /cancelled or deleted/);
  assert.equal(run({ users: [U('9', { status1: 'Admission Cancelled' })], marks: [m('9')], rolls: [R('9')] }).by[9].status, 'Admission cancelled');
});
