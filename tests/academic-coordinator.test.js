const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const R = require('../services/academicCoordinatorRules'), S = require('../services/academicCoordinatorScope');
const errors = (area, input, ctx) => R.clean(area, input, { today: '2026-12-01', ...ctx }).errors;
const one = [{ email: 'a@x.in', name: 'Asha' }];

test('a record with empty context fields still belongs to its course, a different semester does not', () => {
  const c = { academicyear: '2026-27', regulation: 'R1', programcode: 'BSC', semester: '1', coursecode: 'P1' };
  assert(R.belongs({ coursecode: 'p1', regulation: '', semester: '1' }, c)); assert(!R.belongs({ coursecode: 'P1', semester: '2' }, c));
});
test('syllabus: repeated module and coverage above 100% are refused', () => {
  const others = [{ module: 'M1', unit: '', syllabus: 'a', coveragepercentage: 70 }];
  assert.match(errors('syllabus', { module: 'm1', syllabus: 'A' }, { others }).module, /already exists/);
  assert.match(errors('syllabus', { module: 'M2', syllabus: 'b', coveragepercentage: 40 }, { others }).coveragepercentage, /30% is left/);
  assert.deepEqual(errors('syllabus', { module: 'M2', syllabus: 'b', coveragepercentage: 30 }, { others }), {});
});
test('course outcomes: unique number, known Bloom level', () => {
  const others = [{ conumber: 'CO1', co: 'x' }];
  assert.match(errors('co', { conumber: 'co 1', co: 'y', bloomlevels: ['Apply'] }, { others }).conumber, /already/);
  assert(errors('co', { conumber: 'CO2', co: 'y', bloomlevels: ['Think'] }).bloomlevels);
  assert.deepEqual(R.clean('co', { conumber: 'co2', co: 'y', bloomlevels: 'analyse, Apply' }).value.bloomlevels, ['Analyze', 'Apply']);
});
test('LMS records: teacher of the course, due date, links', () => {
  const e = errors('assignment', { title: 'A', duedate: '2026-02-30', fullmarks: 0, facultyemail: 'z@x.in', url: 'javascript:alert(1)' }, { teachers: one });
  assert.deepEqual(Object.keys(e).sort(), ['duedate', 'facultyemail', 'fullmarks', 'url']);
  assert.match(errors('assignment', { title: 'A', duedate: '2026-11-30', fullmarks: 5 }, { teachers: one }).duedate, /past/);
  assert.equal(R.clean('material', { title: 'M', description: 'x' }, { teachers: one }).value.facultyemail, 'a@x.in');
  assert(errors('material', { title: 'M' }, { teachers: one }).url);
});
test('lectures keep their order and dates', () => {
  const others = [{ lectureno: 2, planneddatefrom: '2027-01-10' }], v = { module: 'M', topic: 'T', lectureno: 3, planneddatefrom: '2027-01-12' };
  assert.deepEqual(errors('lecture', v, { others }), {}); assert.match(errors('lecture', { ...v, planneddatefrom: '2027-01-05' }, { others }).planneddatefrom, /out of order/);
  assert.match(errors('lecture', { ...v, planneddateto: '2027-01-11' }, { others }).planneddateto, /before/); assert.match(errors('lecture', { ...v, lectureno: 2 }, { others }).lectureno, /already/);
});
test('learning steps need a lesson, a free step number and content of their type', () => {
  const lessons = [{ _id: 'l1', title: 'Vectors', facultyemail: 'a@x.in' }], v = { lessonresourceid: 'l1', title: 'S', sequence: 1, contenttype: 'Text', description: 'x' };
  assert.equal(R.clean('sequence', v, { lessons }).value.lessonplantitle, 'Vectors'); assert(errors('sequence', { ...v, lessonresourceid: 'l2' }, { lessons }).lessonresourceid);
  assert.match(errors('sequence', v, { lessons, others: [{ lessonresourceid: 'l1', sequence: 1 }] }).sequence, /already/);
  assert(errors('sequence', { ...v, contenttype: 'Quiz' }, { lessons }).quizid); assert(errors('sequence', { ...v, contenttype: 'Flash Card', flashcards: [{ question: 'a' }] }, { lessons }).flashcards);
});
test('quizzes: a correct option, and a warning when times overlap', () => {
  const q = { title: 'Q', startdatetime: '2027-01-10 10:00', enddatetime: '2027-01-10 11:00', questions: [{ question: 'a?', score: 1, options: [{ text: 'x', iscorrect: true }, { text: 'y' }] }] };
  const r = R.clean('quiz', q, { teachers: one, others: [{ kind: 'quiz', title: 'Old', startdatetime: new Date('2027-01-10T05:00:00Z'), enddatetime: new Date('2027-01-10T06:00:00Z') }] });
  assert.deepEqual(r.errors, {}); assert.match(r.warning, /overlaps with Old/); assert.equal(r.value.startdatetime.toISOString(), '2027-01-10T04:30:00.000Z');
  assert.match(errors('quiz', { ...q, questions: [{ question: 'a?', score: 1, options: [{ text: 'x' }, { text: 'X' }] }] }, { teachers: one }).questions, /question 1/);
  const x = R.quizFromRows([{ title: 'Q', startdatetime: 's', question: 'a', score: 1, optiona: 'p', optionb: 'q', correct: 'a, b' }, { title: 'Q', question: 'b', score: 2, optiona: 'p', optionb: 'q', correct: 'B' }]);
  assert.deepEqual(x.questions.map(o => o.options.map(p => p.iscorrect)), [[true, true, false, false], [false, true, false, false]]);
});
test('program outcomes are unique within their type', () => {
  const others = [{ kind: 'PO', code: 'PO1', outcome: 'a' }]; assert(R.cleanOutcome({ kind: 'PO', code: 'po1', outcome: 'b' }, others).errors.code); assert.deepEqual(R.cleanOutcome({ kind: 'PSO', code: 'PO1', outcome: 'a' }, others).errors, {});
});
test('programwise access limits programs and semesters', () => {
  assert(S.inScope(null, { programcode: 'X' })); const s = [{ programcode: 'bca', semester: '1' }];
  assert(S.inScope(s, { programcode: 'BCA', semester: '1' })); assert(!S.inScope(s, { programcode: 'BCA', semester: '2' })); assert(S.inScope(s, { programcode: 'BCA' })); assert(!S.inScope(s, { programcode: 'BSC' }));
});
test('menu, route, help and AI help are in place, and the API is mounted', () => {
  const read = f => fs.readFileSync(path.join(__dirname, '..', '..', f), 'utf8'), url = '/academic-coordinator-dashboard-2';
  for (const f of ['ep3-main/src/pages/menuall.js', 'ep3-main/src/App.js', 'ep3-main/src/help/academicCoordinator.json', 'backend-main/services/aiHelpKnowledge.js']) assert(read(f).includes(url), f);
  assert(read('backend-main/app.js').includes("'/api/v2/academic-coordinator-2'")); assert(read('ep3-main/src/pages/menuall.js').includes('/help-academic-coordinator'));
});
