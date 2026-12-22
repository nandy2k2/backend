// Pre Exam Ayurveda API (menu group "Pre Exam Ayurveda", routes /pre-exam-ayurveda/*).
// create-exam, schedule, exam-form (exam roll), form-print and confirm; seat numbers to marks entry are in preExamAyurvedaConduct.js. The institution (colid) always comes from the login token.
const router = require('express').Router(), jwt = require('jsonwebtoken');
const Exam = require('../Models/preexamayurvedads'), Sched = require('../Models/preexamayurvedaschedds'), Roll = require('../Models/preexamayurvedarollds');
const User = require('../Models/user');
const R = require('../services/preExamAyurvedaRules'), conduct = require('./preExamAyurvedaConduct');

const pages = Object.fromEntries(['create-exam', 'schedule', 'exam-form', 'form-print', 'confirm', ...conduct.pages].map(p => [p, `/pre-exam-ayurveda/${p}`]));
async function guard(req, res, next) {
  try {
    const path = pages[req.params.page];
    const token = jwt.verify(String(req.get('authorization') || '').replace(/^Bearer\s+/i, ''), process.env.JWT_SECRET);
    if (token.purpose || typeof token.user !== 'string') return res.sendStatus(401);
    const login = await require('../services/linkedInstitutionSession').actor(token);
    if (!login) return res.sendStatus(401);
    const user = await User.findOne({ _id: login._id, colid: login.authenticationcolid || login.colid }).select('name email role status isdisabled').lean();
    if (!user || /^Student$/i.test(user.role) || user.status === 0 || /^yes$/i.test(user.isdisabled || '')) return res.sendStatus(403);
    if (!path) return res.status(404).json({ message: 'Unknown page' });
    const actor = { ...user, colid: Number(login.colid) };
    if (!/^Sysadmin$/i.test(user.role)) {
      const excluded = await require('../Models/userPageExclusion').exists({ colid: actor.colid, userid: actor._id, role: actor.role, denied: path });
      if (excluded || (!/^All$/i.test(user.role) && !await require('../Models/menuaccessds').exists({ colid: actor.colid, role: actor.role, path, access: 'Allow' }) && !await require('../services/additionalAccess').hasPage(actor, path))) return res.sendStatus(403);
    }
    req.actor = actor; res.set('Cache-Control', 'no-store'); next();
  } catch { res.status(401).json({ message: 'Please log in again' }); }
}
router.use('/:page', guard);

const handle = fn => async (req, res) => {
  try { await fn(req, res); } catch (err) { res.status(err.status || (err.code === 11000 ? 409 : err.name === 'CastError' ? 404 : 400)).json({ message: err.code === 11000 ? 'A record with the same details already exists.' : err.name === 'CastError' ? 'Record not found' : err.message, ...(err.details ? { details: err.details } : {}) }); }
};
const who = a => a.email || a.name || String(a._id);
const escape = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const exact = s => new RegExp(`^${escape(String(s ?? '').trim())}$`, 'i');
const only = (req, ...list) => { if (!list.includes(req.params.page)) throw R.fail('Not available on this page', 404); };
const ids = v => (Array.isArray(v) ? [...new Set(v.map(String))] : []).slice(0, 5000);

async function examOf(req) {
  const exam = await Exam.findOne({ _id: req.params.examid, colid: req.actor.colid }).lean();
  if (!exam) throw R.fail('Exam not found', 404);
  return { ...exam, examcode: R.examCode(exam) };
}
async function coursesFor(colid, exam) {
  const map = require('../Models/regulationcoursemapds'), papers = require('../Models/ayurvedaexampaperds');
  const base = { colid, programcode: exact(exam.programcode), semester: exact(exam.semester) };
  let rows = await map.find({ ...base, academicyear: exact(exam.academicyear) }).select('course coursecode').limit(2000).lean().catch(() => []);
  if (!rows.length) rows = await map.find(base).select('course coursecode').limit(2000).lean().catch(() => []);
  const used = await papers.find(base).select('course coursecode').lean().catch(() => []);
  const out = new Map();
  [...rows, ...used].forEach(c => { const code = String(c.coursecode || '').trim(); if (code && String(c.course || '').trim() && !out.has(code.toLowerCase())) out.set(code.toLowerCase(), { course: String(c.course).trim(), coursecode: code }); });
  return [...out.values()].sort((a, b) => a.coursecode.localeCompare(b.coursecode));
}
const studentsOf = (colid, exam, extra = {}) => User.find({ colid, role: /^Student$/i, ...(exam.studentids?.length ? { _id: { $in: exam.studentids } } : { programcode: exact(exam.programcode), semester: exact(exam.semester) }), isdisabled: { $not: /^yes$/i }, ...extra }).select('name regno photo email admissionyear section').sort({ regno: 1 }).limit(5000).lean();

