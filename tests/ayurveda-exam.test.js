const { test } = require('node:test'), assert = require('node:assert/strict'), jwt = require('jsonwebtoken');
const R = require('../services/ayurvedaExamRules');
const router = require('../controllers/ayurvedaExam'), Exam = require('../Models/ayurvedaexamds'), Paper = require('../Models/ayurvedaexampaperds'), Sheet = require('../Models/ayurvedaexamsheetds'), Result = require('../Models/ayurvedaexamresultds'), User = require('../Models/user'), sessions = require('../services/linkedInstitutionSession');

const response = () => ({ status(code) { this.code = code; return this; }, json(value) { this.data = value; }, sendStatus(code) { this.code = code; }, set() {} });
const chain = value => ({ select() { return this; }, sort() { return this; }, limit() { return this; }, lean: async () => value, catch() { return this; }, then(resolve, reject) { return Promise.resolve(value).then(resolve, reject); } });
const handler = (method, path) => router.stack.find(l => l.route?.path === path && l.route.methods[method]).route.stack[0].handle;
function stub(object, values) { const old = {}; for (const [k, v] of Object.entries(values)) { old[k] = object[k]; object[k] = v; } return () => Object.assign(object, old); }
const rejects = (fn, pattern) => assert.throws(fn, err => pattern.test(err.message), `expected ${pattern}`);

test('default pattern follows the BAMS UG format: 20 x 1, 8 x 5, 4 x 10 = 100', () => {
  const p = R.cleanPattern();
  assert.equal(R.totalOf(p), 100);
  const q = R.questions(p);
  assert.equal(q.length, 32);
  assert.deepEqual([q[0].key, q[19].key, q[20].key, q[27].key, q[28].key, q[31].key], ['1.1', '1.20', '2.1', '2.8', '3.1', '3.4']);
  assert.deepEqual([q[0].max, q[20].max, q[31].max], [1, 5, 10]);
  rejects(() => R.cleanPattern([{ title: 'MCQ', count: 0, marks: 1 }]), /whole number from 1 to 100/);
  rejects(() => R.cleanPattern([{ title: 'MCQ', count: 5, marks: -1 }]), /between 0.01 and 100/);
});

test('exam validation: group, month, date order and form filling before the exam', () => {
  const ok = { title: 'First Professional BAMS', group: 'External', month: 'April', year: 2026, startdate: '2026-04-10', enddate: '2026-04-30', formfillingdate: '2026-03-20', fineperday: 50, latefineperday: 100 };
  assert.equal(R.cleanExam(ok).fineperday, 50);
  rejects(() => R.cleanExam({ ...ok, group: 'Final' }), /External, Internal or Repeater/);
  rejects(() => R.cleanExam({ ...ok, month: 'Apr' }), /exam month/);
  rejects(() => R.cleanExam({ ...ok, enddate: '2026-04-01' }), /End date cannot be before/);
  rejects(() => R.cleanExam({ ...ok, formfillingdate: '2026-04-11' }), /on or before the exam start date/);
  rejects(() => R.cleanExam({ ...ok, fineperday: -5 }), /Fine per day/);
  rejects(() => R.cleanExam({ ...ok, startdate: '2026-02-30' }), /Start date must be a valid date/);
});

test('paper validation: academic year, staff examiners, no duplicate examiners', () => {
  const staff = [{ email: 'a@x.in', name: 'Dr A' }, { email: 'b@x.in', name: 'Dr B' }];
  const ok = { academicyear: '2025-26', program: 'BAMS', programcode: 'BAMS', semester: '1', course: 'Kriya Sharira - 2', coursecode: 'AyUG-KS', startdate: '2026-05-01', enddate: '2026-05-20', examiner1: 'A@x.in', examiner2: 'b@x.in' };
  const p = R.cleanPaper(ok, staff);
  assert.deepEqual(p.examiners.map(e => [e.slot, e.email]), [[1, 'a@x.in'], [2, 'b@x.in']]);
  assert.equal(p.totalmarks, 100);
  rejects(() => R.cleanPaper({ ...ok, academicyear: '2025-27' }, staff), /2025-26/);
  rejects(() => R.cleanPaper({ ...ok, examiner1: '' }, staff), /Examiner 1 is required/);
  rejects(() => R.cleanPaper({ ...ok, examiner2: 'a@x.in' }, staff), /two examiners/);
  rejects(() => R.cleanPaper({ ...ok, examiner3: 'student@x.in' }, staff), /Examiner 3 must be a staff user/);
  rejects(() => R.cleanPaper({ ...ok, enddate: '2026-04-01' }, staff), /end date cannot be before/);
});

