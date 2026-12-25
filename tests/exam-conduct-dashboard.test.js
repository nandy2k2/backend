const test = require('node:test'), assert = require('node:assert/strict'), R = require('../services/examConductRules');
const scope = { academicyear: '2026-27', session: 'Odd', type: 'External', examtype: 'Regular' };
const map = x => ({ regulation: '2026', program: 'B.Com', programcode: 'BCOM', semester: '1', course: 'Accounts', coursecode: 'BC101', coursetype: 'Theory', type: 'Major', subject: 'Commerce', deliverytype: 'Compulsory', ...x });
const empty = { maps: [], exams: [], examCourses: [], forms: [], fees: [], fillups: [], examDates: [], fines: [], rolls: [], submitted: [], failed: [], classes: [] };
test('session and type decide the courses', () => {
  assert.deepEqual(['1', 'Semester 3', 'II', 'Sem IV', 'Annual'].map(s => R.inSession(s, 'Odd')), [true, true, false, false, true]);
  const maps = [map(), map({ coursecode: 'BC102L', coursetype: 'Practical' }), map({ semester: '2', coursecode: 'BC201' })], codes = s => R.buildRows({ ...empty, maps }, { ...scope, ...s }).map(r => r.coursecode);
  assert.deepEqual(codes({}), ['BC101']); assert.deepEqual(codes({ type: 'Practical' }), ['BC102L']); assert.deepEqual(codes({ type: 'Internal' }), ['BC101', 'BC102L']); assert.deepEqual(codes({ session: 'Even' }), ['BC201']); assert.deepEqual(codes({ examtype: 'Supplementary' }), []);
});
test('1, Sem 1 and Semester 1 are the same semester in the exam check and the fees', () => {
  const e = { examcode: 'E1', examname: 'Exam 1', session: 'Odd', type: 'Regular', conducttype: 'External', programcode: 'BCOM' }, d = { ...empty, maps: [map(), map({ semester: 'Sem 1' })], exams: [e], examCourses: [{ ...map({ semester: 'Semester 1' }), examcode: 'E1', _id: 'p1' }], fees: [{ examcode: 'E1', programcode: 'BCOM', semester: 'Sem 1', coursecode: 'BC101', regularfee: 300 }] }, rows = R.buildRows(d, scope);
  assert.equal(rows.length, 1); assert.deepEqual([rows[0].exam.examcode, rows[0].inmap, rows[0].fees.fee, rows[0].fees.semester, rows[0].exam.semesters], ['E1', true, 300, 'Sem 1', ['Semester 1']]);
  const P = require('../services/examPaymentStatus'); assert.equal(P.klass({ programcode: 'BCOM', semester: 'Semester 1' }), P.klass({ programcode: 'bcom', semester: '1' })); assert.deepEqual(P.STATUSES.map(P.bucket), ['paid', 'unpaid', 'unpaid', 'nofee', 'unpaid', 'unpaid', 'unpaid', 'cancelled']);
});
test('percent counts the needed steps only', () => {
  const e = { examcode: 'E1', examname: 'Exam 1', session: 'Odd', type: 'Regular', conducttype: 'External', programcode: 'BCOM' }, d = { ...empty, maps: [map()], exams: [e], examCourses: [{ ...map(), examcode: 'E1', exam: 'Exam 1', _id: 'p1' }], fees: [{ examcode: 'E1', programcode: 'BCOM', semester: '1', coursecode: 'BC101', regularfee: 300 }] };
  assert.equal(R.buildRows(d, scope)[0].percent, 29); const row = R.buildRows({ ...d, exams: [{ ...e, preparationskip: ['form', 'fees', 'fine'] }] }, scope)[0]; assert.equal(row.form.state, 'na'); assert.equal(row.percent, 17);
});
test('exam plan gives unique codes and finds the open exam', () => {
  const rows = R.buildRows({ ...empty, maps: [map(), map({ semester: '3', coursecode: 'BC301' })] }, scope), a = R.planExams(rows, scope); assert.deepEqual(a.map(p => p.examcode), ['BCOM-2627-ODD-REG-EXT']);
  const exams = [{ examcode: a[0].examcode, examname: 'X', session: 'Odd', type: 'Regular', conducttype: 'External', programcode: 'BCOM', semester: 'All' }]; assert.equal(R.planExams(rows, scope, { exams })[0].existing, true); const b = R.planExams(rows, scope, { exams, another: true })[0]; assert.equal(b.examcode, 'BCOM-2627-ODD-REG-EXT-2'); assert.match(b.examname, /\(2\)$/); assert.equal(R.planExams(rows, scope, { exams: [{ ...exams[0], semester: '1' }] })[0].existing, false, 'an older exam of one semester is left as it is');
});
test('older exams and their students show without a type', () => {
  assert.deepEqual(['1', 'Sem 1', 'Semester I', '1st Semester', 'Year 1 Sem 2'].map(R.semKey), ['1', '1', '1', '1', 'year 1 sem 2']);
  const roll = x => ({ examcode: 'W26', exam: 'Winter 2026', programcode: 'BCOM', program: 'B.Com', semester: 'Semester 1', coursecode: 'BC101', course: 'Accounts', papertype: 'Theory', regulation: '2026', n: 4, ...x }), d = R.withOlder({ ...empty, maps: [map(), map({ coursecode: 'BC102L', coursetype: 'Practical' })], rolls: [roll(), roll({ coursecode: 'BC102L', n: 3 }), roll({ coursecode: 'OLD9', course: 'Dropped', n: 2 })] }), get = s => R.buildRows(d, { ...scope, ...s }).map(r => [r.coursecode, r.roll.count, r.exam.examcode]);
  assert.deepEqual(get({}), [['BC101', 4, 'W26'], ['OLD9', 2, 'W26']]); assert.deepEqual(get({ type: 'Practical' }), [['BC102L', 3, 'W26']]); assert.deepEqual(get({ type: 'Internal' }).map(x => x[1]), [0, 0]);
  assert.equal(R.showsIn({ examname: 'First Internal', examcode: 'A' }, 'Internal', 'Theory'), true); assert.equal(R.showsIn({ examname: 'International Business', examcode: 'A' }, 'External', 'Theory'), true); assert.equal(R.showsIn({ conducttype: 'Internal', examname: 'x' }, 'External', 'Theory'), false);
});
test('one exam for each program, with students counted once for each class', () => {
  const maps = [map(), map({ coursecode: 'BC102' }), map({ semester: '3', coursecode: 'BC301' })], d = { ...empty, maps, classes: [{ programcode: 'BCOM', semester: 'Sem 1', n: 8, total: 10 }, { programcode: 'BCOM', semester: '3', n: 5, total: 5 }] }, rows = R.buildRows(d, scope), plans = R.planExams(rows, scope);
  assert.equal(plans.length, 1); assert.equal(plans[0].courses.length, 3); assert.equal(plans[0].examcode, 'BCOM-2627-ODD-REG-EXT'); assert.deepEqual([rows[0].students.total, rows[0].students.eligible], [10, 8]); const s = R.summary(rows); assert.equal(s.people, 15); assert.deepEqual(s.steps.exam, { done: 0, part: 0, total: 1 });
  const e = { examcode: 'E1', examname: 'Exam 1', session: 'Odd', type: 'Regular', conducttype: 'External', programcode: 'BCOM' }, link = c => ({ ...c, examcode: 'E1', exam: 'Exam 1' }), some = R.buildRows({ ...d, exams: [e], examCourses: [link(maps[0])], onroll: [{ examcode: 'E1', programcode: 'BCOM', semester: '1', regnos: ['A', 'a', 'B'] }] }, scope); assert.deepEqual(R.summary(some).steps.exam, { done: 0, part: 1, total: 1 }); assert.equal(some[0].students.onroll, 2);
  const two = R.buildRows({ ...d, exams: [e, { ...e, examcode: 'E2', examname: 'Exam 2' }], examCourses: [link(maps[0]), { ...link(maps[1]), examcode: 'E2', exam: 'Exam 2' }], onroll: [{ examcode: 'E1', programcode: 'BCOM', semester: '1', regnos: ['A', 'B'] }] }, scope); assert.deepEqual(two.slice(0, 2).map(x => [x.exam.onroll, x.students.onroll]), [[2, 2], [0, 2]]);
  assert.equal(R.planExams(rows, scope, { exams: [{ ...e, semester: 'All' }] })[0].existing, true);
});
test('the exam form is counted once for each program', () => {
  const maps = [map(), map({ semester: '3', coursecode: 'BC301' }), map({ program: 'BBA', programcode: 'BBA', coursecode: 'BB1' })], d = { ...empty, maps, forms: [{ programcode: 'BCOM', examcode: '', examtype: 'Regular', formname: 'F' }] }, rows = R.buildRows(d, scope); assert.deepEqual(R.summary(rows).steps.form, { done: 1, part: 0, total: 2 });
});
test('dates are checked in order', () => {
  const e = v => R.cleanDates(v).errors; assert.ok(e({}).startdate); assert.ok(e({ startdate: '2026-12-10', enddate: '2026-12-01' }).enddate); assert.ok(e({ startdate: '2026-12-10' }).enddate); assert.ok(e({ startdate: '2026-12-01', enddate: '2026-12-10', lastdate: '2026-12-05' }).lastdate); assert.ok(e({ lastdate: '2026-11-20', finefrom: '2026-11-15', fineto: '2026-11-25', amount: 50 }).fineto); assert.ok(e({ lastdate: '31/02/2026' }).lastdate); assert.ok(e({ finefrom: '2026-11-15', fineto: '2026-11-16', amount: '-1' }).amount); assert.deepEqual(e({ lastdate: '20/11/2026' }), {});
});
test('exam roll leaves out cancelled, excluded and other subjects', () => {
  const u = x => ({ name: 'A', regno: '1', programcode: 'bcom', semester: '1', regulation: '', Major: 'Commerce', ...x }), r = R.studentsFor(map({ category: 'Major' }), [u(), u({ regno: '2', cancelled: true }), u({ regno: '3', excluded: 'Yes' }), u({ regno: '4', Major: 'Maths' }), u({ regno: '' }), u({ regno: '6', semester: '2' }), u({ regno: '7', regulation: '2020' })]);
  assert.deepEqual(r.students.map(x => x.regno), ['1']); assert.deepEqual(r.left, { cancelled: 1, excluded: 1, subject: 1, noregno: 1 });
});