// ---------- Common ----------
router.get('/:page/options', handle(async (req, res) => {
  const colid = req.actor.colid;
  const [students, semesters, years, examYears, mapped, masters] = await Promise.all([
    User.aggregate([{ $match: { colid, role: /^Student$/i, programcode: { $nin: [null, ''] } } }, { $group: { _id: { programcode: '$programcode', program: '$program' } } }, { $limit: 500 }]),
    User.distinct('semester', { colid, role: /^Student$/i }), User.distinct('academicyear', { colid, role: /^Student$/i }), Exam.distinct('academicyear', { colid }),
    require('../Models/regulationcoursemapds').find({ colid }).select('program programcode').limit(5000).lean().catch(() => []),
    require('../Models/programmasterds').find({ colid }).select('course_code course_name').limit(1000).lean().catch(() => [])
  ]);
  const programs = new Map();
  const add = (code, name) => { code = String(code || '').trim(); name = String(name || '').trim(); if (!code) return; const k = code.toLowerCase(); if (!programs.has(k) || (!programs.get(k).program && name)) programs.set(k, { programcode: code, program: name }); };
  masters.forEach(m => add(m.course_code, m.course_name)); mapped.forEach(m => add(m.programcode, m.program)); students.forEach(s => add(s._id.programcode, s._id.program));
  res.json({ types: R.types, programs: [...programs.values()].map(p => ({ ...p, program: p.program || p.programcode })).sort((a, b) => a.program.localeCompare(b.program)), semesters: semesters.filter(Boolean).map(String).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })), academicyears: [...new Set([...years, ...examYears].filter(y => R.validYear(y)).map(String))].sort().reverse(), today: new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date()) });
}));
router.get('/:page/exams', handle(async (req, res) => {
  const colid = req.actor.colid, filter = { colid };
  if (req.query.academicyear) filter.academicyear = String(req.query.academicyear);
  const exams = await Exam.find(filter).sort({ startdate: -1 }).limit(1000).lean();
  const examIds = exams.map(e => String(e._id));
  const [sched, roll] = await Promise.all([Sched.aggregate([{ $match: { colid, examid: { $in: examIds } } }, { $group: { _id: '$examid', n: { $sum: 1 } } }]), Roll.aggregate([{ $match: { colid, examid: { $in: examIds } } }, { $group: { _id: { e: '$examid', s: '$status', c: '$category' }, n: { $sum: 1 } } }])]);
  const count = (id, pred) => roll.filter(r => r._id.e === id && pred(r._id)).reduce((t, r) => t + r.n, 0);
  res.json({ exams: exams.map(e => { const id = String(e._id); return { ...e, _id: id, examcode: R.examCode(e), scheduled: sched.find(s => s._id === id)?.n || 0, roll: count(id, () => true), remedial: count(id, x => x.c === 'Remedial'), approved: count(id, x => x.s === 'Approved') }; }) });
}));

