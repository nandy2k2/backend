// Dashboard > Marks entry dashboard, mounted at /api/v2/marks-entry-dashboard. colid and the user come from the login token.
// It uses the records of General marks entry assignment, Marks entry and Marks processing, and adds several examiners for one component.
const router = require('express').Router(), Exams = require('./examConductDashboard'), { scopeFrom } = Exams.tools;
const Assign = require('../Models/pharmamarkassignds'), Entry = require('../Models/pharmamarkentryds'), Own = require('../Models/marksexaminerentryds'), Rule = require('../Models/marksprocessruleds'), CourseMap = require('../Models/pharmamarkcoursemapds'), Structure = require('../Models/pharmamarkstructureds'), Exam = require('../Models/conductexamds'), Roll = require('../Models/conductexamrollds'), User = require('../Models/user');
const { text, key, exact, uniq, fail, oid, plural, invalid, rowsOf, run, guard, staff, canOpen } = require('../services/staffGuard'), R = require('../services/examConductRules'), C = require('../services/marksCombineRules'), X = require('../services/marksExaminers'), B = require('../services/marksEntryBoard'), pm = require('../services/pharmacyMarks'), { inScope, scopeOf } = require('../services/academicCoordinatorScope');
const Grading = require('./marksGrading');
const PAGE = '/marks-entry-dashboard', SCHEMES = { general: '/general-marks-structures', pharmacy: '/pharmacy-marks-structures' };
router.use(guard(() => [PAGE]));