test('marks entry: question limits, half marks, absent and totals', () => {
  const pattern = R.cleanPattern();
  assert.deepEqual(R.cleanEntry({ answers: { '1.1': 1, '2.1': 4.5, '3.4': 10 } }, pattern, 'question'), { absent: false, mode: 'question', answers: { '1.1': 1, '2.1': 4.5, '3.4': 10 }, total: 15.5 });
  rejects(() => R.cleanEntry({ answers: { '1.1': 2 } }, pattern, 'question'), /Question 1.1: maximum is 1/);
  rejects(() => R.cleanEntry({ answers: { '2.1': 3.3 } }, pattern, 'question'), /whole or half marks/);
  rejects(() => R.cleanEntry({ total: 101 }, pattern, 'total'), /Total: maximum is 100/);
  assert.equal(R.cleanEntry({ total: 'AB' }, pattern, 'total').absent, true);
  assert.equal(R.cleanEntry({ total: '' }, pattern, 'total').total, null);
});

test('final marks rules: average, best, third evaluation, rounding and absent', () => {
  const o = { totalmarks: 100, limitPercent: 15 };
  assert.equal(R.finalFor({ 1: 60, 2: 71, 3: null }, 'average12', o).final, 65.5);
  assert.equal(R.finalFor({ 1: 60, 2: 71, 3: null }, 'average12', { ...o, rounding: 'up' }).final, 66);
  assert.equal(R.finalFor({ 1: 60, 2: 71, 3: null }, 'best12', o).final, 71);
  assert.deepEqual(R.finalFor({ 1: 40, 2: 70, 3: null }, 'thirdIfDiff', o).missing, [3]);
  assert.equal(R.finalFor({ 1: 40, 2: 70, 3: 64 }, 'thirdIfDiff', o).final, 67);
  assert.equal(R.finalFor({ 1: 60, 2: 70, 3: null }, 'thirdIfDiff', o).final, 65);
  assert.equal(R.finalFor({ 1: 'AB', 2: 'AB', 3: null }, 'average12', o).final, 'AB');
  assert.deepEqual(R.finalFor({ 1: 50, 2: null, 3: null }, 'average12', o).missing, [2]);
  assert.equal(R.finalFor({ 1: 50, 2: 62, 3: 58 }, 'averageAll', o).final, 56.67);
  assert.equal(R.finalFor({ 1: 50, 2: 62, 3: 58 }, 'bestAll', o).final, 62);
  const rows = R.summarise([{ _id: 's1', regno: 'R1', name: 'A' }, { _id: 's2', regno: 'R2', name: 'B' }], { 1: { s1: { total: 40 }, s2: { absent: true } }, 2: { s1: { total: 60 }, s2: { absent: true } } }, { totalmarks: 100, passpercent: 50 }, { rule: 'average12', limitPercent: 15 });
  assert.deepEqual(rows.map(r => [r.final, r.result, r.flag]), [[50, 'Pass', true], ['AB', 'Absent', false]]);
});