// ---------- Create exam ----------
router.post('/:page/exam/save', handle(async (req, res) => {
  only(req, 'create-exam');
  const colid = req.actor.colid, id = req.body?.id, data = R.cleanExam(req.body?.data || {});
  const peers = await Exam.find({ colid, programcode: exact(data.programcode), semester: exact(data.semester), academicyear: data.academicyear, ...(id ? { _id: { $ne: id } } : {}) }).lean();
  const clash = peers.find(p => R.examsOverlap(p, data));
  if (clash) throw R.fail(`${clash.examname} (${clash.startdate} to ${clash.enddate}) already covers these dates for ${data.programcode} semester ${data.semester}`, 409);
  if (await Exam.exists({ colid, academicyear: data.academicyear, examname: exact(data.examname), ...(id ? { _id: { $ne: id } } : {}) })) throw R.fail(`An exam named ${data.examname} already exists for ${data.academicyear}`, 409);
  // A blank code gets one from the program, semester and month; a code already used in this institution is refused (or numbered when automatic).
  const codes = (await Exam.find({ colid, ...(id ? { _id: { $ne: id } } : {}) }).select('examcode programcode semester startdate').lean()).map(e => R.examCode(e).toLowerCase());
  if (data.examcode && codes.includes(data.examcode.toLowerCase())) throw R.fail(`Exam code ${data.examcode} is already used`, 409);
  if (!data.examcode) { const base = R.examCode(data); data.examcode = base; for (let n = 2; codes.includes(data.examcode.toLowerCase()); n++) data.examcode = `${base}-${n}`; }
  if (id) {
    const old = await Exam.findOne({ _id: id, colid }).lean();
    if (!old) throw R.fail('Exam not found', 404);
    const [scheduled, rolled] = await Promise.all([Sched.find({ colid, examid: String(old._id) }).select('examdate').lean(), Roll.exists({ colid, examid: String(old._id) })]);
    if ((scheduled.length || rolled) && (!R.same(old.programcode, data.programcode) || !R.same(old.semester, data.semester) || old.academicyear !== data.academicyear)) throw R.fail('This exam already has a schedule or students, so its academic year, program and semester cannot change', 409);
    const outside = scheduled.find(s => s.examdate < data.startdate || s.examdate > data.enddate);
    if (outside) throw R.fail(`A paper is scheduled on ${outside.examdate}, outside the new dates. Move it first.`, 409);
    const saved = await Exam.findOneAndUpdate({ _id: id, colid, revision: Number(req.body.revision) }, { $set: { ...data, updatedBy: who(req.actor) }, $inc: { revision: 1 } }, { new: true }).lean();
    if (!saved) throw R.fail('This exam was changed by someone else. Reload and try again.', 409);
    return res.json({ exam: saved });
  }
  res.json({ exam: await Exam.create({ ...data, colid, createdBy: who(req.actor), updatedBy: who(req.actor) }) });
}));
router.post('/:page/exam/delete', handle(async (req, res) => {
  only(req, 'create-exam');
  const colid = req.actor.colid, exam = await Exam.findOne({ _id: req.body?.id, colid }).lean();
  if (!exam) throw R.fail('Exam not found', 404);
  if (await Sched.exists({ colid, examid: String(exam._id) }) || await Roll.exists({ colid, examid: String(exam._id) })) throw R.fail('This exam has a schedule or students in the exam roll. Remove them first.', 409);
  await Exam.deleteOne({ _id: exam._id, colid });
  res.json({ ok: true });
}));

// ---------- Exam schedule ----------
router.get('/:page/exam/:examid/schedule', handle(async (req, res) => {
  only(req, 'schedule', 'form-print');
  const exam = await examOf(req);
  const [rows, courses] = await Promise.all([Sched.find({ colid: req.actor.colid, examid: String(exam._id) }).sort({ examdate: 1, examtime: 1 }).lean(), coursesFor(req.actor.colid, exam)]);
  res.json({ exam, rows, courses });
}));
router.post('/:page/exam/:examid/schedule/save', handle(async (req, res) => {
  only(req, 'schedule');
  const colid = req.actor.colid, exam = await examOf(req), id = req.body?.id;
  const peers = await Sched.find({ colid, examid: String(exam._id), ...(id ? { _id: { $ne: id } } : {}) }).lean();
  const row = R.cleanSchedule(req.body?.data || {}, exam, await coursesFor(colid, exam), peers);
  if (id) {
    const saved = await Sched.findOneAndUpdate({ _id: id, colid, examid: String(exam._id), revision: Number(req.body.revision) }, { $set: { ...row, updatedBy: who(req.actor) }, $inc: { revision: 1 } }, { new: true }).lean();
    if (!saved) throw R.fail('This schedule row was changed by someone else. Reload and try again.', 409);
    return res.json({ row: saved });
  }
  res.json({ row: await Sched.create({ ...row, colid, examid: String(exam._id), createdBy: who(req.actor), updatedBy: who(req.actor) }) });
}));
router.post('/:page/exam/:examid/schedule/delete', handle(async (req, res) => {
  only(req, 'schedule');
  const r = await Sched.deleteOne({ _id: req.body?.id, colid: req.actor.colid, examid: req.params.examid });
  if (!r.deletedCount) throw R.fail('Schedule row not found', 404);
  res.json({ ok: true });
}));
router.post('/:page/exam/:examid/schedule/import', handle(async (req, res) => {
  only(req, 'schedule');
  const colid = req.actor.colid, exam = await examOf(req), rows = Array.isArray(req.body?.rows) ? req.body.rows.slice(0, 500) : [];
  if (!rows.length) throw R.fail('The file has no rows');
  const courses = await coursesFor(colid, exam), peers = await Sched.find({ colid, examid: String(exam._id) }).lean();
  const ok = [], errors = []; let skipped = 0;
  rows.forEach((input, i) => {
    try { const row = R.cleanSchedule(input, exam, courses, [...peers, ...ok]); ok.push(row); }
    catch (err) { if (err.duplicate) skipped++; else errors.push(`Row ${Number(input.row) || i + 2}: ${err.message}`); }
  });
  if (ok.length) await Sched.insertMany(ok.map(r => ({ ...r, colid, examid: String(exam._id), createdBy: who(req.actor), updatedBy: who(req.actor) })));
  res.json({ added: ok.length, skipped, errors });
}));

