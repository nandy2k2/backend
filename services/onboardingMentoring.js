// Rules of Query, Assign mentorship, Social detail, Student Health History, Student meeting and Student counselling.
const crypto = require('crypto'), D = require('./onboardingDesk'), { semKey } = require('./examConductRules'), { text, key, uniq } = D;
const LEVEL = ['Need to improve', 'Average', 'Good'], PERSONALITY = ['Introvert', 'Extrovert'], TEMPER = ['Peaceful', 'Aggressive'], STRESSORS = ['Academic', 'Personal Health', 'Social Media', 'Friends', 'Finances', 'Expectations', 'Family', 'Competitions', 'Relationships'], TEST = ['Not tested', 'Negative', 'Carrier', 'Positive'], YESNO = ['No', 'Yes'], STATE = ['Active', 'Not active'];
const long = v => (typeof v === 'string' ? v.trim() : ''), sample = v => /^sample/i.test(v), hash = v => crypto.createHash('sha1').update(key(v)).digest('hex');
const sameClass = (s, b) => key(s.academicyear) === key(b.academicyear) && key(s.programcode) === key(b.programcode) && semKey(s.semester) === semKey(b.semester) && (!text(b.section) || key(s.section) === key(b.section));
const words = (e, f, v, max, need) => { const s = long(typeof v === 'number' ? String(v) : v); if (!s) { if (need) e[f] = need; } else if (s.length > max) e[f] = `Use at most ${max} letters`; else if (sample(s)) e[f] = 'This is the sample row. Replace it with your own data.'; return s; };
const pick = (e, f, v, list, need) => { const s = text(v), hit = list.find(x => key(x) === key(s)) || ''; if (s ? !hit : need) e[f] = s ? `Choose ${list.join(', ')}` : need; return hit; };
const count = (e, f, v, max) => { const s = text(v ?? ''); if (!s) return null; if (!/^\d+$/.test(s) || Number(s) > max) { e[f] = `Enter a whole number from 0 to ${max}`; return null; } return Number(s); };
const decimal = (e, f, v, min, max) => { const s = text(v ?? ''); if (!s) return null; const n = Number(s); if (!/^\d+(\.\d+)?$/.test(s) || n < min || n > max) { e[f] = `Enter a number from ${min} to ${max}`; return null; } return Math.round(n * 100) / 100; };
// The date is today when it is empty, and never in the future.
function dateOf(e, v, label, old) { const d = D.day(v); if (d === null) { e.date = `${label} is not a valid date`; return ''; } const x = d || old?.date || D.todayIndia(); if (x > D.todayIndia()) e.date = `${label} cannot be in the future`; return x; }
function who(e, b, s, old) {
  if (!s) e.student = text(b.regno) ? `${text(b.regno)} is not a student` : 'Choose the student'; else if (old && String(s._id) !== old.studentid) e.student = 'The student of a saved record cannot be changed'; else if (!old && text(b.programcode) && !sameClass(s, b)) e.student = 'This student is not in the selected class';
  return { ...(old ? { ...D.scopeOf(old), section: text(old.section) } : s ? { ...D.scopeOf(s), section: text(s.section) } : {}), studentid: s ? String(s._id) : '', student: text(s?.name), regno: text(s?.regno) };
}
function social(b = {}, s, old) {
  const e = {}, v = { ...who(e, b, s, old), date: dateOf(e, b.date, 'Remark date', old), relationshipstatus: pick(e, 'relationshipstatus', b.relationshipstatus, LEVEL, 'Choose the relationship status') };
  for (const f of ['siblings', 'brothers', 'sisters']) v[f] = count(e, f, b[f], 30); v.familymembers = count(e, 'familymembers', b.familymembers, 100);
  if (!e.siblings && !e.brothers && !e.sisters) { const sum = (v.brothers || 0) + (v.sisters || 0); if (v.siblings === null && v.brothers !== null && v.sisters !== null) v.siblings = sum; else if (v.siblings !== null && (sum > v.siblings || (v.brothers !== null && v.sisters !== null && sum !== v.siblings))) e.siblings = `Brothers and sisters add up to ${sum}`; }
  if (v.familymembers === 0) e.familymembers = 'Enter 1 or more';
  for (const f of ['brothersqualification', 'brothersoccupation', 'sistersoccupation', 'facultyrelationship', 'homesickness', 'friendsrelationship']) v[f] = words(e, f, b[f], 300);
  if (v.brothers === 0 && (v.brothersqualification || v.brothersoccupation)) e.brothers = 'Brother details are entered, so this cannot be 0'; if (v.sisters === 0 && v.sistersoccupation) e.sisters = 'Sister details are entered, so this cannot be 0';
  v.personality = pick(e, 'personality', b.personality, PERSONALITY); v.groupproject = pick(e, 'groupproject', b.groupproject, LEVEL); v.temperament = pick(e, 'temperament', b.temperament, TEMPER);
  const asked = uniq((Array.isArray(b.stressors) ? b.stressors : text(b.stressors).split(/[,;]/)).map(text).filter(Boolean)), hits = asked.map(a => STRESSORS.find(x => key(x) === key(a))), bad = asked.filter((a, i) => !hits[i]); if (bad.length) e.stressors = `${bad.join(', ')} is not in the list`; v.stressors = STRESSORS.filter(x => hits.includes(x));
  v.uniquekey = `${v.studentid}|${v.date}`; return { value: v, errors: e };
}
// staff: Map of email to { name, email }.
function health(b = {}, s, staff, old) {
  const e = {}, v = { ...who(e, b, s, old), date: dateOf(e, b.date, 'Entry date', old), bmi: decimal(e, 'bmi', b.bmi, 5, 80), hb: decimal(e, 'hb', b.hb, 1, 25), thalassemia: pick(e, 'thalassemia', b.thalassemia, TEST), hepatitis: pick(e, 'hepatitis', b.hepatitis, TEST), otherproblem: words(e, 'otherproblem', b.otherproblem, 300), hospitalization: pick(e, 'hospitalization', b.hospitalization, YESNO) };
  for (const f of ['bmi', 'hb', 'thalassemia', 'hepatitis', 'otherproblem', 'hospitalization']) v[`${f}remark`] = words(e, `${f}remark`, b[`${f}remark`], 300);
  if (v.hospitalization === 'Yes' && !v.hospitalizationremark) e.hospitalizationremark = 'Enter the reason and dates';
  if (![v.bmi, v.hb].some(x => x !== null) && !['thalassemia', 'hepatitis', 'otherproblem', 'hospitalization'].some(f => v[f]) && !Object.keys(e).length) e.bmi = 'Enter at least one health detail';
  const mail = key(b.teacheremail), t = staff.get(mail) || (old && mail === key(old.teacheremail) ? { name: old.teacher, email: old.teacheremail } : null); if (!t) e.teacheremail = mail ? `${text(b.teacheremail)} is not an active user` : 'Choose the teacher'; else Object.assign(v, { teacher: t.name, teacheremail: t.email });
  v.status = pick(e, 'status', text(b.status) || 'Active', STATE); v.uniquekey = `${v.studentid}|${v.date}`; return { value: v, errors: e };
}
function meeting(b = {}, s, old) {
  const e = {}, v = { ...who(e, b, s, old), rollno: text(old ? old.rollno : s?.rollno), date: dateOf(e, b.date, 'Meeting date', old), note: words(e, 'note', b.note, 1000, 'Enter the note'), suggestion: words(e, 'suggestion', b.suggestion, 1000) }, n = D.day(b.nextdate);
  if (n === null) e.nextdate = 'Next date is not a valid date'; else if (n && n <= v.date) e.nextdate = 'Next date must be after the meeting date'; v.nextdate = n || ''; v.uniquekey = `${v.studentid}|${v.date}|${hash(v.note)}`; return { value: v, errors: e };
}

