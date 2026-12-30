// Validation for the Onboarding pages (controllers/onboarding.js): employees, students and teacher subjects.
// The same messages are used for one record and for every row of an Excel upload.
const text = v => (v === null || v === undefined || typeof v === 'object' ? '' : String(v).trim());
const key = v => text(v).toLowerCase();
const EMAIL = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;.]{2,}$/;
const privileged = role => /^(all|sysadmin)$/i.test(text(role));
const employeeFields = ['institution', 'role', 'department', 'name', 'designation', 'address', 'city', 'pin', 'state', 'country', 'mobile', 'phone', 'email'];
const LABEL = { institution: 'Institution', role: 'Role', department: 'Department', name: 'Name', designation: 'Designation', address: 'Address', city: 'City', pin: 'PIN code', state: 'State', country: 'Country', mobile: 'Mobile', phone: 'Phone', email: 'Email' };
const MAX = { address: 500 };
const india = country => !text(country) || /^(india|in|bharat)$/i.test(text(country));
const pick = (list, value) => list.find(v => key(v) === key(value));
function mobileOf(value, country) {
  const digits = text(value).replace(/[\s()+.-]/g, '');
  if (!/^\d+$/.test(digits)) return '';
  if (india(country)) { const ten = digits.replace(/^(?:91|0)(?=\d{10}$)/, ''); return /^[6-9]\d{9}$/.test(ten) ? ten : ''; }
  return digits.length >= 7 && digits.length <= 15 ? digits : '';
}
// lists: { institutions, roles, departments, designations } hold the allowed values; names are matched ignoring case.
function cleanEmployee(input = {}, lists) {
  const value = Object.fromEntries(employeeFields.map(f => [f, text(input[f])])), errors = {};
  value.email = value.email.toLowerCase(); value.country = value.country || 'India';
  for (const f of ['institution', 'role', 'department', 'name', 'designation', 'mobile', 'email']) if (!value[f]) errors[f] = `${LABEL[f]} is required`;
  for (const [f, list] of [['institution', lists.institutions], ['role', lists.roles], ['department', lists.departments], ['designation', lists.designations]]) {
    if (!value[f]) continue;
    const found = pick(list, value[f]);
    if (found) value[f] = found; else errors[f] = `${LABEL[f]} "${value[f].slice(0, 60)}" is not in the list`;
  }
  for (const f of employeeFields) if (!errors[f] && value[f].length > (MAX[f] || 150)) errors[f] = `${LABEL[f]} is too long`;
  if (!errors.name && !/\p{L}/u.test(value.name)) errors.name = 'Enter a valid name';
  if (!errors.email && !EMAIL.test(value.email)) errors.email = 'Enter a valid email';
  if (/@example\.com$/.test(value.email)) errors.email = 'This is the sample email. Enter the real one';
  if (!errors.mobile) { const m = mobileOf(value.mobile, value.country); if (m) value.mobile = m; else errors.mobile = india(value.country) ? 'Enter a 10-digit mobile number' : 'Enter a valid mobile number'; }
  if (value.phone && !/^\+?[\d\s()./-]{5,20}$/.test(value.phone)) errors.phone = 'Enter a valid phone number';
  if (value.pin && !(india(value.country) ? /^[1-9]\d{5}$/ : /^[A-Za-z\d][A-Za-z\d -]{2,9}$/).test(value.pin)) errors.pin = india(value.country) ? 'PIN code must have 6 digits' : 'Enter a valid PIN code';
  return { value, errors };
}
// Mobile is the login user's phone everywhere in the app; the second number is stored as contact.
const employeeDoc = v => ({ institution: v.institution, role: v.role, department: v.department, name: v.name, designation: v.designation, address: v.address, city: v.city, pincode: v.pin, state: v.state, country: v.country, phone: v.mobile, contact: v.phone });
const employeeRow = u => ({ _id: String(u._id), institution: u.institution || '', role: u.role || '', department: u.department || '', name: u.name || '', designation: u.designation || '', address: u.address || '', city: u.city || '', pin: u.pincode || '', state: u.state || '', country: u.country || '', mobile: u.phone || '', phone: u.contact || '', email: u.email || '', active: Number(u.status) === 1 });
const passwordError = p => (typeof p !== 'string' || p.trim().length < 8 ? 'Password must have at least 8 characters' : p.length > 100 ? 'Password is too long' : '');
function newPassword() {
  const { randomInt } = require('crypto'), sets = ['ABCDEFGHJKLMNPQRSTUVWXYZ', 'abcdefghijkmnpqrstuvwxyz', '23456789', '@#$%&*'], one = s => s[randomInt(s.length)];
  const out = [...sets.map(one), ...Array.from({ length: 6 }, () => one(sets.slice(0, 3).join('')))];
  for (let i = out.length - 1; i > 0; i--) { const j = randomInt(i + 1); [out[i], out[j]] = [out[j], out[i]]; }
  return out.join('');
}

