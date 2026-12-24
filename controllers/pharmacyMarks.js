// Pharmacy marks processing: structures, course mapping, entry assignments, question-wise marks entry, progress and processing.
// Every query is scoped to the signed-in user's colid. Each route needs access to the page that uses it.
const router = require('express').Router(), jwt = require('jsonwebtoken'), mongoose = require('mongoose');
const Structure = require('../Models/pharmamarkstructureds'), CourseMap = require('../Models/pharmamarkcoursemapds');
const Assign = require('../Models/pharmamarkassignds'), Entry = require('../Models/pharmamarkentryds'), Result = require('../Models/pharmamarkresultds');
const RemedialResult = require('../Models/pharmamarkresultremedialds');
const Courses = require('../Models/regulationcoursemapds'), Exams = require('../Models/conductexamds'), Roll = require('../Models/conductexamrollds');
const User = require('../Models/user');
const pm = require('../services/pharmacyMarks'), { structuresFromRows } = require('../services/coordinatorSetupRules');
const { text, fail, exact, escape } = pm;

const PAGES = {
  structures: '/pharmacy-marks-structures',
  assign: '/pharmacy-marks-entry-assignment',
  entry: '/pharmacy-marks-entry',
  progress: '/pharmacy-marks-progress',
  processing: '/pharmacy-marks-processing',
  generalStructures: '/general-marks-structures',
  generalAssign: '/general-marks-entry-assignment'
};
const MANAGE = [PAGES.structures, PAGES.assign, PAGES.progress, PAGES.processing, PAGES.generalStructures, PAGES.generalAssign];
// Marks entry is also a section of Faculty dashboard 3; a teacher only ever sees what is assigned to them.
const ENTRY_PAGES = [PAGES.entry, '/faculty-dashboard-3'];
const STRUCTURE_PAGES = [PAGES.structures, PAGES.generalStructures], ASSIGN_PAGES = [PAGES.assign, PAGES.generalAssign];

async function canOpen(actor, paths) {
  for (const path of paths) {
    if (!/^Sysadmin$/i.test(actor.role) && await require('../Models/userPageExclusion').exists({ colid: actor.colid, userid: actor._id, role: actor.role, denied: path })) continue;
    if (/^(All|Sysadmin)$/i.test(actor.role) || await require('../Models/menuaccessds').exists({ colid: actor.colid, role: actor.role, path, access: 'Allow' }) || await require('../services/additionalAccess').hasPage(actor, path)) return true;
  }
  return false;
}

router.use(async (req, res, next) => {
  try {
    const token = jwt.verify((req.get('authorization') || '').replace(/^Bearer\s+/i, ''), process.env.JWT_SECRET);
    if (token.purpose) return res.sendStatus(401);
    const actor = await require('../services/linkedInstitutionSession').actor(token);
    if (!actor || /^Student$/i.test(actor.role)) return res.sendStatus(403);
    req.actor = actor; res.set('Cache-Control', 'no-store'); next();
  } catch { res.status(401).json({ message: 'Please log in again' }); }
});

// route(method, path, pages, handler): checks page access, then runs the handler with JSON error handling.
const route = (method, path, pages, fn) => router[method](path, async (req, res) => {
  try {
    if (!await canOpen(req.actor, pages)) return res.sendStatus(403);
    await fn(req, res, req.actor);
  } catch (e) { res.status(e.status || (e.code === 11000 ? 409 : 400)).json({ message: e.code === 11000 ? 'This record already exists' : e.message }); }
});
const oid = v => { if (typeof v !== 'string' || !mongoose.isValidObjectId(v)) fail('Invalid record'); return v; };
const need = (v, what, max = 100) => { const t = text(v); if (!t) fail(`Select ${what}`); if (t.length > max) fail(`${what} is too long`); return t; };
const list = (v, what, max = 200) => {
  const arr = (Array.isArray(v) ? v : text(v).split(',')).map(text).filter(Boolean);
  if (arr.length > max) fail(`Too many ${what}`);
  if (arr.some(x => x.length > 100)) fail(`Invalid ${what}`);
  return [...new Set(arr)];
};
const numericSort = (a, b) => String(a).localeCompare(String(b), undefined, { numeric: true });
const clean = arr => [...new Set(arr.map(text).filter(Boolean))];
async function structureFor(colid, id) { const s = await Structure.findOne({ colid, _id: oid(String(id)) }).lean(); if (!s) fail('Structure not found', 404); return s; }
// General structures and assignments belong to the General pages; pharmacy ones to the Pharmacy pages.
const kindFilter = kind => (pm.kindOf(kind) === 'general' ? { kind: 'general' } : { kind: { $ne: 'general' } });
const modeFilter = mode => (pm.modeOf(mode) === 'Remedial' ? { mode: 'Remedial' } : { mode: { $ne: 'Remedial' } });
async function needPage(actor, kind, which) {
  const general = pm.kindOf(kind) === 'general';
  const path = which === 'assign' ? (general ? PAGES.generalAssign : PAGES.assign) : (general ? PAGES.generalStructures : PAGES.structures);
  if (!await canOpen(actor, [path])) fail('You do not have access to this page', 403);
}
const subView = x => ({ _id: String(x._id), name: x.name, questions: x.questions, fullmarks: x.fullmarks, scaledmarks: x.scaledmarks });

