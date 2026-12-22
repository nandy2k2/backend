// Exam Ayurveda API. Three pages: /exam-ayurveda/dashboard (exams and examiner assignment),
// /exam-ayurveda/marks-entry (each examiner's own papers) and /exam-ayurveda/results (compare and final marks).
// The institution (colid) always comes from the signed-in token. Not linked to fee collection.
const router = require('express').Router(), jwt = require('jsonwebtoken');
const Exam = require('../Models/ayurvedaexamds'), Paper = require('../Models/ayurvedaexampaperds'), Sheet = require('../Models/ayurvedaexamsheetds'), Result = require('../Models/ayurvedaexamresultds');
const User = require('../Models/user');
const R = require('../services/ayurvedaExamRules');

const pages = { dashboard: '/exam-ayurveda/dashboard', 'marks-entry': '/exam-ayurveda/marks-entry', results: '/exam-ayurveda/results', marksheet: '/exam-ayurveda/marksheet' };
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
  try { await fn(req, res); } catch (err) { res.status(err.status || (err.code === 11000 ? 409 : err.name === 'CastError' ? 404 : 400)).json({ message: err.code === 11000 ? 'A record with the same details already exists.' : err.name === 'CastError' ? 'Record not found' : err.message, ...(err.missing ? { missing: err.missing } : {}) }); }
};
const who = actor => actor.email || actor.name || String(actor._id);
const same = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
const escape = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const exact = s => new RegExp(`^${escape(String(s).trim())}$`, 'i');
const onlyFor = (req, page) => { if (req.params.page !== page) throw R.fail('Not available on this page', 404); };

async function staff(colid) {
  return User.find({ colid, role: { $not: /^Student$/i }, isdisabled: { $not: /^yes$/i }, status: { $ne: 0 } }).select('name email role department').sort({ name: 1 }).limit(5000).lean();
}
const matching = p => (p.studentids?.length ? { _id: { $in: p.studentids } } : { programcode: exact(p.programcode), semester: exact(p.semester) });
async function studentsFor(colid, paper) {
  return User.find({ colid, role: /^Student$/i, ...matching(paper), isdisabled: { $not: /^yes$/i } }).select('name regno section admissionyear').sort({ regno: 1, name: 1 }).limit(5000).lean();
}
async function progress(colid, papers) {
  const sheets = await Sheet.find({ colid, paperid: { $in: papers.map(p => String(p._id)) } }).select('paperid slot entries submitted').lean();
  const keyCounts = new Map();
  const out = [];
  for (const p of papers) {
    const key = `${String(p.programcode).toLowerCase()}|${String(p.semester).toLowerCase()}|${(p.studentids || []).join()}`;
    if (!keyCounts.has(key)) keyCounts.set(key, await User.countDocuments({ colid, role: /^Student$/i, ...matching(p), isdisabled: { $not: /^yes$/i } }));
    const students = keyCounts.get(key);
    out.push({ ...p, _id: String(p._id), students, examiners: p.examiners.map(e => { const s = sheets.find(x => x.paperid === String(p._id) && x.slot === e.slot); const done = s ? Object.values(s.entries || {}).filter(v => v && (v.absent || v.total !== null)).length : 0; return { ...e, entered: done, submitted: !!s?.submitted }; }) });
  }
  return out;
}

