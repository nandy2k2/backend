// Onboarding: Employee onboarding, Student upload, Teacher Subject and Combined course assessment, mounted at /api/v2/onboarding.
// colid and the user always come from the login token. Students go through the Student data upload format 1 router, and
// teacher subjects are the same records as Workload assignment, so the LMS, timetable and workload reports use them too.
const router = require('express').Router(), mongoose = require('mongoose'), jwt = require('jsonwebtoken');
const User = require('../Models/user'), Program = require('../Models/mprograms'), InsDetails = require('../Models/insdetails');
const Institution = require('../Models/academicmasterinstitutionds'), Department = require('../Models/academicmasterdepartmentds'), Designation = require('../Models/academicdesignationds');
const Regulation = require('../Models/regulationmasterds'), Semester = require('../Models/semestermasterds');
const Workload = require('../Models/workloadassignmentds'), CourseMap = require('../Models/regulationcoursemapds'), Syllabus = require('../Models/syllabusds'), Hours = require('../Models/designationworkloadhoursds');
const { canOpen } = require('../services/crm2PageAccess');
const rules = require('../services/onboardingRules'), quotaMaster = require('../services/quotaMaster');
const { text, key } = rules;
const escape = v => text(v).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), exact = v => new RegExp(`^${escape(v)}$`, 'i');
const STAFF = { role: { $not: /^student$/i } }, ACTIVE = { status: { $not: /^inactive$/i } };
const uniq = list => { const m = new Map(); for (const v of list) { const t = text(v); if (t && !/^na$/i.test(t) && !m.has(key(t))) m.set(key(t), t); } return [...m.values()].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })); };
const fail = (message, status = 400, extra) => Object.assign(Error(message), { status, extra });
const oid = v => { if (!mongoose.isValidObjectId(v)) throw fail('Invalid record'); return String(v); };
const ids = v => { if (!Array.isArray(v) || !v.length || v.length > 500) throw fail('Select 1 to 500 records'); return [...new Set(v.map(oid))]; };
const rowsOf = v => { if (!Array.isArray(v) || !v.length) throw fail('There are no rows to upload'); if (v.length > 2000) throw fail('Upload at most 2,000 rows at a time'); return v.map((r, i) => ({ ...(r && typeof r === 'object' ? r : {}), rowNumber: Number(r?.rowNumber) || i + 2 })); };
const PAGE = { employees: '/onboarding/employees', students: '/onboarding/students', teachers: '/onboarding/teacher-subjects', courses: '/onboarding/course-assessment' };

const guard = page => async (req, res, next) => {
  try {
    let id; try { id = jwt.verify(text(req.get('authorization')).replace(/^Bearer\s+/i, ''), process.env.JWT_SECRET); } catch { return res.status(401).json({ message: 'Please log in again' }); }
    const a = id.user && Number(id.colid) ? await User.findOne({ colid: Number(id.colid), email: exact(id.user) }).select('colid name email role').lean() : null;
    if (!a || /^student$/i.test(a.role)) return res.status(403).json({ message: 'Staff login required' });
    if (!await canOpen(a, [PAGE[page]]) && !await require('../services/academicCoordinatorScope').mayUseEditor(a, page, req)) return res.status(403).json({ message: 'You do not have access to this page. Ask your administrator to allow it in Menu access.' });
    req.actor = a; res.set('Cache-Control', 'no-store'); next();
  } catch (e) { res.status(500).json({ message: e.message }); }
};
const run = fn => async (req, res) => { try { await fn(req, res, req.actor); } catch (e) { res.status(e.status || 400).json({ message: e.message, ...e.extra }); } };