/* ---------- Shared options (academic year first, then cascade) ---------- */
route('get', '/options/years', MANAGE, async (req, res, a) => {
  res.json(clean(await Courses.distinct('academicyear', { colid: a.colid })).sort().reverse());
});
route('get', '/options/regulations', MANAGE, async (req, res, a) => {
  res.json(clean(await Courses.distinct('regulation', { colid: a.colid, academicyear: need(req.query.academicyear, 'an academic year') })).sort(numericSort));
});
route('get', '/options/programs', MANAGE, async (req, res, a) => {
  const rows = await Courses.aggregate([{ $match: { colid: a.colid, academicyear: need(req.query.academicyear, 'an academic year'), regulation: need(req.query.regulation, 'a regulation') } }, { $group: { _id: '$programcode', program: { $first: '$program' } } }, { $limit: 1000 }]);
  res.json(rows.filter(r => text(r._id)).map(r => ({ programcode: r._id, program: text(r.program) || r._id })).sort((x, y) => x.program.localeCompare(y.program)));
});
async function courseRows(a, q) {
  const programcodes = list(q.programcodes, 'programs'), semesters = list(q.semesters, 'semesters');
  if (!programcodes.length) fail('Select a program');
  const filter = { colid: a.colid, academicyear: need(q.academicyear, 'an academic year'), regulation: need(q.regulation, 'a regulation'), programcode: { $in: programcodes } };
  if (semesters.length) filter.semester = { $in: semesters };
  return Courses.find(filter).select('program programcode semester course coursecode').sort({ programcode: 1, semester: 1, course: 1 }).limit(5000).lean();
}
route('get', '/options/semesters', MANAGE, async (req, res, a) => {
  const rows = await courseRows(a, { ...req.query, semesters: '' });
  res.json(clean(rows.map(r => r.semester)).sort(numericSort));
});
route('get', '/options/courses', MANAGE, async (req, res, a) => {
  const rows = await courseRows(a, req.query), maps = await CourseMap.find({ colid: a.colid, academicyear: text(req.query.academicyear), regulation: text(req.query.regulation), programcode: { $in: list(req.query.programcodes, 'programs') } }).lean();
  const ids = [...new Set(maps.map(m => String(m.structureid)))], names = new Map((await Structure.find({ colid: a.colid, _id: { $in: ids } }).select('name kind').lean()).map(s => [String(s._id), s]));
  const key = r => [r.programcode, r.semester, r.coursecode].join('|'), byKey = new Map(maps.map(m => [key(m), m]));
  const seen = new Set();
  res.json(rows.filter(r => text(r.coursecode) && !seen.has(key(r)) && seen.add(key(r))).map(r => {
    const m = byKey.get(key(r));
    return { program: r.program, programcode: r.programcode, semester: r.semester, course: r.course, coursecode: r.coursecode, structureid: m ? String(m.structureid) : '', structure: m ? names.get(String(m.structureid))?.name || '' : '', structurekind: m ? pm.kindOf(names.get(String(m.structureid))?.kind) : '' };
  }));
});
// Exams from Create exam (conductexamds) for the academic year; program is not used to narrow them.
route('get', '/options/exams', MANAGE, async (req, res, a) => {
  const rows = await Exams.find({ colid: a.colid, academicyear: need(req.query.academicyear, 'an academic year') }).select('examname examcode programcode program regulation type').sort({ examname: 1 }).limit(1000).lean();
  const seen = new Set();
  res.json(rows.filter(e => text(e.examcode) && !seen.has(e.examcode) && seen.add(e.examcode)).map(e => ({ exam: text(e.examname) || e.examcode, examcode: e.examcode, programcode: e.programcode || '', program: e.program || '', type: e.type || '' })));
});
route('get', '/options/users', ASSIGN_PAGES, async (req, res, a) => {
  const term = text(req.query.search);
  if (term.length < 2) return res.json([]);
  if (term.length > 80) fail('Search text is too long');
  const match = new RegExp(escape(term), 'i');
  res.json(await User.find({ colid: a.colid, role: { $not: /^Student$/i }, $or: [{ name: match }, { email: match }, { department: match }] }).select('name email department role').sort({ name: 1 }).limit(25).lean());
});