test('guard blocks students, allows granted staff, and takes colid from the token', async () => {
  const restore = [stub(jwt, { verify: () => ({ user: 'staff@test', colid: 30 }) }), stub(sessions, { actor: async () => ({ _id: 'u1', colid: 30, authenticationcolid: 30 }) }), stub(User, { findOne: () => chain({ email: 's@test', role: 'Student' }) })];
  try {
    const req = { params: { page: 'dashboard' }, get: () => 'Bearer x', body: { colid: 999 } }; let res = response(), allowed = false;
    await router.guard(req, res, () => { allowed = true; }); assert.equal(res.code, 403); assert(!allowed);
    User.findOne = () => chain({ email: 'admin@test', role: 'Sysadmin' }); res = response();
    await router.guard(req, res, () => { allowed = true; }); assert(allowed); assert.equal(req.actor.colid, 30);
    req.params.page = 'fees'; res = response(); await router.guard(req, res, () => {}); assert.equal(res.code, 404);
  } finally { restore.forEach(r => r()); }
});

const paper = { _id: 'p1', colid: 30, examid: 'e1', programcode: 'BAMS', semester: '1', coursecode: 'AyUG-KS', pattern: R.cleanPattern(), totalmarks: 100, status: 'Open', startdate: '2000-01-01', enddate: '2999-12-31', examiners: [{ slot: 1, email: 'one@x.in', name: 'Dr One' }, { slot: 2, email: 'two@x.in', name: 'Dr Two' }], passpercent: 50 };
const students = [{ _id: 's1', regno: 'R1', name: 'Asha' }, { _id: 's2', regno: 'R2', name: 'Ravi' }];

test('marks entry: only the assigned examiner can open a sheet, inside the entry window', async () => {
  const restore = [stub(Paper, { findOne: q => { assert.equal(q.colid, 30); return chain(paper); } }), stub(User, { find: q => { assert.equal(q.colid, 30); return chain(students); } }), stub(Sheet, { findOne: () => chain(null), findOneAndUpdate: () => chain(null) }), stub(Exam, { findOne: () => chain({ title: 'April 2026' }) })];
  try {
    let res = response();
    await handler('get', '/:page/sheet/:id')({ params: { page: 'marks-entry', id: 'p1' }, actor: { colid: 30, email: 'other@x.in' } }, res);
    assert.equal(res.code, 403); assert.match(res.data.message, /not an examiner/);
    res = response();
    await handler('get', '/:page/sheet/:id')({ params: { page: 'marks-entry', id: 'p1' }, actor: { colid: 30, email: 'TWO@x.in' } }, res);
    assert.equal(res.data.slot, 2); assert.equal(res.data.students.length, 2); assert.equal(res.data.questions.length, 32); assert.equal(res.data.open, true);
    Paper.findOne = () => chain({ ...paper, startdate: '2999-01-01' }); res = response();
    await handler('post', '/:page/sheet/:id/save')({ params: { page: 'marks-entry', id: 'p1' }, actor: { colid: 30, email: 'one@x.in' }, body: { mode: 'total', rows: [] } }, res);
    assert.equal(res.code, 403); assert.match(res.data.message, /open from 2999-01-01/);
  } finally { restore.forEach(r => r()); }
});

test('marks save rejects marks above the maximum and blocks submit with blank students', async () => {
  let saved = null;
  const restore = [stub(Paper, { findOne: () => chain(paper) }), stub(User, { find: () => chain(students) }), stub(Sheet, { findOne: () => chain(null), findOneAndUpdate: (q, u) => { saved = u.$set; return chain({ ...u.$set, revision: 1 }); } })];
  try {
    const call = async body => { const res = response(); await handler('post', '/:page/sheet/:id/save')({ params: { page: 'marks-entry', id: 'p1' }, actor: { colid: 30, email: 'one@x.in' }, body: { revision: 0, ...body } }, res); return res; };
    let res = await call({ mode: 'question', rows: [{ studentid: 's1', answers: { '1.1': 3 } }] });
    assert.equal(res.code, 400); assert.match(res.data.message, /Question 1.1: maximum is 1/); assert.equal(saved, null);
    res = await call({ mode: 'total', rows: [{ studentid: 's1', total: 70 }], submit: true });
    assert.equal(res.code, 400); assert.match(res.data.message, /1 student\(s\) are blank, for example R2/);
    res = await call({ mode: 'total', rows: [{ studentid: 's1', total: 70 }, { studentid: 's2', absent: true }, { studentid: 'intruder', total: 5 }] });
    assert.equal(res.code, 400); assert.match(res.data.message, /not in this paper/);
    res = await call({ mode: 'total', rows: [{ studentid: 's1', total: 70 }, { studentid: 's2', absent: true }], submit: true });
    assert.equal(res.code, undefined); assert.equal(saved.submitted, true); assert.equal(saved.entries.s1.total, 70); assert.equal(saved.entries.s2.absent, true);
  } finally { restore.forEach(r => r()); }
});

