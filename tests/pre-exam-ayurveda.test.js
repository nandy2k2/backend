const { test } = require('node:test'), assert = require('node:assert/strict'), jwt = require('jsonwebtoken');
const R = require('../services/preExamAyurvedaRules');
const router = require('../controllers/preExamAyurveda');
const Exam = require('../Models/preexamayurvedads'), Sched = require('../Models/preexamayurvedaschedds'), Roll = require('../Models/preexamayurvedarollds'), User = require('../Models/user');
const Map_ = require('../Models/regulationcoursemapds'), Paper = require('../Models/ayurvedaexampaperds'), Result = require('../Models/ayurvedaexamresultds'), Att = require('../Models/attendancenew');
const sessions = require('../services/linkedInstitutionSession');

const response = () => ({ status(code) { this.code = code; return this; }, json(value) { this.data = value; }, sendStatus(code) { this.code = code; }, set() {} });
const chain = value => ({ select() { return this; }, sort() { return this; }, limit() { return this; }, lean: async () => value, catch() { return this; }, then(resolve, reject) { return Promise.resolve(value).then(resolve, reject); } });
const handler = (method, path) => router.stack.find(l => l.route?.path === path && l.route.methods[method]).route.stack[0].handle;
function stub(object, values) { const old = {}; for (const [k, v] of Object.entries(values)) { old[k] = object[k]; object[k] = v; } return () => Object.assign(object, old); }
const rejects = (fn, pattern) => assert.throws(fn, err => pattern.test(err.message), `expected ${pattern}`);
const exam = { _id: 'e1', colid: 30, examname: 'First Prof BAMS Winter', academicyear: '2025-26', program: 'BAMS', programcode: 'BAMS', semester: '1', startdate: '2026-05-01', enddate: '2026-05-20', minattendance: 75 };
const courses = [{ course: 'Kriya Sharira', coursecode: 'KS' }, { course: 'Rachana Sharira', coursecode: 'RS' }];
const call = async (method, path, page, params, body, actor = { colid: 30, email: 'coe@x.in' }) => { const res = response(); await handler(method, path)({ params: { page, ...params }, actor, body, query: {} }, res); return res; };

test('exam validation: academic year, program, semester, date order and attendance', () => {
  const ok = { examname: 'First Prof', academicyear: '2025-26', program: 'BAMS', programcode: 'BAMS', semester: '1', startdate: '2026-05-01', enddate: '2026-05-20' };
  assert.equal(R.cleanExam(ok).minattendance, 75);
  rejects(() => R.cleanExam({ ...ok, academicyear: '2025-27' }), /2025-26/);
  rejects(() => R.cleanExam({ ...ok, programcode: '' }), /Program code is required/);
  rejects(() => R.cleanExam({ ...ok, semester: ' ' }), /Semester is required/);
  rejects(() => R.cleanExam({ ...ok, enddate: '2026-04-30' }), /end date cannot be before/);
  rejects(() => R.cleanExam({ ...ok, startdate: '2026-02-30' }), /start date must be a valid date/);
  rejects(() => R.cleanExam({ ...ok, minattendance: 120 }), /between 0 and 100/);
  assert.equal(R.examsOverlap({ ...ok, startdate: '2026-05-20', enddate: '2026-05-25' }, ok), true);
  assert.equal(R.examsOverlap({ ...ok, startdate: '2026-05-21', enddate: '2026-05-25' }, ok), false);
  assert.equal(R.examsOverlap({ ...ok, semester: '2' }, ok), false);
});