// Structures this user may give to a course that has none yet: those whose structures page they can open.
route('get', '/options/structures', ASSIGN_PAGES, async (req, res, a) => {
  const kinds = [];
  for (const kind of ['pharmacy', 'general']) if (await canOpen(a, [kind === 'general' ? PAGES.generalStructures : PAGES.structures])) kinds.push(kind);
  const rows = kinds.length ? await Structure.find({ colid: a.colid, ...(kinds.length === 2 ? {} : kindFilter(kinds[0])) }).select('name kind fullmarks').sort({ name: 1 }).limit(1000).lean() : [];
  res.json(rows.map(s => ({ _id: String(s._id), name: s.name, kind: pm.kindOf(s.kind), fullmarks: s.fullmarks })));
});
// Components and sub-components of one structure, for the entry-assignment screen.
route('get', '/options/structure/:id', [...ASSIGN_PAGES, ...STRUCTURE_PAGES], async (req, res, a) => {
  const s = await structureFor(a.colid, req.params.id);
  res.json({ _id: s._id, name: s.name, kind: pm.kindOf(s.kind), components: s.components.map(c => ({ code: c.code, name: c.name, fullmarks: c.fullmarks, subcomponents: (c.subcomponents || []).map(subView), remedial: { maxmarks: c.remedial?.maxmarks ?? null, subcomponents: (c.remedial?.subcomponents || []).map(subView) } })) });
});

/* ---------- Structures ---------- */
route('get', '/structures', STRUCTURE_PAGES, async (req, res, a) => {
  const kind = pm.kindOf(req.query.kind); await needPage(a, kind);
  const [structures, maps] = await Promise.all([Structure.find({ colid: a.colid, ...kindFilter(kind) }).sort({ name: 1 }).lean(), CourseMap.find({ colid: a.colid }).select('structureid program programcode semester').lean()]);
  const by = new Map();
  for (const m of maps) { const k = String(m.structureid); if (!by.has(k)) by.set(k, []); by.get(k).push(m); }
  res.json({ kind, structures: structures.map(s => pm.structureSummary(s, by.get(String(s._id)) || [])), assignments: await Assign.countDocuments({ colid: a.colid, ...kindFilter(kind) }) });
});
route('get', '/structures/:id', STRUCTURE_PAGES, async (req, res, a) => {
  const s = await structureFor(a.colid, req.params.id); await needPage(a, s.kind);
  const maps = await CourseMap.find({ colid: a.colid, structureid: s._id }).sort({ academicyear: -1, programcode: 1, semester: 1, course: 1 }).lean();
  res.json({ structure: s, summary: pm.structureSummary(s, maps), maps });
});
route('post', '/structures', STRUCTURE_PAGES, async (req, res, a) => {
  const kind = pm.kindOf(req.body?.kind); await needPage(a, kind);
  const doc = pm.normaliseStructure(req.body, kind);
  for (const c of doc.components) for (const s of [...c.subcomponents, ...c.remedial.subcomponents]) delete s._id;
  const row = await Structure.create({ ...doc, colid: a.colid, user: a.email });
  res.json({ message: 'Structure created', structure: row.toObject() });
});
// Excel upload: one row for each sub-component. A page adds only its own kind, and a structure with any wrong row is left out.
const UPLOAD_FIELDS = ['name', 'component', 'set', 'subcomponent', 'subfullmarks', 'scaledmarks', 'questions'];
async function uploadedStructures(a, body) {
  const kind = pm.kindOf(body?.kind), rows = body?.rows; await needPage(a, kind);
  if (!Array.isArray(rows) || !rows.length || rows.some(r => !r || typeof r !== 'object' || Array.isArray(r))) fail('The file has no rows');
  if (rows.length > 2000) fail('Upload at most 2,000 rows at a time');
  const { drafts, errors } = structuresFromRows(rows.map(r => ({ ...r, kind: text(r.kind) || kind })), await Structure.distinct('name', { colid: a.colid }));
  const other = kind === 'general' ? 'Marks structures' : 'General marks structures';
  const own = drafts.filter(d => { if (d.doc.kind === kind) return true; d.rows.forEach(i => { errors[i] = `This is a ${d.doc.kind} structure. Upload it in ${other}`; }); return false; });
  return { drafts: own, errors, view: i => ({ ...Object.fromEntries(UPLOAD_FIELDS.map(f => [f, text(rows[i][f])])), rowNumber: rows[i].rowNumber, error: errors[i] || '' }), rows };
}
route('post', '/structures/upload-check', STRUCTURE_PAGES, async (req, res, a) => { const u = await uploadedStructures(a, req.body); res.json({ rows: u.rows.map((r, i) => u.view(i)) }); });
route('post', '/structures/upload', STRUCTURE_PAGES, async (req, res, a) => {
  const u = await uploadedStructures(a, req.body);
  for (const d of u.drafts) {
    try { await Structure.create({ ...d.doc, colid: a.colid, user: a.email }); } catch (e) { d.rows.forEach(i => { u.errors[i] = e.code === 11000 ? 'This name already exists' : e.message; }); }
  }
  res.json({ results: u.rows.map((r, i) => { const x = u.view(i); return { ...x, status: x.error ? 'Failed' : 'Saved' }; }) });
});
route('put', '/structures/:id', STRUCTURE_PAGES, async (req, res, a) => {
  const before = await structureFor(a.colid, req.params.id); await needPage(a, before.kind);
  const doc = pm.normaliseStructure(req.body, before.kind);
  const known = new Set(pm.allSubs(before).map(x => String(x.sub._id)));
  for (const c of doc.components) for (const s of [...c.subcomponents, ...c.remedial.subcomponents]) if (s._id && !known.has(s._id)) fail('Invalid sub-component');
  const entered = new Set((await Entry.distinct('subcomponentid', { colid: a.colid, structureid: before._id })).map(String));
  const problems = pm.breakingEdits(before, doc, entered);
  if (problems.length) fail(problems.join('; '));
  await Structure.updateOne({ colid: a.colid, _id: before._id }, { $set: { ...doc, user: a.email } }, { runValidators: true });
  res.json({ message: 'Structure saved', structure: await Structure.findOne({ colid: a.colid, _id: before._id }).lean() });
});
route('delete', '/structures/:id', STRUCTURE_PAGES, async (req, res, a) => {
  const s = await structureFor(a.colid, req.params.id); await needPage(a, s.kind);
  if (await CourseMap.exists({ colid: a.colid, structureid: s._id })) fail('Remove its course assignments first');
  await Structure.deleteOne({ colid: a.colid, _id: s._id });
  res.json({ message: 'Structure deleted' });
});

