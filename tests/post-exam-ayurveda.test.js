const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const X = require('../services/postExamAyurvedaRules'), omr = require('../services/omrReader'), { pages, guard } = require('../controllers/postExamAyurveda');
const pattern = [{ no: 1, title: 'MCQ', count: 2, marks: 1 }, { no: 2, title: 'Short', count: 1, marks: 8 }], staff = ['a', 'b'].map(n => ({ name: n, email: `${n}@x.in` })), present = ['1', '2'].map(n => ({ studentid: n, regno: `R${n}` }));
const order = (examiners, x) => ({ startdate: '2026-05-01', enddate: '2026-05-10', passpercent: 50, pattern, examiners, ...x }), ctx = { staff, present };

test('attendance: only approved students, N only for electives, Present is locked once books exist', () => {
  assert.throws(() => X.cleanAttendance({ 9: 'P' }, present, {}), /not approved/);
  assert.throws(() => X.cleanAttendance({ 1: 'N' }, present, {}), /Present or Absent/);
  assert.deepEqual(X.cleanAttendance({ 1: 'N', 2: '' }, present, { elective: true }), { 1: 'N' });
  assert.throws(() => X.cleanAttendance({ 1: 'A' }, present, { old: { 1: 'P' }, locked: { 1: 'file uploaded' } }), /file uploaded/);
});
test('OMR key and scoring: doubtful sheets wait for a person', () => {
  assert.throws(() => X.cleanKey({ section: 1, answers: ['A', 'E'] }, pattern), /question 2/);
  const key = X.cleanKey({ section: 1, answers: ['a', 'B'] }, pattern), s = { seatno: 'W-001', regno: 'R1' };
  const clean = X.scoreOmr({ seatno: 'w001', answers: [{ a: 'A', sure: true }, { a: 'C', sure: true }] }, key, s); assert.deepEqual([clean.total, clean.status], [1, 'Updated']);
  const bad = X.scoreOmr({ seatno: 'W-002', answers: [{ a: 'MULTI', sure: true }, { a: 'B', sure: false }] }, key, s); assert.equal(bad.status, 'Needs review'); assert.equal(bad.reasons.length, 3);
  assert.equal(X.withOmr(null, clean.marks, pattern).total, null); assert.equal(X.withOmr({ answers: { '2.1': 5 } }, clean.marks, pattern).total, 6);
});
test('assessment order: no book twice in one slot, one person marks a book once, marked books stay', () => {
  assert.throws(() => X.cleanOrder(order([{ slot: 1, email: 'a@x.in', students: ['1'] }, { slot: 1, email: 'b@x.in', students: ['1'] }]), ctx), /already allocated/);
  assert.throws(() => X.cleanOrder(order([{ slot: 1, email: 'a@x.in', students: ['1'] }, { slot: 2, email: 'A@x.in', students: ['1'] }]), ctx), /twice/);
  assert.throws(() => X.cleanOrder(order([{ slot: 2, email: 'a@x.in', students: ['1'] }]), ctx), /examiner 1/);
  assert.throws(() => X.cleanOrder(order([{ slot: 1, email: 'a@x.in', students: ['1'] }], { enddate: '2026-04-01' }), ctx), /before the start/);
  const old = { pattern, examiners: [{ _id: 'e1', slot: 1, email: 'a@x.in', name: 'a', students: ['1'] }] }, sheets = [{ allotid: 'e1', entries: { 1: { total: 4 } } }];
  assert.throws(() => X.cleanOrder(order([{ id: 'e1', slot: 1, email: 'a@x.in', students: ['2'] }]), { ...ctx, old, sheets }), /already marked/);
  assert.throws(() => X.cleanOrder(order([{ slot: 1, email: 'b@x.in', students: ['1'] }]), { ...ctx, old, sheets }), /cannot be removed/);
  assert.equal(X.cleanOrder(order([{ id: 'e1', slot: 1, email: 'a@x.in', students: ['1', '2'] }]), { ...ctx, old, sheets }).totalmarks, 10);
});
test('rechecking overrides the marksheet only after it is submitted', () => {
  const r = [{ studentid: '1', final: 3, result: 'Fail' }], o = { totalmarks: 10, passpercent: 50 }, b = { students: ['1'], entries: { 1: { total: 6 } } };
  assert.equal(X.applyRecheck(r, [b], o)[0].final, 3); assert.deepEqual((({ final, original, result }) => [final, original, result])(X.applyRecheck(r, [{ ...b, submitted: true }], o)[0]), [6, 3, 'Pass']);
});
test('a scheduled course without an allocation keeps the marksheet incomplete', () => {
  const [m] = X.marksheetRows({ roll: [{ studentid: '1', regno: 'R1', name: 'S' }], takes: () => true, courses: [{ course: 'K', coursecode: 'KS', coursetype: 'Theory', papers: [{}] }], orders: [], results: [], rechecks: [], internals: [], attendance: [], ufm: [{ studentid: '1', hold: true }] });
  assert.equal(m.result, 'Incomplete'); assert.equal(m.hold, true);
});
test('OMR replies are checked before use', () => { assert.throws(() => omr.parse('sorry', 2)); assert.equal(omr.parse(JSON.stringify({ seatno: '', answers: [{ q: 1, a: 'A', sure: true }] }), 2).answers.length, 2); });
test('login is required, and menu, routes and AI help list the same pages', async () => {
  let code; await guard({ params: { page: 'attendance' }, get: () => '' }, { status(c) { code = c; return this; }, json() {}, sendStatus(c) { code = c; }, set() {} }, () => assert.fail('must not pass')); assert.equal(code, 401);
  const src = p => fs.readFileSync(path.join(__dirname, '../..', p), 'utf8'), menu = src('ep3-main/src/pages/menuall.js'), app = src('ep3-main/src/App.js'), help = src('ep3-main/src/pages/HelpDocumentationPages.jsx'), ai = require('../services/aiHelpKnowledge'), text = JSON.stringify(ai);
  for (const p of Object.values(pages)) { assert(menu.includes(`['${p}',`), p); assert(app.includes(`path="${p}"`), p); assert(help.includes(p), p); assert((text.includes(p) || src('backend-main/services/aiHelpKnowledge.js').includes(p)), p); }
});