/* ---------- reading ---------- */
const F = (...n) => Object.fromEntries(n.map(f => [f, `$${f}`])), COURSE = F('examcode', 'programcode', 'coursecode');
async function source(a, academicyear, mode, deep) {
  const q = { colid: a.colid, academicyear }, Results = X.ResultOf(mode), [d0, allAssigns, maps, shared, own, results, t1, t2, rules] = await Promise.all([Exams.load(a, academicyear), Assign.find({ ...q, ...X.modeFilter(mode) }).lean(), CourseMap.find(q).lean(),
    Entry.aggregate([{ $match: q }, { $group: { _id: { ...COURSE, subcomponentid: '$subcomponentid' }, n: { $sum: 1 } } }]).then(l => l.map(x => ({ ...x._id, n: x.n }))), Own.aggregate([{ $match: q }, { $group: { _id: '$assignmentid', n: { $sum: 1 } } }]),
    Results.aggregate([{ $match: q }, { $group: { _id: COURSE, n: { $sum: 1 }, complete: { $sum: { $cond: [{ $eq: ['$status', 'Complete'] }, 1, 0] } }, at: { $min: '$processedat' } } }]).then(l => l.map(x => ({ ...x._id, n: x.n, complete: x.complete, at: x.at }))),
    ...[Entry, Own].map(M => M.aggregate([{ $match: q }, { $group: { _id: COURSE, at: { $max: '$updatedAt' } } }]).then(l => l.map(x => ({ ...x._id, at: x.at })))), Rule.find({ ...q, mode: pm.modeOf(mode) }).lean()]);
  const assigns = allAssigns.filter(x => inScope(d0.scope, x)), touched = new Map(); for (const x of [...t1, ...t2]) { const k = `${x.examcode}|${x.programcode}|${x.coursecode}`; if (!touched.has(k) || touched.get(k).at < x.at) touched.set(k, x); }
  // An assignment made on the older page can be for an exam that this course is not part of yet. It must still show here.
  const d = R.withOlder({ ...d0, rolls: [...d0.rolls, ...assigns.map(x => ({ examcode: x.examcode, exam: x.exam, regulation: x.regulation, program: x.program, programcode: x.programcode, semester: x.semester, course: x.course, coursecode: x.coursecode, n: 0 }))] });
  const ids = [...new Set([...maps, ...assigns].map(x => String(x.structureid)))], schemes = new Map((await Structure.find({ colid: a.colid, _id: { $in: ids } }).lean()).map(s => [String(s._id), B.schemeView(s, mode)])), ruleOf = new Map(rules.map(r => [`${key(r.examcode)}|${key(r.programcode)}|${key(r.coursecode)}`, r]));
  const marks = deep ? B.highDifference(assigns, await Own.find({ colid: a.colid, academicyear, mode: pm.modeOf(mode), assignmentid: { $in: assigns.filter(x => x.examinerno != null).map(x => x._id) } }).select('assignmentid subcomponentid regno total fullmarks').lean(), ruleOf) : null;
  return { d, extra: { assigns, maps, schemes, shared, own, results, touched: [...touched.values()], marks, rules: ruleOf, mode, today: pm.todayIST() } };
}
async function grid(a, b, deep = false) { const s = scopeFrom(b), mode = pm.modeOf(b.mode), { d, extra } = await source(a, s.academicyear, mode, deep); return { s, mode, d, extra, rows: await Grading.decorate(a, s.academicyear, mode, B.decorate(R.buildRows(d, s), extra)) }; }
// every: the whole list, for an upload.
async function picked(a, b, { max = 1000, every } = {}) {
  const g = await grid(a, b); if (every) return g; const ids = new Set((Array.isArray(b.ids) ? b.ids : []).filter(x => typeof x === 'string')); if (!ids.size || ids.size > max) throw fail(`Select 1 to ${max} courses`);
  const list = g.rows.filter(r => ids.has(r.id)); if (!list.length) throw fail('These courses have changed. Refresh the list and select them again.', 409); return { ...g, list };
}
router.get('/home', run(async (req, a) => {
  const years = uniq((await Promise.all([Exam.distinct('academicyear', { colid: a.colid }), Roll.distinct('academicyear', { colid: a.colid }), Assign.distinct('academicyear', { colid: a.colid })])).flat()).reverse(), academicyear = years.includes(text(req.query.academicyear)) ? text(req.query.academicyear) : years[0] || ''; if (!academicyear) return { years, academicyear };
  const { d, extra } = await source(a, academicyear, 'Regular', true), add = await Grading.prepare(a, academicyear, 'Regular'), all = [], combos = [];
  for (const examtype of R.EXAMTYPES) for (const session of R.SESSIONS) for (const type of R.TYPES) { const rows = add(B.decorate(R.buildRows(d, { session, type, examtype }), extra)).filter(r => r.exam.state === 'done'); if (rows.length) { all.push(...rows); combos.push({ session, type, examtype, ...B.summary(rows) }); } }
  return { years, academicyear, total: { ...B.summary(all), ...Grading.totals(all) }, sheets: await require('./marksheetDesk').counts(a.colid, academicyear), combos, limited: !!d.scope };
}));
router.get('/grid', run(async (req, a) => { const { rows, extra } = await grid(a, req.query, true), used = new Set(rows.map(r => r.scheme?.id)); return { rows, summary: B.summary(rows), schemes: [...extra.schemes.values()].filter(s => used.has(s.id)) }; }));
router.get('/options', run(async (req, a) => {
  const s = scopeFrom(req.query), own = await scopeOf(a), exams = (await Exam.find({ colid: a.colid, academicyear: s.academicyear, session: s.session }).select('examname examcode programcode program type conducttype').sort({ examname: 1 }).lean()).filter(e => (e.type || 'Regular') === s.examtype && (!text(e.conducttype) || e.conducttype === s.type) && (!text(e.programcode) || inScope(own, { programcode: e.programcode })));
  const kinds = []; for (const k of Object.keys(SCHEMES)) if (await canOpen(a, [SCHEMES[k]])) kinds.push(k);
  const schemes = kinds.length ? (await Structure.find({ colid: a.colid, ...(kinds.length === 2 ? {} : kinds[0] === 'general' ? { kind: 'general' } : { kind: { $ne: 'general' } }) }).sort({ name: 1 }).limit(1000).lean()).filter(x => !pm.structureIssues(x).length).map(x => B.schemeView(x, req.query.mode)) : [];
  return { exams: exams.map(e => ({ examcode: e.examcode, exam: e.examname, programcode: text(e.programcode), program: text(e.program) })), schemes };
}));
router.get('/staff', run(async (req, a) => ({ rows: await staff(a, req.query.search) })));