// ---------- Dashboard: exams and examiner assignment ----------
router.get('/:page/options', handle(async (req, res) => {
  const colid = req.actor.colid;
  const [people, studentPrograms, semesters, years, papers, mapped, masters] = await Promise.all([
    req.params.page === 'dashboard' ? staff(colid) : [],
    User.aggregate([{ $match: { colid, role: /^Student$/i, programcode: { $nin: [null, ''] } } }, { $group: { _id: { programcode: '$programcode', program: '$program' } } }, { $limit: 500 }]),
    User.distinct('semester', { colid, role: /^Student$/i }), User.distinct('academicyear', { colid, role: /^Student$/i }),
    Paper.find({ colid }).select('program programcode semester course coursecode').lean(),
    require('../Models/regulationcoursemapds').find({ colid }).select('program programcode semester course coursecode').limit(5000).lean().catch(() => []),
    require('../Models/programmasterds').find({ colid }).select('course_code course_name').limit(1000).lean().catch(() => [])
  ]);
  const programMap = new Map();
  const addProgram = (code, name) => { code = String(code || '').trim(); name = String(name || '').trim(); if (!code) return; const k = code.toLowerCase(); if (!programMap.has(k) || (!programMap.get(k).program && name)) programMap.set(k, { programcode: code, program: name }); };
  masters.forEach(m => addProgram(m.course_code, m.course_name)); mapped.forEach(m => addProgram(m.programcode, m.program)); papers.forEach(p => addProgram(p.programcode, p.program)); studentPrograms.forEach(p => addProgram(p._id.programcode, p._id.program));
  const courseMap = new Map();
  [...mapped, ...papers].forEach(c => { const code = String(c.coursecode || '').trim(); if (!code || !String(c.course || '').trim()) return; const k = `${code.toLowerCase()}|${String(c.programcode || '').toLowerCase()}`; if (!courseMap.has(k)) courseMap.set(k, { course: String(c.course).trim(), coursecode: code, programcode: String(c.programcode || '').trim(), semester: String(c.semester ?? '').trim() }); });
  const programs = [...programMap.values()].map(p => ({ programcode: p.programcode, program: p.program || p.programcode }));
  const courses = [...courseMap.values()].sort((a, b) => a.course.localeCompare(b.course));
  res.json({ months: R.months, groups: R.groups, rules: R.rules, roundings: R.roundings, defaultPattern: R.defaultPattern, staff: people.map(u => ({ name: u.name, email: u.email, role: u.role, department: u.department || '' })), programs: programs.sort((a, b) => String(a.program).localeCompare(String(b.program))), semesters: semesters.filter(Boolean).map(String).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })), academicyears: years.filter(Boolean).map(String).sort().reverse(), courses, today: R.today() });
}));

router.get('/:page/overview', handle(async (req, res) => {
  if (req.params.page === 'marks-entry') throw R.fail('Not available on this page', 404);
  const colid = req.actor.colid;
  const exams = await Exam.find({ colid }).sort({ startdate: -1 }).lean();
  const papers = await progress(colid, await Paper.find({ colid }).sort({ coursecode: 1 }).lean());
  res.json({ today: R.today(), exams: exams.map(e => ({ ...e, _id: String(e._id) })), papers });
}));

router.post('/:page/exam/save', handle(async (req, res) => {
  onlyFor(req, 'dashboard');
  const colid = req.actor.colid, data = R.cleanExam(req.body?.data || {}), id = req.body?.id;
  const clash = await Exam.findOne({ colid, title: exact(data.title), month: data.month, year: data.year, group: data.group, ...(id ? { _id: { $ne: id } } : {}) }).lean();
  if (clash) throw R.fail(`An ${data.group.toLowerCase()} exam named ${data.title} for ${data.month} ${data.year} already exists`, 409);
  if (id) {
    const updated = await Exam.findOneAndUpdate({ _id: id, colid, revision: Number(req.body.revision) }, { $set: { ...data, updatedBy: who(req.actor) }, $inc: { revision: 1 } }, { new: true }).lean();
    if (!updated) throw R.fail('This exam was changed by someone else. Reload and try again.', 409);
    return res.json({ exam: updated });
  }
  res.json({ exam: await Exam.create({ ...data, colid, createdBy: who(req.actor), updatedBy: who(req.actor) }) });
}));
router.post('/:page/exam/delete', handle(async (req, res) => {
  onlyFor(req, 'dashboard');
  const colid = req.actor.colid, exam = await Exam.findOne({ _id: req.body?.id, colid }).lean();
  if (!exam) throw R.fail('Exam not found', 404);
  if (await Paper.exists({ colid, examid: String(exam._id) })) throw R.fail('This exam has papers assigned. Delete its papers first.', 409);
  await Exam.deleteOne({ _id: exam._id, colid });
  res.json({ ok: true });
}));

