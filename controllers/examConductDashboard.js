// Dashboard > Exam conduct dashboard, mounted at /api/v2/exam-conduct-dashboard. colid and the user come from the login token.
// It writes the same records as the Conduct Examination menu: exams, exam courses, forms, fees, form dates, exam dates, fines and exam roll.
const router = require('express').Router(), mongoose = require('mongoose');
const Exam = require('../Models/conductexamds'), Paper = require('../Models/conductexamcourseds'), Form = require('../Models/conductexamformds'), Submission = require('../Models/conductexamformsubmissionds'), Fee = require('../Models/conductexamfeeds'), Fill = require('../Models/conductexamformfillupdatesds'), ExamDate = require('../Models/conductexamdatesds'), Fine = require('../Models/conductexamfineds'), Roll = require('../Models/conductexamrollds'), Barred = require('../Models/conductexampreexameligibilityds'), Marks = require('../Models/examinationmodel2vivamarksds');
const Map1 = require('../Models/regulationcoursemapds'), User = require('../Models/user'), Refund = require('../Models/admissionrefundds');
const { text, key, exact, natural, uniq, fail, oid, plural, invalid, rowsOf, run, guard } = require('../services/staffGuard'), R = require('../services/examConductRules'), { design } = require('../services/examFormDesign'), { scopeOf, inScope } = require('../services/academicCoordinatorScope');
const PAGE = '/exam-conduct-dashboard', USER = 'name regno email phone section program programcode semester regulation academicyear status1 excluded photo Major Minor';
router.use(guard(() => [PAGE]));

function scopeFrom(b) {
  const s = { academicyear: text(b.academicyear), session: text(b.session), type: text(b.type), examtype: text(b.examtype) || 'Regular' }, errors = {};
  if (!s.academicyear) errors.academicyear = 'Choose the academic year'; if (!R.SESSIONS.includes(s.session)) errors.session = 'Choose the session'; if (!R.TYPES.includes(s.type)) errors.type = 'Choose the type'; if (!R.EXAMTYPES.includes(s.examtype)) errors.examtype = 'Choose Regular or Supplementary'; invalid(errors); return s;
}
const count = (Model, match, id, regno = '$regno') => Model.aggregate([{ $match: match }, { $group: { _id: { ...id, r: regno } } }, { $group: { _id: Object.fromEntries(Object.keys(id).map(k => [k, `$_id.${k}`])), n: { $sum: 1 } } }]).then(l => l.map(x => ({ ...x._id, n: x.n })));
const regnos = (Model, match) => Model.aggregate([{ $match: match }, { $group: { _id: { examcode: '$examcode', programcode: '$programcode', semester: '$semester' }, regnos: { $addToSet: '$regno' } } }]).then(l => l.map(x => ({ ...x._id, regnos: x.regnos })));
const F = (...names) => Object.fromEntries(names.map(n => [n, `$${n}`]));
async function load(a, academicyear) {
  const colid = a.colid, q = { colid, academicyear }, live = { $not: /^draft$/i };
  const [scope, maps, exams, examCourses, forms, fees, fillups, examDates, fines, rolls, submitted, failed, classes, onroll, sentby, failers] = await Promise.all([scopeOf(a), Map1.find({ ...q, status: { $not: /^inactive$/i } }).lean(), Exam.find(q).lean(), Paper.find(q).lean(), Form.find(q).select('formname formid examcode exam examtype programcode status').lean(), Fee.find(q).lean(), Fill.find(q).lean(), ExamDate.find(q).lean(), Fine.find(q).lean(),
    Roll.aggregate([{ $match: q }, { $group: { _id: { ...F('examcode', 'programcode', 'semester', 'coursecode'), r: '$regno' }, ...Object.fromEntries(['exam', 'regulation', 'program', 'course', 'type', 'subject', 'papertype', 'coursetype', 'examdate', 'examslot'].map(f => [f, { $first: `$${f}` }])), seat: { $max: { $cond: [{ $gt: [{ $ifNull: ['$seatno', ''] }, ''] }, 1, 0] } }, blockno: { $max: { $cond: [{ $gt: [{ $ifNull: ['$blockno', ''] }, ''] }, 1, 0] } }, examsection: { $max: { $cond: [{ $gt: [{ $ifNull: ['$examsection', ''] }, ''] }, 1, 0] } }, batch: { $max: { $cond: [{ $gt: [{ $ifNull: ['$batch', ''] }, ''] }, 1, 0] } }, code: { $max: { $cond: [{ $regexMatch: { input: { $ifNull: ['$shortbarcode', ''] }, regex: '^[0-9]{8}$' } }, 1, 0] } }, barred: { $max: { $cond: [{ $eq: ['$admitcardeligible', 'No'] }, 1, 0] } }, present: { $max: { $cond: [{ $eq: ['$attended', 'Yes'] }, 1, 0] } }, absent: { $max: { $cond: [{ $eq: ['$attendedmark', 'Absent'] }, 1, 0] } }, ufm: { $max: { $cond: [{ $in: ['$ufm', ['Flagged', 'Confirmed']] }, 1, 0] } }, checked: { $max: { $cond: [{ $gt: [{ $ifNull: ['$eligibilityat', null] }, null] }, 1, 0] } } } }, { $group: { _id: { examcode: '$_id.examcode', programcode: '$_id.programcode', semester: '$_id.semester', coursecode: '$_id.coursecode' }, n: { $sum: 1 }, seats: { $sum: { $cond: [{ $eq: ['$barred', 1] }, 0, '$seat'] } }, codes: { $sum: { $cond: [{ $eq: ['$barred', 1] }, 0, '$code'] } }, blockno: { $sum: { $cond: [{ $eq: ['$barred', 1] }, 0, '$blockno'] } }, examsection: { $sum: { $cond: [{ $eq: ['$barred', 1] }, 0, '$examsection'] } }, batch: { $sum: { $cond: [{ $eq: ['$barred', 1] }, 0, '$batch'] } }, barred: { $sum: '$barred' }, checked: { $sum: '$checked' }, present: { $sum: '$present' }, absent: { $sum: { $cond: [{ $eq: ['$present', 1] }, 0, '$absent'] } }, ufm: { $sum: '$ufm' }, info: { $first: '$$ROOT' } } }]).then(l => l.map(x => ({ ...x.info, ...x._id, n: x.n, seats: x.seats, codes: x.codes, given: { blockno: x.blockno, examsection: x.examsection, batch: x.batch }, barred: x.barred, checked: x.checked, present: x.present, absent: x.absent, ufm: x.ufm }))), Submission.aggregate([{ $match: { ...q, status: live } }, { $unwind: '$courses' }, { $group: { _id: { examcode: '$examcode', programcode: '$programcode', coursecode: '$courses.coursecode', r: '$regno' } } }, { $group: { _id: { examcode: '$_id.examcode', programcode: '$_id.programcode', coursecode: '$_id.coursecode' }, n: { $sum: 1 } } }]).then(l => l.map(x => ({ ...x._id, n: x.n }))),
    count(Marks, { ...q, status: /^fail$/i }, F('programcode', 'semester', 'coursecode')), User.aggregate([{ $match: { ...q, role: /^student$/i } }, { $group: { _id: F('programcode', 'semester', 'regulation'), total: { $sum: 1 }, n: { $sum: { $cond: [{ $or: [{ $eq: ['$excluded', 'Yes'] }, { $eq: [{ $toLower: { $ifNull: ['$status1', ''] } }, 'admission cancelled'] }] }, 0, 1] } } } }]).then(l => l.map(x => ({ ...x._id, total: x.total, n: x.n }))), regnos(Roll, q), regnos(Submission, { ...q, status: live }), regnos(Marks, { ...q, status: /^fail$/i })]);
  const own = l => l.filter(r => inScope(scope, r)); return R.withOlder({ scope, maps: own(maps), exams, examCourses: own(examCourses), forms, fees, fillups, examDates, fines, rolls: own(rolls), submitted, failed, classes, onroll, sentby, failers });
}
async function grid(a, b) { const s = scopeFrom(b), d = await load(a, s.academicyear); return { s, d, rows: R.buildRows(d, s) }; }
// The rows the user ticked, read again here so nothing is taken from the browser.
async function picked(a, b, { exam = true, max = 2000 } = {}) {
  const g = await grid(a, b), ids = new Set((Array.isArray(b.ids) ? b.ids : []).filter(x => typeof x === 'string')); if (!ids.size || ids.size > max) throw fail(`Select 1 to ${max} courses`);
  const list = g.rows.filter(r => ids.has(r.id)); if (!list.length) throw fail('These courses have changed. Refresh the list and select them again.', 409);
  const use = exam ? list.filter(r => r.exam.examcode) : list; if (!use.length) throw fail('Create the exam for these courses first'); return { ...g, list: use, without: list.length - use.length };
}
// An older exam known only from its exam roll gets its missing Create exam entry and exam courses before anything is saved for it.
async function ensureExam(a, s, d, examcode) { const v = d.exams.find(e => e.virtual && R.same(e.examcode, examcode)); if (!v) return; const { virtual, ...doc } = v; try { await Exam.create({ ...doc, colid: a.colid, academicyear: s.academicyear, user: a.email }); } catch (e) { if (e.code !== 11000) throw e; } v.virtual = false; }
async function adopt(a, { s, d, list }) {
  for (const code of new Set(list.filter(r => r.exam.missing).map(r => r.exam.examcode))) await ensureExam(a, s, d, code);
  for (const l of R.group(list.filter(r => !r.exam.paperid), r => key(r.exam.examcode)).values()) { await addPapers(a, s, { examcode: l[0].exam.examcode, examname: l[0].exam.name, courses: l }); for (const r of l) r.exam.paperid = String((await Paper.findOne({ colid: a.colid, academicyear: s.academicyear, examcode: r.exam.examcode, programcode: r.programcode, semester: r.semester, coursecode: r.coursecode }).select('_id').lean())?._id || ''); }
}
const papers = list => [...R.group(list, r => `${key(r.exam.examcode)}|${key(r.programcode)}`).values()];