/* ---------- employees ---------- */
async function roleList(a) {
  const Role = mongoose.models.usermanagementrole;
  const list = uniq([...(Role ? (await Role.find({ colid: a.colid }).select('name').lean()).map(r => r.name) : []), ...await User.distinct('role', { colid: a.colid, ...STAFF }), 'Admin', 'Faculty', 'HOD']);
  // Only someone with full access can hand out full access.
  return list.filter(r => !/^student$/i.test(r) && (rules.privileged(a.role) || !rules.privileged(r)));
}
async function employeeLists(a) {
  const { colid } = a, staff = { colid, ...STAFF };
  const [institutions, own, usedInst, departments, usedDept, designations, usedDesig, roles] = await Promise.all([
    Institution.find({ colid, ...ACTIVE }).select('institution').lean(), InsDetails.distinct('institutionname', { colid }), User.distinct('institution', staff),
    Department.find({ colid, ...ACTIVE }).select('department institution').lean(), User.distinct('department', staff),
    Designation.find({ colid, ...ACTIVE }).select('designation').lean(), User.distinct('designation', staff), roleList(a)
  ]);
  return {
    institutions: uniq([...institutions.map(r => r.institution), ...own, ...usedInst]), roles, departments: uniq([...departments.map(r => r.department), ...usedDept]),
    departmentmap: departments.map(r => ({ department: text(r.department), institution: text(r.institution) })), designations: uniq([...designations.map(r => r.designation), ...usedDesig])
  };
}
// Emails are unique across the whole system, not only this institution.
async function taken(emails) {
  const list = [...new Set(emails.map(key).filter(Boolean))]; if (!list.length) return new Map();
  return new Map((await User.find({ email: { $in: list } }).collation({ locale: 'en', strength: 2 }).select('email name role colid').lean()).map(u => [key(u.email), u]));
}
const owner = (u, a) => (u && Number(u.colid) === Number(a.colid) ? { name: u.name, role: u.role } : null);
const duplicate = (email, u, a) => { const o = owner(u, a); return fail(`${email} is already registered${o ? ` to ${o.name} (${o.role})` : ' to another account'}. Nothing was saved.`, 409, { code: 'DUPLICATE_EMAIL', email, owner: o }); };
async function checkEmployees(raw, a) {
  const lists = await employeeLists(a), rows = rowsOf(raw).map(r => ({ rowNumber: r.rowNumber, ...rules.cleanEmployee(r, lists) })), used = await taken(rows.map(r => r.value.email)), seen = new Map();
  return rows.map(r => {
    const e = r.value.email, u = used.get(e); let dup = false;
    if (!r.errors.email && u) { const o = owner(u, a); r.errors.email = `Email already registered${o ? ` to ${o.name}` : ''}`; dup = true; }
    else if (!r.errors.email && seen.has(e)) { r.errors.email = `Same email as row ${seen.get(e)}`; dup = true; }
    if (e && !seen.has(e)) seen.set(e, r.rowNumber);
    return { rowNumber: r.rowNumber, ...r.value, errors: r.errors, error: Object.values(r.errors).join('. '), duplicate: dup };
  });
}
const accountDefaults = a => ({ regno: 'NA', semester: 'NA', section: 'NA', programcode: 'NA', admissionyear: 'NA', status: 1, colid: a.colid, user: a.email, addedby: a.email });
router.use('/employees', guard('employees'));
router.get('/employees/options', run(async (req, res, a) => res.json(await employeeLists(a))));
router.get('/employees', run(async (req, res, a) => {
  const base = { colid: a.colid, ...STAFF }, q = { ...base }, page = Math.max(0, Number(req.query.page) || 0), limit = Math.min(5000, Math.max(1, Number(req.query.limit) || 24));
  for (const f of ['institution', 'department', 'designation']) if (text(req.query[f])) q[f] = exact(req.query[f]);
  if (text(req.query.role)) q.role = exact(req.query.role);
  const month = mongoose.Types.ObjectId.createFromTime(Math.floor(Date.now() / 1000) - 30 * 86400);
  if (req.query.recent === 'yes') q._id = { $gte: month };
  if (text(req.query.search)) { const s = new RegExp(escape(text(req.query.search).slice(0, 100)), 'i'); q.$or = ['name', 'email', 'phone', 'department', 'designation'].map(f => ({ [f]: s })); }
  const [rows, count, total, recent, departments, roles] = await Promise.all([
    User.find(q).select('institution role department name designation address city pincode state country phone contact email status').sort({ name: 1, _id: 1 }).skip(page * limit).limit(limit).lean(), User.countDocuments(q),
    User.countDocuments(base), User.countDocuments({ ...base, _id: { $gte: month } }), User.aggregate([{ $match: base }, { $group: { _id: '$department', n: { $sum: 1 } } }]), User.aggregate([{ $match: base }, { $group: { _id: '$role', n: { $sum: 1 } } }, { $sort: { n: -1 } }])
  ]);
  const count2 = (list, name) => list.filter(r => text(r._id) && !/^na$/i.test(text(r._id))).map(r => ({ [name]: r._id, n: r.n })).sort((x, y) => y.n - x.n);
  res.json({ rows: rows.map(rules.employeeRow), count, summary: { total, recent, departments: count2(departments, 'name'), roles: count2(roles, 'name') } });
}));
router.post('/employees/save', run(async (req, res, a) => {
  const { value, errors } = rules.cleanEmployee(req.body, await employeeLists(a));
  if (req.body.id) {
    const old = await User.findOne({ _id: oid(req.body.id), colid: a.colid, ...STAFF }).select('role email').lean();
    if (!old) throw fail('Employee not found', 404);
    if (rules.privileged(old.role) && !rules.privileged(a.role)) throw fail('Only a user with full access can change this account', 403);
    if (key(old.email) !== value.email) throw fail('The login email cannot be changed here');
    if (key(old.email) === key(a.email) && key(old.role) !== key(value.role)) throw fail('You cannot change your own role');
    delete errors.email;
    if (Object.keys(errors).length) throw fail(Object.values(errors)[0], 400, { errors });
    await User.updateOne({ _id: old._id, colid: a.colid }, { $set: rules.employeeDoc(value) }, { runValidators: true });
    return res.json({ message: `${value.name} updated` });
  }
  if (Object.keys(errors).length) throw fail(Object.values(errors)[0], 400, { errors });
  const bad = rules.passwordError(req.body.password); if (bad) throw fail(bad, 400, { errors: { password: bad } });
  const used = (await taken([value.email])).get(value.email); if (used) throw duplicate(value.email, used, a);
  try { await User.create({ ...accountDefaults(a), ...rules.employeeDoc(value), email: value.email, password: req.body.password.trim() }); } catch (e) { if (e.code === 11000) throw duplicate(value.email, null, a); throw e; }
  res.json({ message: `${value.name} added` });
}));
router.post('/employees/check', run(async (req, res, a) => res.json({ rows: await checkEmployees(req.body.rows, a) })));
router.post('/employees/bulk', run(async (req, res, a) => {
  const own = text(req.body.password); if (own) { const bad = rules.passwordError(own); if (bad) throw fail(bad); }
  const results = [];
  for (const r of await checkEmployees(req.body.rows, a)) {
    const line = { rowNumber: r.rowNumber, name: r.name, email: r.email };
    if (r.error) { results.push({ ...line, status: r.duplicate ? 'Duplicate' : 'Failed', error: r.error }); continue; }
    const password = own || rules.newPassword();
    try { await User.create({ ...accountDefaults(a), ...rules.employeeDoc(r), email: r.email, password }); results.push({ ...line, status: 'Saved', ...(own ? {} : { password }) }); }
    catch (e) { results.push({ ...line, status: e.code === 11000 ? 'Duplicate' : 'Failed', error: e.code === 11000 ? 'Email already registered' : e.message }); }
  }
  res.json({ results });
}));
router.post('/employees/delete', run(async (req, res, a) => {
  const users = await User.find({ colid: a.colid, _id: { $in: ids(req.body.ids) }, ...STAFF }).select('name email role').lean();
  if (!users.length) throw fail('Employee not found', 404);
  if (users.some(u => key(u.email) === key(a.email))) throw fail('You cannot delete your own account');
  if (!rules.privileged(a.role) && users.some(u => rules.privileged(u.role))) throw fail('Only a user with full access can delete this account', 403);
  const busy = await Workload.find({ colid: a.colid, facultyemail: { $in: users.map(u => u.email) } }).collation({ locale: 'en', strength: 2 }).distinct('facultyname');
  if (busy.length) throw fail(`Remove the subjects of these teachers first in Teacher Subject: ${busy.slice(0, 5).join(', ')}`);
  const r = await User.deleteMany({ colid: a.colid, _id: { $in: users.map(u => u._id) } });
  res.json({ message: `${r.deletedCount} employee${r.deletedCount === 1 ? '' : 's'} deleted` });
}));