router.post('/:page/paper/students', handle(async (req, res) => {
  onlyFor(req, 'dashboard');
  const list = await studentsFor(req.actor.colid, { programcode: String(req.body?.programcode || ''), semester: String(req.body?.semester || '') });
  res.json({ count: list.length, sample: list.slice(0, 5).map(s => ({ regno: s.regno, name: s.name })) });
}));
router.post('/:page/paper/save', handle(async (req, res) => {
  onlyFor(req, 'dashboard');
  const colid = req.actor.colid, id = req.body?.id, input = req.body?.data || {};
  const exam = await Exam.findOne({ _id: input.examid, colid }).lean().catch(() => null);
  if (!exam) throw R.fail('Choose an existing exam');
  const data = { ...R.cleanPaper(input, await staff(colid)), examid: String(exam._id) };
  const clash = await Paper.findOne({ colid, examid: data.examid, programcode: exact(data.programcode), semester: exact(data.semester), coursecode: exact(data.coursecode), ...(id ? { _id: { $ne: id } } : {}) }).lean();
  if (clash) throw R.fail(`Course ${data.coursecode} for ${data.programcode} semester ${data.semester} is already assigned in this exam`, 409);
  let warning = '';
  if (!(await studentsFor(colid, data)).length) warning = `No students with role Student were found for program code ${data.programcode}, semester ${data.semester}. Check the codes before examiners start.`;
  if (id) {
    const existing = await Paper.findOne({ _id: id, colid }).lean();
    if (!existing) throw R.fail('Paper not found', 404);
    if (existing.status === 'Finalised') throw R.fail('This paper is finalised. Reopen it from Compare and final marks before editing.', 409);
    const sheets = await Sheet.find({ colid, paperid: String(existing._id) }).select('slot examineremail entries').lean();
    for (const s of sheets.filter(x => Object.keys(x.entries || {}).length)) {
      const now = data.examiners.find(e => e.slot === s.slot);
      if (!now || !same(now.email, s.examineremail)) throw R.fail(`Examiner ${s.slot} has already entered marks and cannot be changed or removed`, 409);
    }
    if (sheets.some(x => Object.keys(x.entries || {}).length) && JSON.stringify(existing.pattern) !== JSON.stringify(data.pattern)) throw R.fail('Marks have been entered, so the question pattern can no longer be changed', 409);
    if (sheets.some(x => Object.keys(x.entries || {}).length) && (!same(existing.programcode, data.programcode) || !same(existing.semester, data.semester))) throw R.fail('Marks have been entered, so the program code and semester can no longer be changed', 409);
    data.examiners = data.examiners.map(e => { const old = existing.examiners.find(x => x.slot === e.slot && same(x.email, e.email)); return old?.letterSentAt ? { ...e, letterSentAt: old.letterSentAt, letterSentTo: old.letterSentTo } : e; });
    const updated = await Paper.findOneAndUpdate({ _id: id, colid, revision: Number(req.body.revision) }, { $set: { ...data, updatedBy: who(req.actor) }, $inc: { revision: 1 } }, { new: true }).lean();
    if (!updated) throw R.fail('This paper was changed by someone else. Reload and try again.', 409);
    return res.json({ paper: updated, warning });
  }
  res.json({ paper: await Paper.create({ ...data, colid, createdBy: who(req.actor), updatedBy: who(req.actor) }), warning });
}));
router.post('/:page/paper/delete', handle(async (req, res) => {
  onlyFor(req, 'dashboard');
  const colid = req.actor.colid, paper = await Paper.findOne({ _id: req.body?.id, colid }).lean();
  if (!paper) throw R.fail('Paper not found', 404);
  if (await Sheet.exists({ colid, paperid: String(paper._id), [`entries`]: { $ne: {} } })) throw R.fail('Examiners have entered marks for this paper, so it cannot be deleted', 409);
  await Sheet.deleteMany({ colid, paperid: String(paper._id) });
  await Paper.deleteOne({ _id: paper._id, colid });
  res.json({ ok: true });
}));

