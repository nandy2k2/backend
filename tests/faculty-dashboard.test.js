const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const F = require('../services/facultyDashboardRules'), { inScope } = require('../services/academicCoordinatorScope');
const course = { academicyear: '2026-27', programcode: 'BSC', semester: '1', coursecode: 'P1', regulation: 'R1', subject: 'Phy' }, scope = [{ year: '2026-27', academicyear: '2026-27', regulation: 'r1', programcode: 'bsc', subject: 'phy', semester: '1', coursecode: 'p1' }];
const good = { classdate: '2027-01-05', classtime: '10:00', durationminutes: 60, topic: 'Laws', section: 'A', roomno: '101' }, other = { ...course, course: 'Optics', major: 'Phy', localclassdate: '2027-01-05', localclasstime: '10:30', durationminutes: 60, section: 'B', roomno: '9', facultyemail: 'b@x.in' };
const errors = (x, more) => F.cleanClass({ ...good, ...x }, { course, email: 'a@x.in', ...more }).errors;

test('a teacher sees only the courses and classes in the workload', () => {
  assert(inScope(scope, course)); assert(!inScope(scope, { ...course, coursecode: 'P2' })); assert(!inScope(scope, { ...course, academicyear: '2025-26' })); assert(!inScope([], course)); assert(inScope(null, course));
  const c = { ...course, major: 'Phy' }; assert(F.isMine({ ...c, facultyemail: 'A@x.in' }, scope, 'a@x.in')); assert(F.isMine({ ...c, facultyemail: '' }, scope, 'a@x.in')); assert(!F.isMine({ ...c, facultyemail: 'b@x.in' }, scope, 'a@x.in')); assert(!F.isMine({ ...c, semester: '2' }, scope, 'a@x.in'));
});
test('class times are read in every format in use', () => {
  assert.equal(F.minutes('2:15 PM'), 855); assert.equal(F.minutes('12:05 am'), 5); assert.equal(F.minutes('25:00'), null);
  assert.deepEqual(F.span({ localclasstime: '10:00', classtime: '04:30', durationminutes: 45 }), { from: 600, to: 645 }); assert.deepEqual(F.span({ classtime: '10:00-11:30' }), { from: 600, to: 690 }); assert.equal(F.clockOf(605), '10:05');
});
test('class: required fields and limits', () => {
  assert.deepEqual(errors({}), {}); assert.deepEqual(Object.keys(errors({ classdate: '2027-02-30', classtime: '', durationminutes: 5, topic: '', onlineclasslink: 'javascript:alert(1)', lecturetype: 'Party' })).sort(), ['classdate', 'classtime', 'durationminutes', 'lecturetype', 'onlineclasslink', 'topic']);
  assert.match(errors({ classtime: '23:30' }).durationminutes, /same day/);
});
test('class: clashes of the teacher, the room and the section', () => {
  assert.match(errors({}, { others: [{ ...other, facultyemail: 'A@x.in' }] }).classtime, /already have Optics/); assert.match(errors({}, { others: [{ ...other, roomno: '101' }] }).roomno, /room/); assert.match(errors({}, { others: [{ ...other, section: 'A' }] }).section, /section/);
  assert.deepEqual(errors({ classgroup: 'G1' }, { others: [{ ...other, section: 'A', classgroup: 'G2' }] }), {}); assert.deepEqual(errors({}, { others: [{ ...other, section: 'A', programcode: 'BCA' }] }), {}); assert.deepEqual(errors({ classtime: '11:30' }, { others: [{ ...other, facultyemail: 'a@x.in' }] }), {});
});
test('a class with attendance keeps its date, time and students', () => {
  const old = { ...good, localclassdate: '2027-01-05', localclasstime: '10:00' }; assert.deepEqual(errors({ topic: 'New' }, { taken: true, old }), {}); assert.match(errors({ classdate: '2027-01-06', section: 'B' }, { taken: true, old }).classdate, /Attendance is taken/);
});
test('marks stay within the full marks', () => { assert(F.cleanMark('', 20).error); assert(F.cleanMark(21, 20).error); assert(F.cleanMark(-1, 20).error); assert.equal(F.cleanMark('15.5', 20).value, 15.5); });
test('live quiz: sections, pictures and overlaps', () => {
  const R = require('../services/academicCoordinatorRules'), q = (section, x) => ({ section, question: 'Q', score: 1, options: [{ text: 'a', iscorrect: true }, { text: 'b' }], ...x }), live = { title: 'L1', startdatetime: '2027-01-05 10:00', enddatetime: '2027-01-05 10:30', questions: [q('One', { imageLink: 'https://x.in/a.png' }), q('Two'), q('one')] };
  const r = R.clean('live', live); assert.deepEqual(r.errors, {}); assert.deepEqual(r.value.sections.map(s => [s.title, s.questions.length]), [['One', 2], ['Two', 1]]); assert.equal(r.value.sections[0].questions[0].imageLink, 'https://x.in/a.png'); assert(!('coursegroup' in r.value));
  assert(R.clean('live', { ...live, questions: [q('A', { fileLink: 'javascript:1' })] }).errors.questions); const other = { kind: 'live', title: 'l1', startdatetime: '2027-01-05T04:40:00Z', enddatetime: '2027-01-05T05:10:00Z' }, c = R.clean('live', live, { others: [other] }); assert(c.errors.title); assert.match(c.warning, /overlaps/);
});
test('pre reading: each type needs its own content', () => {
  const R = require('../services/academicCoordinatorRules'), e = (x, ctx) => Object.keys(R.clean('prereading', { title: 'P', sequence: 1, ...x }, ctx).errors);
  assert.deepEqual(e({}), ['contenttype']); assert.deepEqual(e({ contenttype: 'Text' }), ['description']); assert.deepEqual(e({ contenttype: 'Video Link', videolink: 'x' }), ['videolink']); assert.deepEqual(e({ contenttype: 'Infographics', description: 'd' }), ['filelink']); assert.deepEqual(e({ contenttype: 'Course Material', description: 'd' }), []); assert.deepEqual(e({ contenttype: 'Flash Card', flashcards: [{ question: 'q' }] }), ['flashcards']); assert.deepEqual(e({ contenttype: 'Text', description: 'd', sequence: 1000 }), ['sequence']); assert.deepEqual(e({ contenttype: 'Text', description: 'd' }, { others: [{ title: 'p' }] }), ['title']);
  const m = [{ _id: 'm1', title: 'Map', published: 'No' }]; assert.deepEqual(e({ contenttype: 'Mindmap', mindmapid: 'm1' }, { mindmaps: m }), ['mindmapid']); assert.deepEqual(e({ contenttype: 'Mindmap', mindmapid: 'm1' }, { mindmaps: [{ ...m[0], published: 'Yes' }] }), []);
});
test('the API needs a login, and it opens no old page', async () => {
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'test'; const api = require('../controllers/facultyDashboard'), app = require('express')(); app.use(api); const server = app.listen(0);
  try { assert.equal((await fetch(`http://127.0.0.1:${server.address().port}/home`)).status, 401); } finally { server.close(); }
  const read = f => fs.readFileSync(path.join(__dirname, '../../ep3-main/src', f), 'utf8'), routes = read('App.js');
  for (const p of [api.PAGE, '/help-faculty-dashboard']) assert(routes.includes(`path="${p}"`), p);
  // Everything opens on the dashboard itself: no old page inside a popup.
  for (const f of ['FacultyDashboard3', 'FacultyExams', 'FacultyTools', 'FacultyCourseWork', 'FacultyClasses']) assert(!/MasterFrame|<iframe|\/neplms|'\/my-/.test(read(`pages/${f}.jsx`)), f);
  for (const f of ['pages/menuall.js', 'pages/menufaculty.js']) assert(read(f).includes('"/faculty-dashboard-3"'), f); assert(fs.readFileSync(path.join(__dirname, '../app.js'), 'utf8').includes("'/api/v2/faculty-dashboard-3'"));
});