test('finalise needs submitted sheets and complete marks, then saves the summary', async () => {
  let inserted = null;
  const sheets = [{ slot: 1, submitted: true, entries: { s1: { total: 60 }, s2: { absent: true } } }, { slot: 2, submitted: false, entries: { s1: { total: 70 }, s2: { absent: true } } }];
  const restore = [stub(Paper, { findOne: () => chain(paper), findOneAndUpdate: () => chain({ _id: 'p1' }) }), stub(User, { find: () => chain(students) }), stub(Sheet, { find: () => chain(sheets) }), stub(Result, { find: () => chain([]), deleteMany: async () => {}, insertMany: async rows => { inserted = rows; } }), stub(Exam, { findOne: () => chain({}) })];
  try {
    const call = async body => { const res = response(); await handler('post', '/:page/paper/:id/finalise')({ params: { page: 'results', id: 'p1' }, actor: { colid: 30, email: 'coe@x.in' }, body }, res); return res; };
    let res = await call({ rule: 'average12' });
    assert.equal(res.code, 409); assert.match(res.data.message, /Examiner 2 has not submitted/);
    sheets[1].submitted = true;
    res = await call({ rule: 'average12', rounding: 'nearest' });
    assert.equal(res.code, undefined);
    assert.deepEqual(inserted.map(r => [r.regno, r.final, r.result, r.colid]), [['R1', 65, 'Pass', 30], ['R2', 'AB', 'Absent', 30]]);
    res = await call({ rule: 'nonsense' }); assert.equal(res.code, 400);
  } finally { restore.forEach(r => r()); }
});

test('marks-entry page cannot reach admin actions', async () => {
  const res = response();
  await handler('post', '/:page/exam/save')({ params: { page: 'marks-entry' }, actor: { colid: 30 }, body: {} }, res);
  assert.equal(res.code, 404);
});

test('allotment letter: university heading, reference, course details and escaped names', () => {
  const html = R.letterHtml({ exam: { university: 'Maganbhai Adenwala Mahagujarat University', title: 'First Professional BAMS', group: 'External', month: 'April', year: 2026 }, paper: { ...paper, program: 'BAMS', course: 'Kriya Sharira - 2', academicyear: '2025-26' }, examiner: { slot: 2, name: 'Dr <Two>', email: 'two@x.in' }, issued: '2026-12-21' });
  assert.match(html, /Maganbhai Adenwala Mahagujarat University/);
  assert.match(html, /EXAM\/2026\/AYUG-KS\/E2/);
  assert.match(html, /Appointment as Examiner 2 for Kriya Sharira - 2 \(AyUG-KS\)/);
  assert.match(html, /20 x 1 \+ 8 x 5 \+ 4 x 10/);
  assert.match(html, /Dr &lt;Two&gt;/);
  assert.doesNotMatch(html, /<Two>/);
});