// ---------- Allotment letter (dashboard) ----------
async function letterFor(req) {
  const colid = req.actor.colid, slot = Number(req.params.slot);
  const paper = await Paper.findOne({ _id: req.params.id, colid }).lean();
  if (!paper) throw R.fail('Paper not found', 404);
  const examiner = paper.examiners.find(e => e.slot === slot);
  if (!examiner) throw R.fail(`Examiner ${slot} is not assigned for this course`, 404);
  const exam = await Exam.findOne({ _id: paper.examid, colid }).lean();
  if (!exam) throw R.fail('Exam not found', 404);
  const issued = R.today();
  return { paper, exam, examiner, issued, html: R.letterHtml({ exam, paper, examiner, issued }), subject: `Appointment as Examiner ${slot}: ${paper.course} (${paper.coursecode}), ${exam.title} ${exam.month} ${exam.year}`, ref: R.letterNo(exam, paper, slot) };
}
router.get('/:page/paper/:id/letter/:slot', handle(async (req, res) => {
  onlyFor(req, 'dashboard');
  const l = await letterFor(req);
  res.json({ html: l.html, subject: l.subject, ref: l.ref, to: l.examiner.email, name: l.examiner.name, sentAt: l.examiner.letterSentAt || null });
}));
const mailDeps = () => require('../services/crm2DocApprovalMail').deps;
router.post('/:page/paper/:id/letter/:slot/send', handle(async (req, res) => {
  onlyFor(req, 'dashboard');
  const l = await letterFor(req), colid = req.actor.colid;
  const cc = String(req.body?.cc || '').split(/[,;\s]+/).map(x => x.trim()).filter(Boolean);
  if (cc.length > 5) throw R.fail('Add at most 5 CC addresses');
  const bad = cc.find(x => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x));
  if (bad) throw R.fail(`${bad} is not a valid email address`);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(l.examiner.email || '')) throw R.fail('This examiner has no valid email address');
  const config = await mailDeps().config(colid);
  if (!config) throw R.fail('No active email configuration was found for this institution. Add one in Email configuration first.', 409);
  const html = `<!doctype html><html><body style="margin:0;background:#f1f5f9;padding:24px 12px"><div style="max-width:760px;margin:0 auto;background:#fff;border-radius:14px;border:1px solid #e2e8f0;padding:28px 30px">${l.html}</div></body></html>`;
  try { await mailDeps().send(config, { to: l.examiner.email, ...(cc.length ? { cc: cc.join(', ') } : {}), subject: l.subject, html }); }
  catch (err) { throw R.fail(`The email could not be sent: ${err.message}`, 502); }
  const sentAt = new Date();
  await Paper.updateOne({ _id: l.paper._id, colid, 'examiners.slot': l.examiner.slot }, { $set: { 'examiners.$.letterSentAt': sentAt, 'examiners.$.letterSentTo': [l.examiner.email, ...cc].join(', ') } });
  res.json({ ok: true, sentAt, to: l.examiner.email });
}));

// ---------- Marksheet ----------
router.post('/:page/marksheet', handle(async (req, res) => {
  onlyFor(req, 'marksheet');
  const colid = req.actor.colid, programcode = String(req.body?.programcode || '').trim(), semester = String(req.body?.semester || '').trim();
  if (!programcode) throw R.fail('Choose a program');
  if (!semester) throw R.fail('Choose a semester');
  const exam = await Exam.findOne({ _id: req.body?.examid, colid }).lean().catch(() => null);
  if (!exam) throw R.fail('Choose an exam');
  const papers = await Paper.find({ colid, examid: String(exam._id), programcode: exact(programcode), semester: exact(semester) }).sort({ coursecode: 1 }).lean();
  if (!papers.length) return res.json({ exam, papers: [], marksheets: [] });
  const [students, results] = await Promise.all([studentsFor(colid, papers[0]), Result.find({ colid, paperid: { $in: papers.map(p => String(p._id)) } }).lean()]);
  let marksheets = R.marksheets(students, papers, results);
  // Internal, elective and practical marks come from a Pre Exam Ayurveda exam of the same program and semester.
  // Automatic choice: same academic year, exam start date nearest to this exam. The page can choose another one or none.
  const { examCode } = require('../services/preExamAyurvedaRules'), { combineMarksheets } = require('../services/preExamAyurvedaConductRules');
  const candidates = await require('../Models/preexamayurvedads').find({ colid, programcode: exact(programcode), semester: exact(semester) }).sort({ startdate: -1 }).limit(100).lean();
  const wanted = req.body?.internalexamid, gap = e => Math.abs(Date.parse(e.startdate) - Date.parse(exam.startdate));
  const internal = wanted === undefined ? candidates.filter(e => same(e.academicyear, papers[0].academicyear)).sort((a, b) => gap(a) - gap(b))[0] : candidates.find(e => String(e._id) === String(wanted));
  if (wanted && !internal) throw R.fail('Choose the internal marks exam again');
  let internalCourses = [], unmatched = [];
  if (internal) {
    const key = { colid, examid: String(internal._id) };
    const [marks, seats] = await Promise.all([require('../Models/preexamayurvedaconductds').Marks.find(key).lean(), require('../Models/preexamayurvedarollds').find({ ...key, seatno: { $exists: true } }).select('studentid seatno').lean()]);
    const seatOf = new Map(seats.map(s => [s.studentid, s.seatno]));
    if (marks.length) marksheets = combineMarksheets(marksheets, papers, marks);
    marksheets = marksheets.map(m => ({ ...m, seatno: seatOf.get(m.studentid) || '' }));
    internalCourses = marks.map(m => ({ _id: String(m._id), coursecode: m.coursecode, course: m.course, kind: m.kind, maxmarks: m.maxmarks, submitted: m.submitted, external: papers.some(p => same(p.coursecode, m.coursecode)) }));
    unmatched = internalCourses.filter(m => !m.external && m.kind !== 'Practical').map(m => m.coursecode);
  }
  res.json({ exam, papers: papers.map(p => ({ _id: String(p._id), course: p.course, coursecode: p.coursecode, totalmarks: p.totalmarks, passpercent: p.passpercent, status: p.status, program: p.program, academicyear: p.academicyear })), marksheets, internalExams: candidates.map(e => ({ _id: String(e._id), examname: e.examname, examcode: examCode(e), academicyear: e.academicyear })), internalExamId: internal ? String(internal._id) : '', internalCourses, unmatched });
}));

