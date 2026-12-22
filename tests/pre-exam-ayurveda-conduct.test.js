const { test } = require('node:test'), assert = require('node:assert/strict');
const C = require('../services/preExamAyurvedaConductRules'), router = require('../controllers/preExamAyurveda'), conduct = require('../controllers/preExamAyurvedaConduct');
const Exam = require('../Models/preexamayurvedads'), Sched = require('../Models/preexamayurvedaschedds'), Roll = require('../Models/preexamayurvedarollds'), User = require('../Models/user'), Map_ = require('../Models/regulationcoursemapds');
const { Invite, CourseFile, File, Paper, Barcode, Marks } = require('../Models/preexamayurvedaconductds'), mail = require('../services/crm2DocApprovalMail').deps;
const response = () => ({ headers: {}, status(code) { this.code = code; return this; }, json(value) { this.data = value; }, send(v) { this.sent = v; }, set(k, v) { this.headers[k] = v; } });
const chain = value => ({ select() { return this; }, sort() { return this; }, limit() { return this; }, lean: async () => value, catch() { return this; }, then(a, b) { return Promise.resolve(value).then(a, b); } });
const handler = (method, path) => router.stack.find(l => l.route?.path === path && l.route.methods[method]).route.stack[0].handle;
function stub(object, values) { const old = {}; for (const [k, v] of Object.entries(values)) { old[k] = object[k]; object[k] = v; } return () => Object.assign(object, old); }
const rejects = (fn, pattern) => assert.throws(fn, err => pattern.test(err.message), `expected ${pattern}`);
const call = async (method, path, page, params, body, actor = { colid: 30, email: 'coe@x.in' }) => { const res = response(); await handler(method, path)({ params: { page, ...params }, actor, body, query: {} }, res); return res; };
const exam = { _id: 'e1', colid: 30, examname: 'Winter', examcode: 'W26', academicyear: '2025-26', program: 'BAMS', programcode: 'BAMS', semester: '1', startdate: '2026-05-01', enddate: '2026-05-20', minattendance: 75 };
const map = [{ course: 'Kriya', coursecode: 'KS', coursetype: 'Theory', deliverytype: 'Compulsory' }, { course: 'Yoga', coursecode: 'YG', coursetype: 'Theory', deliverytype: 'Elective' }, { course: 'Kriya lab', coursecode: 'KP', coursetype: 'Practical', deliverytype: 'Elective' }];
const roll = [{ _id: 'r1', studentid: 's1', regno: 'R10', name: 'Asha', status: 'Approved', category: 'Regular', courses: [], seatno: 'W26-0001' }, { _id: 'r2', studentid: 's2', regno: 'R2', name: 'Bala', status: 'Approved', category: 'Remedial', courses: [{ coursecode: 'YG' }] }, { _id: 'r3', studentid: 's3', regno: 'R3', name: 'Chitra', status: 'Pending', category: 'Regular' }];
const base = () => [stub(Exam, { findOne: q => { assert.equal(q.colid, 30); return chain(exam); }, find: () => chain([exam]) }), stub(Map_, { find: () => chain(map) }), stub(Sched, { find: () => chain([{ course: 'Kriya', coursecode: 'KS', type: 'Paper 1', examdate: '2026-05-02', examtime: '10:00' }]) }), stub(Roll, { find: () => chain(roll) }), stub(User, { find: () => chain([]) })];
const run = async (extra, fn) => { const undo = [...base(), ...extra()]; try { await fn(); } finally { undo.reverse().forEach(r => r()); } };
const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(20)]).toString('base64');