test('schedule validation: course of the exam, type, date window, time, duplicates, clashes and 100% per course', () => {
  const row = { coursecode: 'ks', type: 'Paper 1', examdate: '2026-05-04', examtime: '2:00 PM', percentage: 50 };
  assert.deepEqual(R.cleanSchedule(row, exam, courses, []), { course: 'Kriya Sharira', coursecode: 'KS', type: 'Paper 1', examdate: '2026-05-04', examtime: '14:00', examendtime: '', percentage: 50 });
  assert.equal(R.cleanSchedule({ ...row, examdate: '04/05/2026', examtime: 0.4375 }, exam, courses, []).examtime, '10:30');
  assert.equal(R.cleanSchedule({ ...row, examdate: 46146 }, exam, courses, []).examdate, '2026-05-04');
  rejects(() => R.cleanSchedule({ ...row, coursecode: 'XX' }, exam, courses, []), /not a course of BAMS semester 1/);
  rejects(() => R.cleanSchedule({ ...row, type: 'Paper 5' }, exam, courses, []), /Paper 1, Paper 2/);
  rejects(() => R.cleanSchedule({ ...row, examdate: '2026-05-21' }, exam, courses, []), /between 2026-05-01 and 2026-05-20/);
  rejects(() => R.cleanSchedule({ ...row, examtime: '25:00' }, exam, courses, []), /Exam time/);
  rejects(() => R.cleanSchedule({ ...row, percentage: 0 }, exam, courses, []), /more than 0/);
  const peers = [{ coursecode: 'KS', type: 'Paper 1', examdate: '2026-05-02', examtime: '10:00', percentage: 60 }];
  assert.throws(() => R.cleanSchedule(row, exam, courses, peers), err => err.duplicate && /already scheduled/.test(err.message));
  rejects(() => R.cleanSchedule({ ...row, coursecode: 'RS', examdate: '2026-05-02', examtime: '10:00' }, exam, courses, peers), /students of this exam cannot sit two papers at once/);
  const long = [{ ...peers[0], coursecode: 'RS', type: 'Paper 2', examdate: '2026-05-04', examtime: '10:00', examendtime: '13:00' }], at = (examtime, examendtime) => R.cleanSchedule({ ...row, examtime, examendtime }, exam, courses, long);
  assert.equal(at('13:00', '4:00 PM').examendtime, '16:00'); rejects(() => at('12:00', ''), /10:00 to 13:00; students/); rejects(() => at('09:00', '10:30'), /two papers at once/); rejects(() => at('14:00', '13:30'), /after the exam time/); rejects(() => at('14:00', 'late'), /end time must look like/);
  rejects(() => R.cleanSchedule({ ...row, type: 'Practical', percentage: 50 }, exam, courses, peers), /would total 110%/);
  assert.deepEqual(R.attendanceStatus(15, 20, 75), { present: 15, total: 20, percent: 75, status: 'Eligible' });
  assert.equal(R.attendanceStatus(14, 20, 75).status, 'Short attendance');
  assert.equal(R.attendanceStatus(0, 0, 75).status, 'No attendance');
});

test('guard blocks students and unknown pages and takes colid from the token', async () => {
  const restore = [stub(jwt, { verify: () => ({ user: 'staff@test', colid: 30 }) }), stub(sessions, { actor: async () => ({ _id: 'u1', colid: 30, authenticationcolid: 30 }) }), stub(User, { findOne: () => chain({ email: 's@test', role: 'Student' }) })];
  try {
    let allowed = false, req = { params: { page: 'create-exam' }, get: () => 'Bearer t' }, res = response();
    await router.guard(req, res, () => { allowed = true; }); assert.equal(res.code, 403); assert(!allowed);
    User.findOne = () => chain({ email: 'a@test', role: 'Sysadmin' });
    await router.guard(req, res = response(), () => { allowed = true; }); assert(allowed); assert.equal(req.actor.colid, 30);
    req.params.page = 'fees'; await router.guard(req, res = response(), () => {}); assert.equal(res.code, 404);
  } finally { restore.forEach(r => r()); }
});