/* ---------- assigning ---------- */
function datesOf(b, errors, { past = false } = {}) { const v = { startdate: text(b.startdate), enddate: text(b.enddate) }; for (const [f, l] of [['startdate', 'start date'], ['enddate', 'end date']]) if (!pm.isDate(v[f])) errors[f] = `Choose the ${l}`; if (!errors.startdate && !errors.enddate && v.enddate < v.startdate) errors.enddate = 'Must be on or after the start date'; else if (!errors.enddate && !past && v.enddate < pm.todayIST()) errors.enddate = 'This date is already over'; return v; }
async function peopleBy(a, emails) { const l = [...new Set(emails.map(key).filter(Boolean))], m = new Map(); for (let i = 0; i < l.length; i += 200) for (const u of await User.find({ colid: a.colid, role: { $not: /^student$/i }, email: { $in: l.slice(i, i + 200).map(exact) } }).select('name email').lean()) m.set(key(u.email), { email: key(u.email), name: text(u.name) || u.email }); return m; }
const allowed = a => { const m = new Map(); return kind => { if (!m.has(kind)) m.set(kind, canOpen(a, [SCHEMES[kind]])); return m.get(kind); }; };
// Course of the exam conduct list -> the record that names it in Assessment schemes. A course without one gets the chosen scheme.
async function mapFor(a, r, academicyear, extra, structure, may) {
  const old = extra.maps.find(m => R.courseKey(m) === R.courseKey(r)); if (old) return old; if (!structure) throw fail('It has no assessment scheme. Choose one.');
  if (!await may(pm.kindOf(structure.kind))) throw fail('It has no assessment scheme, and you cannot add one'); if (![r.regulation, r.semester, r.coursecode].every(Boolean)) throw fail('Its regulation, semester or code is empty');
  const doc = { academicyear, regulation: r.regulation, programcode: r.programcode, semester: r.semester, coursecode: r.coursecode }; await CourseMap.updateOne({ colid: a.colid, ...doc }, { $setOnInsert: { structureid: structure._id, program: r.program, course: r.course, user: a.email } }, { upsert: true }); return CourseMap.findOne({ colid: a.colid, ...doc }).lean();
}
// parts: [{ code, subs, people }]. Everything of the course is checked before the first record is saved.
async function give(a, { r, s, mode, map, structure, exam, parts, dates, by }) {
  if (!(await X.studentsOf({ colid: a.colid, academicyear: s.academicyear, examcode: exam.examcode, programcode: map.programcode, coursecode: map.coursecode })).length) throw fail(NOBODY, 409);
  const jobs = []; for (const p of parts) {
    const c = structure.components.find(x => x.code === p.code), set = c ? B.setOf(c, mode).map(x => String(x._id)) : []; if (!c || !set.length) throw fail('A component is not part of its scheme'); const subs = p.subs?.length ? [...new Set(p.subs)] : set; if (subs.some(id => !set.includes(id))) throw fail(`Choose sub-components of ${pm.compLabel(c)}`);
    jobs.push({ base: { colid: a.colid, academicyear: s.academicyear, regulation: map.regulation, program: map.program || r.program, programcode: map.programcode, semester: map.semester, course: map.course || r.course, coursecode: map.coursecode, structureid: structure._id, componentcode: c.code, mode, kind: pm.kindOf(structure.kind), subcomponentids: subs, exam: exam.examname, examcode: exam.examcode }, people: p.people, label: pm.compLabel(c) });
  }
  const near = await Assign.find({ ...X.courseOf(jobs[0].base), ...X.modeFilter(mode) }).lean();
  for (const j of jobs) for (const p of j.people) if (near.some(x => x.useremail === p.email && x.componentcode === j.base.componentcode && X.sameSubs(x, j.base))) throw fail(`${p.name} is already an examiner of ${j.label}`, 409);
  let n = 0; for (const j of jobs) n += (await X.addExaminers({ ...j, dates, by })).length; return n;
}
const NOBODY = 'No student has attendance Yes on the exam roll. Mark Exam attendance in Exam conduct dashboard first.';
const examBy = async (a, academicyear) => { const m = new Map((await Exam.find({ colid: a.colid, academicyear }).select('examname examcode').lean()).map(e => [key(e.examcode), e])); return m; };
router.post('/assign', run(async (req, a) => {
  const b = req.body || {}, errors = {}, dates = datesOf(b, errors), groups = Array.isArray(b.groups) ? b.groups.filter(g => g && typeof g === 'object') : [], g = await picked(a, b), exams = await examBy(a, g.s.academicyear), chosen = text(b.examcode) ? exams.get(key(b.examcode)) : null; if (text(b.examcode) && !chosen) errors.examcode = 'Choose the exam';
  if (!chosen && g.list.some(r => !r.exam.examcode)) errors.examcode = 'Choose the exam for the courses that have none';
  const found = await peopleBy(a, groups.flatMap(x => (Array.isArray(x.parts) ? x.parts : []).flatMap(p => (Array.isArray(p?.examiners) ? p.examiners : [])))), plans = new Map();
  for (const x of groups) {
    const sid = text(x.structureid), parts = (Array.isArray(x.parts) ? x.parts : []).map(p => ({ code: text(p?.code), subs: Array.isArray(p?.subs) ? p.subs.map(text) : [], emails: (Array.isArray(p?.examiners) ? p.examiners : []).map(key) })).filter(p => p.emails.length);
    for (const p of parts) { const at = `${sid}.${p.code}`; if (p.emails.length > 10) errors[at] = 'At most 10 examiners'; else if (new Set(p.emails).size < p.emails.length) errors[at] = 'The same person is chosen twice'; else if (p.emails.some(e => !found.has(e))) errors[at] = 'Choose each examiner from the list'; p.people = p.emails.map(e => found.get(e)); } if (parts.length) plans.set(sid, parts);
  }
  if (!plans.size) errors.examiners = 'Choose at least one examiner'; invalid(errors); const fresh = text(b.structureid) ? await Structure.findOne({ _id: oid(b.structureid), colid: a.colid }).lean() : null; if (text(b.structureid) && !fresh) throw fail('The scheme was not found', 404); if (fresh && pm.structureIssues(fresh).length) throw fail('Finish this scheme first: its marks do not add up');
  const skipped = [], may = allowed(a), docs = new Map(); let made = 0, courses = 0;
  for (const r of g.list) try {
    const sid = String(g.extra.maps.find(m => R.courseKey(m) === R.courseKey(r))?.structureid || fresh?._id || ''), parts = plans.get(sid); if (!sid) throw fail('It has no assessment scheme. Choose one.'); if (!parts) throw fail('No examiner was chosen for its scheme'); if (r.people.length && b.add !== true) throw fail('It already has examiners');
    if (!docs.has(sid)) docs.set(sid, await Structure.findOne({ _id: sid, colid: a.colid }).lean()); const structure = docs.get(sid); if (!structure) throw fail('Its scheme was not found'); const exam = r.exam.examcode && !(chosen && g.list.length === 1) ? exams.get(key(r.exam.examcode)) || { examcode: r.exam.examcode, examname: r.exam.name } : chosen;
    made += await give(a, { r, s: g.s, mode: g.mode, map: await mapFor(a, r, g.s.academicyear, g.extra, fresh, may), structure, exam, parts, dates, by: a.email }); courses++;
  } catch (e) { if (!e.status) throw e; skipped.push({ course: r.course, coursecode: r.coursecode, reason: e.message }); }
  if (!courses) throw fail(`${skipped[0].course}: ${skipped[0].reason}`, 409); return { message: `${plural(made, 'examiner')} assigned to ${plural(courses, 'course')}${skipped.length ? `, ${skipped.length} left out` : ''}`, made, courses, skipped };
}));
async function mine(a, list) { const ids = [...new Set(Array.isArray(list) ? list : [])].map(oid); if (!ids.length || ids.length > 500) throw fail('Select an examiner'); const own = await scopeOf(a), rows = await Assign.find({ _id: { $in: ids }, colid: a.colid }).lean(); if (rows.length !== ids.length || rows.some(r => !inScope(own, r))) throw fail('This assignment was not found. Refresh and try again.', 404); return rows; }
const entered = async r => { const m = X.marksOf(r); return m.Model.countDocuments({ ...m.filter, subcomponentid: { $in: r.subcomponentids } }); };
router.post('/assign/update', run(async (req, a) => { const b = req.body || {}, errors = {}, dates = datesOf(b, errors, { past: true }), status = text(b.status) || 'Active'; if (!['Active', 'Inactive'].includes(status)) errors.status = 'Choose Active or Inactive'; invalid(errors); const rows = await mine(a, b.ids); await Assign.updateMany({ _id: { $in: rows.map(r => r._id) }, colid: a.colid }, { $set: { ...dates, status } }); return { message: `${plural(rows.length, 'examiner')} updated` }; }));
router.post('/assign/reassign', run(async (req, a) => {
  const b = req.body || {}, [r] = await mine(a, [b.id]), errors = {}, dates = datesOf({ startdate: b.startdate || r.startdate, enddate: b.enddate || r.enddate }, errors), p = (await peopleBy(a, [text(b.email)])).get(key(b.email)), clear = b.marks === 'clear', reason = text(b.reason).slice(0, 300); if (!p) errors.email = 'Choose the new examiner from the list'; else if (p.email === r.useremail) errors.email = 'This person already has it';
  else { const other = (await Assign.find({ ...X.courseOf(r), componentcode: r.componentcode, ...X.modeFilter(r.mode), useremail: p.email }).lean()).find(x => X.sameSubs(x, r)); if (other) errors.email = `${p.name} is already examiner ${other.examinerno || 1} for this component`; } invalid(errors);
  const done = await Assign.updateOne({ _id: r._id, colid: a.colid, useremail: r.useremail }, { $set: { useremail: p.email, username: p.name, ...dates, status: 'Active' }, $push: { reassigned: { from: r.useremail, fromname: r.username, to: p.email, toname: p.name, marks: clear ? 'cleared' : 'kept', reason, by: a.email, at: new Date() } } }); if (!done.modifiedCount) throw fail('Someone else has just changed this. Refresh and try again.', 409);
  let n = 0; if (clear) { const m = X.marksOf(r); n = (await m.Model.deleteMany({ ...m.filter, subcomponentid: { $in: r.subcomponentids } })).deletedCount; } return { message: `Reassigned from ${r.username || r.useremail} to ${p.name}${n ? `, ${plural(n, 'mark')} cleared` : ''}` };
}));
router.post('/assign/remove', run(async (req, a) => {
  const b = req.body || {}, rows = await mine(a, b.ids); let n = 0; for (const r of rows) n += await entered(r); if (n && b.confirm !== true) throw fail(`${plural(n, 'mark is', 'marks are')} already entered. Reassign to keep them, or confirm that they are deleted.`, 409, { marks: String(n) });
  for (const r of rows) { const m = X.marksOf(r); await Assign.deleteOne({ _id: r._id, colid: a.colid }); await m.Model.deleteMany({ ...m.filter, subcomponentid: { $in: r.subcomponentids } }); } return { message: `${plural(rows.length, 'examiner')} removed${n ? `, ${plural(n, 'mark')} deleted` : ''}` };
}));

