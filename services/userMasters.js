// User management dashboard > Masters: the lists behind the dropdowns of users, students and programs, in one place.
// They are the same records as University setup, Section master, Category master and Quota master, so every screen shares them.
// One check is used for the popup, the edit and the Excel upload.
const mongoose = require('mongoose'), User = require('../Models/user'), M = require('./studentMasters'), Drop = require('./feeDropdowns');
const Institution = require('../Models/academicmasterinstitutionds'), OldInstitution = require('../Models/institutions'), Faculty = require('../Models/academicmasterfacultyds'), Department = require('../Models/academicmasterdepartmentds'), Designation = require('../Models/academicdesignationds');
const Program = require('../Models/mprograms'), Regulation = require('../Models/regulationmasterds'), Semester = require('../Models/semestermasterds'), Section = require('../Models/sectionmasterds'), Category = require('../Models/studentcategoryds'), { Master } = require('../Models/feeconfigurationnewds');
const word = M.text, low = M.key, { natural } = M, plural = (n, w, m = `${w}s`) => `${n} ${n === 1 ? w : m}`;
const fail = (message, status = 400, errors) => Object.assign(Error(message), { status, ...(errors ? { errors } : {}) });
const STATUS = { field: 'status', yes: 'Active', no: 'Inactive' }, YESNO = { field: 'active', yes: 'Yes', no: 'No' }, STUDENT = { role: /^student$/i };
const f = (key, label, o = {}) => ({ key, label, max: 100, ...o }), note = f('description', 'Description', { max: 200 }), special = s => (/^(na|n\/a|all|any|none|both)$/i.test(s) ? `${s} has a special meaning. Choose another name.` : '');
// fields: from = must be in that master; unique = the fields that make a record different; user = the field on users.
const KINDS = {
  institution: { label: 'Institution', many: 'Institutions', Model: Institution, on: STATUS, unique: ['institution'], user: 'institution', fields: [f('institution', 'Institution', { required: true, max: 150 }), f('institutioncode', 'Institution code', { max: 30 }), f('shortname', 'Short name', { max: 40 }), f('university', 'University', { max: 150 }), f('yearofestablishment', 'Year of establishment', { type: 'year' }), note] },
  faculty: { label: 'Faculty', many: 'Faculties', Model: Faculty, on: STATUS, unique: ['faculty'], fields: [f('faculty', 'Faculty', { required: true }), f('facultycode', 'Faculty code', { max: 30 }), note] },
  department: { label: 'Department', many: 'Departments', Model: Department, on: STATUS, unique: ['institution', 'faculty', 'department'], user: 'department', fields: [f('institution', 'Institution', { required: true, from: 'institution' }), f('faculty', 'Faculty', { required: true, from: 'faculty' }), f('department', 'Department', { required: true }), f('departmentcode', 'Department code', { max: 30 }), note] },
  designation: { label: 'Designation', many: 'Designations', Model: Designation, on: STATUS, unique: ['designation'], user: 'designation', fields: [f('designation', 'Designation', { required: true }), note] },
  program: { label: 'Program', many: 'Programs', Model: Program, unique: ['year', 'programcode'], fields: [f('year', 'Academic year', { required: true, type: 'years' }), f('program', 'Program', { required: true, max: 150 }), f('programcode', 'Program code', { required: true, max: 30 }), f('level', 'Level', { max: 40, suggest: true }), f('type', 'Type', { max: 60, suggest: true }), f('institution', 'Institution', { from: 'institution' }), f('faculty', 'Faculty', { from: 'faculty' }), f('department', 'Department', { from: 'department' }), f('semestertype', 'Semester type', { options: ['Semester', 'Annual', 'Trimester'] }), f('noofsemesters', 'No of semesters', { type: 'number', top: 20 }), f('durationinyear', 'Duration in years', { type: 'number', top: 10, half: true }), f('totalcredits', 'Total credits', { type: 'number', top: 1000, half: true }), f('intakecapacity', 'Intake capacity', { type: 'number', top: 100000 })] },
  regulation: { label: 'Regulation', many: 'Regulations', Model: Regulation, on: { field: 'isactive', yes: 'Yes', no: 'No' }, unique: ['regulation'], user: 'regulation', nouser: true, fields: [f('regulation', 'Regulation', { required: true }), note] },
  semester: { label: 'Semester', many: 'Semesters', Model: Semester, on: STATUS, unique: ['semester'], user: 'semester', fields: [f('semester', 'Semester', { required: true, max: 30 }), note] },
  section: { label: 'Section', many: 'Sections', Model: Section, on: YESNO, unique: ['programcode', 'semester', 'section'], store: 'uniquekey', user: 'section', fields: [f('program', 'Program', { from: 'program' }), f('programcode', 'Program code', { required: true, from: 'program' }), f('semester', 'Semester', { required: true, from: 'semester' }), f('section', 'Section', { required: true, max: 30, bad: s => (/^na$/i.test(s) ? 'NA is not a section' : '') })] },
  category: { label: 'Category', many: 'Categories', Model: Category, on: YESNO, unique: ['category'], store: 'uniquekey', user: 'category', fields: [f('category', 'Category', { required: true, max: 40, bad: special }), note] },
  quota: { label: 'Quota', many: 'Quotas', Model: Master, on: YESNO, unique: ['name'], store: 'key', base: { kind: 'quotas' }, user: 'quota', fields: [f('name', 'Quota', { required: true, max: 60, min: 2, bad: special }), note] }
};
const kindOf = v => { const K = Object.hasOwn(KINDS, word(v)) ? KINDS[word(v)] : null; if (!K) throw fail('Choose a valid list'); return { ...K, kind: word(v) }; };
const where = (K, colid) => ({ colid, ...K.base }), keyOf = (K, v) => K.unique.map(x => low(v[x])).join('|'), nameOf = (K, v) => word(v[K.unique[K.unique.length - 1]]) || '-';
const activeOf = v => (!word(v) || /^(yes|y|active)$/i.test(word(v)) ? 'Yes' : /^(no|n|inactive|not active)$/i.test(word(v)) ? 'No' : '');
const isOn = (K, r) => (!K.on ? 'Yes' : low(r[K.on.field]) === low(K.on.no) ? 'No' : 'Yes');