test('create exam refuses overlapping dates and a duplicate name, and saves with colid', async () => {
  let created = null;
  const restore = [stub(Exam, { find: () => chain([{ ...exam, _id: 'old', examname: 'Summer', startdate: '2026-05-15', enddate: '2026-05-30' }]), exists: async () => null, create: async d => (created = d) })];
  try {
    const data = { examname: 'Winter', academicyear: '2025-26', program: 'BAMS', programcode: 'BAMS', semester: '1', startdate: '2026-05-01', enddate: '2026-05-20' };
    let res = await call('post', '/:page/exam/save', 'create-exam', {}, { data });
    assert.equal(res.code, 409); assert.match(res.data.message, /Summer .* already covers these dates/);
    Exam.find = () => chain([]); Exam.exists = async () => ({ _id: 'x' });
    res = await call('post', '/:page/exam/save', 'create-exam', {}, { data });
    assert.equal(res.code, 409); assert.match(res.data.message, /already exists for 2025-26/);
    Exam.exists = async () => null;
    res = await call('post', '/:page/exam/save', 'create-exam', {}, { data, colid: 99 });
    assert.equal(created.colid, 30); assert.equal(created.minattendance, 75);
    res = await call('post', '/:page/exam/save', 'schedule', {}, { data });
    assert.equal(res.code, 404);
  } finally { restore.forEach(r => r()); }
});

test('schedule import adds good rows, skips already scheduled ones and reports bad rows', async () => {
  let inserted = [];
  const restore = [stub(Exam, { findOne: () => chain(exam) }), stub(Map_, { find: () => chain(courses) }), stub(Paper, { find: () => chain([]) }), stub(Sched, { find: () => chain([{ coursecode: 'KS', type: 'Paper 1', examdate: '2026-05-02', examtime: '10:00', percentage: 50 }]), insertMany: async d => (inserted = d) })];
  try {
    const rows = [{ row: 2, coursecode: 'KS', type: 'Paper 1', examdate: '2026-05-03', examtime: '10:00', percentage: 50 }, { row: 3, coursecode: 'KS', type: 'Paper 2', examdate: '2026-05-03', examtime: '10:00', percentage: 50 }, { row: 4, coursecode: 'RS', type: 'Paper 1', examdate: '2026-05-03', examtime: '10:00', percentage: 100 }, { row: 5, coursecode: 'ZZ', type: 'Paper 1', examdate: '2026-05-04', examtime: '10:00', percentage: 10 }];
    const res = await call('post', '/:page/exam/:examid/schedule/import', 'schedule', { examid: 'e1' }, { rows });
    assert.deepEqual([res.data.added, res.data.skipped], [1, 1]);
    assert.deepEqual(res.data.errors, ['Row 4: KS Paper 2 is already scheduled on 2026-05-03 at 10:00; students of this exam cannot sit two papers at once', 'Row 5: Course ZZ is not a course of BAMS semester 1']);
    assert.deepEqual(inserted.map(r => [r.coursecode, r.type, r.colid, r.examid]), [['KS', 'Paper 2', 30, 'e1']]);
  } finally { restore.forEach(r => r()); }
});