// ---------- Marks entry: only papers assigned to the signed-in examiner ----------
const mySlot = (paper, actor) => paper.examiners.find(e => same(e.email, actor.email));
router.get('/:page/mine', handle(async (req, res) => {
  onlyFor(req, 'marks-entry');
  const colid = req.actor.colid;
  const papers = await Paper.find({ colid, 'examiners.email': exact(req.actor.email || '-') }).lean();
  const exams = new Map((await Exam.find({ colid, _id: { $in: papers.map(p => p.examid) } }).lean()).map(e => [String(e._id), e]));
  const withProgress = await progress(colid, papers);
  const today = R.today();
  res.json({ today, papers: withProgress.map(p => { const me = mySlot(p, req.actor); return { ...p, exam: exams.get(p.examid) || null, slot: me.slot, mine: p.examiners.find(e => e.slot === me.slot), open: p.status === 'Open' && today >= p.startdate && today <= p.enddate }; }) });
}));
async function myPaper(req) {
  const paper = await Paper.findOne({ _id: req.params.id, colid: req.actor.colid }).lean();
  if (!paper) throw R.fail('Paper not found', 404);
  const me = mySlot(paper, req.actor);
  if (!me) throw R.fail('You are not an examiner for this paper', 403);
  return { paper, slot: me.slot };
}
router.get('/:page/sheet/:id', handle(async (req, res) => {
  onlyFor(req, 'marks-entry');
  const { paper, slot } = await myPaper(req), colid = req.actor.colid;
  const [exam, students, sheet] = await Promise.all([Exam.findOne({ _id: paper.examid, colid }).lean(), studentsFor(colid, paper), Sheet.findOne({ colid, paperid: String(paper._id), slot }).lean()]);
  const today = R.today();
  res.json({ today, exam, paper: { ...paper, _id: String(paper._id) }, slot, students: students.map(s => ({ _id: String(s._id), regno: s.regno, name: s.name, section: s.section || '' })), questions: R.questions(paper.pattern), sheet: sheet ? { mode: sheet.mode, entries: sheet.entries, submitted: sheet.submitted, revision: sheet.revision, updatedAt: sheet.updatedAt } : { mode: 'question', entries: {}, submitted: false, revision: 0 }, open: paper.status === 'Open' && today >= paper.startdate && today <= paper.enddate });
}));
router.post('/:page/sheet/:id/save', handle(async (req, res) => {
  onlyFor(req, 'marks-entry');
  const { paper, slot } = await myPaper(req), colid = req.actor.colid, today = R.today();
  if (paper.status !== 'Open') throw R.fail('This paper is finalised; marks can no longer be changed', 409);
  if (today < paper.startdate || today > paper.enddate) throw R.fail(`Marks entry for this paper is open from ${paper.startdate} to ${paper.enddate}`, 403);
  const mode = req.body?.mode === 'total' ? 'total' : 'question';
  const existing = await Sheet.findOne({ colid, paperid: String(paper._id), slot }).lean();
  if (existing?.submitted) throw R.fail('You have already submitted this sheet. Ask the exam office to unlock it.', 409);
  if (existing && Number(req.body?.revision) !== existing.revision) throw R.fail('These marks were saved from another window. Reload before saving again.', 409);
  const students = new Map((await studentsFor(colid, paper)).map(s => [String(s._id), s]));
  const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
  if (rows.length > 5000) throw R.fail('Too many rows');
  const entries = { ...(existing?.entries || {}) }, problems = [];
  for (const row of rows) {
    const st = students.get(String(row.studentid));
    if (!st) { problems.push(`Student ${row.regno || row.studentid} is not in this paper`); continue; }
    try { entries[String(st._id)] = { ...R.cleanEntry(row, paper.pattern, mode), regno: st.regno }; } catch (err) { problems.push(`${st.regno || st.name}: ${err.message}`); }
  }
  if (problems.length) throw R.fail(`${problems.length} row(s) need fixing: ${problems.slice(0, 5).join('; ')}${problems.length > 5 ? '; …' : ''}`, 400, { missing: problems });
  for (const [id, e] of Object.entries(entries)) if (e.mode !== mode && !e.absent && e.total !== null) entries[id] = mode === 'total' ? { ...e, mode, answers: {} } : e;
  const submit = req.body?.submit === true;
  if (submit) {
    const blank = [...students.values()].filter(s => { const e = entries[String(s._id)]; return !e || (!e.absent && e.total === null); });
    if (blank.length) throw R.fail(`Enter marks or mark absent for every student before submitting. ${blank.length} student(s) are blank, for example ${blank.slice(0, 3).map(s => s.regno || s.name).join(', ')}.`, 400);
  }
  const saved = await Sheet.findOneAndUpdate({ colid, paperid: String(paper._id), slot, revision: existing ? existing.revision : 0 }, { $set: { examineremail: req.actor.email, mode, entries, updatedBy: who(req.actor), ...(submit ? { submitted: true, submittedAt: new Date() } : {}) }, $inc: { revision: 1 } }, { new: true, upsert: !existing }).lean().catch(err => { if (err.code === 11000) throw R.fail('These marks were saved from another window. Reload before saving again.', 409); throw err; });
  if (!saved) throw R.fail('These marks were saved from another window. Reload before saving again.', 409);
  res.json({ sheet: { mode: saved.mode, entries: saved.entries, submitted: saved.submitted, revision: saved.revision, updatedAt: saved.updatedAt } });
}));