/* ---------- reading ---------- */
router.get('/home', run(async (req, a) => {
  const [own, years] = await Promise.all([scopeOf(a), Promise.all([Map1.distinct('academicyear', { colid: a.colid }), Exam.distinct('academicyear', { colid: a.colid }), Roll.distinct('academicyear', { colid: a.colid })])]), list = uniq(years.flat()).reverse(), wanted = text(req.query.academicyear);
  const used = years[1].map(text).filter(Boolean).sort(natural).at(-1), academicyear = list.includes(wanted) ? wanted : used || list[0] || ''; if (!academicyear) return { years: [], academicyear: '', combos: [], total: null, limited: !!own };
  const d = await load(a, academicyear), combos = [], started = [];
  for (const examtype of R.EXAMTYPES) for (const session of R.SESSIONS) for (const type of R.TYPES) { const rows = R.buildRows(d, { session, type, examtype }); if (!rows.length) continue; const s = R.summary(rows); if (s.exams) started.push(...rows); if (examtype === 'Regular' || s.exams) combos.push({ session, type, examtype, ...s }); }
  return { years: list, academicyear, combos, total: started.length ? R.summary(started) : null, guessed: d.exams.filter(e => !text(e.conducttype)).length, limited: !!own };
}));
router.get('/grid', run(async (req, a) => { const { s, d, rows } = await grid(a, req.query), hidden = s.type === 'External' && s.examtype === 'Regular' ? d.maps.filter(m => R.inSession(m.semester, s.session) && R.isPractical(m.coursetype)).length : 0; return { scope: s, rows, summary: R.summary(rows), practical: hidden }; }));