/* ---------- where each name is used ---------- */
const tally = async (Model, match, fields) => {
  const m = new Map(); for (const r of await Model.aggregate([{ $match: match }, { $group: { _id: Object.fromEntries(fields.map(x => [x, `$${x}`])), n: { $sum: 1 } } }])) { const v = Object.fromEntries(fields.map(x => [x, word(r._id[x])])), k = fields.map(x => low(v[x])).join('|'), o = m.get(k); if (o) o.n += r.n; else m.set(k, { ...v, n: r.n }); } return m;
};
// Returns row => [how many users, text]. parts: [Model, match, fields of the row, fields there, word, plural]
async function usage(kind, colid) {
  const all = { colid }, students = { colid, ...STUDENT };
  if (kind === 'category' || kind === 'quota') { const u = await Drop.used(colid, kind); return r => { const k = low(kind === 'quota' ? r.name : r.category); return [u.students.get(k)?.n || 0, Drop.why(u, k)]; }; }
  const parts = {
    institution: [[User, all, ['institution'], 'user'], [Department, all, ['institution'], 'department'], [Program, all, ['institution'], 'program']], faculty: [[Department, all, ['faculty'], 'department'], [Program, all, ['faculty'], 'program']],
    department: [[User, all, ['department'], 'user'], [Program, all, ['department'], 'program']], designation: [[User, all, ['designation'], 'user']], program: [[User, students, ['programcode'], 'student'], [Section, all, ['programcode'], 'section']],
    regulation: [[User, students, ['regulation'], 'student']], semester: [[User, students, ['semester'], 'student'], [Section, all, ['semester'], 'section']], section: [[User, students, ['programcode', 'semester', 'section'], 'student']]
  }[kind], maps = await Promise.all(parts.map(([Model, match, fields]) => tally(Model, match, fields)));
  return r => { const n = parts.map(([, , fields], i) => maps[i].get(fields.map(x => low(r[x])).join('|'))?.n || 0); return [/user|student/.test(parts[0][3]) ? n[0] : 0, n.map((x, i) => x && plural(x, parts[i][3])).filter(Boolean).join(', ')]; };
}
// Names that users already have but the list does not.
async function missing(kind, colid, rows, c) {
  const K = KINDS[kind]; if (!K.user || kind === 'department') return [];
  const have = new Set(rows.map(r => keyOf(K, r))), out = new Map(), add = (v, n) => { const k = keyOf(K, v), o = out.get(k); if (have.has(k)) return; if (o) o.n += n; else out.set(k, { ...v, n }); }, clean = s => s && s.length <= (K.fields.find(x => x.key === K.unique.at(-1)).max) && !/[|<>]/.test(s) && !/^(na|n\/a|all|any|none|both)$/i.test(s);
  if (kind === 'section') { for (const v of (await tally(User, { colid, ...STUDENT }, ['programcode', 'semester', 'section'])).values()) { const p = c.programs.find(x => low(x.programcode) === low(v.programcode)), semester = c.semester.find(x => low(x) === low(v.semester)); if (p && semester && clean(v.section)) add({ program: p.program, programcode: p.programcode, semester, section: v.section }, v.n); } }
  else {
    const field = K.unique[0], who = kind === 'institution' || kind === 'designation' ? { colid } : { colid, ...STUDENT };
    for (const v of (await tally(User, who, [K.user])).values()) if (clean(v[K.user])) add({ [field]: v[K.user] }, v.n);
    if (kind === 'institution') for (const s of await OldInstitution.distinct('institutionname', { colid })) if (clean(word(s))) add({ institution: word(s) }, 0);
    if (kind === 'category') for (const s of ['General', 'SC', 'ST', 'OBC', 'EWS']) if (!rows.length) add({ category: s }, 0);
  }
  return [...out.values()].sort((a, b) => b.n - a.n || natural(nameOf(K, a), nameOf(K, b))).slice(0, 200);
}