test('allotment letter email: needs an email configuration, validates CC and records the send', async () => {
  const mail = require('../services/crm2DocApprovalMail').deps;
  let sent = null, updated = null;
  const restore = [stub(Paper, { findOne: () => chain(paper), updateOne: async (q, u) => { updated = { q, u }; } }), stub(Exam, { findOne: () => chain({ _id: 'e1', title: 'BAMS', group: 'External', month: 'April', year: 2026, university: 'MAMU' }) }), stub(mail, { config: async () => null, send: async (c, m) => { sent = m; } })];
  try {
    const call = async body => { const res = response(); await handler('post', '/:page/paper/:id/letter/:slot/send')({ params: { page: 'dashboard', id: 'p1', slot: '2' }, actor: { colid: 30, email: 'coe@x.in' }, body }, res); return res; };
    let res = await call({});
    assert.equal(res.code, 409); assert.match(res.data.message, /No active email configuration/); assert.equal(sent, null);
    mail.config = async colid => { assert.equal(colid, 30); return { username: 'exam@x.in', password: 'p' }; };
    res = await call({ cc: 'not-an-email' });
    assert.equal(res.code, 400); assert.match(res.data.message, /not a valid email/);
    res = await call({ cc: 'principal@x.in' });
    assert.equal(res.code, undefined);
    assert.equal(sent.to, 'two@x.in'); assert.equal(sent.cc, 'principal@x.in'); assert.match(sent.subject, /Appointment as Examiner 2/); assert.match(sent.html, /MAMU/);
    assert.deepEqual(updated.q, { _id: 'p1', colid: 30, 'examiners.slot': 2 }); assert.equal(updated.u.$set['examiners.$.letterSentTo'], 'two@x.in, principal@x.in');
    res = response(); await handler('post', '/:page/paper/:id/letter/:slot/send')({ params: { page: 'dashboard', id: 'p1', slot: '3' }, actor: { colid: 30 }, body: {} }, res);
    assert.equal(res.code, 404);
  } finally { restore.forEach(r => r()); }
});

test('marksheets combine every course, total, percentage and overall result', async () => {
  const papers = [{ _id: 'a', coursecode: 'KS', course: 'Kriya', totalmarks: 100, passpercent: 50, status: 'Finalised' }, { _id: 'b', coursecode: 'RS', course: 'Rachana', totalmarks: 100, passpercent: 50, status: 'Finalised' }];
  const results = [{ paperid: 'a', studentid: 's1', final: 60, result: 'Pass' }, { paperid: 'b', studentid: 's1', final: 45, result: 'Fail' }, { paperid: 'a', studentid: 's2', final: 70, result: 'Pass' }, { paperid: 'b', studentid: 's2', final: 80, result: 'Pass' }];
  const out = R.marksheets(students, papers, results);
  assert.deepEqual(out.map(m => [m.regno, m.total, m.max, m.percentage, m.result, m.failed]), [['R1', 105, 200, 52.5, 'Fail', ['RS']], ['R2', 150, 200, 75, 'Pass', []]]);
  const pending = R.marksheets(students, [papers[0], { ...papers[1], status: 'Open' }], results.filter(r => r.paperid === 'a'));
  assert.equal(pending[0].result, 'Incomplete'); assert.equal(pending[0].subjects[1].result, 'Pending');
  const restore = [stub(Exam, { findOne: q => { assert.equal(q.colid, 30); return chain({ _id: 'e1' }); } }), stub(Paper, { find: q => { assert.equal(q.colid, 30); return chain(papers); } }), stub(User, { find: () => chain(students) }), stub(Result, { find: () => chain(results) }), stub(require('../Models/preexamayurvedads'), { find: () => chain([]) })];
  try {
    let res = response();
    await handler('post', '/:page/marksheet')({ params: { page: 'marksheet' }, actor: { colid: 30 }, body: { examid: 'e1', programcode: 'BAMS' } }, res);
    assert.equal(res.code, 400); assert.match(res.data.message, /Choose a semester/);
    res = response();
    await handler('post', '/:page/marksheet')({ params: { page: 'marksheet' }, actor: { colid: 30 }, body: { examid: 'e1', programcode: 'BAMS', semester: '1', colid: 999 } }, res);
    assert.equal(res.data.marksheets.length, 2); assert.equal(res.data.papers.length, 2);
  } finally { restore.forEach(r => r()); }
});