/* ---------- Excel: one row for each course and component ---------- */
const COLUMNS = [1, 2, 3, 4, 5].map(n => `examiner${n}`);
async function check(a, b) {
  const rows = rowsOf(b.rows), g = await grid(a, b), found = await peopleBy(a, rows.flatMap(r => COLUMNS.map(c => text(r[c])))), docs = new Map((await Structure.find({ colid: a.colid, _id: { $in: g.rows.map(r => r.scheme?.id).filter(Boolean) } }).lean()).map(s => [String(s._id), s])), seen = new Set(), exams = await examBy(a, g.s.academicyear);
  return { g, exams, list: rows.map(raw => {
    const o = { ...Object.fromEntries(['programcode', 'semester', 'coursecode', 'examcode', 'component', ...COLUMNS].map(f => [f, text(raw[f])])), rowNumber: raw.rowNumber }, err = m => ({ ...o, error: m });
    const same = g.rows.filter(r => R.same(r.programcode, o.programcode) && R.semKey(r.semester) === R.semKey(o.semester) && R.same(r.coursecode, o.coursecode) && (!text(raw.regulation) || R.same(r.regulation, raw.regulation))); if (!same.length) return err('No course with this program code, semester and course code in this list'); const l = same.filter(r => r.exam.examcode && (!o.examcode || R.same(r.exam.examcode, o.examcode))); if (!l.length) return err(o.examcode ? 'This course is not in this exam' : 'Create the exam first'); if (l.length > 1) return err('This course matches more than one row. Fill the exam code and regulation.');
    const r = l[0], s = docs.get(r.scheme?.id); o.course = r.course; if (!r.roll.marks) return err(NOBODY); o.examcode = r.exam.examcode; if (!s) return err('This course has no assessment scheme'); const comps = s.components.filter(c => B.setOf(c, g.mode).length), use = o.component ? comps.filter(c => [c.code, c.name, pm.compLabel(c)].some(v => R.same(v, o.component))) : comps; if (!use.length) return err(o.component ? `${s.name} has no component ${o.component}` : `${s.name} has no ${g.mode.toLowerCase()} components`);
    const emails = COLUMNS.map(c => key(o[c])).filter(Boolean); if (!emails.length) return err('Enter at least one examiner email'); if (new Set(emails).size < emails.length) return err('The same examiner is entered twice'); const no = emails.find(e => !found.has(e)); if (no) return err(`No staff member with the email ${no}`); const errors = {}, dates = datesOf({ startdate: R.toDate(raw.startdate), enddate: R.toDate(raw.enddate) }, errors); Object.assign(o, dates); if (Object.keys(errors).length) return err(errors.startdate ? 'Enter a valid start date (DD/MM/YYYY)' : `End date: ${errors.enddate}`);
    for (const c of use) { const id = `${r.id}|${c.code}`; if (seen.has(id)) return err('This component of the course is in the file twice'); if (r.people.some(p => p.code === c.code)) return err(`${pm.compLabel(c)} already has an examiner. Change it on the screen.`); } use.forEach(c => seen.add(`${r.id}|${c.code}`)); return { ...o, work: { r, s, parts: use.map(c => ({ code: c.code, people: emails.map(e => found.get(e)) })), dates } };
  }) };
}
const plain = ({ work, ...o }) => o;
router.post('/assign/upload-check', run(async (req, a) => ({ rows: (await check(a, req.body || {})).list.map(plain) })));
router.post('/assign/upload', run(async (req, a) => {
  const { g, exams, list } = await check(a, req.body || {}), results = []; for (const o of list) { if (o.error) { results.push({ ...plain(o), status: 'Failed' }); continue; } const { r, s, parts, dates } = o.work; try { await give(a, { r, s: g.s, mode: g.mode, map: g.extra.maps.find(m => R.courseKey(m) === R.courseKey(r)), structure: s, exam: exams.get(key(r.exam.examcode)) || { examcode: r.exam.examcode, examname: r.exam.name }, parts, dates, by: a.email }); results.push({ ...plain(o), status: 'Saved' }); } catch (e) { results.push({ ...plain(o), status: 'Failed', error: e.status ? e.message : 'Not saved. Try again.' }); } } return { results };
}));