// ---------- Results: compare examiners, apply a rule, finalise and download ----------
async function paperBundle(colid, id) {
  const paper = await Paper.findOne({ _id: id, colid }).lean();
  if (!paper) throw R.fail('Paper not found', 404);
  const [exam, students, sheets, results] = await Promise.all([Exam.findOne({ _id: paper.examid, colid }).lean(), studentsFor(colid, paper), Sheet.find({ colid, paperid: String(paper._id) }).lean(), Result.find({ colid, paperid: String(paper._id) }).sort({ regno: 1 }).lean()]);
  return { paper, exam, students, sheets, results, bySlot: Object.fromEntries(sheets.map(s => [s.slot, s.entries || {}])) };
}
const ruleOptions = body => {
  const rule = String(body?.rule || 'average12'), limitPercent = Number(body?.limitPercent ?? 15), rounding = String(body?.rounding || 'none');
  if (!R.rules[rule]) throw R.fail('Choose a valid rule');
  if (!(limitPercent >= 0 && limitPercent <= 100)) throw R.fail('Difference limit must be between 0 and 100 percent');
  if (!R.roundings[rounding]) throw R.fail('Choose a valid rounding');
  return { rule, limitPercent, rounding };
};
router.get('/:page/paper/:id', handle(async (req, res) => {
  onlyFor(req, 'results');
  const b = await paperBundle(req.actor.colid, req.params.id);
  res.json({ exam: b.exam, paper: { ...b.paper, _id: String(b.paper._id) }, questions: R.questions(b.paper.pattern), students: b.students.map(s => ({ _id: String(s._id), regno: s.regno, name: s.name })), sheets: b.sheets.map(s => ({ slot: s.slot, mode: s.mode, entries: s.entries, submitted: s.submitted, examineremail: s.examineremail, updatedAt: s.updatedAt })), results: b.results });
}));
router.post('/:page/paper/:id/preview', handle(async (req, res) => {
  onlyFor(req, 'results');
  const b = await paperBundle(req.actor.colid, req.params.id), options = ruleOptions(req.body);
  res.json({ rows: R.summarise(b.students, b.bySlot, b.paper, options), options });
}));
router.post('/:page/paper/:id/finalise', handle(async (req, res) => {
  onlyFor(req, 'results');
  const colid = req.actor.colid, b = await paperBundle(colid, req.params.id), options = ruleOptions(req.body);
  if (b.paper.status === 'Finalised') throw R.fail('This paper is already finalised', 409);
  if (!b.students.length) throw R.fail('There are no students in this paper');
  const used = options.rule.startsWith('examiner') ? [Number(options.rule.slice(-1))] : options.rule.endsWith('12') || options.rule === 'thirdIfDiff' ? [1, 2] : b.paper.examiners.map(e => e.slot);
  const unsubmitted = used.filter(slot => b.paper.examiners.some(e => e.slot === slot) && !b.sheets.find(s => s.slot === slot)?.submitted);
  if (unsubmitted.length) throw R.fail(`Examiner ${unsubmitted.join(' and ')} has not submitted marks yet`, 409);
  const rows = R.summarise(b.students, b.bySlot, b.paper, options), missing = rows.filter(r => r.final === null);
  if (missing.length) throw R.fail(`${missing.length} student(s) have no final marks yet, for example ${missing.slice(0, 3).map(r => `${r.regno} (${r.note})`).join(', ')}`, 409, { missing: missing.map(r => r.regno) });
  const locked = await Paper.findOneAndUpdate({ _id: b.paper._id, colid, status: 'Open' }, { $set: { status: 'Finalised', finalrule: options, finalisedBy: who(req.actor), finalisedAt: new Date() }, $inc: { revision: 1 } }, { new: true });
  if (!locked) throw R.fail('This paper was finalised by someone else', 409);
  await Result.deleteMany({ colid, paperid: String(b.paper._id) });
  await Result.insertMany(rows.map(r => ({ colid, paperid: String(b.paper._id), studentid: r.studentid, regno: r.regno, name: r.name, m1: r.m1, m2: r.m2, m3: r.m3, final: r.final, outof: b.paper.totalmarks, result: r.result, note: r.note, rule: options.rule })));
  res.json({ ok: true, rows });
}));
router.post('/:page/paper/:id/reopen', handle(async (req, res) => {
  onlyFor(req, 'results');
  const colid = req.actor.colid, reason = String(req.body?.reason || '').trim();
  if (reason.length < 5) throw R.fail('Give a reason of at least 5 characters for reopening');
  const paper = await Paper.findOneAndUpdate({ _id: req.params.id, colid, status: 'Finalised' }, { $set: { status: 'Open', finalisedBy: '', updatedBy: `${who(req.actor)}: reopened (${reason.slice(0, 200)})` }, $inc: { revision: 1 } }, { new: true });
  if (!paper) throw R.fail('Only a finalised paper can be reopened', 409);
  await Result.deleteMany({ colid, paperid: String(paper._id) });
  res.json({ ok: true });
}));
router.post('/:page/paper/:id/unlock', handle(async (req, res) => {
  onlyFor(req, 'results');
  const colid = req.actor.colid, slot = Number(req.body?.slot);
  const paper = await Paper.findOne({ _id: req.params.id, colid }).lean();
  if (!paper) throw R.fail('Paper not found', 404);
  if (paper.status !== 'Open') throw R.fail('Reopen the paper before unlocking an examiner sheet', 409);
  const sheet = await Sheet.findOneAndUpdate({ colid, paperid: String(paper._id), slot, submitted: true }, { $set: { submitted: false, updatedBy: `${who(req.actor)}: unlocked` }, $inc: { revision: 1 } }, { new: true });
  if (!sheet) throw R.fail('That examiner has not submitted, so there is nothing to unlock', 409);
  res.json({ ok: true });
}));

module.exports = router;
module.exports.guard = guard;