// Checks added on top of the Student data upload format 1 rules.
const blank = v => !text(v) || /^na$/i.test(text(v));
function studentErrors(b = {}, today = new Date().toISOString().slice(0, 10)) {
  const e = {};
  if (!text(b.name)) e.name = 'Name is required'; else if (text(b.name).length > 150) e.name = 'Name is too long';
  if (!text(b.regno)) e.regno = 'Regno is required'; else if (/^sample/i.test(text(b.regno))) e.regno = 'This is the sample row. Enter the real Regno';
  if (!blank(b.contact) && !/^\+?\d{10,15}$/.test(text(b.contact).replace(/[\s-]/g, ''))) e.contact = 'Contact number must have at least 10 digits';
  if (!blank(b.aadhar) && !/^\d{12}$/.test(text(b.aadhar).replace(/[\s-]/g, ''))) e.aadhar = 'Aadhaar must have 12 digits';
  if (!blank(b.abcid) && !/^\d{12}$/.test(text(b.abcid).replace(/[\s-]/g, ''))) e.abcid = 'ABC ID must have 12 digits';
  const dob = text(b.dob).split(/[/.]/).length === 3 ? text(b.dob).split(/[/.]/).reverse().map(x => x.padStart(2, '0')).join('-') : text(b.dob);
  if (/^\d{4}-\d{2}-\d{2}$/.test(dob) && dob >= today) e.dob = 'Birth date must be in the past';
  return e;
}

// Teacher subjects.
const courseKey = c => ['academicyear', 'regulation', 'programcode', 'type', 'subject', 'semester', 'coursecode'].map(f => key(c[f])).join('|');
const assignmentKey = r => `${courseKey(r)}|${key(r.facultyemail)}`;
function hoursOf(value) { const n = text(value) === '' ? NaN : Number(value); return Number.isFinite(n) && n > 0 && n <= 60 && Number.isInteger(n * 4) ? n : null; }
const listOf = v => [...new Set((Array.isArray(v) ? v : text(v).split(',')).map(text).filter(Boolean))];
// Finds the mapped course of an Excel row. Year, regulation, program code and course code are needed; type, subject and
// semester only when the same code is mapped more than once.
function findCourse(row, courses) {
  const same = f => c => key(c[f]) === key(row[f]);
  let found = ['academicyear', 'regulation', 'programcode', 'coursecode'].reduce((list, f) => list.filter(same(f)), courses);
  if (!found.length) return { error: 'This course is not in the regulation course map for the year, regulation and program code' };
  for (const f of ['semester', 'type', 'subject']) if (text(row[f])) { const next = found.filter(same(f)); if (!next.length) return { error: `${f === 'type' ? 'Type' : f === 'semester' ? 'Semester' : 'Subject'} does not match the regulation course map (${[...new Set(found.map(c => c[f]))].join(', ')})` }; found = next; }
  if (new Set(found.map(courseKey)).size > 1) return { error: 'This course code is mapped more than once. Fill in Semester, Type and Subject' };
  return { course: found[0] };
}
function permitted(rules, programcode, designation) {
  const d = key(designation); if (!d) return 0;
  const has = r => [...(r.designations || []), r.designation].some(x => key(x) === d);
  return Number((rules.find(r => key(r.programcode) === key(programcode) && has(r)) || rules.find(has))?.workloadhours || 0);
}
module.exports = { mobileOf, text, key, privileged, employeeFields, LABEL, cleanEmployee, employeeDoc, employeeRow, passwordError, newPassword, studentErrors, blank, courseKey, assignmentKey, hoursOf, listOf, findCourse, permitted };