test('exam form entry lists regular and remedial students and guards the exam roll', async () => {
  let inserted = [];
  const students = [{ _id: 's1', regno: 'R1', name: 'Asha' }, { _id: 's2', regno: 'R2', name: 'Bala' }];
  const restore = [stub(Exam, { findOne: () => chain(exam) }), stub(User, { find: () => chain(students) }),
    stub(Paper, { find: () => chain([{ _id: 'p1', course: 'Kriya Sharira', coursecode: 'KS' }]) }), stub(Result, { find: () => chain([{ paperid: 'p1', studentid: 's2', regno: 'R2', name: 'Bala', final: 30, outof: 100 }]) }),
    stub(Sched, { find: () => chain([{ coursecode: 'KS', course: 'Kriya Sharira' }, { coursecode: 'RS', course: 'Rachana Sharira' }]) }), stub(Roll, { find: () => chain([]), insertMany: async d => (inserted = d) })];
  try {
    let res = await call('get', '/:page/exam/:examid/candidates', 'exam-form', { examid: 'e1' });
    assert.deepEqual(res.data.regular.map(s => s.regno), ['R1', 'R2']);
    assert.deepEqual(res.data.remedial.map(s => [s.regno, s.courses.map(c => c.coursecode)]), [['R2', ['KS']]]);
    res = await call('post', '/:page/exam/:examid/roll/add', 'exam-form', { examid: 'e1' }, { regular: ['s2'], remedial: ['s2'] });
    assert.equal(res.code, 400); assert.match(res.data.message, /both regular and remedial/);
    res = await call('post', '/:page/exam/:examid/roll/add', 'exam-form', { examid: 'e1' }, { regular: ['s1'], remedial: ['s1'.replace('1', '9')] });
    assert.equal(res.code, 400); assert.match(res.data.message, /do not match this exam/);
    res = await call('post', '/:page/exam/:examid/roll/add', 'exam-form', { examid: 'e1' }, { regular: ['s1'], remedial: ['s2'] });
    assert.equal(res.data.added, 2);
    assert.deepEqual(inserted.map(d => [d.regno, d.category, d.courses.map(c => c.coursecode).join('+'), d.colid, d.status]), [['R1', 'Regular', 'KS+RS', 30, 'Pending'], ['R2', 'Remedial', 'KS', 30, 'Pending']]);
    Roll.find = () => chain([{ studentid: 's1', regno: 'R1' }]);
    res = await call('post', '/:page/exam/:examid/roll/add', 'exam-form', { examid: 'e1' }, { regular: ['s1'] });
    assert.equal(res.code, 409); assert.match(res.data.message, /already in the exam roll/);
    const restore2 = stub(Roll, { countDocuments: async () => 1 });
    res = await call('post', '/:page/exam/:examid/roll/remove', 'exam-form', { examid: 'e1' }, { ids: ['s1'] });
    restore2(); assert.equal(res.code, 409); assert.match(res.data.message, /already approved/);
  } finally { restore.forEach(r => r()); }
});

test('confirm shows attendance and needs a reason to approve short attendance', async () => {
  const updates = [];
  const roll = [{ _id: 'r1', studentid: 's1', regno: 'R1', name: 'Asha', status: 'Pending' }, { _id: 'r2', studentid: 's2', regno: 'R2', name: 'Bala', status: 'Pending' }];
  const restore = [stub(Exam, { findOne: () => chain(exam) }), stub(Roll, { find: () => chain(roll), updateOne: async (q, u) => updates.push([q, u]) }), stub(User, { find: () => chain([{ _id: 's1', photo: 'https://x/p.jpg' }]) }),
    stub(Att, { aggregate: () => chain([{ _id: 'R1', total: 20, present: 18 }, { _id: 'R2', total: 20, present: 10 }]) })];
  try {
    let res = await call('get', '/:page/exam/:examid/confirm', 'confirm', { examid: 'e1' });
    assert.deepEqual(res.data.roll.map(r => [r.regno, r.attendance.percent, r.attendance.status, r.photo]), [['R1', 90, 'Eligible', 'https://x/p.jpg'], ['R2', 50, 'Short attendance', '']]);
    res = await call('post', '/:page/exam/:examid/approve', 'confirm', { examid: 'e1' }, { ids: ['s1', 's2'] });
    assert.equal(res.code, 409); assert.match(res.data.message, /1 selected student\(s\) have short or no attendance \(minimum 75%\)/); assert.deepEqual(res.data.details, ['R2']);
    assert.equal(updates.length, 0);
    res = await call('post', '/:page/exam/:examid/approve', 'confirm', { examid: 'e1' }, { ids: ['s1', 's2'], reason: 'Medical leave certified' });
    assert.equal(res.data.approved, 2);
    assert.deepEqual(updates.map(([q, u]) => [q.colid, u.$set.status, u.$set.attendanceNote]), [[30, 'Approved', 'Attendance 90%'], [30, 'Approved', 'Short attendance 50%; approved: Medical leave certified']]);
    res = await call('post', '/:page/exam/:examid/approve', 'exam-form', { examid: 'e1' }, { ids: ['s1'] });
    assert.equal(res.code, 404);
  } finally { restore.forEach(r => r()); }
});