/* ---------- 1. exams ---------- */
const plan = async (a, b) => { const g = await picked(a, b, { exam: false }), another = b.another === true, list = another ? [...new Map(g.list.map(r => [R.courseKey(r), r])).values()] : g.list.filter(r => !r.exam.examcode); if (!list.length) throw fail('These courses already have an exam. Turn on "Create another exam" to add one more.'); return { ...g, plans: R.planExams(list, g.s, { another, exams: g.d.exams }), another }; };
router.post('/exams/preview', run(async (req, a) => { const { plans } = await plan(a, req.body || {}); return { exams: plans.map(p => ({ ...p, courses: p.courses.map(c => c.coursecode) })) }; }));
router.post('/exams/create', run(async (req, a) => {
  const b = req.body || {}, { s, d, plans } = await plan(a, b), edits = new Map((Array.isArray(b.exams) ? b.exams : []).filter(Boolean).map(e => [text(e.key), e])), errors = {}, codes = new Set(d.exams.map(e => key(e.examcode)));
  for (const p of plans) if (!p.existing) { const e = edits.get(p.key) || {}; if (e.examname !== undefined) p.examname = text(e.examname); if (e.examcode !== undefined) p.examcode = text(e.examcode); if (!p.examname) errors[`${p.key}.examname`] = 'Enter the exam name'; else if (p.examname.length > 200) errors[`${p.key}.examname`] = 'Use at most 200 characters'; if (!p.examcode) errors[`${p.key}.examcode`] = 'Enter the exam code'; else if (p.examcode.length > 60 || !/^[\w./ -]+$/.test(p.examcode)) errors[`${p.key}.examcode`] = 'Use letters, numbers, - _ . / only'; else if (codes.has(key(p.examcode))) errors[`${p.key}.examcode`] = 'Another exam of this year has this code'; codes.add(key(p.examcode)); }
  invalid(errors); let exams = 0, added = 0; const failed = [];
  for (const p of plans) { let made = null; try {
    if (!p.existing) { made = await Exam.create({ colid: a.colid, academicyear: s.academicyear, regulation: p.regulation, examname: p.examname, examcode: p.examcode, program: p.program, programcode: p.programcode, faculty: p.faculty, institution: p.institution, department: p.department, semester: 'All', session: s.session, type: s.examtype, conducttype: s.type, formactive: 'No', user: a.email }); exams++; } else await ensureExam(a, s, d, p.examcode);
    added += await addPapers(a, s, p);
  } catch (e) { if (made && !await Paper.exists({ colid: a.colid, academicyear: s.academicyear, examcode: p.examcode })) { await Exam.deleteOne({ _id: made._id }); exams--; } failed.push({ exam: p.examname, error: e.code === 11000 ? 'This exam code was just used by someone else' : e.message }); } }
  if (failed.length === plans.length) throw fail(failed[0].error, 409); return { message: `${plural(exams, 'exam')} created, ${plural(added, 'course')} added`, exams, courses: added, failed };
}));
async function addPapers(a, s, p) {
  const r = await Paper.bulkWrite(p.courses.map(c => { const k = { colid: a.colid, academicyear: s.academicyear, regulation: c.regulation, examcode: p.examcode, programcode: c.programcode, type: c.category || 'Major', subject: c.subject || c.course, semester: c.semester, coursecode: c.coursecode }, now = new Date(); return { updateOne: { filter: k, update: { $setOnInsert: { exam: p.examname, program: c.program, course: c.course, coursetype: R.isPractical(c.coursetype) ? 'Practical' : 'Theory', deliverytype: c.elective ? 'Elective' : 'Compulsory', coursemastercode: c.coursemastercode, user: a.email, createdAt: now, updatedAt: now } }, upsert: true, timestamps: false } }; }), { ordered: false }); return r.upsertedCount;
}
router.post('/exams/type', run(async (req, a) => { const to = text(req.body?.to); if (!R.TYPES.includes(to)) throw fail('Choose Internal, External or Practical'); const g = await picked(a, req.body || {}), { s } = g; g.list = g.list.filter(r => r.exam.guessed); const codes = codesOf(g.list); if (!codes.length) throw fail('None of these courses has an older exam without a type'); await adopt(a, g); const r = await Exam.updateMany({ colid: a.colid, academicyear: s.academicyear, examcode: { $in: codes }, conducttype: { $in: [null, ''] } }, { $set: { conducttype: to } }); return { message: `${plural(r.modifiedCount, 'older exam')} marked as ${to}` }; }));
const codesOf = list => [...new Set(list.map(r => r.exam.examcode))];
router.post('/exams/open', run(async (req, a) => {
  const g = await picked(a, req.body || {}), { s, list } = g, on = req.body.on === true, bad = on ? list.filter(r => r.form.state !== 'done' && r.form.state !== 'na') : []; if (bad.length) throw fail(`Generate the form first for ${uniq(bad.map(r => r.program)).slice(0, 3).join(', ')}`); const late = on ? list.filter(r => r.form.state === 'done' && !r.dates.last) : []; if (late.length) throw fail(`Set the last date first for ${uniq(late.map(r => r.exam.name)).slice(0, 3).join(', ')}. Without it students cannot send the form.`);
  await adopt(a, g); await Exam.updateMany({ colid: a.colid, academicyear: s.academicyear, examcode: { $in: codesOf(list) } }, { $set: { formactive: on ? 'Yes' : 'No' } }); return { message: `${plural(codesOf(list).length, 'exam')} ${on ? 'opened to students' : 'closed to students'}` };
}));
router.post('/skip', run(async (req, a) => {
  const g = await picked(a, req.body || {}), { s, list } = g, step = text(req.body.step), on = req.body.on === true; if (!R.SKIPS.includes(step)) throw fail('Choose the step'); if (on && step === 'fees' && list.some(r => r.fees.fee > 0)) throw fail('Some of these courses already have a fee. Remove the fee first.');
  await adopt(a, g); await Exam.updateMany({ colid: a.colid, academicyear: s.academicyear, examcode: { $in: codesOf(list) } }, on ? { $addToSet: { preparationskip: step } } : { $pull: { preparationskip: step } }); return { message: `${plural(codesOf(list).length, 'exam')} updated` };
}));
// Takes courses out of an exam. An exam left without courses is deleted with its forms, fees, dates and fines.
router.post('/exams/remove', run(async (req, a) => {
  const { s, list } = await picked(a, req.body || {}, { max: 500 }), q = { colid: a.colid, academicyear: s.academicyear }, busy = list.filter(r => r.roll.count || r.roll.forms); if (busy.length) throw fail(`${plural(busy.length, 'course has', 'courses have')} students on the exam roll or submitted forms, so ${busy.length === 1 ? 'it' : 'they'} cannot be removed: ${busy.slice(0, 3).map(r => r.coursecode).join(', ')}`, 409);
  if (await Submission.exists({ ...q, examcode: { $in: codesOf(list) } }) ) { const kept = await Paper.countDocuments({ ...q, examcode: { $in: codesOf(list) } }); if (kept <= list.length) throw fail('Students have already saved a form for this exam, so it cannot be deleted', 409); }
  for (const r of list) { const k = { ...q, examcode: r.exam.examcode, programcode: r.programcode, semester: { $in: [...new Set([r.semester, r.fees.semester, ...r.exam.semesters].filter(Boolean))] }, coursecode: r.coursecode }; await Paper.deleteMany({ ...k, regulation: r.regulation }); if (!await Paper.exists(k)) await Fee.deleteMany(k); }
  let gone = 0; for (const examcode of codesOf(list)) if (!await Paper.exists({ ...q, examcode }) && !await Roll.exists({ ...q, examcode }) && !await Submission.exists({ ...q, examcode })) { await Promise.all([Form, Fee, Fill, ExamDate, Fine].map(M => M.deleteMany({ ...q, examcode }))); await Exam.deleteOne({ ...q, examcode }); gone++; }
  return { message: `${plural(list.length, 'course')} removed${gone ? `, ${plural(gone, 'exam')} deleted` : ''}` };
}));