/* ---------- Structure to course mapping ---------- */
route('post', '/structures/:id/courses', STRUCTURE_PAGES, async (req, res, a) => {
  const s = await structureFor(a.colid, req.params.id); await needPage(a, s.kind);
  const academicyear = need(req.body.academicyear, 'an academic year'), regulation = need(req.body.regulation, 'a regulation');
  const picked = Array.isArray(req.body.courses) ? req.body.courses : [];
  if (!picked.length) fail('Select at least one course');
  if (picked.length > 500) fail('Select at most 500 courses at a time');
  const wanted = picked.map(c => ({ programcode: need(c?.programcode, 'a program'), semester: need(c?.semester, 'a semester'), coursecode: need(c?.coursecode, 'a course') }));
  const masters = await Courses.find({ colid: a.colid, academicyear, regulation, $or: wanted }).select('program programcode semester course coursecode').lean();
  const key = r => [r.programcode, r.semester, r.coursecode].join('|'), master = new Map(masters.map(m => [key(m), m]));
  const existing = new Map((await CourseMap.find({ colid: a.colid, academicyear, regulation, $or: wanted }).lean()).map(m => [key(m), m]));
  const added = [], skipped = [];
  for (const w of wanted) {
    const m = master.get(key(w));
    if (!m) { skipped.push(`${w.coursecode}: not in the course list for this year and regulation`); continue; }
    const e = existing.get(key(w));
    if (e) { if (String(e.structureid) !== String(s._id)) skipped.push(`${m.course || m.coursecode} (semester ${m.semester}) already uses another structure`); continue; }
    added.push({ colid: a.colid, structureid: s._id, academicyear, regulation, program: m.program, programcode: m.programcode, semester: m.semester, course: m.course, coursecode: m.coursecode, user: a.email });
  }
  if (added.length) await CourseMap.insertMany(added, { ordered: false });
  res.json({ message: `${added.length} course${added.length === 1 ? '' : 's'} assigned`, added: added.length, skipped });
});
route('delete', '/course-maps/:id', STRUCTURE_PAGES, async (req, res, a) => {
  const m = await CourseMap.findOne({ colid: a.colid, _id: oid(req.params.id) }).lean();
  if (!m) fail('Assignment not found', 404);
  await needPage(a, (await Structure.findOne({ colid: a.colid, _id: m.structureid }).select('kind').lean())?.kind);
  if (await Entry.exists({ colid: a.colid, academicyear: m.academicyear, programcode: m.programcode, coursecode: m.coursecode, structureid: m.structureid })) fail('Marks are already entered for this course with this structure');
  await CourseMap.deleteOne({ colid: a.colid, _id: m._id });
  res.json({ message: 'Course removed from the structure' });
});

