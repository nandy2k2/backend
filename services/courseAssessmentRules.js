// Rules of Onboarding > Combined course assessment: a course of the regulation course map with its assessment components.
const { text, key, courseKey } = require('./onboardingRules');
const TYPES = ['Major', 'Minor', 'IDC', 'MDC', 'AEC', 'SEC', 'VAC'];
const CHOICES = { type: TYPES, coursetype: ['Theory', 'Practical'], deliverytype: ['Compulsory', 'Elective'], paytype: ['Paid', 'Unpaid'], electivetype: ['Open', 'Programwise', 'Internal', 'External', 'Mooc'], status: ['Active', 'Inactive'], grouptype: ['Best', 'Average'], scoretype: ['Internal', 'External'], componenttype: ['Theory', 'Practical', 'Viva'] };
const LABEL = { academicyear: 'Academic year', regulation: 'Regulation', programcode: 'Program', semester: 'Semester', type: 'Type', subject: 'Subject', course: 'Course', coursecode: 'Course code', coursetype: 'Course type', deliverytype: 'Delivery', paytype: 'Pay type', electivetype: 'Elective type', status: 'Status', credit: 'Credit', amount: 'Amount', assessmentgroup: 'Assessment group', grouptype: 'Group type', scoretype: 'Score type', componenttype: 'Component type', assessmentcomponent: 'Assessment component', marks: 'Marks', passmarks: 'Pass marks', weightage: 'Weightage', credits: 'Component credits' };
const IDENTITY = ['academicyear', 'regulation', 'programcode', 'type', 'subject', 'semester', 'coursecode'];
const DETAILS = ['course', 'coursetype', 'deliverytype', 'paytype', 'electivetype', 'credit', 'amount', 'prerequisitecourse', 'prerequisitecoursecode', 'coursemastercode', 'institution', 'faculty', 'department', 'status'];
const COMPONENT = ['assessmentgroup', 'assessmentcomponent', 'componenttype', 'scoretype', 'grouptype', 'marks', 'passmarks', 'weightage', 'credits'];
const number = (v, fallback, min, max) => { if (text(v) === '') return fallback; const n = Number(v); return Number.isFinite(n) && n >= min && n <= max ? n : null; };
function choose(value, errors, field, fallback) {
  const v = text(value[field]) || fallback; if (!v) { value[field] = ''; return; }
  const found = CHOICES[field].find(x => key(x) === key(v)); if (found) value[field] = found; else errors[field] = `${LABEL[field]} must be ${CHOICES[field].join(', ')}`;
}
function cleanCourse(input = {}) {
  const value = Object.fromEntries([...IDENTITY, 'program', ...DETAILS].map(f => [f, text(input[f])])), errors = {};
  for (const f of [...IDENTITY, 'course', 'coursetype']) if (!value[f]) errors[f] = `${LABEL[f]} is required`;
  for (const [f, d] of [['type'], ['coursetype'], ['deliverytype', 'Compulsory'], ['paytype', 'Unpaid'], ['electivetype'], ['status', 'Active']]) choose(value, errors, f, d);
  if (value.deliverytype === 'Compulsory') value.electivetype = '';
  for (const [f, max] of [['credit', 100], ['amount', 10000000]]) { const n = number(input[f], 0, 0, max); if (n === null) errors[f] = `${LABEL[f]} must be from 0 to ${max.toLocaleString('en-IN')}`; else value[f] = n; }
  if (/^sample/i.test(value.coursecode)) errors.coursecode = 'This is the sample row. Enter the real course code';
  if (value.course.length > 250) errors.course = 'Course name is too long'; if (value.coursecode.length > 60) errors.coursecode = 'Course code is too long';
  if (value.prerequisitecoursecode && key(value.prerequisitecoursecode) === key(value.coursecode)) errors.prerequisitecoursecode = 'A course cannot be its own prerequisite';
  return { value, errors };
}
function cleanComponent(input = {}, credit = 0) {
  const value = Object.fromEntries(COMPONENT.map(f => [f, text(input[f])])), errors = {};
  for (const f of ['assessmentgroup', 'assessmentcomponent', 'componenttype', 'scoretype', 'grouptype', 'marks']) if (!value[f]) errors[f] = `${LABEL[f]} is required`;
  for (const f of ['componenttype', 'scoretype', 'grouptype']) choose(value, errors, f);
  for (const [f, d, max] of [['marks', 0, 10000], ['passmarks', 0, 10000], ['weightage', 1, 1], ['credits', Number(credit) || 0, 100]]) { const n = number(input[f], d, 0, max); if (n === null) errors[f] = `${LABEL[f]} must be from 0 to ${max}`; else value[f] = n; }
  if (!errors.marks && value.marks <= 0) errors.marks = 'Marks must be more than 0';
  if (!errors.marks && !errors.passmarks && value.passmarks > value.marks) errors.passmarks = 'Pass marks cannot be more than marks';
  return { value, errors };
}
const componentKey = c => ['assessmentgroup', 'grouptype', 'scoretype', 'componenttype', 'assessmentcomponent'].map(f => key(c[f])).join('|');
const hasComponent = r => ['assessmentcomponent', 'assessmentgroup', 'componenttype', 'scoretype', 'grouptype', 'marks', 'passmarks', 'weightage', 'credits'].some(f => text(r[f]));
// Older components may have no subject or semester; they belong to every course with the same code.
const belongs = (c, course) => ['academicyear', 'regulation', 'programcode', 'type', 'coursecode'].every(f => key(c[f]) === key(course[f])) && ['subject', 'semester'].every(f => !text(c[f]) || key(c[f]) === key(course[f]));
module.exports = { CHOICES, LABEL, IDENTITY, DETAILS, COMPONENT, cleanCourse, cleanComponent, componentKey, hasComponent, belongs, courseKey, text, key };