/* ---------- what the reports show ---------- */
const LABELS = {
  social: [['relationshipstatus', 'Relationship status'], ['siblings', 'Siblings'], ['brothers', 'Brothers'], ['brothersqualification', "Brothers' qualification"], ['brothersoccupation', "Brothers' occupation"], ['sisters', 'Sisters'], ['sistersoccupation', "Sisters' occupation"], ['familymembers', 'Family members'], ['personality', 'Personality'], ['facultyrelationship', 'Relationship with faculty'], ['homesickness', 'Home sickness'], ['groupproject', 'Group projects'], ['friendsrelationship', 'Friends and peers'], ['temperament', 'Temperament'], ['stressors', 'Stressors']],
  health: [['bmi', 'BMI'], ['hb', 'Hb'], ['thalassemia', 'Thalassemia'], ['hepatitis', 'Hepatitis'], ['otherproblem', 'Other health problem'], ['hospitalization', 'Hospitalization']].flatMap(([k, l]) => [[k, l], [`${k}remark`, `${l} remark`]]).concat([['teacher', 'Teacher'], ['status', 'Status']]),
  meeting: [['note', 'Note'], ['suggestion', 'Suggestion'], ['nextdate', 'Next date']], remark: [['remark', 'Remark']]
};
const TYPE = { social: 'Social detail', health: 'Health history', meeting: 'Meeting', remark: 'Remark' };
const entry = (kind, r) => ({ _id: `${kind}-${r._id}`, type: TYPE[kind], date: r.date, studentid: r.studentid, student: r.student, regno: r.regno, section: text(r.section), username: text(r.username), details: LABELS[kind].map(([k, l]) => [l, Array.isArray(r[k]) ? r[k].join(', ') : k === 'nextdate' && r[k] ? r[k].split('-').reverse().join('/') : String(r[k] ?? '')]).filter(d => d[1]) });