// ---------- Exam form entry (exam roll) ----------
async function remedialFor(colid, exam) {
  const Paper = require('../Models/ayurvedaexampaperds'), Result = require('../Models/ayurvedaexamresultds');
  const papers = await Paper.find({ colid, programcode: exact(exam.programcode), semester: exact(exam.semester), status: 'Finalised' }).select('course coursecode examid').lean();
  if (!papers.length) return [];
  const fails = await Result.find({ colid, paperid: { $in: papers.map(p => String(p._id)) }, result: 'Fail' }).select('paperid studentid regno name final outof').lean();
  const byPaper = new Map(papers.map(p => [String(p._id), p]));
  const out = new Map();
  for (const f of fails) {
    const p = byPaper.get(f.paperid), s = out.get(f.studentid) || { studentid: f.studentid, regno: f.regno, name: f.name, courses: [] };
    if (!s.courses.some(c => R.same(c.coursecode, p.coursecode))) s.courses.push({ coursecode: p.coursecode, course: p.course, marks: f.final, outof: f.outof });
    out.set(f.studentid, s);
  }
  return [...out.values()].sort((a, b) => String(a.regno).localeCompare(String(b.regno)));
}
router.get('/:page/exam/:examid/candidates', handle(async (req, res) => {
  only(req, 'exam-form');
  const colid = req.actor.colid, exam = await examOf(req);
  const [students, remedial, roll, sched] = await Promise.all([studentsOf(colid, exam), remedialFor(colid, exam), Roll.find({ colid, examid: String(exam._id) }).sort({ regno: 1 }).lean(), Sched.find({ colid, examid: String(exam._id) }).select('coursecode course').lean()]);
  const inRoll = new Map(roll.map(r => [r.studentid, r]));
  res.json({ exam, scheduled: sched.length, regular: students.map(s => ({ studentid: String(s._id), regno: s.regno, name: s.name, photo: s.photo || '', section: s.section || '', inRoll: inRoll.get(String(s._id))?.category || '' })), remedial: remedial.map(r => ({ ...r, inRoll: inRoll.get(r.studentid)?.category || '' })), roll });
}));
router.post('/:page/exam/:examid/roll/add', handle(async (req, res) => {
  only(req, 'exam-form');
  const colid = req.actor.colid, exam = await examOf(req), regular = ids(req.body?.regular), remedial = ids(req.body?.remedial);
  if (!regular.length && !remedial.length) throw R.fail('Select at least one regular or remedial student');
  const both = regular.filter(id => remedial.includes(id));
  if (both.length) throw R.fail('A student cannot be added as both regular and remedial. Untick one of the two.');
  const sched = await Sched.find({ colid, examid: String(exam._id) }).select('coursecode course').lean();
  const courseList = [...new Map(sched.map(s => [s.coursecode.toLowerCase(), { coursecode: s.coursecode, course: s.course }])).values()];
  const [students, rem, existing] = await Promise.all([studentsOf(colid, exam), remedialFor(colid, exam), Roll.find({ colid, examid: String(exam._id), studentid: { $in: [...regular, ...remedial] } }).select('studentid regno').lean()]);
  if (existing.length) throw R.fail(`${existing.length} selected student(s) are already in the exam roll, for example ${existing.slice(0, 3).map(e => e.regno).join(', ')}`, 409);
  const regMap = new Map(students.map(s => [String(s._id), s])), remMap = new Map(rem.map(r => [r.studentid, r]));
  const bad = [...regular.filter(id => !regMap.has(id)), ...remedial.filter(id => !remMap.has(id))];
  if (bad.length) throw R.fail(`${bad.length} selected student(s) do not match this exam. Reload the page.`);
  const docs = [...regular.map(id => { const s = regMap.get(id); return { studentid: id, regno: s.regno, name: s.name, category: 'Regular', courses: courseList }; }), ...remedial.map(id => { const r = remMap.get(id); return { studentid: id, regno: r.regno, name: r.name, category: 'Remedial', courses: r.courses.map(c => ({ coursecode: c.coursecode, course: c.course })) }; })];
  await Roll.insertMany(docs.map(d => ({ ...d, colid, examid: String(exam._id), status: 'Pending', createdBy: who(req.actor) })));
  res.json({ added: docs.length });
}));
router.post('/:page/exam/:examid/roll/remove', handle(async (req, res) => {
  only(req, 'exam-form');
  const colid = req.actor.colid, list = ids(req.body?.ids);
  if (!list.length) throw R.fail('Select students to remove');
  const approved = await Roll.countDocuments({ colid, examid: req.params.examid, studentid: { $in: list }, status: 'Approved' });
  if (approved) throw R.fail(`${approved} selected student(s) are already approved. Undo the approval on Confirm students first.`, 409);
  const r = await Roll.deleteMany({ colid, examid: req.params.examid, studentid: { $in: list }, status: 'Pending' });
  res.json({ removed: r.deletedCount });
}));

