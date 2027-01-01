// Conduct Examination > Examroll edit 3. The rules of this page only: values are checked for themselves (required, allowed values,
// dates, numbers, repeated entries of the exam roll). No other page or master is read.
const { text, key } = require('./staffGuard');
const TYPES = ['Major', 'Minor', 'IDC', 'MDC', 'AEC', 'SEC', 'VAC'], PAPERS = ['Theory', 'Practical', 'Lab', 'Viva'], YES = ['Yes', 'No'];
// [field, label, section, { required, options, kind, max, single }]. single: a value of one entry, so it is not offered for many entries together.
const FIELDS = [
  ['academicyear', 'Academic Year', 'exam', { required: 1 }], ['exam', 'Exam', 'exam', { required: 1 }], ['examcode', 'Exam Code', 'exam', { required: 1 }], ['regulation', 'Regulation', 'exam', { required: 1 }], ['examdate', 'Exam Date', 'exam', { kind: 'date' }], ['examslot', 'Exam Slot', 'exam'], ['batch', 'Batch', 'exam'],
  ['program', 'Program', 'course'], ['programcode', 'Program Code', 'course', { required: 1 }], ['semester', 'Semester', 'course', { required: 1 }], ['course', 'Course', 'course', { required: 1 }], ['coursecode', 'Course Code', 'course', { required: 1 }], ['coursemastercode', 'Master Course Code', 'course'], ['subject', 'Subject', 'course'], ['type', 'Type', 'course', { required: 1, options: TYPES }], ['papertype', 'Paper Type', 'course', { options: PAPERS }], ['coursetype', 'Course Type', 'course'], ['subjecttype', 'Subject Type', 'course'],
  ['student', 'Student', 'student', { required: 1, single: 1 }], ['regno', 'Reg No', 'student', { required: 1, single: 1 }], ['email', 'Email', 'student', { kind: 'email', single: 1 }], ['phone', 'Phone', 'student', { single: 1 }], ['section', 'Section', 'student'], ['examsection', 'Exam Section', 'student'],
  ['campus', 'Campus', 'seat'], ['building', 'Building', 'seat'], ['examroom', 'Exam Room', 'seat'], ['blockno', 'Block No', 'seat'], ['roomseat', 'Room Seat', 'seat', { upper: 1, single: 1 }], ['seatno', 'Seat No', 'seat', { single: 1 }], ['examseatno', 'Unique Exam Seat Id', 'seat', { single: 1 }], ['shortbarcode', 'Short Barcode', 'seat', { upper: 1, single: 1 }],
  ['applied', 'Applied', 'status', { options: YES, must: 1 }], ['admitcardeligible', 'Admit Card Eligible', 'status', { options: YES, must: 1 }], ['eligibilityreason', 'Eligibility Reason', 'status', { max: 500 }], ['attended', 'Attended', 'status', { options: YES, must: 1 }], ['attendancepercent', 'Attendance Percent', 'status', { kind: 'percent' }], ['attendance', 'Attendance Eligibility', 'status', { options: YES }], ['fees', 'Fees Eligibility', 'status', { options: YES }], ['disciplinary', 'Disciplinary Eligibility', 'status', { options: YES }], ['atkt', 'ATKT', 'status', { options: YES }], ['noofbacklogs', 'No Of Backlogs', 'status', { kind: 'whole' }],
  ['paymentstatus', 'Payment Status', 'other', { options: ['Unlinked', 'Unpaid', 'Partially Paid', 'Paid', 'Waived'], must: 1 }], ['ledgerfeeid', 'Ledger Fee Id', 'other', { max: 500 }], ['ufm', 'UFM', 'other', { options: ['Flagged', 'Confirmed'] }], ['ufmreason', 'UFM Reason', 'other', { max: 500 }], ['ufmdetails', 'UFM Details', 'other', { max: 2000 }], ['answerbooklink', 'Answer Book Link', 'other', { kind: 'link', max: 2000 }], ['remarks', 'Remarks', 'other', { max: 2000 }]
].map(([name, label, section, x = {}]) => ({ name, label, section, ...x }));
const BY = new Map(FIELDS.map(f => [f.name, f])), IDENTITY = ['academicyear', 'regulation', 'examcode', 'programcode', 'semester', 'coursecode', 'regno'], DEFAULTS = { type: 'Major', applied: 'Yes', admitcardeligible: 'Yes', attended: 'No', paymentstatus: 'Unlinked', noofbacklogs: 0 };
const real = (y, m, d) => { const x = new Date(Date.UTC(y, m - 1, d)); return x.getUTCFullYear() === y && x.getUTCMonth() === m - 1 && x.getUTCDate() === d && y > 1950 && y < 2100 ? x.toISOString().slice(0, 10) : ''; };
// Excel gives a date cell as a day number; typed dates are day first.
function dateOf(v) { const t = text(v); let m; if (/^\d{5}(\.\d+)?$/.test(t)) return new Date(Math.round((Math.floor(Number(t)) - 25569) * 864e5)).toISOString().slice(0, 10); if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})(T.*)?$/.exec(t))) return real(+m[1], +m[2], +m[3]); if ((m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(t))) return real(+m[3], +m[2], +m[1]); return ''; }
// One value: { value } or { error }.
function clean(name, raw) {
  const f = BY.get(name); if (!f) return { error: 'This field cannot be changed' }; if (raw !== null && raw !== undefined && !['string', 'number'].includes(typeof raw)) return { error: 'Invalid value' };
  const t = text(raw); if (!t) return f.required || f.must ? { error: `${f.label} is required` } : { value: f.kind === 'percent' ? null : f.kind === 'whole' ? 0 : '' };
  if (f.options) { const o = f.options.find(x => key(x) === key(t)); return o ? { value: o } : { error: `${f.label} must be ${f.options.join(', ')}` }; }
  if (t.length > (f.max || 200)) return { error: `Use at most ${f.max || 200} characters` };
  if (f.kind === 'date') { const d = dateOf(t); return d ? { value: d } : { error: 'Enter a real date, for example 15/12/2026' }; }
  if (f.kind === 'whole') { const n = Number(t); return Number.isInteger(n) && n >= 0 && n <= 200 ? { value: n } : { error: 'Enter a whole number from 0 to 200' }; }
  if (f.kind === 'percent') { const n = Number(t.replace(/%$/, '')); return Number.isFinite(n) && n >= 0 && n <= 100 ? { value: n } : { error: 'Enter a number from 0 to 100' }; }
  if (f.kind === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t)) return { error: 'Enter a valid email' };
  if (f.kind === 'link' && !/^https?:\/\/\S+$/i.test(t)) return { error: 'The link must start with http:// or https://' };
  return { value: f.upper ? t.toUpperCase() : t };
}
const show = v => (v === null || v === undefined ? '' : text(v));
// The fields of raw that differ from the entry. An old value that is not valid now does not block the others, because it is not sent or not changed.
function changesOf(entry, raw, { blankKeeps = false } = {}) { const set = {}, errors = {}; for (const f of FIELDS) { if (!Object.hasOwn(raw, f.name) || (blankKeeps && !show(raw[f.name]))) continue; if (show(raw[f.name]) === show(entry[f.name])) continue; const r = clean(f.name, raw[f.name]); if (r.error) errors[f.name] = r.error; else if (show(r.value) !== show(entry[f.name])) set[f.name] = r.value; } return { set, errors }; }
function newEntry(raw) { const doc = {}, errors = {}; for (const f of FIELDS) { const given = show(raw[f.name]) ? raw[f.name] : DEFAULTS[f.name] ?? '', r = clean(f.name, given); if (r.error) errors[f.name] = r.error; else if (r.value !== '' && r.value !== null) doc[f.name] = r.value; } return { doc, errors }; }
const identity = r => IDENTITY.map(f => key(r[f])).join('|'), paper = r => key(r.papertype || r.coursetype || r.subjecttype);
// Two entries with the same identity are the same entry, unless both were added by Examroll 2 for different papers.
const clash = (a, b) => identity(a) === identity(b) && !(text(a.uploadtypekey) && text(b.uploadtypekey) && paper(a) !== paper(b));
module.exports = { FIELDS, BY, IDENTITY, DEFAULTS, clean, changesOf, newEntry, identity, clash, dateOf, show };