/* ---------- Marks-entry assignments ---------- */
route('get', '/assignments', ASSIGN_PAGES, async (req, res, a) => {
  const kind = pm.kindOf(req.query.kind); await needPage(a, kind, 'assign');
  const filter = { colid: a.colid, academicyear: need(req.query.academicyear, 'an academic year'), ...kindFilter(kind) };
  const rows = await Assign.find(filter).sort({ createdAt: -1 }).limit(2000).lean();
  const structures = new Map((await Structure.find({ colid: a.colid, _id: { $in: [...new Set(rows.map(r => String(r.structureid)))] } }).lean()).map(s => [String(s._id), s]));
  const today = pm.todayIST();
  res.json(rows.map(r => {
    const s = structures.get(String(r.structureid)), subs = r.subcomponentids.map(id => s && pm.findSub(s, id)).filter(Boolean).map(x => x.sub.name);
    return { ...r, mode: pm.modeOf(r.mode), component: s?.components.find(c => c.code === r.componentcode)?.name || r.componentcode, structure: s?.name || '', subcomponents: subs.join(', '), window: pm.windowState(r, today) };
  }));
});
route('post', '/assignments', ASSIGN_PAGES, async (req, res, a) => {
  const b = req.body || {}, kind = pm.kindOf(b.kind), mode = pm.modeOf(b.mode);
  await needPage(a, kind, 'assign');
  const academicyear = need(b.academicyear, 'an academic year'), regulation = need(b.regulation, 'a regulation'), programcode = need(b.programcode, 'a program'), semester = need(b.semester, 'a semester');
  const coursecodes = list(b.coursecodes, 'courses', 100), subids = list(b.subcomponentids, 'sub-components', 30), componentcode = need(b.componentcode, 'a component', 10);
  if (!coursecodes.length) fail('Select at least one course');
  if (!subids.length) fail('Select at least one sub-component');
  const startdate = text(b.startdate), enddate = text(b.enddate);
  if (!pm.isDate(startdate) || !pm.isDate(enddate)) fail('Select the start and end dates');
  if (startdate > enddate) fail('The end date must be on or after the start date');
  const maps = await CourseMap.find({ colid: a.colid, academicyear, regulation, programcode, semester, coursecode: { $in: coursecodes } }).lean();
  const missing = coursecodes.filter(c => !maps.some(m => m.coursecode === c));
  if (missing.length && !text(b.structureid)) fail(`Choose a marks structure for ${missing.join(', ')}`);
  const structureIds = new Set(maps.map(m => String(m.structureid)));
  if (missing.length) structureIds.add(oid(b.structureid));
  if (structureIds.size > 1) fail('The selected courses use different structures; assign them separately');
  const s = await structureFor(a.colid, [...structureIds][0]), comp = s.components.find(c => c.code === componentcode);
  // Courses without a structure get the chosen one together with the assignment, once everything else is valid.
  const fresh = [];
  if (missing.length) {
    if (!await canOpen(a, [pm.kindOf(s.kind) === 'general' ? PAGES.generalStructures : PAGES.structures])) fail(`You cannot give a marks structure to ${missing.join(', ')}. Ask for access to ${pm.kindOf(s.kind) === 'general' ? 'General marks structures' : 'Marks structures'}`, 403);
    const masters = await Courses.find({ colid: a.colid, academicyear, regulation, programcode, semester, coursecode: { $in: missing } }).select('program course coursecode').lean();
    for (const code of missing) {
      const m = masters.find(x => x.coursecode === code);
      if (!m) fail(`${code} is not in the course list for this year and regulation`);
      fresh.push({ colid: a.colid, structureid: s._id, academicyear, regulation, program: m.program, programcode, semester, course: m.course, coursecode: code, user: a.email });
    }
  }
  if (!comp) fail('Select a component');
  const set = mode === 'Remedial' ? comp.remedial?.subcomponents || [] : comp.subcomponents || [];
  if (!set.length) fail(`${pm.compLabel(comp)} has no ${mode.toLowerCase()} sub-components in ${s.name}`);
  for (const id of subids) if (!set.some(x => String(x._id) === id)) fail(`Select ${mode.toLowerCase()} sub-components of the chosen component`);
  const user = await User.findOne({ colid: a.colid, email: exact(need(b.useremail, 'a user', 200)), role: { $not: /^Student$/i } }).select('name email').lean();
  if (!user) fail('Select a user from your institution');
  const exam = await Exams.findOne({ colid: a.colid, academicyear, examcode: need(b.examcode, 'an exam') }).select('examname examcode programcode').lean();
  if (!exam) fail('Select an exam for this academic year');
  const clash = await Assign.findOne({ colid: a.colid, academicyear, examcode: exam.examcode, programcode, coursecode: { $in: coursecodes }, subcomponentids: { $in: subids }, status: 'Active' }).lean();
  if (clash) fail(`${clash.course || clash.coursecode} already has one of these sub-components assigned to ${clash.username || clash.useremail}`);
  if (fresh.length) await CourseMap.insertMany(fresh);
  const rows = [...maps, ...fresh].map(m => ({
    colid: a.colid, academicyear, regulation, program: m.program, programcode, semester, course: m.course, coursecode: m.coursecode, structureid: s._id,
    componentcode, mode, kind, subcomponentids: subids, useremail: user.email.toLowerCase(), username: user.name, startdate, enddate, exam: exam.examname, examcode: exam.examcode, status: 'Active', user: a.email
  }));
  await Assign.insertMany(rows);
  res.json({ message: `${rows.length} assignment${rows.length === 1 ? '' : 's'} created` });
});
async function assignmentFor(a, id) {
  const r = await Assign.findOne({ colid: a.colid, _id: oid(id) }).select('kind').lean();
  if (!r) fail('Assignment not found', 404);
  await needPage(a, r.kind, 'assign');
}
route('patch', '/assignments/:id', ASSIGN_PAGES, async (req, res, a) => {
  await assignmentFor(a, req.params.id);
  const startdate = text(req.body?.startdate), enddate = text(req.body?.enddate), status = text(req.body?.status) || 'Active';
  if (!pm.isDate(startdate) || !pm.isDate(enddate) || startdate > enddate) fail('Select a valid date window');
  if (!['Active', 'Inactive'].includes(status)) fail('Invalid status');
  const r = await Assign.updateOne({ colid: a.colid, _id: oid(req.params.id) }, { $set: { startdate, enddate, status } });
  if (!r.matchedCount) fail('Assignment not found', 404);
  res.json({ message: 'Assignment updated' });
});
route('delete', '/assignments/:id', ASSIGN_PAGES, async (req, res, a) => {
  await assignmentFor(a, req.params.id);
  const r = await Assign.deleteOne({ colid: a.colid, _id: oid(req.params.id) });
  if (!r.deletedCount) fail('Assignment not found', 404);
  res.json({ message: 'Assignment removed. Marks already entered are kept.' });
});