// ---------- Exam form print and confirm ----------
const { rollWithPhotos } = require('../services/preExamAyurvedaData');
router.get('/:page/exam/:examid/print', handle(async (req, res) => {
  only(req, 'form-print');
  const colid = req.actor.colid, exam = await examOf(req);
  const [roll, sched, ins] = await Promise.all([rollWithPhotos(colid, exam), Sched.find({ colid, examid: String(exam._id) }).sort({ examdate: 1, examtime: 1 }).lean(), require('../Models/insdetails').findOne({ colid }).lean().catch(() => null)]);
  res.json({ exam, roll, schedule: sched, institution: { name: ins?.institutionname || '', university: ins?.university || '', logo: ins?.logolink || '', address: ins?.address || '' } });
}));
async function attendance(colid, exam, roll) {
  const rows = await require('../Models/attendancenew').aggregate([
    { $match: { colid, programcode: exact(exam.programcode), semester: exact(exam.semester), regno: { $in: roll.map(r => r.regno).filter(Boolean) } } },
    { $group: { _id: '$regno', total: { $sum: 1 }, present: { $sum: { $cond: [{ $eq: ['$att', 1] }, 1, 0] } } } }
  ]).catch(() => []);
  const byReg = new Map(rows.map(r => [String(r._id).toLowerCase(), r]));
  return roll.map(r => { const a = byReg.get(String(r.regno).toLowerCase()); return { ...r, attendance: R.attendanceStatus(a?.present || 0, a?.total || 0, exam.minattendance ?? 75) }; });
}
router.get('/:page/exam/:examid/confirm', handle(async (req, res) => {
  only(req, 'confirm');
  const colid = req.actor.colid, exam = await examOf(req);
  res.json({ exam, roll: await attendance(colid, exam, await rollWithPhotos(colid, exam)) });
}));
router.post('/:page/exam/:examid/approve', handle(async (req, res) => {
  only(req, 'confirm');
  const colid = req.actor.colid, exam = await examOf(req), list = ids(req.body?.ids);
  if (!list.length) throw R.fail('Select at least one student to approve');
  const roll = await attendance(colid, exam, await Roll.find({ colid, examid: String(exam._id), studentid: { $in: list } }).lean());
  if (roll.length !== list.length) throw R.fail('Some selected students are not in this exam roll. Reload the page.');
  const short = roll.filter(r => r.attendance.status !== 'Eligible');
  const reason = String(req.body?.reason || '').trim();
  if (short.length && reason.length < 5) throw R.fail(`${short.length} selected student(s) have short or no attendance (minimum ${exam.minattendance}%). Give a reason of at least 5 characters to approve them anyway.`, 409, { details: short.map(r => r.regno) });
  const now = new Date();
  for (const r of roll) await Roll.updateOne({ _id: r._id, colid }, { $set: { status: 'Approved', approvedBy: who(req.actor), approvedAt: now, attendanceNote: r.attendance.status === 'Eligible' ? `Attendance ${r.attendance.percent}%` : `${r.attendance.status}${r.attendance.percent === null ? '' : ` ${r.attendance.percent}%`}; approved: ${reason.slice(0, 200)}` } });
  res.json({ approved: roll.length });
}));
router.post('/:page/exam/:examid/unapprove', handle(async (req, res) => {
  only(req, 'confirm');
  const list = ids(req.body?.ids);
  if (!list.length) throw R.fail('Select at least one approved student');
  const r = await Roll.updateMany({ colid: req.actor.colid, examid: req.params.examid, studentid: { $in: list }, status: 'Approved' }, { $set: { status: 'Pending', approvedBy: '', attendanceNote: '' }, $unset: { approvedAt: 1 } });
  res.json({ updated: r.modifiedCount });
}));

conduct.attach(router, { handle, who, exact, only, ids, examOf, rollWithPhotos, examCode: R.examCode });

module.exports = router;
module.exports.guard = guard;