/* ---------- one course: examiners, their marks, the rule, another examiner ---------- */
async function openCourse(a, b, rule) {
  const g = await grid(a, { ...b, ids: undefined }, true), row = g.rows.find(r => r.id === text(b.id)); if (!row) throw fail('This course has changed. Refresh the list.', 404); const first = g.extra.assigns.find(x => String(x._id) === row.people[0]?.id); if (!first) return { g, row, first: null };
  const structure = await Structure.findOne({ _id: first.structureid, colid: a.colid }).lean(); if (!structure) throw fail('The assessment scheme of this course was not found', 404); return { g, row, first, structure, board: await X.courseBoard(first, g.mode, structure, rule) };
}
async function view(a, o) {
  const { row, first, board } = o; if (!first) return { row, subs: [], students: [], rule: C.DEFAULT, tally: { waiting: 0, over: 0, third: 0, ok: 0 } }; const sat = new Map((await Roll.find(X.courseOf(first)).select('regno attended attendedmark admitcardeligible ufm').lean()).map(x => [x.regno, x.attendedmark === 'Absent' ? 'Absent' : x.admitcardeligible === 'No' ? 'Not eligible' : x.ufm ? 'UFM' : x.attended !== 'Yes' ? 'Attendance not marked' : '']));
  const { method, finalmethod, limittype, limit, rounding, saved } = board.rule; return { row, subs: board.subs, students: board.rows.map(s => ({ ...s, note: sat.get(s.regno) || '' })), rule: { method, finalmethod, limittype, limit, rounding, saved: !!saved }, tally: X.tally(board) };
}
const ruleFrom = b => { const { value, errors } = C.cleanRule(b || {}); invalid(errors); return value; };
router.get('/course', run(async (req, a) => view(a, await openCourse(a, req.query))));
router.post('/course/preview', run(async (req, a) => { const b = req.body || {}, v = ruleFrom(b.rule), o = await openCourse(a, b); if (o.first) o.board = await X.courseBoard(o.first, o.g.mode, o.structure, { ...o.board.rule, ...v }); return view(a, o); }));
const saveRule = (a, r, mode, v) => Rule.updateOne(X.ruleFilter(r, mode), { $set: { ...v, user: a.email } }, { upsert: true });
const firstOf = (g, r) => g.extra.assigns.find(x => String(x._id) === r.people[0]?.id);
router.post('/rule', run(async (req, a) => { const b = req.body || {}, v = ruleFrom(b.rule), g = await picked(a, b), l = g.list.filter(r => r.people.length); if (!l.length) throw fail('Assign examiners first'); for (const r of l) await saveRule(a, firstOf(g, r), g.mode, v); return { message: `Rule saved for ${plural(l.length, 'course')}` }; }));
const keysOf = (o, list) => { const want = new Set(Array.isArray(list) ? list : []), out = []; if (!want.size) throw fail('Select at least one student'); for (const s of o.board?.rows || []) for (const u of o.board.subs) if (want.has(X.acceptKey(s.regno, u.id))) out.push({ k: X.acceptKey(s.regno, u.id), regno: s.regno, u, c: s.subs[u.id] }); if (out.length !== want.size) throw fail('The marks have changed. Refresh and select again.', 409); return out; };
router.post('/course/accept', run(async (req, a) => {
  const b = req.body || {}, on = b.on !== false, o = await openCourse(a, b), l = keysOf(o, b.keys); if (!o.board.rule.saved) throw fail('Save the rule first'); const no = on && l.find(x => x.c.state !== 'over'); if (no) throw fail(`${no.regno} is not above the limit`); const ks = l.map(x => x.k); await Rule.updateOne(X.ruleFilter(o.first, o.g.mode), on ? { $addToSet: { accepted: { $each: ks } } } : { $pull: { accepted: { $in: ks } } }); return { message: on ? `${plural(l.length, 'difference')} accepted` : `${plural(l.length, 'student')} back above the limit` };
}));
router.post('/course/another', run(async (req, a) => {
  const b = req.body || {}, errors = {}, dates = datesOf(b, errors), p = (await peopleBy(a, [text(b.email)])).get(key(b.email)); if (!p) errors.email = 'Choose the examiner from the list'; const v = ruleFrom(b.rule), o = await openCourse(a, b); if (o.first) o.board = await X.courseBoard(o.first, o.g.mode, o.structure, { ...o.board.rule, ...v }); const l = keysOf(o, b.keys), bad = l.find(x => x.c.state !== 'over'); if (bad) throw fail(`${bad.regno}: ${bad.c.state === 'third' ? 'another examiner is already checking this' : 'the difference is not above the limit'}`, 409);
  for (const x of l) if (!errors.email) { const own = x.u.list.find(e => o.board.assigns.find(y => String(y._id) === e.id)?.useremail === p.email); if (own) errors.email = `${p.name} is already examiner ${own.no} for ${x.u.component}`; } invalid(errors); await saveRule(a, o.first, o.g.mode, v);
  for (const [, list] of R.group(l, x => x.u.id)) { const u = list[0].u, like = o.board.assigns.find(x => x.subcomponentids.includes(u.id)), { _id, createdAt, updatedAt, __v, reassigned, regnos, purpose, examinerno, ...base } = like; await X.addExaminers({ base: { ...base, subcomponentids: [u.id] }, people: [p], dates, extra: true, regnos: list.map(x => x.regno), by: a.email }); }
  return { message: `${plural(new Set(l.map(x => x.regno)).size, 'student')} assigned to ${p.name}` };
}));