/* ---------- lists for the dropdowns ---------- */
const yearsOf = own => { const list = M.yearList(own), start = Number((/^\d{4}/.exec(M.yearList([])[0]) || [])[0]) + 1, next = `${start}-${String(start + 1).slice(-2)}`; return list.some(y => y.startsWith(String(start))) ? list : [next, ...list]; };
async function choices(colid) {
  const on = { colid, status: { $not: /^inactive$/i } };
  const [institution, faculty, departments, programs, semester] = await Promise.all([Institution.distinct('institution', on), Faculty.distinct('faculty', on), Department.find(on).select('institution faculty department').lean(), Program.find({ colid }).select('year program name programcode level type').lean(), Semester.distinct('semester', on)]);
  return { institution: M.uniq(institution), faculty: M.uniq(faculty), department: M.uniq(departments.map(d => d.department)), departments: departments.map(d => ({ institution: d.institution, faculty: d.faculty, department: d.department })), programs: M.programList(programs), semester: M.uniq(semester), years: yearsOf(programs.map(p => p.year)), level: M.uniq(['UG', 'PG', 'Diploma', 'PhD', ...programs.map(p => p.level)]), type: M.uniq(programs.map(p => p.type)) };
}
const view = (K, r) => ({ _id: String(r._id), ...Object.fromEntries(K.fields.map(x => [x.key, x.type === 'number' ? r[x.key] ?? '' : word(r[x.key]) || (x.key === 'program' && K.kind === 'program' ? word(r.name) : '')])), active: isOn(K, r) });
async function list(colid, name) {
  const K = kindOf(name), [docs, c, use, ins] = await Promise.all([K.Model.find(where(K, colid)).lean(), choices(colid), usage(K.kind, colid), require('../Models/insdetails').findOne({ colid }).select('institutionname logolink address').lean()]);
  const rows = docs.map(d => { const r = view(K, d), [n, used] = use(r); return { ...r, n, used }; }).filter(r => nameOf(K, r) !== '-').sort((a, b) => { for (const k of K.kind === 'program' ? ['program', 'year'] : K.unique) { const d = natural(a[k], b[k]); if (d) return k === 'year' ? -d : d; } return 0; });
  return { kind: K.kind, label: K.label, many: K.many, hasactive: !!K.on, unique: K.unique, fields: K.fields.map(({ bad, ...x }) => x), rows, missing: await missing(K.kind, colid, rows, c), choices: c, institution: ins || {} };
}
async function summary(colid) {
  const kinds = await Promise.all(Object.entries(KINDS).map(async ([kind, K]) => { const rows = await K.Model.find(where(K, colid)).select([...K.unique, K.on?.field].filter(Boolean).join(' ')).lean(); return { kind, label: K.label, many: K.many, total: kind === 'program' ? new Set(rows.map(r => low(r.programcode)).filter(Boolean)).size : rows.length, active: K.on ? rows.filter(r => isOn(K, r) === 'Yes').length : null }; }));
  return { kinds };
}

