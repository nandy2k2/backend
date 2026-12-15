const text = value => typeof value === 'string' ? value.trim() : typeof value === 'number' ? String(value) : '';
const assessmentFields = ['component', 'regulation', 'program', 'programcode', 'status'];
const applicantFields = ['name', 'email', 'phone', 'applicationid', 'applicationnumber', 'programapplied', 'programcode', 'category', 'gender', 'formid', 'applicationstatus', 'enrollmentstatus', 'paymentstatus', 'country_form', 'state_form', 'district_form'];
const exams = ['IIT JEE', 'JEE Main', 'JEE Advanced', 'NEET UG', 'NEET PG', 'CUET UG', 'CUET PG', 'CAT', 'CMAT', 'MAT', 'XAT', 'NMAT', 'SNAP', 'GATE', 'CLAT', 'AILET', 'NATA', 'BITSAT', 'VITEEE', 'SRMJEEE', 'COMEDK UGET', 'KCET', 'MHT CET', 'WBJEE', 'KEAM', 'AP EAPCET', 'TS EAPCET'];
const headers = ['applicationrecordid', 'applicationnumber', 'applicationid', 'applicantname', 'applicantemail', 'competitiveexam', 'marks'];
const escape = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const literal = value => ({ $literal: value });
function filters(list, fields) {
  if (list === undefined) return [];
  if (!Array.isArray(list) || list.length > 30) throw Error('Use at most 30 filters');
  return list.map(f => {
    if (!fields.includes(f?.field) || !['equals', 'contains', 'in'].includes(f.operator)) throw Error('Invalid filter field or operator');
    if (f.operator === 'in') {
      if (!Array.isArray(f.values) || !f.values.length || f.values.length > 100 || f.values.some(v => typeof v !== 'string' || v.length > 300)) throw Error('Select valid filter values');
      return { [f.field]: { $in: f.values } };
    }
    if (typeof f.value !== 'string' || f.value.length > 300) throw Error('Enter a valid filter value');
    return { [f.field]: f.operator === 'equals' ? f.value : { $regex: escape(f.value), $options: 'i' } };
  });
}
function year(value) { const y = text(value); if (!y || y.length > 100) throw Error('Select an academic year'); return y; }
const applicationKey = app => text(app.applicationid) || String(app._id);
const scope = (a, c) => ({ colid: Number(a.colid), academicyear: c.academicyear, regulation: c.regulation || '', programcode: c.programcode });
const appScope = (a, c) => ({ colid: Number(a.colid), academicyear: c.academicyear, programcode: c.programcode });
function amount(value, maximum) {
  if (!['number', 'string'].includes(typeof value) || text(value) === '' || !Number.isFinite(Number(value)) || !Number.isFinite(Number(maximum)) || Number(maximum) < 0 || Number(value) < 0 || Number(value) > Number(maximum)) throw Error(`Marks must be between 0 and ${maximum}`);
  return Number(value);
}
function exam(value) { const name = text(value); if (!name || name.length > 150) throw Error('Select or enter a competitive exam'); return name; }
function index(apps, field, transform = text) {
  const map = new Map(); for (const app of apps) { const k = transform(app[field]); if (!k) continue; map.set(k, [...(map.get(k) || []), app]); } return map;
}
function prepare(rows, apps, identities, component, defaultExam) {
  if (!Array.isArray(rows) || !rows.length || rows.length > 20000) throw Error('Provide between 1 and 20,000 rows');
  const keys = index(identities, 'applicationid');
  // Include the same fallback used by the existing Entrance marks/report pages.
  const legacyCounts = new Map(); for (const app of identities) { const k = applicationKey(app); legacyCounts.set(k, (legacyCounts.get(k) || 0) + 1); }
  const maps = { applicationrecordid: index(apps.map(a => ({ ...a, applicationrecordid: String(a._id) })), 'applicationrecordid'), applicationnumber: index(apps, 'applicationnumber'), applicationid: keys, applicantemail: index(apps, 'email', v => text(v).toLowerCase()) };
  const allowed = new Map(apps.map(a => [String(a._id), a])), seen = new Set(), accepted = [], errors = [];
  rows.forEach((row, i) => {
    try {
      if (!row || typeof row !== 'object' || Array.isArray(row)) throw Error('Invalid row');
      const field = ['applicationrecordid', 'applicationnumber', 'applicationid', 'applicantemail'].find(k => text(row[k]));
      if (!field) throw Error('Provide Application Record ID, Application No, Application ID or email');
      const key = field === 'applicantemail' ? text(row[field]).toLowerCase() : text(row[field]);
      const matches = (maps[field].get(key) || []).filter(a => allowed.has(String(a._id)));
      if (matches.length !== 1) throw Error(matches.length ? 'Applicant is ambiguous; use Application Record ID' : 'Applicant not found for the selected year, assessment program and filters');
      const app = allowed.get(String(matches[0]._id));
      if (legacyCounts.get(applicationKey(app)) !== 1) throw Error('Application ID is duplicated in this year/program; correct it before entering entrance marks');
      // When supplied, secondary identifiers must describe the same application.
      for (const f of ['applicationrecordid', 'applicationnumber', 'applicationid', 'applicantemail']) {
        const expected = f === 'applicationrecordid' ? String(app._id) : f === 'applicantemail' ? app.email : app[f];
        if (text(row[f]) && (f === 'applicantemail' ? text(row[f]).toLowerCase() !== text(expected).toLowerCase() : text(row[f]) !== text(expected))) throw Error(`Conflicting ${f}`);
      }
      const marks = amount(row.marks, component.maxmarks), competitiveexam = exam(text(row.competitiveexam) || defaultExam);
      if (seen.has(String(app._id))) throw Error('Duplicate applicant in upload; only the first valid row is used');
      seen.add(String(app._id)); accepted.push({ app, marks, competitiveexam, row: i + 2 });
    } catch (e) { errors.push({ row: i + 2, identifier: text(row?.applicationrecordid || row?.applicationnumber || row?.applicationid || row?.applicantemail), message: e.message }); }
  });
  return { accepted, errors };
}
function operation(a, c, entry, now = new Date()) {
  const s = scope(a, c), app = entry.app;
  const item = { componentid: String(c._id), component: c.component, maxmarks: Number(c.maxmarks), marks: entry.marks, competitiveexam: entry.competitiveexam, competitivemarksupdatedby: a.email, competitivemarksupdatedat: now };
  return { updateOne: { filter: { ...s, applicationid: applicationKey(app) }, update: [
    { $set: { ...Object.fromEntries(Object.entries({ ...s, applicationid: applicationKey(app), applicationnumber: app.applicationnumber || '', applicantname: app.name || '', applicantemail: app.email || '', category: app.category || '', program: app.programapplied || c.program || '', user: a.email, username: a.name }).map(([k, v]) => [k, literal(v)])),
      marks: { $concatArrays: [{ $filter: { input: { $ifNull: ['$marks', []] }, as: 'm', cond: { $ne: ['$$m.componentid', literal(String(c._id))] } } }, literal([item])] },
      createdAt: { $ifNull: ['$createdAt', literal(now)] }, updatedAt: literal(now) } },
    { $set: { totalmarks: { $sum: { $map: { input: '$marks', as: 'm', in: { $ifNull: ['$$m.marks', 0] } } } } } }
  ], upsert: true, timestamps: false } };
}
const removePipeline = id => [
  { $set: { marks: { $filter: { input: { $ifNull: ['$marks', []] }, as: 'm', cond: { $ne: ['$$m.componentid', literal(String(id))] } } }, updatedAt: literal(new Date()) } },
  { $set: { totalmarks: { $sum: { $map: { input: '$marks', as: 'm', in: { $ifNull: ['$$m.marks', 0] } } } } } }
];
module.exports = { text, assessmentFields, applicantFields, exams, headers, filters, year, scope, appScope, applicationKey, amount, exam, prepare, operation, removePipeline };
