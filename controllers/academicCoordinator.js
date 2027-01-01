// Dashboard > Academic coordinator dashboard 2 (/api/v2/academic-coordinator-2): how complete every program, semester and
// course is, and the records behind it. It reads and writes the same collections as the existing syllabus, CO, LMS and
// marks pages. colid and the user always come from the login token.
const express = require('express'), mongoose = require('mongoose'), jwt = require('jsonwebtoken'), multer = require('multer');
const M = n => require(`../Models/${n}`);
const User = M('user'), Program = M('mprograms'), CourseMap = M('regulationcoursemapds'), Syllabus = M('syllabusds'), CO = M('courseoutcomeds'), PO = M('academicprogramoutcomeds'), Outcome = M('programoutcomeds');
const { Mapping } = M('outcomemappingds'), Workload = M('workloadassignmentds'), Component = M('assessmentcomponentds'), Structure = M('pharmamarkstructureds'), StructureMap = M('pharmamarkcoursemapds'), StructureEntry = M('pharmamarkentryds'), StructureAssign = M('pharmamarkassignds');
const Resource = M('neplmsresourceds'), Lecture = M('neplmslessonplan2ds'), Content = M('neplmslessoncontentds'), Quiz = M('neplmsquizds'), Descriptive = M('neplmsdescriptiveassessmentds'), Live = M('neplmslivequizds'), Exam = M('onlineexamds'), MindMap = M('neplmsmindmapds'), ClassGroup = M('neplmsclassgroupds'), PreReading = M('neplmsprereadingds'), LiveAttempt = M('neplmslivequizattemptds');
const Submission = M('neplmsassignmentsubmissionds'), QuizAttempt = M('neplmsquizattemptds'), DescriptiveAttempt = M('neplmsdescriptiveattemptds'), Progress = M('neplmslessoncontentprogressds'), LmsMarks = M('neplmsassessmentmarksds'), ExamMarks = M('exammodel2componentmarksds');
const { structureIssues } = require('../services/pharmacyMarks'), { canOpen } = require('../services/crm2PageAccess'), { PAGE, scopeOf, teachingOf, inScope } = require('../services/academicCoordinatorScope');
const R = require('../services/academicCoordinatorRules'), A = require('../services/courseAssessmentRules'), { findCourse } = require('../services/onboardingRules'), mapping = require('../services/outcomeMapping');
const { text, key, belongs, RESOURCE } = R;
const ACTIVE = { status: { $not: /^inactive$/i } }, exact = v => new RegExp(`^${text(v).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
const fail = (message, status = 400, extra) => Object.assign(Error(message), { status, extra });
const oid = v => { if (typeof v !== 'string' || !mongoose.isValidObjectId(v)) throw fail('Invalid record'); return v; };
const pick = (o, fields) => Object.fromEntries(fields.map(f => [f, o[f]]));
const uniq = list => [...new Map(list.map(text).filter(Boolean).map(v => [key(v), v])).values()].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
const MODEL = { syllabus: Syllabus, co: CO, assignment: Resource, material: Resource, lesson: Resource, lecture: Lecture, sequence: Content, quiz: Quiz, descriptive: Descriptive, live: Live, prereading: PreReading };
const context = c => pick(c, R.CONTEXT);
// Areas a teacher may change on Faculty dashboard 3; syllabus and outcomes stay with the coordinator.
const TEACHING = ['assignment', 'material', 'lesson', 'lecture', 'sequence', 'quiz', 'descriptive', 'live', 'prereading'];

// build() is Academic coordinator dashboard 2. build({ faculty: true, page, extend }) is the same API limited to the courses
// of the signed-in teacher and to the records of that teacher (or without a teacher).
function build({ faculty = false, page = PAGE, extend } = {}) {
const router = express.Router();
router.use(async (req, res, next) => {
  try {
    let id; try { id = jwt.verify(text(req.get('authorization')).replace(/^Bearer\s+/i, ''), process.env.JWT_SECRET); } catch { return res.status(401).json({ message: 'Please log in again' }); }
    const a = !id.purpose && id.user && Number(id.colid) ? await User.findOne({ colid: Number(id.colid), email: exact(id.user) }).select('colid name email role').lean() : null;
    if (!a || /^student$/i.test(a.role)) return res.status(403).json({ message: 'Staff login required' });
    if (!await canOpen(a, [page])) return res.status(403).json({ message: 'You do not have access to this page. Ask your administrator to allow it in Menu access.' });
    a.mine = faculty; a.scope = faculty ? await teachingOf(a) : await scopeOf(a); req.actor = a; res.set('Cache-Control', 'no-store'); next();
  } catch (e) { res.status(500).json({ message: e.message }); }
});
const run = fn => async (req, res) => { try { await fn(req, res, req.actor); } catch (e) { res.status(e.status || 400).json({ message: e.code === 11000 ? 'This record already exists' : e.message, ...e.extra }); } };

/* ---------- overview: one row per course with its counts ---------- */
// Counts grouped by course identity; at(course) adds up the groups that belong to that course.
async function counter(Model, match, extra = {}, fields = {}) {
  const groups = await Model.aggregate([{ $match: match }, { $group: { _id: { regulation: '$regulation', programcode: '$programcode', semester: '$semester', coursecode: '$coursecode', ...fields }, n: { $sum: 1 }, ...extra } }]);
  const by = new Map(); for (const g of groups) { const k = key(g._id.coursecode); by.set(k, [...(by.get(k) || []), { ...g, ...g._id }]); }
  return c => (by.get(key(c.coursecode)) || []).filter(g => belongs(g, c));
}
const total = (list, f = 'n') => list.reduce((s, g) => s + Number(g[f] || 0), 0);
router.get('/options', run(async (req, res, { colid, mine, scope }) => {
  if (mine) { const years = uniq(scope.map(s => s.year)).reverse(); return res.json({ years, current: years[0] || '' }); }
  const [mapped, years] = await Promise.all([CourseMap.distinct('academicyear', { colid }), Program.distinct('year', { colid })]), used = uniq(mapped).reverse();
  res.json({ years: uniq([...mapped, ...years]).reverse(), current: used[0] || uniq(years).reverse()[0] || '' });
}));
router.get('/overview', run(async (req, res, a) => {
  const { colid, scope } = a, academicyear = text(req.query.academicyear); if (!academicyear) throw fail('Choose an academic year');
  const q = { colid, academicyear }, live = { ...q, ...ACTIVE }, own = a.mine ? { facultyemail: { $in: [exact(a.email), '', null] } } : {};
  const [courses, masters, syllabus, cos, maps, work, resources, lectures, contents, quizzes, written, lives, exams, components, structures, structureMaps, pos, outcomes, readings] = await Promise.all([
    CourseMap.find(live).select([...R.CONTEXT, 'credit coursetype deliverytype department'].join(' ')).sort({ program: 1, semester: 1, course: 1 }).limit(10000).lean(), Program.find({ colid }).select('year program name programcode totalcredits noofsemesters department level excluded').lean(),
    counter(Syllabus, q, { coverage: { $sum: '$coveragepercentage' } }), counter(CO, live), counter(Mapping, { ...q, 'cells.0': { $exists: true } }, {}, { kind: '$kind' }), counter(Workload, { ...live, ...own }, { hours: { $sum: '$hoursperweek' }, names: { $addToSet: '$facultyname' } }),
    counter(Resource, { ...live, ...own, resourcetype: { $in: Object.values(RESOURCE) } }, {}, { resourcetype: '$resourcetype' }), counter(Lecture, live), counter(Content, { ...live, ...own }), counter(Quiz, { ...live, ...own }), counter(Descriptive, { ...live, ...own }), counter(Live, { ...live, ...own }), counter(Exam, q),
    Component.find(live).select('academicyear regulation programcode type subject semester coursecode marks').lean(), Structure.find({ colid }).select('name kind fullmarks components').lean(), StructureMap.find(q).lean(),
    PO.aggregate([{ $match: live }, { $group: { _id: { regulation: '$regulation', programcode: '$programcode' }, n: { $sum: 1 } } }]), Outcome.aggregate([{ $match: live }, { $group: { _id: { regulation: '$regulation', programcode: '$programcode', kind: '$outcometype' }, n: { $sum: 1 } } }]), a.mine ? counter(PreReading, { ...live, ...own }) : null
  ]);
  const byCode = new Map(), structure = new Map(structures.map(s => [String(s._id), s])); for (const x of components) { const k = key(x.coursecode); byCode.set(k, [...(byCode.get(k) || []), x]); }
  const rows = courses.filter(c => inScope(scope, c)).map(c => {
    const s = syllabus(c), w = work(c), m = maps(c), r = resources(c), parts = (byCode.get(key(c.coursecode)) || []).filter(x => A.belongs(x, c)), sm = structureMaps.find(x => belongs(x, c)), st = sm && structure.get(String(sm.structureid)), of = t => total(r.filter(g => g.resourcetype === t));
    return {
      _id: String(c._id), ...context(c), credit: Number(c.credit || 0), coursetype: text(c.coursetype) || 'Theory', deliverytype: text(c.deliverytype) || 'Compulsory', teachers: uniq(w.flatMap(g => g.names)), hours: total(w, 'hours'),
      syllabus: total(s), coverage: Math.round(total(s, 'coverage') * 100) / 100, co: total(cos(c)), copo: total(m.filter(g => g.kind === 'PO')), assignment: of(RESOURCE.assignment), material: of(RESOURCE.material), lesson: of(RESOURCE.lesson) + total(lectures(c)), sequence: total(contents(c)),
      online: (a.mine ? [quizzes, written, exams] : [quizzes, written, lives, exams]).reduce((n, f) => n + total(f(c)), 0), ...(a.mine ? { live: total(lives(c)), prereading: total(readings(c)) } : {}), component: parts.length, marks: total(parts, 'marks'), structure: st ? { _id: String(st._id), name: st.name, kind: st.kind === 'general' ? 'General' : 'Pharmacy', fullmarks: st.fullmarks, ready: !structureIssues(st).length } : null
    };
  });
  const programs = new Map(), id = (code, regulation) => `${key(code)}|${key(regulation)}`;
  const add = (p, regulation) => {
    const k = id(p.programcode, regulation); if (programs.has(k)) return;
    const own = masters.filter(m => key(m.programcode) === key(p.programcode)), m = own.find(x => key(x.year) === key(academicyear)) || own.filter(x => x.totalcredits > 0).sort((x, y) => text(y.year).localeCompare(text(x.year)))[0] || own[0], count = (list, kind) => total(list.filter(o => key(o._id.programcode) === key(p.programcode) && key(o._id.regulation) === key(regulation) && (!kind || o._id.kind === kind)));
    programs.set(k, { key: k, programcode: p.programcode, program: text(m?.program) || text(p.program) || text(m?.name) || p.programcode, regulation, department: text(m?.department), inmaster: !!m, totalcredits: Number(m?.totalcredits || 0), creditsyear: m ? text(m.year) : '', noofsemesters: Number(m?.noofsemesters || 0), po: count(pos), pso: count(outcomes, 'PSO'), peo: count(outcomes, 'PEO') });
  };
  for (const c of rows) add(c, c.regulation);
  const have = new Set(rows.map(c => key(c.programcode)));
  if (!a.mine) for (const m of masters) if (text(m.programcode) && key(m.year) === key(academicyear) && !have.has(key(m.programcode)) && m.excluded !== 'Yes' && (!scope || scope.some(s => s.programcode === key(m.programcode)))) add(m, '');
  res.json({ academicyear, restricted: !!scope, programs: [...programs.values()].sort((x, y) => x.program.localeCompare(y.program) || x.regulation.localeCompare(y.regulation)), courses: rows });
}));
if (!faculty) router.post('/program-credits', run(async (req, res, a) => {
  const code = text(req.body.programcode), n = Number(req.body.totalcredits), year = text(req.body.year);
  if (text(req.body.totalcredits) === '' || !Number.isFinite(n) || n <= 0 || n > 1000) throw fail('Enter total credits between 1 and 1,000', 400, { errors: { totalcredits: 'Enter 1 to 1,000' } });
  if (!code || (a.scope && !a.scope.some(s => s.programcode === key(code)))) throw fail('This program is not open to you', 403);
  const r = await Program.updateMany({ colid: a.colid, programcode: exact(code), year }, { $set: { totalcredits: n } }); if (!r.matchedCount) throw fail('This program is not in Program master. Add it there first', 404);
  res.json({ message: `Total credits set to ${n}` });
}));

/* ---------- one course ---------- */
async function courseOf(a, id) { const c = await CourseMap.findOne({ _id: oid(id), colid: a.colid }).lean(); if (!c) throw fail('Course not found', 404); if (!inScope(a.scope, c)) throw fail(a.mine ? 'This course is not assigned to you' : 'This program is not open to you', 403); return c; }
// Everything needed to check a record of these courses, keyed by course id.
async function contexts(a, courses) {
  const { colid } = a, q = { colid, academicyear: { $in: uniq(courses.map(c => c.academicyear)) }, coursecode: { $in: [...new Set(courses.map(c => c.coursecode))] } };
  const [syllabus, co, work, resource, lecture, sequence, quiz, descriptive, live, prereading, mindmaps, groups] = await Promise.all([Syllabus.find(q).sort({ unit: 1, createdAt: 1 }).lean(), CO.find(q).lean(), Workload.find(q).lean(), Resource.find({ ...q, resourcetype: { $in: Object.values(RESOURCE) } }).sort({ order: 1, createdAt: 1 }).lean(), Lecture.find(q).sort({ lectureno: 1 }).lean(), Content.find(q).sort({ sequence: 1 }).lean(), Quiz.find(q).sort({ startdatetime: 1 }).lean(), Descriptive.find(q).sort({ startdatetime: 1 }).lean(), a.mine ? Live.find(q).sort({ startdatetime: -1 }).lean() : [], a.mine ? PreReading.find(q).sort({ sequence: 1, createdAt: 1 }).lean() : [], MindMap.find(q).select('title published academicyear regulation programcode semester coursecode').lean(), ClassGroup.aggregate([{ $match: q }, { $group: { _id: { name: '$groupname', email: '$facultyemail', regulation: '$regulation', programcode: '$programcode', semester: '$semester', coursecode: '$coursecode', academicyear: '$academicyear' }, n: { $sum: 1 } } }])]);
  return new Map(courses.map(c => {
    const mine = list => list.filter(r => key(r.academicyear) === key(c.academicyear) && belongs(r, c) && (!a.mine || !text(r.facultyemail || r.email) || key(r.facultyemail || r.email) === key(a.email))).map(r => ({ ...r, _id: r._id && String(r._id) })), res = mine(resource), w = mine(work).filter(x => !/^inactive$/i.test(x.status || ''));
    const lists = { syllabus: mine(syllabus), co: mine(co).sort((x, y) => text(x.conumber).localeCompare(text(y.conumber), undefined, { numeric: true })), assignment: res.filter(r => r.resourcetype === RESOURCE.assignment), material: res.filter(r => r.resourcetype === RESOURCE.material), lesson: res.filter(r => r.resourcetype === RESOURCE.lesson), lecture: mine(lecture), sequence: mine(sequence), quiz: mine(quiz).map(r => ({ ...r, kind: 'quiz' })), descriptive: mine(descriptive).map(r => ({ ...r, kind: 'descriptive' })), ...(a.mine ? { live: mine(live).map(r => ({ ...r, kind: 'live' })), prereading: mine(prereading) } : {}) };
    return [String(c._id), { course: c, lists, workload: w, teachers: [...new Map(w.map(x => [key(x.facultyemail), { email: x.facultyemail, name: x.facultyname }])).values()], groups: mine(groups.map(g => ({ ...g._id, n: g.n }))), mindmaps: mine(mindmaps) }];
  }));
}
const othersOf = (area, lists, id) => (['quiz', 'descriptive'].includes(area) ? [...lists.quiz, ...lists.descriptive] : lists[area]).filter(r => !id || r._id !== id);
const ruleContext = (area, x, id) => ({ others: othersOf(area, x.lists, id), old: id ? x.lists[area].find(r => r._id === id) : null, teachers: x.teachers, groups: x.groups, lessons: x.lists.lesson, quizzes: x.lists.quiz, mindmaps: x.mindmaps, cos: x.lists.co });
// Records students have already used, by record id.
async function usage(colid, lists) {
  const n = async (Model, field, ids) => (ids.length ? Model.aggregate([{ $match: { colid, [field]: { $in: ids.map(i => new mongoose.Types.ObjectId(i)) } } }, { $group: { _id: `$${field}`, n: { $sum: 1 } } }]) : []), ids = l => l.map(r => r._id);
  const all = await Promise.all([n(Submission, 'assignmentid', ids(lists.assignment)), n(QuizAttempt, 'quizid', ids(lists.quiz)), n(DescriptiveAttempt, 'assessmentid', ids(lists.descriptive)), n(Progress, 'contentid', ids(lists.sequence)), n(LiveAttempt, 'livequizid', ids(lists.live || []))]);
  return Object.fromEntries(all.flat().map(g => [String(g._id), g.n]));
}
const programQuery = (a, c) => ({ colid: a.colid, academicyear: c.academicyear, regulation: c.regulation, programcode: c.programcode });
async function outcomesOf(a, c) {
  const q = programQuery(a, c), [po, other] = await Promise.all([PO.find(q).lean(), Outcome.find(q).lean()]);
  return [...po.map(r => ({ _id: String(r._id), kind: 'PO', code: text(r.pocode), outcome: text(r.po), status: r.status || 'Active', updatedAt: r.updatedAt })), ...other.map(r => ({ _id: String(r._id), kind: r.outcometype, code: text(r.outcomeno), outcome: text(r.outcome), status: r.status || 'Active', updatedAt: r.updatedAt }))].sort((x, y) => R.OUTCOMES.indexOf(x.kind) - R.OUTCOMES.indexOf(y.kind) || x.code.localeCompare(y.code, undefined, { numeric: true }));
}
const mapQuery = (a, c) => ({ ...programQuery(a, c), semester: c.semester, coursecode: c.coursecode });
router.get('/course', run(async (req, res, a) => {
  const c = await courseOf(a, req.query.id), { colid } = a, x = (await contexts(a, [c])).get(String(c._id)), q = { colid, academicyear: c.academicyear, coursecode: c.coursecode };
  const [used, outcomes, maps, components, lms, exam, structureMap, live, exams] = await Promise.all([usage(colid, x.lists), outcomesOf(a, c), Mapping.find(mapQuery(a, c)).lean(), Component.find(q).lean(), LmsMarks.find(q).distinct('assessmentcomponent'), ExamMarks.find(q).distinct('assessmentcomponent'), StructureMap.findOne(mapQuery(a, c)).lean(), Live.find(q).lean(), Exam.find(q).select('examname examcode academicyear regulation programcode semester coursecode starttime endtime status user sections.questions.marks').lean()]);
  const structure = structureMap && await Structure.findOne({ colid, _id: structureMap.structureid }).lean(), marked = new Set([...lms, ...exam].map(key)), entered = structure && await StructureEntry.exists({ colid, ...pick(c, ['academicyear', 'programcode', 'coursecode']), structureid: structure._id });
  res.json({
    course: { _id: String(c._id), ...context(c), ...pick(c, A.DETAILS), coursetype: text(c.coursetype) || 'Theory', deliverytype: text(c.deliverytype) || 'Compulsory', status: text(c.status) || 'Active' }, ...x.lists, used, outcomes, workload: x.workload, teachers: x.teachers, groups: x.groups, mindmaps: x.mindmaps,
    mappings: maps.map(m => ({ kind: m.kind, revision: m.revision, cells: m.cells })), components: components.filter(r => A.belongs(r, c)).map(r => ({ _id: String(r._id), ...pick(r, A.COMPONENT), used: marked.has(key(r.assessmentcomponent)) })),
    structure: structure ? { ...structure, _id: String(structure._id), kind: structure.kind === 'general' ? 'General' : 'Pharmacy', entered: !!entered } : null,
    other: [...live.filter(r => !a.mine && belongs(r, c)).map(r => ({ _id: String(r._id), kind: 'live', title: r.title, status: r.status })), ...exams.filter(r => belongs(r, c)).map(r => ({ _id: String(r._id), kind: 'exam', title: text(r.examname) || r.examcode, status: '', state: text(r.status), starts: r.starttime, ends: r.endtime, questions: (r.sections || []).reduce((n, s) => n + (s.questions || []).length, 0), marks: (r.sections || []).flatMap(s => s.questions || []).reduce((n, q) => n + Number(q.marks || 0), 0), own: !a.mine || key(r.user) === key(a.email) }))]
  });
}));
const documentOf = (a, c, value) => ({ ...context(c), major: c.subject, coursetype: text(c.coursetype) || 'Theory', ...value, colid: a.colid, user: a.email, name: a.name });
const areaOf = v => { if (!(faculty ? TEACHING : R.AREAS).includes(v)) throw fail('Unknown area', 404); return v; };
const NAME = { syllabus: 'Syllabus', co: 'Course outcome', assignment: 'Assignment', material: 'Course material', lesson: 'Lesson plan', lecture: 'Lecture plan', sequence: 'Learning step', quiz: 'Quiz', descriptive: 'Descriptive assessment', live: 'Live quiz', prereading: 'Pre reading material' };
router.post('/save/:area', run(async (req, res, a) => {
  const area = areaOf(req.params.area), b = { ...req.body, ...(a.mine ? { facultyemail: a.email } : {}) }, c = await courseOf(a, b.courseid), x = (await contexts(a, [c])).get(String(c._id)), id = b.id ? oid(b.id) : '', rc = ruleContext(area, x, id); if (id && !rc.old) throw fail('Record not found. Refresh and try again', 404);
  const taken = id ? (await usage(a.colid, x.lists))[id] : 0, locked = taken && R.ONLINE.includes(area);
  const { value, errors, warning, questionerrors } = R.clean(area, locked ? { ...b, questions: rc.old.sections.flatMap(s => s.questions) } : b, rc);
  if (Object.keys(errors).length) throw fail(Object.values(errors)[0], 400, { errors, questionerrors });
  if (warning && b.confirm !== true) throw fail(warning, 409, { code: 'OVERLAP' });
  if (locked || (id && R.ONLINE.includes(area) && rc.old.sections.length > 1 && b.keepsections === true)) delete value.sections; // attempts refer to the questions
  if (area === 'assignment' && taken && value.fullmarks < Number(rc.old.fullmarks || 0)) throw fail('Students have submitted this assignment, so the marks cannot be lowered', 409, { errors: { fullmarks: `Keep at least ${rc.old.fullmarks}` } });
  if (id) await MODEL[area].updateOne({ _id: id, colid: a.colid }, { $set: { ...value, user: a.email } }, { runValidators: true }); const made = id ? null : await MODEL[area].create(documentOf(a, c, value));
  // Steps show the lesson's title and follow its teacher and group.
  if (id && area === 'lesson') await Content.updateMany({ colid: a.colid, lessonresourceid: id }, { $set: { lessonplantitle: value.title, faculty: value.faculty, facultyemail: value.facultyemail, coursegroup: value.coursegroup } });
  res.json({ message: `${NAME[area]} ${id ? 'updated' : 'added'}`, id: id || String(made._id) });
}));
router.post('/delete/:area', run(async (req, res, a) => {
  const area = areaOf(req.params.area), c = await courseOf(a, req.body.courseid), x = (await contexts(a, [c])).get(String(c._id)), row = x.lists[area].find(r => r._id === oid(req.body.id)); if (!row) throw fail('Record not found', 404);
  if ((await usage(a.colid, x.lists))[row._id]) throw fail(area === 'assignment' ? 'Students have submitted this assignment, so it cannot be deleted' : 'Students have already used this, so it cannot be deleted. Make it inactive instead', 409);
  if (area === 'co' && await Mapping.exists({ colid: a.colid, 'cells.coid': row._id })) throw fail('This outcome is used in the CO-PO mapping. Clear its row there first', 409);
  if (area === 'lesson' && x.lists.sequence.some(s => String(s.lessonresourceid) === row._id)) throw fail('Delete the learning steps of this lesson first', 409);
  if (area === 'quiz' && x.lists.sequence.some(s => String(s.quizid) === row._id)) throw fail('A learning step uses this quiz. Delete the step first', 409);
  await MODEL[area].deleteOne({ _id: row._id, colid: a.colid }); res.json({ message: `${NAME[area]} deleted` });
}));

/* ---------- program outcomes and CO mapping ---------- */
const OUT = kind => (kind === 'PO' ? PO : Outcome), outDoc = v => (v.kind === 'PO' ? { pocode: v.code, po: v.outcome, status: v.status } : { outcometype: v.kind, outcomeno: v.code, outcome: v.outcome, status: v.status, name: v.kind });
async function programOf(a, b) { const v = pick(Object.fromEntries(['academicyear', 'regulation', 'programcode'].map(f => [f, text(b[f])])), ['academicyear', 'regulation', 'programcode']); const c = Object.values(v).every(Boolean) && await CourseMap.findOne({ colid: a.colid, ...v }).lean(); if (!c) throw fail('Add the courses of this program and regulation first', 404); if (!inScope(a.scope, { programcode: c.programcode })) throw fail('This program is not open to you', 403); return pick(c, ['academicyear', 'regulation', 'program', 'programcode']); }
if (!faculty) router.get('/outcomes', run(async (req, res, a) => res.json({ rows: await outcomesOf(a, await programOf(a, req.query)) })));
if (!faculty) router.post('/outcomes/save', run(async (req, res, a) => {
  const p = await programOf(a, req.body), id = req.body.id ? oid(req.body.id) : '', all = await outcomesOf(a, p), old = id && all.find(o => o._id === id); if (id && !old) throw fail('Record not found', 404);
  const { value, errors } = R.cleanOutcome({ ...req.body, ...(old ? { kind: old.kind } : {}) }, all.filter(o => o._id !== id)); if (Object.keys(errors).length) throw fail(Object.values(errors)[0], 400, { errors });
  if (id) await OUT(value.kind).updateOne({ _id: id, colid: a.colid }, { $set: { ...outDoc(value), user: a.email } }); else await OUT(value.kind).create({ ...p, ...outDoc(value), colid: a.colid, user: a.email });
  res.json({ message: `${value.kind} ${value.code} saved` });
}));
if (!faculty) router.post('/outcomes/delete', run(async (req, res, a) => {
  const p = await programOf(a, req.body), o = (await outcomesOf(a, p)).find(x => x._id === oid(req.body.id)); if (!o) throw fail('Record not found', 404);
  const used = await Mapping.find({ ...programQuery(a, p), 'cells.targetid': o._id }).distinct('course'); if (used.length) throw fail(`${o.code} is mapped in ${used.slice(0, 5).join(', ')}. Clear it there first`, 409);
  await OUT(o.kind).deleteOne({ _id: o._id, colid: a.colid }); res.json({ message: `${o.code} deleted` });
}));
if (!faculty) router.post('/mapping', run(async (req, res, a) => {
  const c = await courseOf(a, req.body.courseid), kind = R.OUTCOMES.includes(req.body.kind) ? req.body.kind : 'PO', q = { ...mapQuery(a, c), kind }, view = r => ({ _id: String(r._id), code: r.conumber || 'CO', description: r.co, status: r.status, updatedAt: r.updatedAt });
  const rows = (await CO.find(mapQuery(a, c)).sort({ conumber: 1, _id: 1 }).lean()).map(view), targets = (await outcomesOf(a, c)).filter(o => o.kind === kind).map(o => ({ _id: o._id, code: o.code, description: o.outcome, status: o.status, updatedAt: o.updatedAt }));
  if (!rows.length || !targets.length) throw fail(`Add the course outcomes and the ${kind}s first`);
  if ((Array.isArray(req.body.cells) ? req.body.cells : []).some(v => ![1, 2, 3].includes(v?.value))) throw fail('Mapping values must be 1, 2 or 3');
  const cells = mapping.cells(req.body.cells, rows, targets), old = await Mapping.findOne(q).lean(); if ((old?.revision || 0) !== Number(req.body.revision || 0)) throw fail('Someone else changed this mapping. Close and open it again', 409);
  const doc = { ...context(c), cells, sourcehash: mapping.fingerprint(rows, targets), updatedby: a.email, rowsnapshot: rows, targetsnapshot: targets };
  if (old) { const r = await Mapping.updateOne({ ...q, revision: old.revision }, { $set: doc, $inc: { revision: 1 } }); if (!r.matchedCount) throw fail('Someone else changed this mapping. Close and open it again', 409); } else await Mapping.create({ ...doc, ...q, revision: 1 });
  res.json({ message: `CO-${kind} mapping saved` });
}));

/* ---------- marks structures (Pharmacy marks processing: pharmacy and general) ---------- */
if (!faculty) router.get('/structures', run(async (req, res, a) => res.json({ rows: (await Structure.find({ colid: a.colid, ...ACTIVE }).sort({ kind: 1, name: 1 }).lean()).map(s => ({ _id: String(s._id), name: s.name, description: text(s.description), kind: s.kind === 'general' ? 'General' : 'Pharmacy', fullmarks: s.fullmarks, scaledfullmarks: s.scaledfullmarks, components: s.components.map(c => ({ name: c.name || c.code, fullmarks: c.fullmarks, subcomponents: (c.subcomponents || []).map(x => x.name) })) })) })));
if (!faculty) router.post('/structure', run(async (req, res, a) => {
  const c = await courseOf(a, req.body.courseid), q = mapQuery(a, c), next = text(req.body.structureid) ? await Structure.findOne({ colid: a.colid, _id: oid(req.body.structureid), ...ACTIVE }).lean() : null, old = await StructureMap.findOne(q).lean();
  if (text(req.body.structureid) && !next) throw fail('Choose a marks structure', 400, { errors: { structureid: 'Choose a marks structure' } });
  if (old && String(old.structureid) === String(next?._id)) return res.json({ message: 'This structure is already used' });
  if (old) { const o = { colid: a.colid, academicyear: c.academicyear, programcode: c.programcode, coursecode: c.coursecode, structureid: old.structureid }; if (await StructureEntry.exists(o)) throw fail('Marks are already entered with the current structure, so it cannot be changed', 409); if (await StructureAssign.exists(o)) throw fail('Marks entry is already assigned with the current structure. Remove that assignment first', 409); }
  if (!next) { if (old) await StructureMap.deleteOne({ _id: old._id, colid: a.colid }); return res.json({ message: 'Marks structure removed' }); }
  await StructureMap.updateOne(q, { $set: { structureid: next._id, program: c.program, course: c.course, user: a.email } }, { upsert: true }); res.json({ message: `${next.name} is now used for ${c.course}` });
}));

/* ---------- files and Excel ---------- */
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 40 * 1024 * 1024 } }).single('file');
router.post('/file', (req, res) => upload(req, res, e => { if (e) return res.status(400).json({ message: e.code === 'LIMIT_FILE_SIZE' ? 'The file is larger than 40 MB' : e.message }); req.body.colid = req.actor.colid; require('./neplmslessoncontentctlrds').uploadFile(req, res); }));

async function checkRows(area, raw, a) {
  if (!Array.isArray(raw) || !raw.length) throw fail('There are no rows to upload'); if (raw.length > 2000) throw fail('Upload at most 2,000 rows at a time');
  const rows = raw.map((r, i) => ({ ...(r && typeof r === 'object' ? r : {}), rowNumber: Number(r?.rowNumber) || i + 2 })), courses = await CourseMap.find({ colid: a.colid, academicyear: { $in: uniq(rows.map(r => r.academicyear)) }, ...ACTIVE }).lean();
  if (area === 'outcomes') {
    const known = new Map();
    const out = []; for (const r of rows) {
      const p = courses.find(c => ['academicyear', 'regulation', 'programcode'].every(f => key(c[f]) === key(r[f]))), line = { ...r, program: p?.program || '' }; let error = '';
      if (!p) error = 'This program and regulation have no courses in this year'; else if (!inScope(a.scope, { programcode: p.programcode })) error = 'This program is not open to you';
      if (error) { out.push({ ...line, error }); continue; }
      const k = `${key(p.academicyear)}|${key(p.programcode)}|${key(p.regulation)}`; if (!known.has(k)) known.set(k, await outcomesOf(a, p));
      const { value, errors } = R.cleanOutcome(r, known.get(k)); if (/^sample/i.test(value.outcome)) errors.outcome = 'This is the sample row. Enter the real outcome';
      error = Object.values(errors).join('. '); if (!error) known.get(k).push({ ...value, rowNumber: r.rowNumber }); out.push({ ...line, ...value, error, target: pick(p, ['academicyear', 'regulation', 'program', 'programcode']), value });
    } return out;
  }
  const found = rows.map(r => { const missing = [['academicyear', 'Academic year'], ['regulation', 'Regulation'], ['programcode', 'Program code'], ['coursecode', 'Course code']].filter(([f]) => !text(r[f])).map(([, l]) => l); if (missing.length) return { error: `${missing.join(', ')} ${missing.length === 1 ? 'is' : 'are'} required` }; const f = findCourse(r, courses); return f.course && !inScope(a.scope, f.course) ? { error: 'This program is not open to you' } : f; });
  const used = [...new Map(found.filter(f => f.course).map(f => [String(f.course._id), f.course])).values()], ctx = await contexts(a, used);
  const line = (r, c, extra) => ({ ...r, ...(c ? pick(c, ['program', 'programcode', 'semester', 'course', 'coursecode', 'regulation', 'academicyear']) : {}), ...extra });
  const one = (r, c) => { if (a.mine) r = { ...r, facultyemail: a.email }; const x = ctx.get(String(c._id)), { value, errors, warning } = R.clean(area, r, ruleContext(area, x)); if (['title', 'syllabus', 'co', 'topic'].some(f => /^sample/i.test(text(value[f])))) errors.sample = 'This is a sample row. Enter the real data'; const error = [...new Set(Object.values(errors))].join('. '); if (!error) x.lists[area].push({ ...value, kind: area, rowNumber: r.rowNumber }); return { value, error, warning }; };
  if (!['quiz', 'live'].includes(area)) return rows.map((r, i) => { if (found[i].error) return line(r, null, { error: found[i].error }); const c = found[i].course, o = one(r, c); return line(r, c, { ...pick(o.value, Object.keys(o.value).filter(f => !['flashcards', 'sections'].includes(f))), error: o.error, warning: o.warning, courseid: String(c._id), value: o.value }); });
  const groups = new Map(), out = []; rows.forEach((r, i) => { if (found[i].error) return out.push(line(r, null, { error: found[i].error })); const k = `${found[i].course._id}|${key(r.title)}`; groups.set(k, [...(groups.get(k) || []), { r, c: found[i].course }]); });
  for (const list of groups.values()) { const c = list[0].c, o = one(R.quizFromRows(list.map(x => x.r)), c); list.forEach(({ r }, i) => out.push(line(r, c, { error: o.error, warning: o.warning, courseid: String(c._id), value: i ? null : o.value }))); }
  return out.sort((x, y) => x.rowNumber - y.rowNumber);
}
const uploadArea = v => { if (faculty && !TEACHING.includes(v)) throw fail('Upload is not available for this area', 404); if (v !== 'outcomes' && (v === 'descriptive' || !(faculty ? TEACHING : R.AREAS).includes(v))) throw fail('Upload is not available for this area', 404); return v; };
router.post('/bulk/:area/check', run(async (req, res, a) => res.json({ rows: (await checkRows(uploadArea(req.params.area), req.body.rows, a)).map(({ value, target, ...r }) => r) })));
router.post('/bulk/:area', run(async (req, res, a) => {
  const area = uploadArea(req.params.area), results = []; let last = '';
  const rows = await checkRows(area, req.body.rows, a), courses = new Map((await CourseMap.find({ colid: a.colid, _id: { $in: [...new Set(rows.map(r => r.courseid).filter(Boolean))] } }).lean()).map(c => [String(c._id), c])), quiz = new Map();
  for (const r of rows) {
    const line = { rowNumber: r.rowNumber, course: r.course || r.program || '', item: text(r.title) || text(r.conumber) || text(r.code) || text(r.module) }, k = `${r.courseid}|${key(r.title)}`;
    if (r.error) { results.push({ ...line, status: 'Failed', error: r.error }); continue; }
    try { last = ''; if (area === 'outcomes') await OUT(r.value.kind).create({ ...r.target, ...outDoc(r.value), colid: a.colid, user: a.email }); else if (r.value) await MODEL[area].create(documentOf(a, courses.get(r.courseid), r.value)); else last = quiz.get(k) || ''; } catch (e) { last = e.message; }
    if (['quiz', 'live'].includes(area) && r.value) quiz.set(k, last); results.push({ ...line, status: last ? 'Failed' : 'Saved', error: last || r.warning || '' });
  }
  res.json({ results });
}));
require('./questionPapers').attach(router, { run, courseOf, contexts, usage, fail, oid, pick, exact, uniq, MODEL });
if (!faculty) require('./attendanceInsights').attach(router, { run });
if (!faculty) require('./coordinatorSetup').attach(router, { run, fail, oid, exact, uniq });
if (!faculty) {
  const exams = require('./coordinatorExams').attach(router, { run, courseOf, contexts, fail, oid, pick, exact, uniq }), schemes = require('./teachingSchemes').attach(router, { run, fail, oid }), promotion = require('./coordinatorPromotions').attach(router, { run, fail, oid }), students = require('./coordinatorStudents').attach(router, { run, oid }), electives = require('./coordinatorElectives').attach(router, { run, fail, oid });
  require('./coordinatorStudentRecords').attach(router, { oid });
  // The figures on the section cards of the dashboard. One that fails is null, so the other cards still show.
  router.get('/sections', run(async (req, res, a) => {
    const q = Object.fromEntries(['academicyear', 'programcode', 'regulation', 'semester'].map(f => [f, text(req.query[f])])); if (!q.academicyear) throw fail('Choose an academic year');
    const names = ['promotion', 'schemes', 'exams', 'students', 'electives'], parts = await Promise.allSettled([promotion, schemes, exams, students, electives].map(x => x.summary(a, q)));
    res.json(Object.fromEntries(names.map((n, i) => [n, parts[i].status === 'fulfilled' ? parts[i].value : null])));
  }));
}
if (extend) extend(router, { run, courseOf, contexts, usage, documentOf });
return router;
}
// The attached screens read these helpers while build() runs.
module.exports = { build, fail, oid, pick, exact, uniq, context };
module.exports = Object.assign(build(), { build, fail, oid, pick, exact, uniq, context });