/* ---------- processing and results ---------- */
router.post('/process', run(async (req, a) => {
  const b = req.body || {}, v = b.rule ? ruleFrom(b.rule) : null, g = await picked(a, b), l = g.list.filter(r => r.people.length); if (!l.length) throw fail('Assign examiners first'); if (v) for (const r of l) await saveRule(a, firstOf(g, r), g.mode, v);
  const out = await X.processCourses(a, l.map(r => firstOf(g, r)), g.mode); if (!out.processed && out.blocked.length) throw fail(out.blocked[0], 409); return { message: `${plural(out.processed, 'student result')} processed for ${plural(l.length - out.blocked.length, 'course')}`, ...out, without: g.list.length - l.length };
}));
router.post('/results', run(async (req, a) => { const g = await picked(a, req.body || {}), l = g.list.filter(r => r.people.length).map(r => firstOf(g, r)), Model = X.ResultOf(g.mode), rows = []; for (let i = 0; i < l.length; i += 50) rows.push(...await Model.find({ $or: l.slice(i, i + 50).map(X.courseOf) }).sort({ programcode: 1, semester: 1, coursecode: 1, regno: 1 }).lean()); return { rows, institution: await require('../Models/insdetails').findOne({ colid: a.colid }).select('institutionname address logolink').lean() }; }));
/* ---------- every mark of the results, for Excel: questions, parts, components, totals and examiners ---------- */
router.post('/results/marks', run(async (req, a) => {
  const g = await picked(a, req.body || {}, { max: 50 }), l = g.list.filter(r => r.people.length).map(r => firstOf(g, r)).filter(Boolean); if (!l.length) throw fail('Assign examiners first'); const q = { $or: l.map(X.courseOf) }, Model = X.ResultOf(g.mode);
  const [results, assigns, shared, rules] = await Promise.all([Model.find(q).sort({ programcode: 1, semester: 1, coursecode: 1, regno: 1 }).lean(), Assign.find({ ...q, ...X.modeFilter(g.mode) }).lean(), Entry.find(q).select('examcode programcode coursecode subcomponentid regno questions total').lean(), Rule.find({ ...q, mode: pm.modeOf(g.mode) }).lean()]); if (!results.length) throw fail('These courses are not processed yet');
  const own = await Own.find({ colid: a.colid, assignmentid: { $in: assigns.map(x => x._id) } }).select('assignmentid subcomponentid regno questions total').lean(), docs = new Map((await Structure.find({ colid: a.colid, _id: { $in: results.map(r => r.structureid) } }).lean()).map(s => [String(s._id), s])), code = r => [r.examcode, r.programcode, r.coursecode].map(key).join('|'), by = f => l2 => R.group(l2, f), people = by(code)(assigns), marks = by(code)(shared), mine = by(e => String(e.assignmentid))(own), ruleOf = new Map(rules.map(r => [code(r), r])), courses = [];
  for (const [k, rows] of by(code)(results)) {
    const structure = docs.get(String(rows[0].structureid)); if (!structure) continue; const as = people.get(k) || [], ownRows = as.flatMap(x => mine.get(String(x._id)) || []), common = marks.get(k) || [], rule = { ...C.DEFAULT, ...(ruleOf.get(k) || {}) }, b = X.board({ structure, students: rows.map(r => ({ regno: r.regno, student: r.student })), assigns: as, own: ownRows, shared: common, rule }), asked = new Map([...ownRows.map(e => [`${e.assignmentid}|${e.subcomponentid}|${e.regno}`, e]), ...common.map(e => [`|${e.subcomponentid}|${e.regno}`, e])]);
    courses.push({ ...Object.fromEntries(['program', 'programcode', 'semester', 'course', 'coursecode', 'exam', 'examcode'].map(f => [f, text(rows[0][f])])), rule: { method: rule.method, finalmethod: rule.finalmethod }, subs: b.subs.map(u => ({ id: u.id, component: u.component, name: u.name, set: u.mode, fullmarks: u.fullmarks, several: u.several, list: u.list.map(({ id, no, name, extra }) => ({ id, no, name, extra })) })),
      students: b.rows.map(s => ({ regno: s.regno, student: s.student, parts: b.subs.map(u => { const c = s.subs[u.id], last = asked.get(`|${u.id}|${s.regno}`); return { state: c.state, accepted: !!c.accepted, diff: c.diff, value: c.value, from: c.from, final: last ? { questions: last.questions, total: last.total } : null, own: u.several ? u.list.filter(e => e.id in c.marks).map(e => ({ no: e.no, total: c.marks[e.id], questions: asked.get(`${e.id}|${u.id}|${s.regno}`)?.questions || [] })) : [] }; }) })) });
  } return { courses };
}));
Grading.routes(router, picked);
module.exports = router;