/* ---------- students: format 1 with login, institution and extra checks ---------- */
router.use('/students', guard('students'));
router.get('/students/setup', run(async (req, res, { colid }) => {
  const [quotas, programs, regulations, semesters, sections, inst, groups] = await Promise.all([
    quotaMaster.names(colid),
    Program.find({ colid }).select('year program programcode').lean(), Regulation.find({ colid, isactive: { $ne: 'No' } }).distinct('regulation'), Semester.find({ colid, ...ACTIVE }).distinct('semester'), User.distinct('section', { colid, role: 'Student' }),
    InsDetails.findOne({ colid }).select('institutionname').lean(),
    User.aggregate([{ $match: { colid, role: 'Student' } }, { $group: { _id: { academicyear: '$academicyear', programcode: '$programcode' }, program: { $first: '$program' }, n: { $sum: 1 }, nophoto: { $sum: { $cond: [{ $in: [{ $ifNull: ['$photo', ''] }, ['', 'NA']] }, 1, 0] } } } }])
  ]);
  res.json({
    quotas, programs: programs.filter(p => text(p.programcode)).map(p => ({ year: text(p.year), program: text(p.program) || text(p.programcode), programcode: text(p.programcode) })), regulations: uniq(regulations), semesters: uniq(semesters), sections: uniq([...sections, 'A', 'B', 'C', 'D']), institutionname: text(inst?.institutionname),
    groups: groups.map(g => ({ academicyear: text(g._id.academicyear), programcode: text(g._id.programcode), program: text(g.program), n: g.n, nophoto: g.nophoto })).sort((x, y) => y.academicyear.localeCompare(x.academicyear) || y.n - x.n)
  });
}));
router.post('/students/existing', run(async (req, res, { colid }) => {
  const list = Array.isArray(req.body.regnos) ? req.body.regnos.map(text).filter(Boolean).slice(0, 10000) : [];
  res.json({ regnos: await User.distinct('regno', { colid, role: 'Student', regno: { $in: list } }), quotas: await quotaMaster.names(colid) });
}));
router.post('/students/quotas', run(async (req, res, a) => res.json(await quotaMaster.add(a.colid, req.body.name, a.email))));
// Format 1 template with a Quota dropdown from the quota list of today.
router.post('/students/template', run(async (req, res, { colid }) => {
  const headers = (Array.isArray(req.body.headers) ? req.body.headers : []).map(h => (typeof h === 'string' ? h.slice(0, 200) : '')).slice(0, 40);
  if (!headers.includes('Quota') || !headers.includes('Regno')) throw fail('The template columns are missing. Refresh the page.');
  res.json({ file: await require('../services/studentTemplate').format1({ headers, samples: (Array.isArray(req.body.samples) ? req.body.samples : []).slice(0, 20), quotas: await quotaMaster.names(colid) }) });
}));
router.post('/students/save', run(async (req, res, a) => {
  const b = req.body, errors = rules.studentErrors(b);
  if (Object.keys(errors).length) throw fail(Object.values(errors)[0], 400, { errors });
  const self = b.studentId || b.id ? { _id: { $ne: b.studentId || (b.rowNumber === undefined ? b.id : undefined) } } : {};
  for (const [f, label] of [['aadhar', 'Aadhaar'], ['abcid', 'ABC ID']]) {
    if (rules.blank(b[f])) continue; b[f] = text(b[f]).replace(/[\s-]/g, '');
    const other = await User.findOne({ colid: a.colid, role: 'Student', [f]: b[f], regno: { $ne: text(b.regno) }, ...(self._id?.$ne ? { _id: { $ne: oid(self._id.$ne) } } : {}) }).select('name regno').lean();
    if (other) { const m = `This ${label} belongs to ${other.name} (${other.regno})`; throw fail(m, 400, { errors: { [f]: m } }); }
  }
  if (b.quota !== undefined) {
    if (rules.blank(b.quota)) { if (b.rowNumber === undefined) b.quota = ''; else delete b.quota; } // an empty Excel cell keeps the present quota
    else {
      const found = quotaMaster.match(b.quota, await quotaMaster.names(a.colid)), id = b.studentId || (b.rowNumber === undefined && b.id);
      // An old quota that has left the list may stay as it is.
      const same = !found && await User.exists({ colid: a.colid, role: 'Student', quota: text(b.quota), ...(id ? { _id: oid(id) } : { regno: text(b.regno) }) });
      if (!found && !same) { const m = `${text(b.quota).slice(0, 60)} is not in the quota list. Choose from the list, or add it first`; throw fail(m, 400, { errors: { quota: m } }); }
      if (found) b.quota = found;
    }
    req.quotaChecked = true;
  }
  req.url = '/save'; forward(req, res, a);
}));
const format1 = require('./studentuploadformat1ctlrds');
function forward(req, res, a) {
  // Format 1 reads colid from the request, so the signed-in institution is set here and checked again there.
  req.user = { colid: a.colid }; req.query.colid = String(a.colid); req.body = { ...(req.body || {}), colid: a.colid, keepEmail: true };
  const json = res.json.bind(res);
  res.json = d => json(d && /E11000/.test(d.message || '') ? { ...d, code: 'DUPLICATE_EMAIL', message: 'The login email made from this Regno is already registered. Nothing was saved.' } : d);
  format1(req, res, () => res.status(404).json({ message: 'Not found' }));
}
router.use('/students', (req, res) => forward(req, res, req.actor));