/* ---------- 2. forms ---------- */
router.get('/forms/sources', run(async (req, a) => { const own = await scopeOf(a); return { rows: (await Form.find({ colid: a.colid }).select('formname exam examcode academicyear program programcode examtype tabs documents').sort({ createdAt: -1 }).limit(300).lean()).filter(f => inScope(own, { programcode: f.programcode })).map(f => ({ _id: f._id, formname: f.formname, exam: f.exam, academicyear: f.academicyear, program: f.program, examtype: f.examtype, sections: (f.tabs || []).length, fields: (f.tabs || []).reduce((n, t) => n + (t.fields || []).length, 0), documents: (f.documents || []).length })) }; }));
router.post('/forms/generate', run(async (req, a) => {
  const b = req.body || {}, g = await picked(a, b), { s, list } = g; let source = b.form;
  if (b.sourceid) { source = await Form.findOne({ _id: oid(b.sourceid), colid: a.colid }).lean(); if (!source || !inScope(await scopeOf(a), { programcode: source.programcode })) throw fail('The form to copy was not found', 404); }
  const targets = [...R.group(list.filter(r => r.form.state === 'todo' || r.form.state === 'part'), r => `${key(r.exam.examcode)}|${key(r.programcode)}`).values()].map(l => l[0]); if (!targets.length) throw fail('These exams already have a form, or do not need one'); let made = 0, updated = 0;
  const check = design({ ...source, formname: 'Exam form' }); if (Object.keys(check.errors).length) throw fail(Object.values(check.errors)[0], 400, check.errors);
  await adopt(a, g);
  for (const r of targets) { const q = { colid: a.colid, academicyear: s.academicyear, programcode: r.programcode, examcode: r.exam.examcode }, formname = `${r.exam.name} form`.slice(0, 120), old = await Form.findOne({ ...q, examtype: s.examtype, status: { $not: /^inactive$/i } }).select('_id exam').lean();
    if (old) { if (!R.same(old.exam, r.exam.name)) { await Form.updateOne({ _id: old._id }, { $set: { exam: r.exam.name } }); updated++; } continue; } // the exam was renamed: keep its form
    await Form.create({ ...check.value, ...q, formname, status: 'Active', program: r.program, exam: r.exam.name, examtype: s.examtype, formid: `EXAMFORM-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, user: a.email }); made++; }
  return { message: made || !updated ? `Exam form generated for ${plural(made, 'exam')}` : `${plural(updated, 'form')} updated with the new exam name`, forms: made };
}));
// The drag and drop builder popup, for one exam of a program.
const examScope = async req => {
  const b = { ...req.query, ...req.body }, colid = req.actor.colid, academicyear = text(b.academicyear), programcode = text(b.programcode), examcode = text(b.examcode), own = await scopeOf(req.actor); if (!academicyear || !programcode || !examcode) throw fail('Choose an exam');
  if (!inScope(own, { programcode })) throw fail('This program is not assigned to you', 403); const q = { colid, academicyear, programcode, examcode }, [master, found] = await Promise.all([Exam.findOne({ colid, academicyear, examcode }).lean(), Paper.findOne(q).select('program').lean().then(p => p || Roll.findOne(q).select('program').lean())]); if (!master) throw fail('Save this exam in Create exam first', 404); if (!found) throw fail('This exam was not found for the program', 404);
  return { a: { program: found.program || programcode, programcode, academicyear }, exam: { examcode, exam: master.examname, type: master.type || 'Regular' }, filter: q };
};
require('./examFormDesign')(router, { examScope, oid });

/* ---------- 3. fees ---------- */
router.post('/fees', run(async (req, a) => {
  const b = req.body || {}, given = new Map(rowsOf(b.rows).map(r => [text(r.id), r])), g0 = await picked(a, { ...b, ids: [...given.keys()] }), { s, list } = g0, errors = {}, field = s.examtype === 'Supplementary' ? 'supplementaryfee' : 'regularfee', jobs = [];
  for (const r of list) { const g = given.get(r.id), fee = amountOf(g.fee), appeal = amountOf(g.appeal); if (Number.isNaN(fee) || fee === null) errors[`${r.id}.fee`] = fee === null ? 'Enter the fee' : 'Enter an amount from 0 to 10,00,000'; if (Number.isNaN(appeal)) errors[`${r.id}.appeal`] = 'Enter an amount from 0 to 10,00,000'; jobs.push([r, fee, appeal]); } invalid(errors);
  await adopt(a, g0); await writeFees(a, s, field, jobs); return { message: `Fees saved for ${plural(jobs.length, 'course')}` };
}));
const amountOf = R.amountOf;
async function writeFees(a, s, field, jobs) {
  await Fee.bulkWrite(jobs.map(([r, fee, appeal]) => ({ updateOne: { filter: { colid: a.colid, academicyear: s.academicyear, examcode: r.exam.examcode, programcode: r.programcode, semester: r.fees.semester || r.exam.semester || r.semester, coursecode: r.coursecode }, update: { $set: { [field]: fee, ...(appeal === null ? {} : { appealfee: appeal }), regulation: r.regulation, exam: r.exam.name, program: r.program, course: r.course, status: 'Active', user: a.email }, $setOnInsert: { ...(field === 'regularfee' ? { supplementaryfee: 0 } : { regularfee: 0 }), ...(appeal === null ? { appealfee: 0 } : {}) } }, upsert: true } })), { ordered: false });
}

/* ---------- 4. dates and fine ---------- */
// Blank values are left as they are. replace: also change dates that are already set.
async function writeDates(a, s, list, v, replace) {
  const problems = [], work = [], day = d => new Date(`${d}T00:00:00.000Z`), use = (now, next) => (next && (replace || !now) ? next : now);
  for (const l of papers(list)) for (const same of R.group(l, r => key(r.regulation)).values()) { const r = same[0], n = r.dates, fine = n.fines[0], write = v.fine && n.needFine && (replace || !fine), after = { startdate: use(n.start, v.startdate), enddate: use(n.end, v.enddate), lastdate: use(n.last, v.lastdate), finefrom: write ? v.finefrom : fine?.from, fineto: write ? v.fineto : fine?.to }, e = R.orderErrors(after); if (Object.keys(e).length) problems.push(`${r.exam.name}: ${Object.values(e)[0]}`); work.push({ r, n, after, write, touch: { exam: v.startdate && (replace || !n.start || !n.end), last: v.lastdate && n.needLast && (replace || !n.last) } }); }
  if (problems.length) throw fail(`${problems[0]}${problems.length > 1 ? ` (and ${plural(problems.length - 1, 'more exam')})` : ''}`); let exam = 0, last = 0, fines = 0; const done = new Set();
  for (const { r, after, write, touch } of work) { const q = { colid: a.colid, academicyear: s.academicyear, examcode: r.exam.examcode }, k = `${key(r.exam.examcode)}|${key(r.programcode)}`;
    if (touch.exam && !done.has(`e|${key(r.exam.examcode)}|${key(r.regulation)}`)) { done.add(`e|${key(r.exam.examcode)}|${key(r.regulation)}`); await ExamDate.updateOne({ ...q, regulation: r.regulation }, { $set: { exam: r.exam.name, startdate: day(after.startdate), enddate: day(after.enddate), user: a.email } }, { upsert: true }); exam++; }
    if (done.has(k)) continue; done.add(k); const p = { ...q, program: r.program, programcode: r.programcode };
    if (touch.last) { await Fill.updateOne(p, { $set: { exam: r.exam.name, lastdate: day(after.lastdate), user: a.email } }, { upsert: true }); last++; }
    if (write) { const old = await Fine.find(p).select('_id').lean(); await Fine.create({ ...p, exam: r.exam.name, startdate: v.finefrom, enddate: v.fineto, amount: v.amount, finetype: v.finetype, coursetype: v.coursetype, user: a.email }); if (old.length) await Fine.deleteMany({ _id: { $in: old.map(x => x._id) }, colid: a.colid }); fines++; } }
  return { exam, last, fines };
}
router.post('/dates', run(async (req, a) => {
  const b = req.body || {}, { value, errors } = R.cleanDates(b); invalid(errors); const g = await picked(a, b), { s, list } = g; await adopt(a, g); const n = await writeDates(a, s, list, value, b.replace === true), total = n.exam + n.last + n.fines; if (!total) throw fail('These exams already have dates. Turn on "Replace dates already set" to change them.');
  return { message: ['Saved:', [n.exam && `exam dates for ${plural(n.exam, 'exam')}`, n.last && `last date for ${plural(n.last, 'exam')}`, n.fines && `fine for ${plural(n.fines, 'exam')}`].filter(Boolean).join(', ')].join(' '), ...n };
}));

/* ---------- 5. exam roll ---------- */
const chunks = (l, n = 500) => { const o = []; for (let i = 0; i < l.length; i += n) o.push(l.slice(i, i + n)); return o; };
// Students who can go on the exam roll of these courses. database: the class (or, for a supplementary exam, those who failed); forms: those who sent the exam form.
async function candidates(a, s, list, source) {
  const q = { colid: a.colid, academicyear: s.academicyear }, codes = [...new Set(list.map(r => r.programcode))].map(exact), exams = codesOf(list);
  const [rolls, subs, barred, fails] = await Promise.all([Roll.find({ ...q, examcode: { $in: exams } }).select('regno student examcode programcode semester coursecode section attended seatno examseatno submissionid remarks email phone').lean(), Submission.find({ ...q, examcode: { $in: exams }, status: { $not: /^draft$/i } }).select('regno student email phone section examcode programcode semester courses.coursecode status createdAt').lean(), Barred.find({ ...q, examcode: { $in: exams }, status: { $not: /^inactive$/i } }).select('regno examcode coursecode').lean(), s.examtype === 'Supplementary' ? Marks.find({ ...q, status: /^fail$/i, programcode: { $in: codes } }).select('regno programcode semester coursecode').lean() : []]);
  const need = s.examtype === 'Supplementary' || source === 'forms' ? [...new Set([...fails, ...subs].map(x => text(x.regno)).filter(Boolean))] : [], student = { colid: a.colid, role: /^student$/i };
  const users = (await Promise.all([s.examtype === 'Regular' ? User.find({ ...student, academicyear: s.academicyear, programcode: { $in: codes } }).select(USER).lean() : [], ...chunks(need).map(l => User.find({ ...student, regno: { $in: l } }).select(USER).lean())])).flat(), all = [...new Map(users.map(u => [String(u._id), u])).values()], gone = new Set((await Promise.all(chunks(all.map(u => u.regno).filter(Boolean), 1000).map(l => Refund.find({ colid: a.colid, regno: { $in: l } }).select('regno').lean()))).flat().map(x => key(x.regno))); for (const u of all) u.cancelled = gone.has(key(u.regno));
  const by = new Map(all.map(u => [key(u.regno), u])), onroll = R.group(rolls, R.rollKey), stop = new Set(barred.map(x => `${key(x.examcode)}|${key(x.coursecode)}|${key(x.regno)}`)), failing = R.group(fails, x => `${R.classKey(x)}|${key(x.coursecode)}`), sent = R.group(subs.flatMap(f => (f.courses || []).map(c => ({ f, k: `${key(f.examcode)}|${key(f.programcode)}|${key(c.coursecode)}` }))), x => x.k);
  return list.map(r => {
    const left = { cancelled: 0, excluded: 0, subject: 0, noregno: 0, barred: 0, notfound: 0 }, skipped = [], forms = [...new Map((sent.get(`${key(r.exam.examcode)}|${key(r.programcode)}|${key(r.coursecode)}`) || []).map(x => [key(x.f.regno), x.f])).values()]; let students;
    if (source === 'database' && s.examtype === 'Regular') { const x = R.studentsFor(r, all.filter(u => text(u.academicyear) === s.academicyear)); students = x.students; Object.assign(left, x.left); skipped.push(...x.skipped); }
    else { const nos = new Set((source === 'forms' ? forms : failing.get(`${R.classKey(r)}|${key(r.coursecode)}`) || []).map(x => key(x.regno))); students = []; for (const no of nos) { const u = by.get(no), f = forms.find(x => key(x.regno) === no); if (!u && !f) { left.notfound++; skipped.push([no, 'notfound']); continue; } if (u?.cancelled || /^admission cancelled$/i.test(text(u?.status1))) { left.cancelled++; skipped.push([no, 'cancelled']); continue; } students.push(u || { name: f.student, regno: f.regno, email: f.email, phone: f.phone, section: f.section }); } }
    students = students.filter(u => { if (!stop.has(`${key(r.exam.examcode)}|${key(r.coursecode)}|${key(u.regno)}`)) return true; left.barred++; skipped.push([key(u.regno), 'barred']); return false; });
    const on = onroll.get(R.rollKey({ ...r, examcode: r.exam.examcode })) || [], have = new Set(on.map(x => key(x.regno))); return { row: r, students, fresh: students.filter(u => !have.has(key(u.regno))), have, on, forms, left, skipped };
  });
}
const REASON = { cancelled: 'admission cancelled', excluded: 'marked Excluded', subject: 'has another Major or Minor', noregno: 'no name or reg no', barred: 'barred from the course', notfound: 'not in the student list' };
const reasons = left => Object.entries(left).filter(([, n]) => n).map(([k, n]) => `${n} ${REASON[k]}`).join(', ');
router.get('/students', run(async (req, a) => {
  const { s, list } = await picked(a, { ...req.query, ids: [text(req.query.id)] }), [[db], [fm]] = await Promise.all([candidates(a, s, list, 'database'), candidates(a, s, list, 'forms')]), card = u => ({ regno: text(u.regno), student: text(u.name || u.student), section: text(u.section), email: text(u.email), phone: text(u.phone), photo: text(u.photo) }), sort = l => l.sort((x, y) => natural(x.regno, y.regno)), sent = new Map(db.forms.map(f => [key(f.regno), f]));
  return { row: list[0], roll: sort(db.on.map(x => ({ ...card(x), id: String(x._id), attended: x.attended, seatno: text(x.seatno), form: sent.has(key(x.regno)), repeat: db.on.filter(y => key(y.regno) === key(x.regno)).length > 1 }))), database: sort(db.students.map(u => ({ ...card(u), onroll: db.have.has(key(u.regno)), form: sent.has(key(u.regno)) }))), forms: sort(fm.students.map(u => { const f = sent.get(key(u.regno)); return { ...card(u), onroll: fm.have.has(key(u.regno)), form: true, status: text(f?.status), sentat: f?.createdAt }; })), left: { database: reasons(db.left), forms: reasons(fm.left) } };
}));
// One line for each course of an exam. "ids" are the course map rows behind it; "fresh" and "choice" are the reg nos to add (choice: from an elective course).
router.post('/roll/check', run(async (req, a) => {
  const b = req.body || {}, { s, list, without } = await picked(a, b, { max: 5000 }), l = R.joinCourses(await candidates(a, s, list, b.source === 'forms' ? 'forms' : 'database')), names = {}, nos = (x, elective) => x.lines.filter(y => y.row.elective === elective).flatMap(y => y.fresh.map(u => { const no = text(u.regno); names[no] = text(u.name || u.student); return no; })).sort(natural);
  return { without, names, rows: l.map(x => ({ id: x.row.id, ids: x.lines.map(y => y.row.id), course: x.row.course, coursecode: x.row.coursecode, program: x.row.program, programcode: x.row.programcode, semester: x.row.semester, semkey: R.semKey(x.row.semester), exam: x.row.exam.name, examcode: x.row.exam.examcode, regulations: x.regulations, elective: x.lines.some(y => y.row.elective), fresh: nos(x, false), choice: nos(x, true), students: x.students, onroll: x.have.size, repeated: x.repeated, left: reasons(x.left) })) };
}));
router.post('/roll/add', run(async (req, a) => {
  const b = req.body || {}, source = b.source === 'forms' ? 'forms' : 'database', g = await picked(a, b, { max: 100 }), { s, list } = g, only = Array.isArray(b.regnos) ? new Set(b.regnos.map(key).filter(Boolean)) : null; if (only && list.length !== 1) throw fail('Choose students for one course at a time'); if (only && !only.size) throw fail('Select at least one student');
  // students: the reg nos ticked for each course line. Without it everyone found is posted.
  const ticked = b.students && typeof b.students === 'object' && !Array.isArray(b.students) ? new Map(Object.entries(b.students).map(([id, l]) => [id, (Array.isArray(l) ? l : []).map(key).filter(Boolean)])) : null; if (ticked && ![...ticked.values()].some(l => l.length)) throw fail('Select at least one student');
  await adopt(a, g); const found = R.joinCourses(await candidates(a, s, list, source)), results = [];
  for (const c of found) { const done = { id: c.row.id, coursecode: c.row.coursecode, course: c.row.course, exam: c.row.exam.name, semester: c.row.semester, added: 0, onroll: c.have.size, note: reasons(c.left) }; results.push(done); const want = ticked && new Set(c.lines.flatMap(x => ticked.get(x.row.id) || [])); for (const { row: r, fresh } of c.lines) {
    const pick = only || want, add = pick ? fresh.filter(u => pick.has(key(u.regno))) : fresh; if (source === 'database' && s.examtype === 'Regular' && r.elective && !only && b.electives !== true) { done.note = 'Elective: choose its students, or allow whole classes'; continue; }
    const paper = await Paper.findOne({ _id: r.exam.paperid, colid: a.colid }).select('examdate examslot').lean(); let added = 0;
    for (const part of chunks(add)) { const docs = part.map(u => { const _id = new mongoose.Types.ObjectId(); return { _id, examseatno: String(_id), colid: a.colid, academicyear: s.academicyear, regulation: r.regulation, exam: r.exam.name, examcode: r.exam.examcode, program: r.program, programcode: r.programcode, type: r.category || 'Major', papertype: R.isPractical(r.coursetype) ? 'Practical' : 'Theory', coursetype: r.coursetype, subject: r.subject, semester: r.exam.semester || r.semester, course: r.course, coursecode: r.coursecode, coursemastercode: r.coursemastercode, student: text(u.name), regno: text(u.regno), email: text(u.email), phone: text(u.phone), section: text(u.section), applied: 'Yes', admitcardeligible: 'Yes', attended: 'No', examdate: text(paper?.examdate), examslot: text(paper?.examslot), remarks: source === 'forms' ? 'Added from exam form' : 'Added from student list', user: a.email }; }); try { added += (await Roll.insertMany(docs, { ordered: false })).length; } catch (e) { if (e.code !== 11000 && !e.writeErrors) throw e; added += e.insertedDocs?.length ?? e.result?.insertedCount ?? 0; } }
    done.added += added; done.onroll += added;
  } }
  const total = results.reduce((n, x) => n + x.added, 0); if (total) await FeeMarks.toRoll(a.colid, s.academicyear, codesOf(list)); return { message: total ? `${plural(total, 'student entry', 'student entries')} added to the exam roll` : 'No new students to add', added: total, results };
}));
router.post('/roll/remove', run(async (req, a) => {
  const b = req.body || {}, { list } = await picked(a, { ...b, ids: [text(b.id)] }), r = list[0], ids = [...new Set(Array.isArray(b.entries) ? b.entries : [])].map(oid); if (!ids.length || ids.length > 2000) throw fail('Select at least one student'); const q = { colid: a.colid, _id: { $in: ids }, examcode: r.exam.examcode, coursecode: r.coursecode, programcode: r.programcode };
  const rows = await Roll.find(q).select('regno attended seatno submissionid remarks').lean(), sent = new Set((await Submission.find({ colid: a.colid, examcode: r.exam.examcode, regno: { $in: rows.map(x => x.regno) }, status: { $not: /^draft$/i } }).select('regno').lean()).map(x => key(x.regno))), kept = new Set((await Roll.find({ ...q, _id: { $nin: ids }, academicyear: text(b.academicyear), regno: { $in: rows.map(x => x.regno) } }).select('regno semester').lean()).filter(x => R.semKey(x.semester) === R.semKey(r.semester)).map(x => key(x.regno))), ok = rows.filter(x => x.attended !== 'Yes' && !text(x.seatno) && !text(x.submissionid) && (!sent.has(key(x.regno)) || kept.has(key(x.regno)))); // A repeated entry can go when the student's other entry stays.
  if (!ok.length) throw fail('These students have a form, a seat or attendance for this exam, so they cannot be removed here', 409);
  await Roll.deleteMany({ ...q, _id: { $in: ok.map(x => x._id) } }); return { message: `${plural(ok.length, 'student')} removed${rows.length > ok.length ? `, ${rows.length - ok.length} kept because of a form, seat or attendance` : ''}` };
}));

/* ---------- 6. fee payment: who paid the exam fee, from the student ledger ---------- */
const Pay = require('./examPaymentStatus'), pair = (examcode, r) => `${key(examcode)}|${R.classKey(r)}`;
// The students of the classes in these rows, once for each exam. The figures are the same as in Examroll paid report 2.
async function payments(a, s, rows) {
  const use = rows.filter(r => r.exam.examcode), codes = codesOf(use); if (!codes.length) return []; const want = new Set(use.map(r => pair(r.exam.examcode, r)));
  return (await Pay.reports(a.colid, s.academicyear, codes, { programs: uniq(use.map(r => r.programcode)) })).flatMap(x => x.students.filter(p => want.has(pair(x.exam.examcode, p))).map(p => ({ ...p, examcode: x.exam.examcode, exam: x.exam.exam })));
}
router.get('/payments', run(async (req, a) => {
  const { s, rows } = await grid(a, req.query), m = new Map(); for (const p of await payments(a, s, rows)) { const k = pair(p.examcode, p), o = m.get(k) || { key: k, paid: 0, unpaid: 0, nofee: 0, cancelled: 0, amount: 0, due: 0 }; o[Pay.bucket(p.status)]++; o.amount += p.paid; o.due += p.balance; m.set(k, o); } return { rows: [...m.values()] };
}));
router.post('/payments/students', run(async (req, a) => { const { s, list } = await picked(a, req.body || {}, { max: 20000 }), [students, senders] = await Promise.all([payments(a, s, list), Pay.senders(a.colid)]); return { senders, students: students.map(p => ({ id: `${p.examcode}|${p.regno}`, bucket: Pay.bucket(p.status), semkey: R.semKey(p.semester), ...Object.fromEntries(['regno', 'student', 'email', 'phone', 'section', 'photo', 'program', 'programcode', 'semester', 'status', 'fee', 'paid', 'concession', 'balance', 'onroll', 'form', 'submittedat', 'notes', 'marked', 'examcode', 'exam'].map(f => [f, p[f]])) })) }; }));
router.post('/payments/send', run(async (req, a) => {
  const b = req.body || {}, academicyear = text(b.academicyear), wanted = [...new Map((Array.isArray(b.students) ? b.students : []).filter(Boolean).map(x => ({ regno: text(x.regno), examcode: text(x.examcode) })).filter(x => x.regno && x.examcode).map(x => [`${x.examcode}|${key(x.regno)}`, x])).values()]; if (!academicyear) throw fail('Choose the academic year');
  return Pay.deliver(a, b, wanted, async () => { const own = await scopeOf(a), by = new Map(); for (const r of await Pay.reports(a.colid, academicyear, uniq(wanted.map(w => w.examcode)))) for (const p of r.students) if (inScope(own, p)) by.set(`${key(r.exam.examcode)}|${key(p.regno)}`, { s: p, exam: r.exam.exam }); return w => by.get(`${key(w.examcode)}|${key(w.regno)}`); });
}));
// Mark as paid: the exam fee is accepted without a payment in the ledger. The ledger fee id is optional.
const FeeMarks = require('../services/examFeeMarks');
async function feeStudents(a, academicyear, list) { const own = await scopeOf(a), by = new Map(); for (const r of await Pay.reports(a.colid, academicyear, uniq(list.map(x => x.examcode)))) for (const p of r.students) if (inScope(own, p)) by.set(FeeMarks.keyOf({ examcode: r.exam.examcode, regno: p.regno }), { ...p, examcode: r.exam.examcode }); return x => by.get(FeeMarks.keyOf(x)); }
const feeYear = b => text(b.academicyear) || (() => { throw fail('Choose the academic year'); })();
router.post('/payments/match', run(async (req, a) => { const b = req.body || {}, academicyear = feeYear(b), list = FeeMarks.clean(b.students), get = await feeStudents(a, academicyear, list), mine = list.filter(get), m = await FeeMarks.candidates(a.colid, academicyear, mine); return { rows: mine.map(x => ({ id: `${x.examcode}|${x.regno}`, entries: m.get(FeeMarks.keyOf(x)) })) }; }));
router.post('/payments/mark', run(async (req, a) => { const b = req.body || {}, academicyear = feeYear(b), list = FeeMarks.clean(b.students); return FeeMarks.mark({ colid: a.colid, by: a.email, academicyear, rows: list, note: b.note, get: await feeStudents(a, academicyear, list) }); }));
router.post('/payments/unmark', run(async (req, a) => { const b = req.body || {}, own = await scopeOf(a); return FeeMarks.unmark({ colid: a.colid, by: a.email, academicyear: feeYear(b), rows: b.students, allowed: m => inScope(own, m) }); }));

/* ---------- 7. timetable, seat numbers and short codes ---------- */
const { entriesOf, write } = require('./examConductSeating')(router, { picked, adopt, load, chunks });

/* ---------- 8. class attendance and admit card eligibility ---------- */
require('./examConductEligibility')(router, { picked, grid, payments, entriesOf, write });

/* ---------- 9. rooms and seating allotment ---------- */
const { seated, others, roomsOf } = require('./examConductAllotment')(router, { picked, entriesOf, write });
require('./examConductGroups')(router, { picked, entriesOf, write, roomsOf }); // block no, exam section and batch

/* ---------- 10. admit cards, roll list and supervisor sheets ---------- */
require('./examConductPapers')(router, { picked, entriesOf, seated });

/* ---------- 11. exam attendance and UFM ---------- */
require('./examConductDay')(router, { picked, entriesOf, write });

/* ---------- Excel: exam, fee, dates and fine of many courses ---------- */
async function checkUpload(a, b) {
  const g = await grid(a, b), rows = rowsOf(b.rows), seen = new Set(), names = new Map(), dated = new Map(), out = [];
  for (const [i, x] of rows.entries()) {
    const errors = {}, o = { rowNumber: Number(x.rowNumber) || i + 2, programcode: text(x.programcode), semester: text(x.semester), regulation: text(x.regulation), coursecode: text(x.coursecode), examcode: text(x.examcode), examname: text(x.examname) }; for (const [f, l] of [['programcode', 'Program Code'], ['semester', 'Semester'], ['coursecode', 'Course Code']]) if (!o[f]) errors[f] = `${l} is required`;
    const hit = g.rows.filter(r => R.same(r.programcode, o.programcode) && R.semKey(r.semester) === R.semKey(o.semester) && R.same(r.coursecode, o.coursecode) && (!o.regulation || R.same(r.regulation, o.regulation))); let row = null;
    if (!Object.keys(errors).length) { if (!hit.length) errors.coursecode = 'This course is not in the list for the chosen year, session and type'; else if (new Set(hit.map(r => key(r.regulation))).size > 1) errors.regulation = 'This course is in more than one regulation. Enter the regulation'; else { const have = hit.filter(r => r.exam.examcode); row = (o.examcode && have.find(r => R.same(r.exam.examcode, o.examcode))) || (!o.examcode && have.length === 1 ? have[0] : null); if (!row && have.length > 1 && !o.examcode) errors.examcode = 'This course has more than one exam. Enter the exam code'; if (!row) row = hit[0]; } }
    const isNew = row && !(row.exam.examcode && (!o.examcode || R.same(row.exam.examcode, o.examcode)));
    if (isNew && !Object.keys(errors).length) { const old = g.d.exams.find(e => R.same(e.examcode, o.examcode)); if (!o.examcode) errors.examcode = 'Enter an exam code: this course has no exam yet'; else if (o.examcode.length > 60 || !/^[\w./ -]+$/.test(o.examcode)) errors.examcode = 'Use letters, numbers, - _ . / only'; else if (old && (old.session !== g.s.session || !R.showsIn(old, g.s.type, row.coursetype) || (old.type || 'Regular') !== g.s.examtype)) errors.examcode = 'This exam code belongs to another session or type'; else if (old) o.examname = old.examname; else { const n = names.get(key(o.examcode)); if (!o.examname && !n) errors.examname = 'Enter the exam name for the new exam'; else if (n && o.examname && !R.same(n, o.examname)) errors.examname = `Another row names this exam ${n}`; else if (!n) names.set(key(o.examcode), o.examname); o.examname = names.get(key(o.examcode)) || o.examname; } }
    const fee = R.amountOf(x.fee), appeal = R.amountOf(x.appeal); if (Number.isNaN(fee)) errors.fee = 'Enter a valid fee'; if (Number.isNaN(appeal)) errors.appeal = 'Enter a valid appeal fee'; if (fee === null && appeal !== null) errors.fee = 'Enter the fee too';
    let dates = null; if (['startdate', 'enddate', 'lastdate', 'finefrom', 'fineto', 'amount'].some(f => text(x[f]))) { const c = R.cleanDates(x); Object.assign(errors, c.errors); dates = c.value; }
    const code = key(isNew ? o.examcode : row?.exam.examcode), k = row && `${R.courseKey(row)}|${code}`; if (k && seen.has(k)) errors.coursecode ||= 'This course is repeated in the file'; if (k) seen.add(k);
    if (dates && row && !Object.keys(errors).length) { const dk = `${code}|${key(row.programcode)}`, j = JSON.stringify(dates); if (dated.has(dk) && dated.get(dk) !== j) errors.startdate = 'Another row of this exam and program has different dates'; else dated.set(dk, j); }
    const error = Object.values(errors)[0] || ''; const D = R.show, when = dates ? [dates.startdate && `Exam ${D(dates.startdate)} to ${D(dates.enddate)}`, dates.lastdate && `Form till ${D(dates.lastdate)}`, dates.fine && `Fine ${dates.amount} ${dates.finetype}, ${D(dates.finefrom)} to ${D(dates.fineto)}`].filter(Boolean).join('; ') : ''; out.push({ ...o, fee: text(x.fee), when, course: row?.course || '', examcode: o.examcode || row?.exam.examcode || '', errors, error, warning: error ? '' : !isNew && fee === null && !dates ? 'Nothing to save in this row' : '', work: error ? null : { row, isNew, fee, appeal, dates } });
  }
  return { ...g, out };
}
router.post('/upload-check', run(async (req, a) => ({ rows: (await checkUpload(a, req.body || {})).out.map(({ work, ...r }) => r) })));
router.post('/upload', run(async (req, a) => {
  const b = req.body || {}, { s, d, out } = await checkUpload(a, b), good = out.filter(o => o.work), status = new Map(), set = (o, st, error = '') => status.set(o.rowNumber, { rowNumber: o.rowNumber, programcode: o.programcode, coursecode: o.coursecode, examcode: o.examcode, status: st, error });
  out.filter(o => !o.work).forEach(o => set(o, 'Failed', o.error));
  for (const [, l] of R.group(good.filter(o => o.work.isNew), o => key(o.examcode))) try {
    const f = l[0], one = field => { const v = uniq(l.map(o => o.work.row[field])); return v.length === 1 ? v[0] : ''; }; await ensureExam(a, s, d, f.examcode); if (!d.exams.some(e => R.same(e.examcode, f.examcode))) await Exam.create({ colid: a.colid, academicyear: s.academicyear, regulation: one('regulation'), examname: f.examname, examcode: f.examcode, program: one('program'), programcode: one('programcode'), semester: one('semester') || 'All', session: s.session, type: s.examtype, conducttype: s.type, user: a.email }); else f.examcode = d.exams.find(e => R.same(e.examcode, f.examcode)).examcode;
    await addPapers(a, s, { examcode: f.examcode, examname: f.examname, courses: l.map(o => o.work.row) });
  } catch (e) { l.forEach(o => { set(o, 'Failed', e.code === 11000 ? 'This exam code was just used' : e.message); o.work = null; }); }
  const now = R.buildRows(await load(a, s.academicyear), s), find = o => now.find(r => R.courseKey(r) === R.courseKey(o.work.row) && R.same(r.exam.examcode, o.work.isNew ? o.examcode : o.work.row.exam.examcode)), ready = good.filter(o => o.work).map(o => ({ o, row: find(o) })).filter(x => x.row || (set(x.o, 'Failed', 'Could not be saved'), false));
  await adopt(a, { s, d, list: ready.map(x => x.row) }); const fees = ready.filter(x => x.o.work.fee !== null); if (fees.length) await writeFees(a, s, s.examtype === 'Supplementary' ? 'supplementaryfee' : 'regularfee', fees.map(x => [x.row, x.o.work.fee, x.o.work.appeal]));
  for (const [, l] of R.group(ready.filter(x => x.o.work.dates), x => `${key(x.row.exam.examcode)}|${key(x.row.programcode)}`)) try { await writeDates(a, s, l.map(x => x.row), l[0].o.work.dates, true); } catch (e) { l.forEach(x => set(x.o, 'Failed', `Dates not saved: ${e.message}`)); }
  ready.forEach(x => { if (!status.has(x.o.rowNumber)) set(x.o, x.o.work.isNew ? 'Saved' : 'Updated'); }); return { results: [...status.values()].sort((x, y) => x.rowNumber - y.rowNumber) };
}));
module.exports = router; module.exports.load = load; module.exports.tools = { grid, others, roomsOf, write, scopeFrom }; // used by the Invigilator dashboard