/* ---------- Marks entry (the assigned user) ---------- */
const rollFilter = r => ({ colid: r.colid, academicyear: r.academicyear, examcode: r.examcode, programcode: r.programcode, coursecode: r.coursecode });
async function rollFor(r) { return pm.rollStudents(await Roll.find(rollFilter(r)).select('regno student').limit(5000).lean()); }
async function entryCounts(r) { return Entry.find({ ...rollFilter(r), subcomponentid: { $in: r.subcomponentids } }).select('regno subcomponentid').lean(); }

route('get', '/entry/mine', ENTRY_PAGES, async (req, res, a) => {
  const rows = await Assign.find({ colid: a.colid, useremail: String(a.email || '').toLowerCase(), status: 'Active' }).sort({ enddate: 1 }).limit(500).lean();
  const structures = new Map((await Structure.find({ colid: a.colid, _id: { $in: [...new Set(rows.map(r => String(r.structureid)))] } }).lean()).map(s => [String(s._id), s]));
  const today = pm.todayIST(), out = [];
  for (const r of rows) {
    const s = structures.get(String(r.structureid)), comp = s?.components.find(c => c.code === r.componentcode);
    const subs = r.subcomponentids.map(id => s && pm.findSub(s, id)).filter(Boolean).map(x => ({ _id: String(x.sub._id), name: x.sub.name, questions: x.sub.questions, fullmarks: x.sub.fullmarks }));
    out.push({ _id: r._id, mode: pm.modeOf(r.mode), kind: pm.kindOf(r.kind), academicyear: r.academicyear, program: r.program, programcode: r.programcode, semester: r.semester, course: r.course, coursecode: r.coursecode, exam: r.exam, examcode: r.examcode, componentcode: r.componentcode, component: comp?.name || r.componentcode, structure: s?.name || '', subcomponents: subs, startdate: r.startdate, enddate: r.enddate, window: pm.windowState(r, today), ...pm.progress(r, await rollFor(r), await entryCounts(r)) });
  }
  res.json({ today, rows: out });
});
async function mySheet(a, id) {
  const r = await Assign.findOne({ colid: a.colid, _id: oid(id), useremail: String(a.email || '').toLowerCase(), status: 'Active' }).lean();
  if (!r) fail('This marks entry is not assigned to you', 403);
  const s = await structureFor(a.colid, r.structureid), comp = s.components.find(c => c.code === r.componentcode);
  const subs = r.subcomponentids.map(id2 => pm.findSub(s, id2)).filter(Boolean).map(x => x.sub);
  if (!subs.length) fail('The assigned sub-components no longer exist in the structure');
  return { r, s, comp, subs };
}
route('get', '/entry/sheet/:id', ENTRY_PAGES, async (req, res, a) => {
  const { r, s, comp, subs } = await mySheet(a, req.params.id);
  const [students, entries] = await Promise.all([rollFor(r), Entry.find({ ...rollFilter(r), subcomponentid: { $in: subs.map(x => String(x._id)) } }).select('regno subcomponentid questions total').lean()]);
  const marks = {};
  for (const e of entries) { marks[e.regno] = marks[e.regno] || {}; marks[e.regno][e.subcomponentid] = { questions: e.questions, total: e.total }; }
  res.json({
    assignment: { ...r, mode: pm.modeOf(r.mode), structure: s.name, component: comp?.name || r.componentcode, window: pm.windowState(r) },
    subcomponents: subs.map(subView),
    students, marks
  });
});
route('post', '/entry/sheet/:id', ENTRY_PAGES, async (req, res, a) => {
  const { r, s, subs } = await mySheet(a, req.params.id), state = pm.windowState(r);
  if (state !== 'Open') fail(state === 'Upcoming' ? `Marks entry opens on ${r.startdate}` : `Marks entry closed on ${r.enddate}`, 403);
  const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
  if (!rows.length) fail('Nothing to save');
  if (rows.length > 5000) fail('Too many rows');
  const students = new Map((await rollFor(r)).map(x => [x.regno, x])), bySub = new Map(subs.map(x => [String(x._id), x]));
  const ops = [];
  for (const row of rows) {
    const regno = text(row?.regno), student = students.get(regno);
    if (!student) fail(`${regno || 'A student'} is not on the examroll for ${r.coursecode}`);
    if (!row.marks || typeof row.marks !== 'object' || Array.isArray(row.marks)) fail(`${regno}: invalid marks`);
    for (const [subid, questions] of Object.entries(row.marks)) {
      const sub = bySub.get(subid);
      if (!sub) fail('Marks were sent for a sub-component that is not assigned to you');
      const key = { ...rollFilter(r), subcomponentid: subid, regno };
      const value = pm.entryValues(sub, questions, regno);
      if (!value) { ops.push({ deleteOne: { filter: key } }); continue; }
      ops.push({ updateOne: { filter: key, upsert: true, update: { $set: { ...value, fullmarks: sub.fullmarks, student: student.student, regulation: r.regulation, program: r.program, semester: r.semester, course: r.course, exam: r.exam, structureid: s._id, componentcode: r.componentcode, mode: pm.modeOf(r.mode), subcomponent: sub.name, assignmentid: r._id, user: a.email } } } });
    }
  }
  if (ops.length) await Entry.bulkWrite(ops, { ordered: true });
  res.json({ message: `Saved marks for ${rows.length} student${rows.length === 1 ? '' : 's'}`, saved: rows.length });
});