/* ---------- teacher subjects (same records as Workload assignment) ---------- */
const courseFields = 'academicyear regulation program programcode type subject semester course coursecode coursetype';
const teachers = colid => User.find({ colid, ...STAFF, excluded: { $ne: 'Yes' } }).select('name email department designation role').sort({ name: 1 }).lean();
const pickCourse = c => Object.fromEntries(courseFields.split(' ').map(f => [f, text(c[f])]));
// Theory or Practical always comes from the regulation course map, where an empty value means Theory.
const mappedCourse = c => ({ ...pickCourse(c), coursetype: text(c.coursetype) || 'Theory' });
const capacity = (list, hoursRules, t, programcode, extra) => {
  const max = rules.permitted(hoursRules, programcode, t.designation), assigned = list.filter(r => !/^inactive$/i.test(r.status) && key(r.facultyemail) === key(t.email)).reduce((s, r) => s + Number(r.hoursperweek || 0), 0);
  return max && assigned + extra > max ? { max, assigned, adding: extra, total: assigned + extra } : null;
};
router.use('/teacher-subjects', guard('teachers'));
router.get('/teacher-subjects/options', run(async (req, res, { colid }) => {
  const [mapped, used, people, hoursRules] = await Promise.all([CourseMap.distinct('academicyear', { colid }), Workload.distinct('academicyear', { colid }), teachers(colid), Hours.find({ colid, ...ACTIVE }).lean()]);
  res.json({ years: uniq([...mapped, ...used]).reverse(), teachers: people.map(t => ({ name: t.name, email: t.email, department: text(t.department), designation: text(t.designation), max: rules.permitted(hoursRules, '', t.designation) })) });
}));
router.get('/teacher-subjects', run(async (req, res, { colid }) => {
  const academicyear = text(req.query.academicyear); if (!academicyear) throw fail('Choose an academic year');
  const [rows, courses, syllabus] = await Promise.all([Workload.find({ colid, academicyear }).sort({ facultyname: 1, semester: 1, course: 1 }).limit(10000).lean(), CourseMap.find({ colid, academicyear, ...ACTIVE }).select(courseFields).sort({ program: 1, semester: 1, course: 1 }).limit(10000).lean(), Syllabus.find({ colid, academicyear }).select('regulation programcode coursecode module').lean()]);
  const modules = new Map(); for (const s of syllabus) { const k = [s.regulation, s.programcode, s.coursecode].map(key).join('|'); if (!modules.has(k)) modules.set(k, new Set()); if (text(s.module)) modules.get(k).add(text(s.module)); }
  const types = new Map(courses.map(c => [rules.courseKey(c), mappedCourse(c).coursetype]));
  res.json({ rows: rows.map(r => ({ ...r, _id: String(r._id), coursetype: types.get(rules.courseKey(r)) || text(r.coursetype), modules: rules.listOf(r.modules?.length ? r.modules : r.module) })), courses: courses.map(c => ({ _id: String(c._id), ...mappedCourse(c), modules: [...(modules.get([c.regulation, c.programcode, c.coursecode].map(key).join('|')) || [])] })) });
}));
router.post('/teacher-subjects/save', run(async (req, res, a) => {
  const { colid } = a, b = req.body, errors = {}, hoursperweek = rules.hoursOf(b.hoursperweek), modules = rules.listOf(b.modules), status = text(b.status) || 'Active';
  if (hoursperweek === null) errors.hoursperweek = 'Enter hours per week between 0.25 and 60';
  if (!['Active', 'Inactive'].includes(status)) errors.status = 'Choose Active or Inactive';
  const t = text(b.facultyemail) ? await User.findOne({ colid, email: exact(b.facultyemail), ...STAFF, excluded: { $ne: 'Yes' } }).select('name email department designation').lean() : null;
  if (!t) errors.facultyemail = text(b.facultyemail) ? 'This teacher is not an active staff user' : 'Choose a teacher';
  const old = b.id ? await Workload.findOne({ _id: oid(b.id), colid }).lean() : null; if (b.id && !old) throw fail('Record not found', 404);
  let courses = old ? [pickCourse(old)] : [];
  if (!old) { if (!Array.isArray(b.courseids) || !b.courseids.length) errors.courseids = 'Choose at least one course'; else { const list = ids(b.courseids); courses = (await CourseMap.find({ colid, _id: { $in: list } }).lean()).map(mappedCourse); if (courses.length !== list.length) errors.courseids = 'A chosen course is no longer in the regulation course map'; } }
  if (new Set(courses.map(c => c.academicyear)).size > 1) errors.courseids = 'Choose courses of one academic year';
  if (Object.keys(errors).length) throw fail(Object.values(errors)[0], 400, { errors });
  const others = await Workload.find({ colid, academicyear: courses[0].academicyear, facultyemail: exact(t.email), ...(old ? { _id: { $ne: old._id } } : {}) }).lean(), have = new Set(others.map(rules.assignmentKey));
  const twice = courses.filter(c => have.has(rules.assignmentKey({ ...c, facultyemail: t.email })));
  if (twice.length) throw fail(`${t.name} already has: ${twice.map(c => `${c.course} (${c.coursecode})`).join(', ')}`, 409, { code: 'DUPLICATE' });
  const over = status === 'Active' && b.confirm !== true && capacity(others, await Hours.find({ colid, ...ACTIVE }).lean(), t, courses[0].programcode, hoursperweek * courses.length);
  if (over) throw fail(`${t.name} may teach ${over.max} hours a week. This makes it ${over.total}.`, 409, { code: 'CAPACITY', ...over });
  const set = { facultyname: t.name, facultyemail: t.email, facultydepartment: text(t.department), hoursperweek, status, user: a.email };
  const map = old && (await CourseMap.find({ colid, academicyear: old.academicyear, coursecode: old.coursecode }).lean()).find(c => rules.courseKey(c) === rules.courseKey(old));
  if (old) await Workload.updateOne({ _id: old._id, colid }, { $set: { ...set, ...(map ? { coursetype: mappedCourse(map).coursetype } : {}), modules, module: modules.join(', ') } }, { runValidators: true });
  else await Workload.insertMany(courses.map(c => ({ ...c, ...set, colid, ...(courses.length === 1 ? { modules, module: modules.join(', ') } : {}) })));
  res.json({ message: old ? 'Teacher subject updated' : `${courses.length} subject${courses.length === 1 ? '' : 's'} given to ${t.name}` });
}));
router.post('/teacher-subjects/delete', run(async (req, res, { colid }) => { const r = await Workload.deleteMany({ colid, _id: { $in: ids(req.body.ids) } }); if (!r.deletedCount) throw fail('Record not found', 404); res.json({ message: `${r.deletedCount} removed` }); }));
// Moves assignments to another program, only where the same course is mapped there.
router.post('/teacher-subjects/move', run(async (req, res, a) => {
  const { colid } = a, code = text(req.body.programcode); if (!code) throw fail('Choose the new program');
  const rows = await Workload.find({ colid, _id: { $in: ids(req.body.ids) } }).lean(); if (!rows.length) throw fail('Record not found', 404);
  const courses = (await CourseMap.find({ colid, programcode: exact(code), ...ACTIVE }).lean()).map(mappedCourse), have = new Set((await Workload.find({ colid, programcode: exact(code) }).lean()).map(rules.assignmentKey)), errors = []; let moved = 0;
  for (const r of rows) {
    const { course, error } = rules.findCourse({ ...pickCourse(r), programcode: code }, courses), why = error || (have.has(rules.assignmentKey({ ...course, facultyemail: r.facultyemail })) ? 'already exists there' : '');
    if (why) { errors.push(`${r.course} (${r.facultyname}): ${why}`); continue; }
    await Workload.updateOne({ _id: r._id, colid }, { $set: { ...course, user: a.email } }); have.add(rules.assignmentKey({ ...course, facultyemail: r.facultyemail })); moved++;
  }
  res.json({ message: `${moved} moved${errors.length ? `, ${errors.length} not moved` : ''}`, errors });
}));
async function checkTeachers(raw, { colid }) {
  const rows = rowsOf(raw), years = uniq(rows.map(r => r.academicyear));
  const [courses, existing, people, hoursRules] = await Promise.all([CourseMap.find({ colid, academicyear: { $in: years }, ...ACTIVE }).lean(), Workload.find({ colid, academicyear: { $in: years } }).lean(), teachers(colid), Hours.find({ colid, ...ACTIVE }).lean()]);
  const mapped = courses.map(mappedCourse), staff = new Map(people.map(t => [key(t.email), t])), have = new Map(existing.map(r => [rules.assignmentKey(r), 0])), load = [...existing];
  return rows.map(r => {
    const e = [], need = [['academicyear', 'Academic year'], ['regulation', 'Regulation'], ['programcode', 'Program code'], ['coursecode', 'Course code'], ['facultyemail', 'Teacher email']].filter(([f]) => !text(r[f])).map(([, l]) => l);
    if (need.length) e.push(`${need.join(', ')} ${need.length === 1 ? 'is' : 'are'} required`);
    const { course, error } = need.length ? {} : rules.findCourse(r, mapped); if (error) e.push(error);
    if (course && text(r.coursetype) && key(r.coursetype) !== key(course.coursetype)) e.push(`Course type is ${course.coursetype} in the regulation course map`);
    const t = staff.get(key(r.facultyemail)); if (text(r.facultyemail) && !t) e.push(/@example\.com$/i.test(text(r.facultyemail)) ? 'This is the sample email. Enter the real one' : 'Teacher email is not a staff user');
    const hoursperweek = rules.hoursOf(r.hoursperweek); if (hoursperweek === null) e.push('Enter hours per week between 0.25 and 60');
    const status = text(r.status) ? (/^active$/i.test(text(r.status)) ? 'Active' : /^inactive$/i.test(text(r.status)) ? 'Inactive' : '') : 'Active'; if (!status) e.push('Status must be Active or Inactive');
    const modules = rules.listOf(r.modules), doc = { ...(course || pickCourse(r)), facultyname: t?.name || text(r.facultyname), facultyemail: t?.email || text(r.facultyemail), facultydepartment: text(t?.department), hoursperweek: hoursperweek ?? text(r.hoursperweek), modules, module: modules.join(', '), status: status || text(r.status) };
    let warning = '';
    if (course && t) { const k = rules.assignmentKey(doc); if (have.has(k)) e.push(have.get(k) ? `Same as row ${have.get(k)}` : 'This teacher already has this course'); else if (!e.length) have.set(k, r.rowNumber); }
    if (!e.length && status === 'Active') { const over = capacity(load, hoursRules, t, course.programcode, hoursperweek); if (over) warning = `Above the permitted ${over.max} hours a week (${over.total})`; load.push(doc); }
    return { rowNumber: r.rowNumber, ...doc, error: e.join('. '), warning };
  });
}
router.post('/teacher-subjects/check', run(async (req, res, a) => res.json({ rows: await checkTeachers(req.body.rows, a) })));
router.post('/teacher-subjects/bulk', run(async (req, res, a) => {
  const results = [];
  for (const { rowNumber, error, warning, ...doc } of await checkTeachers(req.body.rows, a)) {
    const line = { rowNumber, name: doc.facultyname, email: doc.facultyemail, course: `${doc.course || ''} (${doc.coursecode})` };
    if (error) { results.push({ ...line, status: 'Failed', error }); continue; }
    try { await Workload.create({ ...doc, colid: a.colid, user: a.email }); results.push({ ...line, status: 'Saved', error: warning }); } catch (e) { results.push({ ...line, status: 'Failed', error: e.message }); }
  }
  res.json({ results });
}));
require('./onboardingCourses')({ router, guard, run, fail, oid, uniq, rowsOf });
// The Recruitment dashboard uses the same lists when a selected candidate becomes an employee.
router.employeeLists = employeeLists;
module.exports = router;