test('seat numbers follow reg no order, continue a series and refuse bad settings', () => {
  assert.deepEqual(C.seatNumbers([{ _id: 'a', regno: 'R10' }, { _id: 'b', regno: 'R2' }], { prefix: 'W-', start: 9, digits: 3 }), [{ _id: 'b', seatno: 'W-009' }, { _id: 'a', seatno: 'W-010' }]);
  assert.equal(C.nextSeat(['W-009', 'W-010', 'X-99', ''], 'W-'), 11);
  rejects(() => C.seatNumbers([{ regno: 'a' }, { regno: 'b' }], { prefix: '', start: 9, digits: 1 }), /not enough/);
  rejects(() => C.seatNumbers([{ regno: 'a' }], { prefix: 'A B', start: 1, digits: 2 }), /Prefix/);
});
test('generate gives seats only to approved students without one and refuses used numbers', async () => {
  let writes = [];
  await run(() => [stub(Roll, { find: q => chain(roll.filter(r => !q.status || r.status === q.status)), findOne: () => chain(null), bulkWrite: async w => (writes = w) })], async () => {
    let res = await call('post', '/:page/exam/:examid/seats/generate', 'seat-numbers', { examid: 'e1' }, { prefix: 'W26-', start: 2, digits: 4 });
    assert.equal(res.data.generated, 1); assert.equal(writes[0].updateOne.filter.colid, 30); assert.equal(writes[0].updateOne.update.$set.seatno, 'W26-0002');
    Roll.findOne = () => chain({ seatno: 'W26-0002' });
    res = await call('post', '/:page/exam/:examid/seats/generate', 'seat-numbers', { examid: 'e1' }, { prefix: 'W26-', start: 2, digits: 4 });
    assert.equal(res.code, 409);
    res = await call('post', '/:page/exam/:examid/seats/generate', 'hall-ticket', { examid: 'e1' }, {}); assert.equal(res.code, 404);
  });
});
test('invite rules, duplicate check, and email only after approval', async () => {
  const staff = [{ name: 'Dr Rao', email: 'Rao@x.in' }], data = { coursecode: 'ks', email: 'rao@x.in', type: 'External', fromdate: '2026-04-01', todate: '2026-04-10', status: 'Sent for approval', notify: true };
  const clean = C.cleanInvite(data, map, staff); assert.equal(clean.coursecode, 'KS'); assert.equal(clean.email, 'rao@x.in');
  rejects(() => C.cleanInvite({ ...data, todate: '2026-03-01' }, map, staff), /before the from date/); rejects(() => C.cleanInvite({ ...data, email: 'x@y.z' }, map, staff), /list of staff/); rejects(() => C.cleanInvite({ ...data, status: 'Approved' }, map, staff), /Draft or Sent/);
  const sent = []; let config = { ok: 1 };
  await run(() => [stub(User, { find: () => chain(staff) }), stub(Invite, { exists: async () => ({ _id: 'x' }), findOneAndUpdate: (q, u) => { assert.equal(q.colid, 30); return chain({ ...clean, _id: 'i1', colid: 30, examid: 'e1', ...u.$set }); }, updateOne: async () => ({}) }), stub(mail, { config: async () => config, send: async (c, m) => sent.push(m) })], async () => {
    let res = await call('post', '/:page/exam/:examid/invites/save', 'invite-examiner', { examid: 'e1' }, { data }); assert.equal(res.code, 409); assert.equal(sent.length, 0);
    res = await call('post', '/:page/approvals/:id/decide', 'approve-examiner', { id: 'i1' }, { decision: 'Reject', reason: 'no', revision: 0 }); assert.equal(res.code, 400);
    res = await call('post', '/:page/approvals/:id/decide', 'approve-examiner', { id: 'i1' }, { decision: 'Approve', revision: 0 }); assert.equal(res.data.emailed, true); assert.equal(sent[0].to, 'rao@x.in');
    config = null; res = await call('post', '/:page/approvals/:id/decide', 'approve-examiner', { id: 'i1' }, { decision: 'Approve', revision: 0 }); assert.equal(res.data.status, 'Approved'); assert.match(res.data.emailError, /email configuration/i);
  });
  assert(!C.inviteMail(exam, { ...clean, name: '<b>x' }).html.includes('<b>x'));
});
test('files are recognised by content, and paper setters only reach their own files', async () => {
  rejects(() => C.cleanFile({ name: 'a.pdf', data: Buffer.from('<script>').toString('base64') }, ['pdf'], 8), /Only PDF/);
  assert.equal(C.cleanFile({ name: 'x".exe', data: png }, ['png'], 2).name, 'x_.png');
  const file = { purpose: 'question', inviteid: 'other', name: 'a.png', mime: 'image/png', data: Buffer.from('x') };
  await run(() => [stub(File, { findOne: () => chain(file) }), stub(Invite, { find: q => { assert.equal(q.email, 'coe@x.in'); assert.equal(q.status, 'Approved'); return chain([{ _id: 'mine', examid: 'e1', coursecode: 'KS' }]); } })], async () => {
    assert.equal((await call('get', '/:page/file/:id', 'submit-paper', { id: 'f' })).code, 404);
    assert.equal((await call('get', '/:page/file/:id', 'setter-order', { id: 'f' })).code, 404);
    file.inviteid = 'mine'; assert((await call('get', '/:page/file/:id', 'submit-paper', { id: 'f' })).sent);
  });
});
test('question paper keeps the BAMS pattern, needs every question to submit, and respects the dates', async () => {
  const blank = C.blankQuestions(); assert.equal(blank.length, 32); assert.equal(blank.reduce((t, q) => t + q.marks, 0), 100);
  const full = blank.map(q => ({ ...q, marks: 99, text: 'Q', options: q.options.map(() => 'o') }));
  assert.equal(C.cleanQuestions(full, true)[0].marks, 1); rejects(() => C.cleanQuestions(full.slice(1), true), /Missing: 1.1/); rejects(() => C.cleanQuestions([{ ...full[0], options: ['a'] }, ...full.slice(1)], true), /four options/);
  let old = null, saved;
  const invite = { _id: 'i1', examid: 'e1', course: 'Kriya', coursecode: 'KS', email: 'coe@x.in', name: 'C', fromdate: '2000-01-01', todate: '2999-01-01' };
  await run(() => [stub(Invite, { find: () => chain([invite]) }), stub(Paper, { findOne: () => chain(old), create: async d => (saved = { ...d, revision: 0 }) })], async () => {
    const save = (id = 'i1') => call('post', '/:page/mine/:invite/:type/save', 'submit-paper', { invite: id, type: 'Paper 1' }, { questions: full, submit: true });
    assert.equal((await save('i2')).code, 404);
    assert.equal((await save()).data.status, 'Submitted'); assert.equal(saved.colid, 30);
    old = { status: 'Submitted' }; assert.equal((await save()).code, 409);
    old = null; invite.todate = '2000-01-02'; assert.match((await save()).data.message, /closed/);
  });
});
test('accept and reject only move submitted papers', async () => {
  const seen = []; await run(() => [stub(Paper, { findOneAndUpdate: (q, u) => { seen.push([q.status, u.$set.status]); return chain(q.revision === 1 ? { status: u.$set.status } : null); } })], async () => {
    const go = b => call('post', '/:page/papers/:id/decide', 'paper-selection', { id: 'p' }, b);
    assert.equal((await go({ decision: 'Accept', revision: 1 })).data.status, 'Accepted'); assert.equal((await go({ decision: 'Accept', revision: 0 })).code, 409); assert.equal((await go({ decision: 'Reject', revision: 1 })).code, 400);
    assert.deepEqual(seen[0], ['Submitted', 'Accepted']);
  });
});
test('barcodes: one stable unique code per seated student of the course', async () => {
  let rows = []; assert.equal(new Set(C.newCodes(500, new Set())).size, 500);
  await run(() => [stub(Barcode, { find: q => chain(q.code ? [] : rows), insertMany: async r => { rows = r; } })], async () => {
    const go = b => call('post', '/:page/exam/:examid/barcodes', 'barcodes', { examid: 'e1' }, b);
    const one = await go({ coursecode: 'KS', type: 'Paper 1' }); assert.deepEqual(one.data.labels.map(l => l.regno), ['R10']); assert.match(one.data.labels[0].code, /^\d{10}$/);
    const two = await go({ coursecode: 'KS', type: 'Paper 1' }); assert.equal(two.data.created, 0); assert.equal(two.data.labels[0].code, one.data.labels[0].code);
    assert.equal((await go({ coursecode: 'KS', type: 'Paper 9' })).code, 400);
  });
});
test('marks pages cover separate courses and check marks', async () => {
  await run(() => [stub(Marks, { find: () => chain([]), findOne: () => chain(null), create: async d => ({ ...d, revision: 0 }) })], async () => {
    for (const [page, code] of [['internal-marks', 'KS'], ['elective-marks', 'YG'], ['practical-marks', 'KP']]) assert.deepEqual((await call('get', '/:page/exam/:examid/courses', page, { examid: 'e1' })).data.courses.map(c => c.coursecode), [code]);
    const at = '/:page/exam/:examid/marks/:coursecode', go = (page, code, body) => call('post', `${at}/save`, page, { examid: 'e1', coursecode: code }, body);
    assert.equal((await call('get', at, 'internal-marks', { examid: 'e1', coursecode: 'YG' })).code, 409);
    assert.deepEqual((await call('get', at, 'elective-marks', { examid: 'e1', coursecode: 'YG' })).data.students.map(s => s.regno), ['R10', 'R2']);
    assert.match((await go('internal-marks', 'KS', { maxmarks: 50, entries: { s1: { status: 'Present', marks: 51 } } })).data.message, /maximum is 50/);
    assert.match((await go('internal-marks', 'KS', { maxmarks: 50, entries: {}, submit: true })).data.message, /no attendance or marks/);
    assert.equal((await go('internal-marks', 'KS', { maxmarks: 50, entries: { s1: { status: 'Not opted' } } })).code, 400);
    assert.equal((await go('internal-marks', 'KS', { maxmarks: 50, entries: { s1: { status: 'Present', marks: 40 } }, submit: true })).data.submitted, true);
  });
});
test('marksheet adds internal to external and keeps drafts pending', () => {
  const papers = [{ coursecode: 'KS', passpercent: 50 }], sheet = o => [{ studentid: 's1', subjects: [{ paperid: 'p', coursecode: 'KS', max: 100, pass: 50, obtained: 45, result: 'Fail', ...o }] }];
  const ks = { _id: 'm', kind: 'Internal', coursecode: 'KS', maxmarks: 50, submitted: true, entries: { s1: { status: 'Present', marks: 35 } } }, lab = { _id: 'l', kind: 'Practical', coursecode: 'KP', course: 'Lab', maxmarks: 100, submitted: true, entries: { s1: { status: 'Present', marks: 60 } } };
  const [m] = C.combineMarksheets(sheet(), papers, [ks, lab]); assert.deepEqual([m.total, m.max, m.result], [140, 250, 'Pass']); assert.equal(m.subjects[0].internal, 35);
  assert.equal(C.combineMarksheets(sheet(), papers, [{ ...ks, submitted: false }])[0].result, 'Incomplete');
  assert.equal(C.combineMarksheets(sheet(), papers, [{ ...ks, entries: { s1: { status: 'Absent' } } }])[0].subjects[0].obtained, 45);
  assert.equal(C.combineMarksheets(sheet(), papers, [{ ...ks, entries: { s1: { status: 'Not opted' } } }, lab])[0].subjects.length, 1);
});
test('every page is in the menu, routes, Help and AI help', () => {
  const fs = require('fs'), read = p => fs.readFileSync(require('path').join(__dirname, p), 'utf8'), files = ['../../ep3-main/src/App.js', '../../ep3-main/src/pages/menuall.js', '../../ep3-main/src/pages/HelpDocumentationPages.jsx', '../services/aiHelpKnowledge.js'].map(read);
  for (const p of conduct.pages) for (const f of files) assert(f.includes(`/pre-exam-ayurveda/${p}`), p);
});