/* ---------- Progress ---------- */
const PROGRESS = [PAGES.progress, PAGES.processing];
route('get', '/progress/options', PROGRESS, async (req, res, a) => {
  const years = clean(await Assign.distinct('academicyear', { colid: a.colid })).sort().reverse();
  const academicyear = text(req.query.academicyear);
  const exams = academicyear ? await Assign.aggregate([{ $match: { colid: a.colid, academicyear } }, { $group: { _id: '$examcode', exam: { $first: '$exam' } } }, { $sort: { exam: 1 } }]) : [];
  res.json({ years, exams: exams.map(e => ({ examcode: e._id, exam: e.exam || e._id })) });
});
const examScope = (a, q) => ({ colid: a.colid, academicyear: need(q.academicyear, 'an academic year'), examcode: need(q.examcode, 'an exam') });
route('get', '/progress', [PAGES.progress], async (req, res, a) => {
  const scope = examScope(a, req.query), rows = await Assign.find(scope).sort({ programcode: 1, semester: 1, course: 1, componentcode: 1 }).limit(1000).lean();
  const structures = new Map((await Structure.find({ colid: a.colid, _id: { $in: [...new Set(rows.map(r => String(r.structureid)))] } }).lean()).map(s => [String(s._id), s]));
  const today = pm.todayIST(), cache = new Map(), out = [];
  for (const r of rows) {
    const k = [r.programcode, r.coursecode].join('|');
    if (!cache.has(k)) cache.set(k, await rollFor(r));
    const s = structures.get(String(r.structureid)), subs = r.subcomponentids.map(id => s && pm.findSub(s, id)).filter(Boolean).map(x => x.sub.name);
    out.push({ _id: r._id, mode: pm.modeOf(r.mode), kind: pm.kindOf(r.kind), program: r.program, programcode: r.programcode, semester: r.semester, course: r.course, coursecode: r.coursecode, componentcode: r.componentcode, component: s?.components.find(c => c.code === r.componentcode)?.name || r.componentcode, subcomponents: subs, username: r.username, useremail: r.useremail, startdate: r.startdate, enddate: r.enddate, status: r.status, window: pm.windowState(r, today), structure: s?.name || '', ...pm.progress(r, cache.get(k), await entryCounts(r)) });
  }
  res.json(out);
});
route('get', '/progress/:id', [PAGES.progress], async (req, res, a) => {
  const r = await Assign.findOne({ colid: a.colid, _id: oid(req.params.id) }).lean();
  if (!r) fail('Assignment not found', 404);
  const s = await Structure.findOne({ colid: a.colid, _id: r.structureid }).lean(), subs = r.subcomponentids.map(id => s && pm.findSub(s, id)).filter(Boolean).map(x => x.sub);
  const [students, entries] = await Promise.all([rollFor(r), Entry.find({ ...rollFilter(r), subcomponentid: { $in: r.subcomponentids } }).select('regno subcomponentid questions total updatedAt user').lean()]);
  res.json({ assignment: { ...r, structure: s?.name || '' }, subcomponents: subs.map(x => ({ _id: String(x._id), name: x.name, questions: x.questions, fullmarks: x.fullmarks })), students, entries });
});
route('get', '/export', [PAGES.progress], async (req, res, a) => {
  const scope = examScope(a, req.query);
  res.json(await Entry.find(scope).select('-_id -colid -__v -assignmentid -structureid').sort({ programcode: 1, semester: 1, coursecode: 1, componentcode: 1, subcomponent: 1, regno: 1 }).limit(100000).lean());
});