/* ---------- Student counselling: the student's own record ---------- */
const F = (k, label, o = {}) => ({ key: k, label, ...o }), PHONE = { type: 'phone' }, FIXED = { readonly: true };
const PROFILE = [
  ['Personal details', [F('name', 'Name', { need: true }), F('gender', 'Gender', { options: ['Male', 'Female', 'Other'] }), F('dob', 'Date of birth', { type: 'date' }), F('category', 'Category', { options: [] }), F('nationality', 'Nationality'), F('aadhar', 'Aadhaar number', { type: 'aadhar' }), F('pan', 'PAN', { type: 'pan' }), F('abcid', 'ABC ID'), F('isdisabled', 'Person with disability', { options: ['Yes', 'No'] })]],
  ['Contact', [F('phone', 'Mobile', { need: true, ...PHONE }), F('contact', 'Other contact number', PHONE), F('address', 'Address', { wide: true }), F('presentaddress', 'Present address', { wide: true }), F('permanentaddress', 'Permanent address', { wide: true }), F('city', 'City'), F('district', 'District'), F('state', 'State'), F('country', 'Country'), F('pincode', 'Pin code', { type: 'pin' })]],
  ['Family and guardian', [F('fathername', "Father's name"), F('fathermobile', "Father's mobile", PHONE), F('mothername', "Mother's name"), F('mothermobile', "Mother's mobile", PHONE), F('guardianname', "Guardian's name"), F('guardianmobile', "Guardian's mobile", PHONE), F('guardianemail', "Guardian's email", { type: 'email' }), F('annualincome', 'Annual income', { type: 'number' })]],
  ['Studies', [F('rollno', 'Roll no'), F('scholarnumber', 'Scholar number'), F('Major', 'Major'), F('Minor', 'Minor'), F('Mediumofinstruction', 'Medium of instruction'), F('eligibilityname', 'Eligibility'), F('scholarship', 'Scholarship'), F('ncctype', 'NCC or NSS'), F('skills', 'Skills', { wide: true }), F('comments', 'Comments', { wide: true })]],
  ['Class and login (view only)', [F('regno', 'Reg no', FIXED), F('email', 'Email', FIXED), F('academicyear', 'Academic year', FIXED), F('program', 'Program', FIXED), F('programcode', 'Program code', FIXED), F('semester', 'Semester', FIXED), F('section', 'Section', FIXED), F('admissionyear', 'Admission year', FIXED), F('regulation', 'Regulation', FIXED), F('quota', 'Quota', FIXED), F('grno', 'GR no', FIXED)]]
];
const FIELDS = new Map(PROFILE.flatMap(g => g[1]).map(f => [f.key, f])), phone = v => v.replace(/[\s()-]/g, '');
const birth = u => { const raw = text(u.dob); return raw ? D.day(raw) || raw : D.dayOf(u.birthdate); };
const valueOf = (u, f) => (f.key === 'dob' ? birth(u) : text(u[f.key]));
const profile = (u, categories) => PROFILE.map(([title, fields]) => ({ title, fields: fields.map(f => { const value = valueOf(u, f), options = f.key === 'category' ? categories : f.options; return { ...f, ...(f.type === 'date' && value && !D.day(value) ? { type: undefined } : {}), value, ...(options ? { options: value && !options.some(o => key(o) === key(value)) ? [value, ...options] : options } : {}) }; }) }));
// Only the fields that were sent are checked and saved. An unchanged old value is never refused.
function profileChanges(b = {}, u, categories, keep, fields = FIELDS) {
  const e = {}, set = {};
  for (const [k, raw] of Object.entries(b && typeof b === 'object' ? b : {})) {
    const f = fields.get(k); if (!f || f.readonly) { if (!keep) e[k] = 'This cannot be changed here'; continue; } let v = text(['string', 'number'].includes(typeof raw) ? raw : ''); if ((keep && !v) || v === valueOf(u, f)) continue;
    if (!v) { if (f.need) e[k] = `Enter the ${f.label.toLowerCase()}`; else set[k] = ''; continue; }
    if (v.length > (f.wide ? 500 : 150)) e[k] = `Use at most ${f.wide ? 500 : 150} letters`; else if (sample(v)) e[k] = 'Replace the sample value';
    else if (f.type === 'phone') { v = phone(v); if (!/^\+?\d{10,15}$/.test(v)) e[k] = 'Enter 10 to 15 digits'; }
    else if (f.type === 'email') { v = v.toLowerCase(); if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v)) e[k] = 'Enter a valid email'; }
    else if (f.type === 'aadhar') { v = v.replace(/[\s-]/g, ''); if (!/^\d{12}$/.test(v)) e[k] = 'Enter 12 digits'; }
    else if (f.type === 'pan') { v = v.toUpperCase(); if (!/^[A-Z]{5}\d{4}[A-Z]$/.test(v)) e[k] = 'PAN is like ABCDE1234F'; }
    else if (f.type === 'pin') { if (!/^[A-Za-z0-9 -]{4,10}$/.test(v)) e[k] = 'Enter a valid pin code'; }
    else if (f.type === 'number') { const n = D.number(v); if (!(n >= 0)) e[k] = 'Enter 0 or more'; else v = String(n); }
    else if (f.type === 'date') { const d = D.day(v), t = D.todayIndia(); if (!d) e[k] = 'This is not a valid date'; else if (d >= t) e[k] = 'Date of birth must be in the past'; else v = d; }
    else { const options = k === 'category' ? categories : f.options; if (options) { const hit = options.find(o => key(o) === key(v)); if (!hit) e[k] = k === 'category' ? 'Choose a category from Category master' : `Choose ${options.join(', ')}`; else v = hit; } }
    set[k] = v;
  }
  return { set, errors: e };
}
module.exports = { ...D, who, LEVEL, PERSONALITY, TEMPER, STRESSORS, TEST, YESNO, STATE, TYPE, FIELDS, semKey, sameClass, words, social, health, meeting, entry, profile, profileChanges, valueOf };