/* ---------- one check for every way in ---------- */
function checkOne(K, x, c, old) {
  const v = {}, errors = {}, src = x && typeof x === 'object' ? x : {};
  for (const d of K.fields) {
    const s = word(src[d.key]); v[d.key] = s;
    if (d.type === 'number') { const n = s === '' ? '' : Number(s); v[d.key] = n; if (s !== '' && (!Number.isFinite(n) || n < 0 || n > d.top || (d.half ? !Number.isInteger(n * 2) : !Number.isInteger(n)))) errors[d.key] = `${d.label}: enter ${d.half ? 'a number' : 'a whole number'} from 0 to ${d.top}`; continue; }
    if (!s) { if (d.required) errors[d.key] = `${d.label} is required`; continue; }
    if (old && s === old[d.key]) continue; // a value that was there before is not refused because its master changed
    if (s.length > d.max) errors[d.key] = `${d.label}: use at most ${d.max} letters`; else if (d.min && s.length < d.min) errors[d.key] = `${d.label}: use at least ${d.min} letters`; else if (/[|<>]/.test(s)) errors[d.key] = `${d.label}: do not use | < or >`; else if (d.bad?.(s)) errors[d.key] = d.bad(s);
    else if (d.type === 'year') { if (!/^(1[89]|20)\d\d$/.test(s) || Number(s) > new Date().getFullYear() + 1) errors[d.key] = `${d.label}: enter a year such as 1998`; }
    else if (d.type === 'years') { const hit = c.years.find(y => low(y) === low(s)), m = /^(20\d\d)-(\d\d)$/.exec(s); if (hit) v[d.key] = hit; else if (!m || Number(m[2]) !== (Number(m[1]) + 1) % 100) errors[d.key] = 'Academic year: write it like 2027-28'; }
    else if (d.options) { const hit = d.options.find(o => low(o) === low(s)); if (hit) v[d.key] = hit; else errors[d.key] = `${d.label}: choose ${d.options.join(', ')}`; }
    else if (d.suggest) v[d.key] = c[d.key].find(o => low(o) === low(s)) || s;
    else if (d.from && d.from !== 'program') { const hit = c[d.from].find(o => low(o) === low(s)); if (hit) v[d.key] = hit; else errors[d.key] = `${d.label} "${s}" is not in the ${KINDS[d.from].label.toLowerCase()} list, or is not active`; }
  }
  if (K.kind === 'section' && !old && !errors.programcode) { const r = M.findProgram(v, c); if (r.error) errors.programcode = r.error; else Object.assign(v, { program: r.program.program, programcode: r.program.programcode }); }
  // A department belongs to one faculty and institution.
  if (K.kind === 'program' && v.department && !errors.department && (!old || ['department', 'faculty', 'institution'].some(k => v[k] !== old[k])) && !c.departments.some(d => low(d.department) === low(v.department) && (!v.faculty || low(d.faculty) === low(v.faculty)) && (!v.institution || low(d.institution) === low(v.institution)))) errors.department = `Department "${v.department}" is not under this institution and faculty`;
  const active = K.on ? activeOf(src.active) : 'Yes'; if (!active) errors.active = 'Active must be Yes or No'; return { value: { ...v, active }, errors };
}
const toDoc = (K, v, a) => { const o = Object.fromEntries(K.fields.map(d => [d.key, d.type === 'number' && v[d.key] === '' ? null : v[d.key]])); if (K.kind === 'program') o.name = v.program; if (K.on) o[K.on.field] = v.active === 'No' ? K.on.no : K.on.yes; if (K.store) o[K.store] = keyOf(K, v); if (!K.nouser) o.user = a.email; return o; };
const existing = async (K, colid) => new Map((await K.Model.find(where(K, colid)).lean()).map(d => { const r = view(K, d); return [keyOf(K, r), r]; }));
const twice = (K, v, r) => `${nameOf(K, v)}${K.kind === 'program' ? ` for ${v.year}` : K.kind === 'section' ? ` in ${v.programcode} semester ${v.semester}` : ''} is already in the list${r?.active === 'No' ? ' (not active)' : ''}`;
const lastField = K => K.unique[K.unique.length - 1];
async function save(a, b = {}) {
  const colid = Number(a.colid), K = kindOf(b.kind), c = await choices(colid);
  if (b.id) return edit(a, K, b, c);
  const entries = b.entries; if (!Array.isArray(entries) || !entries.length) throw fail(`Enter the ${K.label.toLowerCase()}`); if (entries.length > 200) throw fail('Add at most 200 at a time');
  const old = await existing(K, colid), seen = new Set(), docs = [];
  for (const x of entries) { const { value, errors } = checkOne(K, x, c), k = keyOf(K, value); if (!Object.keys(errors).length) { if (seen.has(k)) errors[lastField(K)] = `${nameOf(K, value)} is entered twice`; else if (old.has(k)) errors[lastField(K)] = twice(K, value, old.get(k)); } if (Object.keys(errors).length) throw fail(`${entries.length > 1 ? `${nameOf(K, value)}: ` : ''}${Object.values(errors)[0]}`, old.has(k) ? 409 : 400, errors); seen.add(k); docs.push({ ...where(K, colid), ...toDoc(K, value, a) }); }
  await K.Model.init(); await K.Model.insertMany(docs, { ordered: true }); return { message: docs.length === 1 ? `${nameOf(K, entries[0])} added` : `${docs.length} ${K.many.toLowerCase()} added` };
}
async function edit(a, K, b, c) {
  const colid = Number(a.colid), id = one(b.id), found = await K.Model.findOne({ ...where(K, colid), _id: id }).lean(); if (!found) throw fail(`This ${K.label.toLowerCase()} was not found. Refresh the page.`, 404);
  const before = view(K, found), { value, errors } = checkOne(K, { ...before, ...(b.values && typeof b.values === 'object' ? b.values : {}) }, c, before), used = (await usage(K.kind, colid))(before)[1];
  // Other records keep the name itself, so a name in use cannot change. A program keeps its code and name.
  if (used) for (const k of K.kind === 'program' ? ['program', 'programcode'] : K.unique) if (value[k] !== before[k] && !errors[k]) errors[k] = `Used by ${used}, so it cannot be changed`;
  if (K.kind === 'section') for (const k of ['program', 'programcode', 'semester']) if (value[k] !== before[k]) errors[k] = 'Add a new section instead of moving this one';
  const hit = (await K.Model.find(where(K, colid)).lean()).map(d => view(K, d)).find(r => r._id !== id && keyOf(K, r) === keyOf(K, value)); if (hit && keyOf(K, value) !== keyOf(K, before) && !errors[lastField(K)]) errors[lastField(K)] = twice(K, value, hit);
  if (Object.keys(errors).length) throw fail(Object.values(errors)[0], hit ? 409 : 400, errors);
  await K.Model.updateOne({ ...where(K, colid), _id: id }, { $set: toDoc(K, value, a) }, { runValidators: true }); return { message: `${nameOf(K, value)} saved` };
}
const one = v => { if (typeof v !== 'string' || !mongoose.isValidObjectId(v)) throw fail('Select a valid record'); return v; };
async function chosen(K, colid, ids) { if (!Array.isArray(ids) || !ids.length || ids.length > 500) throw fail('Select 1 to 500 records'); const rows = await K.Model.find({ ...where(K, colid), _id: { $in: ids.map(one) } }).lean(); if (!rows.length) throw fail('These records were not found. Refresh the page.', 404); return rows.map(r => view(K, r)); }
async function setActive(a, b = {}) {
  const K = kindOf(b.kind), colid = Number(a.colid); if (!K.on) throw fail(`${K.many} cannot be switched off here`); if (!['Yes', 'No'].includes(b.active)) throw fail('Active must be Yes or No');
  const rows = await chosen(K, colid, b.ids); await K.Model.updateMany({ ...where(K, colid), _id: { $in: rows.map(r => r._id) } }, { $set: { [K.on.field]: b.active === 'Yes' ? K.on.yes : K.on.no, ...(K.nouser ? {} : { user: a.email }) } });
  return { message: `${rows.length === 1 ? nameOf(K, rows[0]) : `${rows.length} ${K.many.toLowerCase()}`} set to ${b.active === 'Yes' ? 'active' : 'not active'}` };
}
async function remove(a, b = {}) {
  const K = kindOf(b.kind), colid = Number(a.colid), rows = await chosen(K, colid, b.ids), use = await usage(K.kind, colid), gone = new Set(rows.map(r => r._id)); let busy = rows.filter(r => use(r)[1]);
  // A program has one row for each academic year. An older year can go while another year keeps the program.
  if (K.kind === 'program' && busy.length) { const stay = new Set((await Program.find({ colid }).select('programcode').lean()).filter(p => !gone.has(String(p._id))).map(p => low(p.programcode))); busy = busy.filter(r => !stay.has(low(r.programcode))); }
  // Departments with the same name in another faculty or institution share the users, so one of them can still go.
  if (busy.length) throw fail(`${busy.slice(0, 3).map(r => `${nameOf(K, r)} is used by ${use(r)[1]}`).join('. ')}${busy.length > 3 ? `. ${busy.length - 3} more are in use` : ''}. ${K.on ? 'Set it to not active instead.' : 'It cannot be deleted.'}`, 409);
  await K.Model.deleteMany({ ...where(K, colid), _id: { $in: [...gone] } }); return { message: `${rows.length === 1 ? nameOf(K, rows[0]) : `${rows.length} ${K.many.toLowerCase()}`} deleted` };
}
async function checkRows(colid, name, raw) {
  const K = kindOf(name); if (!Array.isArray(raw) || !raw.length) throw fail('There are no rows to upload'); if (raw.length > 2000) throw fail('Upload at most 2,000 rows at a time');
  const [c, old] = await Promise.all([choices(colid), existing(K, colid)]), seen = new Map();
  return raw.map((x, i) => { const rowNumber = Number(x?.rowNumber) || i + 2, { value, errors } = checkOne(K, x, c), k = keyOf(K, value); let error = K.fields.some(d => /^sample /i.test(word(x?.[d.key]))) ? 'This is the sample row. Replace it with your own data.' : Object.values(errors).join('. '); if (!error) { if (seen.has(k)) error = `Same as row ${seen.get(k)}`; else if (old.has(k)) error = twice(K, value, old.get(k)); else seen.set(k, rowNumber); } return { rowNumber, ...value, error }; });
}
async function upload(a, name, raw) {
  const K = kindOf(name), colid = Number(a.colid), out = []; await K.Model.init();
  for (const { rowNumber, error, ...v } of await checkRows(colid, name, raw)) { let e = error; if (!e) try { await K.Model.create({ ...where(K, colid), ...toDoc(K, v, a) }); } catch (x) { if (x.code !== 11000) console.error('Masters upload', x.message); e = x.code === 11000 ? 'Already in the list' : 'Could not be saved. Try again.'; } out.push({ rowNumber, name: K.unique.map(k => v[k]).filter(Boolean).join(', '), status: e ? 'Failed' : 'Saved', error: e }); }
  return out;
}
module.exports = { KINDS, kindOf, checkOne, choices, list, summary, save, setActive, remove, checkRows, upload };
