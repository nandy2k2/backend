// Menu Students > Student profile: every detail of the student's user record, in groups, and the rules for changing them.
// Passwords, tokens and login secrets are never read here.
const M = require('./onboardingMentoring'), masters = require('./studentMasters'), { text, key, semKey } = M;
const F = (k, label, o = {}) => ({ key: k, label, ...o }), PHONE = { type: 'phone' }, WIDE = { wide: true }, YES = { options: ['Yes', 'No'] };
const lock = (k, label, note, o = {}) => F(k, label, { readonly: true, note, ...o });
// list: the options come from this master when the page loads. cls: part of the class.
const GROUPS = [
  ['Personal details', [F('name', 'Name', { need: true }), F('gender', 'Gender', { options: ['Male', 'Female', 'Other'] }), F('dob', 'Date of birth', { type: 'date' }), F('category', 'Category', { list: 'categories' }), F('nationality', 'Nationality'), F('aadhar', 'Aadhaar number', { type: 'aadhar', unique: true }), F('pan', 'PAN', { type: 'pan' }), F('abcid', 'ABC ID', { type: 'abc', unique: true }), F('isdisabled', 'Person with disability', YES), F('skills', 'Skills', WIDE)]],
  ['Contact', [F('phone', 'Mobile', { need: true, ...PHONE }), F('contact', 'Other contact number', PHONE), F('address', 'Address', WIDE), F('presentaddress', 'Present address', WIDE), F('permanentaddress', 'Permanent address', WIDE), F('city', 'City'), F('district', 'District'), F('state', 'State'), F('country', 'Country'), F('pincode', 'Pin code', { type: 'pin' })]],
  ['Family and guardian', [F('fathername', "Father's name"), F('fathermobile', "Father's mobile", PHONE), F('mothername', "Mother's name"), F('mothermobile', "Mother's mobile", PHONE), F('guardianname', "Guardian's name"), F('guardianmobile', "Guardian's mobile", PHONE), F('guardianemail', "Guardian's email", { type: 'email' }), F('annualincome', 'Annual income', { type: 'number' })]],
  ['Class and admission', [F('academicyear', 'Academic year', { need: true, list: 'academicyears', cls: true }), F('program', 'Program', { need: true, list: 'programs', cls: true }), lock('programcode', 'Program code', 'Follows the program'), F('semester', 'Semester', { need: true, list: 'semesters', cls: true }), F('section', 'Section', { list: 'sections', cls: true }), F('rollno', 'Roll no'), F('admissionyear', 'Admission year', { need: true, list: 'academicyears', cls: true }), F('regulation', 'Regulation', { list: 'regulations', cls: true }), F('institution', 'Institution', { list: 'institutions', cls: true }), F('quota', 'Quota', { list: 'quotas' }), F('feecategory', 'Fee category', { list: 'feecategories' }), F('joiningdate', 'Joining date', { type: 'day' }), F('isfinalyear', 'Final year', YES), F('scholarnumber', 'Scholar number'), F('department', 'Department'), F('degree', 'Degree')]],
  ['Subjects', [F('Major', 'Major'), F('Minor', 'Minor'), F('AEC', 'AEC'), F('SEC', 'SEC'), F('VAC', 'VAC'), F('IDC', 'IDC'), F('MDC', 'MDC'), F('minorsub', 'Minor subject'), F('vocationalsub', 'Vocational subject'), F('mdcsub', 'MDC subject'), F('othersub', 'Other subjects'), F('specialization1', 'Specialization 1'), F('specialization2', 'Specialization 2'), F('Mediumofinstruction', 'Medium of instruction')]],
  ['Eligibility and scholarship', [F('eligibilityname', 'Eligibility'), F('merit', 'Merit'), F('obtain', 'Marks obtained', { type: 'number', number: true }), F('bonus', 'Bonus marks', { type: 'number', number: true }), F('weightage', 'Weightage', { type: 'number', number: true }), F('scholarship', 'Scholarship'), F('freeshipcardholder', 'Freeship card holder', YES), F('ncctype', 'NCC or NSS'), F('samestate', 'Same state'), F('comments', 'Comments', WIDE)]],
  ['Login and record', [lock('regno', 'Reg no', 'Fees, marks and attendance are saved with the Reg no, so it stays as it is'), lock('email', 'Email (login)', 'This is the login of the student, so it stays as it is'), lock('googleemail', 'Google login email', 'This is a login of the student'), lock('grno', 'GR no', 'Change this in Student GR'), lock('gradddate', 'GR add date', 'Change this in Student GR', { type: 'day' }), lock('status1', 'Status', 'Set by the admission pages'), lock('profileapprovalstatus', 'Profile approval', 'Set by the profile approval page'), lock('profileapprovalcomments', 'Approval comments', 'Set by the profile approval page'), lock('lastlogin', 'Last login', 'Saved by the system', { type: 'day' }), lock('addedby', 'Added by', 'Saved by the system')]]
];
const FIELDS = new Map(GROUPS.flatMap(g => g[1]).map(f => [f.key, f])), EDIT = [...FIELDS.values()].filter(f => !f.readonly), CLASS = EDIT.filter(f => f.cls).map(f => f.key);
const none = v => !text(v) || /^na$/i.test(text(v)), YEARONE = /^\d{4}-\d{2}-\d{2}$/;
const valueOf = (u, f) => (f.key === 'dob' ? M.valueOf(u, f) : f.type === 'day' ? M.dayOf(u[f.key]) : f.cls && none(u[f.key]) ? '' : text(u[f.key]));
const labelOf = (u, lists) => { const hit = lists.programs.filter(p => key(p.programcode) === key(u.programcode)); return (hit.find(p => key(p.program) === key(u.program)) || hit[0])?.label || text(u.program) || text(u.programcode); };
function optionsOf(f, u, lists) {
  if (!f.list) return f.options; if (f.list === 'programs') return lists.programs.map(p => p.label); if (f.list === 'sections') return masters.uniq(lists.sections.map(s => s.section)); return lists[f.list] || [];
}
// What the page shows. An old value that has left its master stays in the list, so it is not lost.
const profile = (u, lists) => GROUPS.map(([title, fields]) => ({ title, fields: fields.map(({ list, cls, unique, number, ...f }) => { const own = FIELDS.get(f.key), value = f.key === 'program' ? labelOf(u, lists) : valueOf(u, own), options = optionsOf(own, u, lists); return { ...f, ...(cls ? { cls } : {}), ...(f.type === 'date' && value && !YEARONE.test(value) ? { type: undefined } : {}), value, ...(options ? { options: value && !options.some(o => key(o) === key(value)) ? [value, ...options] : options } : {}) }; }) }));
// Checks only what was sent. keep: an empty value (an empty Excel cell) keeps the present one.
// Returns set and unset for the user record, and one message for each wrong field.
function changes(input, u, lists, keep) {
  const errors = {}, set = {}, unset = {}, plain = {}, cls = {};
  for (const [k, raw] of Object.entries(input && typeof input === 'object' && !Array.isArray(input) ? input : {})) {
    const f = FIELDS.get(k); if (!f || f.readonly) { if (!keep) errors[k] = f?.note || 'This cannot be changed here'; continue; } const v = text(['string', 'number'].includes(typeof raw) ? raw : ''); if (keep && !v) continue;
    if (f.cls) { const now = k === 'program' ? labelOf(u, lists) : valueOf(u, f); if (v === now) continue; if (!v && f.need) errors[k] = `Choose the ${f.label.toLowerCase()}`; else cls[k] = v; }
    else if (f.type === 'day') { const d = M.day(v); if (d === null) errors[k] = 'This is not a valid date'; else if (d !== valueOf(u, f)) { if (d) set[k] = new Date(`${d}T00:00:00.000Z`); else unset[k] = 1; } }
    else if (f.type === 'abc') { const n = v.replace(/[\s-]/g, ''); if (v === valueOf(u, f)) continue; if (n && !/^\d{12}$/.test(n)) errors[k] = 'Enter 12 digits'; else set[k] = n; }
    else if (f.list) { if (v === valueOf(u, f)) continue; const hit = v ? optionsOf(f, u, lists).find(o => key(o) === key(v)) : ''; if (v && !hit) errors[k] = `Choose the ${f.label.toLowerCase()} from the list`; else set[k] = hit; }
    else plain[k] = raw;
  }
  const p = M.profileChanges(plain, u, lists.categories, keep, FIELDS); Object.assign(errors, p.errors); Object.assign(set, p.set);
  for (const f of EDIT) if (f.number && f.key in set) { if (set[f.key] === '') { delete set[f.key]; unset[f.key] = 1; } else set[f.key] = Number(set[f.key]); }
  if (set.dob !== undefined && !errors.dob) { if (set.dob) set.birthdate = new Date(`${set.dob}T00:00:00.000Z`); else unset.birthdate = 1; }
  if (Object.keys(cls).length) {
    const moved = ['program', 'semester'].some(k => k in cls), now = { ...Object.fromEntries(CLASS.map(k => [k, valueOf(u, FIELDS.get(k))])), programcode: text(u.programcode) }, want = { ...now, ...cls }; if ('program' in cls) want.programcode = '';
    const only = [...Object.keys(cls), ...(moved ? ['section'] : [])], r = masters.check(want, lists, only);
    for (const [k, m] of Object.entries(r.errors)) if (!errors[k]) errors[k] = k === 'section' && !('section' in cls) ? 'This section is not in Section master for the new class. Choose the section again.' : m;
    for (const k of Object.keys(cls)) set[k] = k === 'section' && !r.value[k] ? 'NA' : r.value[k]; if ('program' in cls && !errors.program) set.programcode = r.value.programcode;
  }
  for (const k of Object.keys(errors)) { delete set[k]; delete unset[k]; }
  return { set, unset, errors, changed: EDIT.filter(f => f.key in set || f.key in unset).map(f => f.label), moved: ['academicyear', 'program', 'semester'].some(k => k in set) };
}
const NEEDED = ['phone', 'gender', 'dob', 'category', 'address', 'fathername', 'fathermobile', 'aadhar', 'rollno', 'photo'];
const missing = u => NEEDED.filter(k => none(k === 'dob' ? u.dob || (u.birthdate ? 'x' : '') : u[k])).map(k => (k === 'photo' ? 'Photo' : FIELDS.get(k).label));

/* ---------- Daily Sessions ---------- */
function session(b = {}, s, old) {
  const errors = {}, value = M.who(errors, b, s, old), from = M.day(b.startdate), to = M.day(b.enddate);
  if (!from) errors.startdate = from === null ? 'Start date is not a valid date' : 'Enter the start date'; if (!to) errors.enddate = to === null ? 'End date is not a valid date' : 'Enter the end date'; else if (from && to < from) errors.enddate = 'End date is before the start date'; else if (from && M.daysBetween(from, to) > 366) errors.enddate = 'A session can have at most 366 days';
  return { value: { ...value, startdate: from || '', enddate: to || '', days: from && to && to >= from ? M.daysBetween(from, to) : 0, comments: M.words(errors, 'comments', b.comments, 1000) }, errors };
}
module.exports = { GROUPS, FIELDS, EDIT, CLASS, profile, changes, missing, session, valueOf, none, text, key, semKey };