/* ---------- Processing ---------- */
route('get', '/process/courses', [PAGES.processing], async (req, res, a) => {
  const scope = examScope(a, req.query);
  const rows = await Assign.aggregate([{ $match: { ...scope, ...modeFilter(req.query.mode) } }, { $group: { _id: { programcode: '$programcode', semester: '$semester', coursecode: '$coursecode' }, program: { $first: '$program' }, course: { $first: '$course' } } }, { $limit: 2000 }]);
  res.json(rows.map(r => ({ ...r._id, program: r.program || r._id.programcode, course: r.course || r._id.coursecode })).sort((x, y) => x.program.localeCompare(y.program) || numericSort(x.semester, y.semester) || String(x.course).localeCompare(String(y.course))));
});
async function processScope(a, q) {
  const scope = examScope(a, q), programcode = need(q.programcode, 'a program'), semester = need(q.semester, 'a semester'), coursecodes = list(q.coursecodes, 'courses', 200);
  const filter = { ...scope, programcode, semester, ...(coursecodes.length ? { coursecode: { $in: coursecodes } } : {}) };
  const mode = pm.modeOf(q.mode);
  return { scope, filter, programcode, semester, coursecodes, mode, Model: mode === 'Remedial' ? RemedialResult : Result };
}
route('post', '/process', [PAGES.processing], async (req, res, a) => {
  const { scope, filter, mode, Model } = await processScope(a, req.body || {});
  const assigns = await Assign.find({ ...filter, ...modeFilter(mode) }).lean();
  if (!assigns.length) fail(`No ${mode.toLowerCase()} marks-entry assignments match this selection`);
  const courses = new Map();
  for (const r of assigns) if (!courses.has(r.coursecode)) courses.set(r.coursecode, r);
  const ops = [], blocked = [];
  let processed = 0;
  for (const r of courses.values()) {
    const map = await CourseMap.findOne({ colid: a.colid, academicyear: r.academicyear, regulation: r.regulation, programcode: r.programcode, semester: r.semester, coursecode: r.coursecode }).lean();
    const s = await Structure.findOne({ colid: a.colid, _id: map?.structureid || r.structureid }).lean();
    if (!s) { blocked.push(`${r.course || r.coursecode}: structure not found`); continue; }
    const issues = pm.structureIssues(s);
    if (issues.length) { blocked.push(`${r.course || r.coursecode} (${s.name}): ${issues.join('; ')}`); continue; }
    const entries = await Entry.find({ ...rollFilter(r), structureid: s._id }).select('regno subcomponentid total').lean();
    const byStudent = {};
    for (const e of entries) { byStudent[e.regno] = byStudent[e.regno] || {}; byStudent[e.regno][e.subcomponentid] = e; }
    // Remedial results are only for students with at least one remedial mark in this course.
    const remedialIds = new Set(pm.allSubs(s).filter(x => x.mode === 'Remedial').map(x => String(x.sub._id)));
    const students = (await rollFor(r)).filter(st => mode !== 'Remedial' || Object.keys(byStudent[st.regno] || {}).some(id => remedialIds.has(id)));
    for (const st of students) {
      const result = pm.processStudent(s, byStudent[st.regno] || {}, mode);
      ops.push({ updateOne: { filter: { ...scope, programcode: r.programcode, coursecode: r.coursecode, regno: st.regno }, upsert: true, update: { $set: { ...result, regulation: r.regulation, program: r.program, semester: r.semester, course: r.course, exam: r.exam, structureid: s._id, structure: s.name, student: st.student, processedby: a.email, processedat: new Date() } } } });
      processed++;
    }
  }
  for (let i = 0; i < ops.length; i += 1000) await Model.bulkWrite(ops.slice(i, i + 1000), { ordered: false });
  res.json({ message: `Processed ${processed} ${mode.toLowerCase()} student result${processed === 1 ? '' : 's'}`, processed, mode, blocked, rows: await Model.find(filter).sort({ coursecode: 1, regno: 1 }).lean() });
});
route('get', '/results', [PAGES.processing], async (req, res, a) => {
  const { filter, Model } = await processScope(a, req.query);
  res.json(await Model.find(filter).sort({ coursecode: 1, regno: 1 }).limit(20000).lean());
});

module.exports = router;
module.exports.PAGES = PAGES;
