const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), path = require('path');
const r = require('../services/onboardingRules');
const lists = { institutions: ['City College'], roles: ['Faculty'], departments: ['Physics'], designations: ['Professor'] };
const good = { institution: 'city college', role: 'faculty', department: 'PHYSICS', name: 'Asha Rao', designation: 'professor', mobile: '+91 98765 43210', email: 'Asha@X.in', pin: 560001 };
test('employee rows are cleaned, matched to the lists and validated field by field', () => {
  const { value, errors } = r.cleanEmployee(good, lists); assert.deepEqual(errors, {});
  assert.deepEqual([value.institution, value.role, value.department, value.mobile, value.email, value.pin, value.country], ['City College', 'Faculty', 'Physics', '9876543210', 'asha@x.in', '560001', 'India']);
  assert.equal(r.employeeDoc({ ...value, phone: '080 222' }).phone, '9876543210'); assert.equal(r.employeeDoc({ ...value, phone: '080 222' }).contact, '080 222');
  assert.deepEqual(Object.keys(r.cleanEmployee({}, lists).errors).sort(), ['department', 'designation', 'email', 'institution', 'mobile', 'name', 'role']);
  const bad = r.cleanEmployee({ ...good, role: 'Student', mobile: '12345', pin: '12', email: 'a@b', phone: 'abc', name: '123' }, lists).errors; assert.deepEqual(Object.keys(bad).sort(), ['email', 'mobile', 'name', 'phone', 'pin', 'role']);
  assert.match(r.cleanEmployee({ ...good, email: 'a@example.com' }, lists).errors.email, /sample/);
  assert.deepEqual(r.cleanEmployee({ ...good, country: 'Nepal', mobile: '9812345', pin: '44600' }, lists).errors, {});
});
test('generated passwords are strong and different', () => { const all = new Set(Array.from({ length: 200 }, r.newPassword)); assert.equal(all.size, 200); for (const p of all) assert(/[A-Z]/.test(p) && /[a-z]/.test(p) && /\d/.test(p) && p.length === 10 && !r.passwordError(p)); assert(r.passwordError('short')); });
test('student checks', () => {
  assert.deepEqual(r.studentErrors({ name: 'A', regno: 'R1', contact: '9876543210', aadhar: '1234 5678 9012', abcid: 'NA', dob: '2005-01-02' }), {});
  assert.deepEqual(Object.keys(r.studentErrors({ regno: 'SAMPLE-1', contact: '12', aadhar: '1', abcid: '2', dob: '2999-01-01' })).sort(), ['aadhar', 'abcid', 'contact', 'dob', 'name', 'regno']);
});
test('a course is found from its code, and asks for more only when the code is mapped twice', () => {
  const c = { academicyear: '2026-27', regulation: 'R1', programcode: 'P', type: 'Major', subject: 'Phy', semester: '1', coursecode: 'C1' }, two = [c, { ...c, semester: '2' }], row = { academicyear: '2026-27', regulation: 'r1', programcode: 'p', coursecode: 'c1' };
  assert.equal(r.findCourse(row, [c]).course, c); assert.match(r.findCourse(row, two).error, /more than once/); assert.equal(r.findCourse({ ...row, semester: 2 }, two).course.semester, '2'); assert.match(r.findCourse({ ...row, coursecode: 'x' }, two).error, /not in the regulation/); assert.match(r.findCourse({ ...row, semester: '9' }, two).error, /Semester does not match/);
  assert.deepEqual([0, 61, '', 'x', 4, '1.5', 1.1].map(r.hoursOf), [null, null, null, null, 4, 1.5, null]);
});
test('the API needs a login, and the menu, routes and AI help list the pages', async t => {
  const express = require('express'), app = express(); app.use('/o', require('../controllers/onboarding')); const srv = app.listen(0); t.after(() => srv.close());
  for (const p of ['/employees', '/students/setup', '/teacher-subjects', '/courses', '/courses/options']) assert.equal((await fetch(`http://127.0.0.1:${srv.address().port}/o${p}`)).status, 401);
  const fe = f => fs.readFileSync(path.resolve(__dirname, '../../ep3-main/src', f), 'utf8'), pages = JSON.stringify(require('../services/aiHelpPages.json'));
  const teacher = JSON.parse(fs.readFileSync(path.join(__dirname, '../services/aiHelpPages.json'), 'utf8')).filter(p => p.group === 'Menu Teacher').map(p => p.path); for (const p of ['homework-assign', 'homework-check', 'admin-attendance', 'question-paper-entry', 'social-detail', 'student-health-history', 'student-meeting', 'student-counselling']) assert(teacher.includes(`/onboarding/${p}`), p);
  for (const p of ['/onboarding/employees', '/onboarding/students', '/onboarding/teacher-subjects', '/onboarding/course-assessment', '/help-onboarding']) { assert(fe('App.js').includes(`path="${p}"`), p); assert(fe('pages/menuall.js').includes(p), p); if (!p.startsWith('/help')) assert(pages.includes(p), p); }
});

test('courses and components are cleaned and validated', () => {
  const c = require('../services/courseAssessmentRules'), base = { academicyear: '2026-27', regulation: 'R1', programcode: 'P', semester: 1, type: 'major', subject: 'Phy', course: 'Optics', coursecode: 'C1', coursetype: 'practical', credit: '4', electivetype: 'Open' };
  const ok = c.cleanCourse(base); assert.deepEqual(ok.errors, {}); assert.deepEqual([ok.value.type, ok.value.coursetype, ok.value.credit, ok.value.electivetype, ok.value.deliverytype], ['Major', 'Practical', 4, '', 'Compulsory']);
  assert.deepEqual(Object.keys(c.cleanCourse({ ...base, coursetype: 'Lab', credit: -1, coursecode: 'SAMPLE-1', type: 'x' }).errors).sort(), ['coursecode', 'coursetype', 'credit', 'type']); assert(c.cleanCourse({ ...base, coursetype: '' }).errors.coursetype); assert(c.cleanCourse({ ...base, prerequisitecoursecode: 'c1' }).errors.prerequisitecoursecode);
  const part = { assessmentgroup: 'Internal', assessmentcomponent: 'Test', componenttype: 'theory', scoretype: 'Internal', grouptype: 'Best', marks: 30 };
  assert.deepEqual(c.cleanComponent(part, 4).value, { ...part, componenttype: 'Theory', passmarks: 0, weightage: 1, credits: 4 });
  assert.deepEqual(Object.keys(c.cleanComponent({ ...part, passmarks: 31, weightage: 1.2 }).errors).sort(), ['passmarks', 'weightage']); assert(c.cleanComponent({ ...part, marks: 0 }).errors.marks);
  assert(c.belongs({ ...base, semester: '', subject: '' }, base)); assert(!c.belongs({ ...base, semester: '2' }, base));
});
