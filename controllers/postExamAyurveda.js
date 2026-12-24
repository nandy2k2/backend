// API of the menu groups "Ayurveda Post Exam" (/post-exam-ayurveda/*) and "Ayurveda Marks" (/ayurveda-marks/*).
// Exams, courses and approved students come from Pre Exam Ayurveda; everything saved here goes to new collections (Models/postexamayurvedads.js).
// The institution (colid) always comes from the login token.
const router = require('express').Router(), jwt = require('jsonwebtoken'), multer = require('multer');
const Exam = require('../Models/preexamayurvedads'), User = require('../Models/user');
const { Attendance, File, OmrKey, Omr, Order, Sheet, Result, Recheck, Ufm, Marksheet } = require('../Models/postexamayurvedads');
const E = require('../services/ayurvedaExamRules'), P = require('../services/preExamAyurvedaRules'), C = require('../services/preExamAyurvedaConductRules'), D = require('../services/preExamAyurvedaData'), X = require('../services/postExamAyurvedaRules');
const F = require('../services/ayurvedaPaperFormats'), { Paper: SetPaper } = require('../Models/preexamayurvedaconductds');
const store = require('../services/examFileStore'), omrReader = require('../services/omrReader');
const { fail } = E, { same, text } = P, { exact } = D;

const pages = {
  ...Object.fromEntries(['attendance', 'attendance-report', 'answer-sheets', 'answer-sheet-view', 'omr', 'solutions', 'assessment-order', 'recheck-allocation', 'ufm'].map(p => [p, `/post-exam-ayurveda/${p}`])),
  ...Object.fromEntries([...F.marksPages, 'finalize', 'recheck-marks', 'grace-rules', 'apply-grace', 'marksheet', 'dashboard'].map(p => [p, `/ayurveda-marks/${p}`])),
  'practical-allocation': '/ayurveda-practical/allocation', 'practical-marks': '/ayurveda-practical/marks-entry'
};
async function guard(req, res, next) {
  try {
    const path = Object.hasOwn(pages, req.params.page) ? pages[req.params.page] : '';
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
  try { await fn(req, res); } catch (err) { res.status(err.status || (err.code === 11000 ? 409 : err.name === 'CastError' ? 404 : 400)).json({ message: err.code === 11000 ? 'This was saved by someone else at the same time. Reload and try again.' : err.name === 'CastError' ? 'Record not found' : err.message }); }
};
const only = (req, ...list) => { if (!list.includes(req.params.page)) throw fail('Not available on this page', 404); };
const who = a => a.email || a.name || String(a._id);
const stale = 'This was changed by someone else. Reload and try again.';
const reasonOf = (v, label) => { const r = text(v, 300); if (r.length < 5) throw fail(`${label} must have at least 5 characters`); return r; };
const count = (list, fn) => list.filter(fn).length;
const base = '/:page/exam/:examid', one = `${base}/course/:code`;

async function examOf(req) {
  const exam = await Exam.findOne({ _id: req.params.examid, colid: req.actor.colid }).lean();
  if (!exam) throw fail('Exam not found', 404);
  return { ...exam, _id: String(exam._id), examcode: P.examCode(exam) };
}
const approvedOf = async (colid, exam) => (await D.rollWithPhotos(colid, exam)).filter(r => r.status === 'Approved').sort(D.bySeat);
// The exam, one of its courses, the approved students who take it and their attendance.
async function courseOf(req, exam) {
  exam = exam || await examOf(req);
  const colid = req.actor.colid, course = (await D.coursesOf(colid, exam)).find(c => same(c.coursecode, req.params.code));
  if (!course) throw fail('Choose a course of this exam', 404);
  const where = { colid, examid: exam._id, coursecode: course.coursecode };
  const [roll, attendance] = await Promise.all([approvedOf(colid, exam), Attendance.findOne(where).lean()]);
  const students = roll.filter(r => D.takes(r, course.coursecode)).map(r => ({ studentid: r.studentid, regno: r.regno, name: r.name, seatno: r.seatno || '', rollno: r.rollno, category: r.category, photo: r.photo, attendance: attendance?.entries?.[r.studentid] || '' }));
  return { exam, course, where, students, attendance, present: students.filter(s => s.attendance === 'P'), set: { course: course.course, updatedBy: who(req.actor) } };
}
const examLike = (exam, institution) => ({ _id: exam._id, title: exam.examname, group: 'External', month: E.months[Number(exam.startdate.slice(5, 7)) - 1], year: Number(exam.startdate.slice(0, 4)), university: institution?.university || institution?.name || '' });
const examFields = e => ({ academicyear: e.academicyear, program: e.program, programcode: e.programcode, semester: e.semester });
const today = E.today;

// ---------- Exams and courses ----------
router.get('/:page/options', handle(async (req, res) => {
  const colid = req.actor.colid, exams = await Exam.find({ colid }).select('academicyear program programcode semester').lean();
  const orders = req.params.page === 'finalize' ? await Order.find({ colid }).select('course coursecode examid').lean() : [];
  const examBy = new Map(exams.map(e => [String(e._id), e]));
  res.json({ today: today(), academicyears: [...new Set(exams.map(e => e.academicyear))].sort().reverse(), rules: E.rules, roundings: E.roundings, programs: [...new Map(exams.map(e => [e.programcode.toLowerCase(), { program: e.program, programcode: e.programcode }])).values()], courses: [...new Map(orders.map(o => [`${o.coursecode}|${o.examid}`, { course: o.course, coursecode: o.coursecode, programcode: examBy.get(o.examid)?.programcode || '', semester: examBy.get(o.examid)?.semester || '' }])).values()] });
}));
router.get('/:page/exams', handle(async (req, res) => {
  const exams = await Exam.find({ colid: req.actor.colid, ...(req.query.academicyear ? { academicyear: String(req.query.academicyear) } : {}) }).sort({ startdate: -1 }).limit(1000).lean();
  res.json({ exams: exams.map(e => ({ ...e, _id: String(e._id), examcode: P.examCode(e) })) });
}));
router.get(`${base}/courses`, handle(async (req, res) => {
  const exam = await examOf(req), colid = req.actor.colid, where = { colid, examid: exam._id };
  const [courses, roll, att, orders, sheets, files] = await Promise.all([D.coursesOf(colid, exam), approvedOf(colid, exam), Attendance.find(where).lean(), Order.find(where).lean(), Sheet.find(where).select('allotid submitted').lean(), File.aggregate([{ $match: where }, { $group: { _id: { c: '$coursecode', k: '$kind' }, n: { $sum: 1 } } }])]);
  const marksPages = ['omr', 'solutions', 'assessment-order', 'recheck-allocation', 'dashboard'];
  res.json({ exam, courses: courses.filter(c => c.coursetype !== 'Practical' || !marksPages.includes(req.params.page)).map(c => {
    const students = roll.filter(r => D.takes(r, c.coursecode)), a = att.find(x => same(x.coursecode, c.coursecode))?.entries || {}, o = orders.find(x => same(x.coursecode, c.coursecode)), n = k => files.find(f => same(f._id.c, c.coursecode) && f._id.k === k)?.n || 0;
    return { ...c, students: students.length, present: count(students, s => a[s.studentid] === 'P'), absent: count(students, s => a[s.studentid] === 'A'), unmarked: count(students, s => !a[s.studentid]), answers: n('answer'), omrs: n('omr'), solutions: n('solution'), order: o ? { _id: String(o._id), status: o.status, startdate: o.startdate, enddate: o.enddate, examiners: o.examiners.map(e => ({ id: String(e._id), slot: e.slot, name: e.name, books: e.students.length, letterSentAt: e.letterSentAt || null, submitted: sheets.some(s => s.allotid === String(e._id) && s.submitted) })) } : null };
  }) });
}));

const marking = [...F.marksPages, 'recheck-marks'];
// ---------- One course: students with what each page needs ----------
router.get(one, handle(async (req, res) => {
  only(req, 'attendance', 'attendance-report', 'answer-sheets', 'answer-sheet-view', 'omr', 'solutions', 'ufm');
  const c = await courseOf(req), page = req.params.page, out = { exam: c.exam, course: c.course, students: c.students, revision: c.attendance?.revision || 0, attendanceSaved: !!c.attendance, updatedAt: c.attendance?.updatedAt || null, updatedBy: c.attendance?.updatedBy || '' };
  const kind = { 'answer-sheets': 'answer', 'answer-sheet-view': 'answer', omr: 'omr', solutions: 'solution' }[page];
  if (kind) {
    const files = (await File.find({ ...c.where, kind }).select('-data -key -bucket').sort({ createdAt: 1 }).lean()).map(f => ({ _id: String(f._id), studentid: f.studentid, name: f.name, mime: f.mime, size: f.size, createdAt: f.createdAt }));
    if (kind === 'solution') { out.files = files; out.students = []; } else out.students = c.students.map(s => ({ ...s, files: files.filter(f => f.studentid === s.studentid) }));
  }
  if (page === 'attendance-report') out.institution = await D.institutionOf(req.actor.colid);
  if (page === 'ufm') { const cases = await Ufm.find(c.where).lean(); out.students = out.students.map(s => { const u = cases.find(x => x.studentid === s.studentid); return { ...s, ufm: u ? { remarks: u.remarks, hold: u.hold, updatedAt: u.updatedAt, updatedBy: u.updatedBy } : null }; }); }
  if (page === 'omr') {
    const [key, reads, order, targets, ollama, keys] = await Promise.all([OmrKey.findOne(c.where).lean(), Omr.find(c.where).lean(), Order.findOne(c.where).lean(), examPapers(req.actor.colid, c), require('../Models/ollamaconfigurationds').find({ colid: req.actor.colid, active: /^yes$/i }).select('name modelname').lean(), require('../Models/aiconfigurationds').find({ colid: req.actor.colid, active: /^yes$/i, apikey: { $nin: [null, ''] } }).select('type').lean()]);
    out.students = out.students.map(s => { const r = reads.find(x => x.studentid === s.studentid); return { ...s, omr: r ? { fileid: r.fileid, answers: r.answers, total: r.total, status: r.status, reasons: r.reasons, seatno: r.seatno, provider: r.provider, model: r.model } : null }; });
    const papers = await acceptedOf(c.where), format = formatFor(order, papers), pattern = order?.pattern || F.formats[format].pattern, near = targets.find(t => same(t.academicyear, c.exam.academicyear));
    Object.assign(out, { pattern, paperKeys: answerKeys(papers, format), key: key ? { ...key, _id: String(key._id) } : null, targets: targets.map(t => ({ _id: String(t._id), label: t.label })), suggested: near ? String(near._id) : '', ai: { models: omrReader.models, ollama: ollama.map(o => ({ _id: String(o._id), name: o.name, model: o.modelname })), ready: { Gemini: keys.some(k => /^gemini$/i.test(k.type)), Claude: keys.some(k => /^(claude|anthropic)$/i.test(k.type)), OpenAI: keys.some(k => /^(openai|chatgpt)$/i.test(k.type)), Ollama: ollama.length > 0 } } });
  }
  res.json(out);
}));
// Accepted question papers of a course: they decide the suggested format and give the right answers of the MCQs.
const acceptedOf = where => SetPaper.find({ colid: where.colid, examid: where.examid, coursecode: exact(where.coursecode), status: 'Accepted' }).sort({ type: 1, decidedAt: 1 }).select('type format questions.no questions.section questions.answer').lean();
const formatFor = (order, papers) => (order ? F.keyOf(order) : F.keyOf(papers[0]));
const answerKeys = (papers, format) => papers.filter(p => F.keyOf(p) === format).map(p => ({ type: p.type, answers: p.questions.filter(q => q.answer).map(q => ({ no: q.no, section: q.section, answer: q.answer })) })).filter(p => p.answers.length);

// ---------- Attendance ----------
router.post(`${one}/attendance`, handle(async (req, res) => {
  only(req, 'attendance');
  const c = await courseOf(req), [order, files] = await Promise.all([Order.findOne(c.where).lean(), File.find({ ...c.where, kind: { $in: ['answer', 'omr'] } }).select('studentid').lean()]), locked = {};
  files.forEach(f => { locked[f.studentid] = 'an answer book or OMR sheet is uploaded. Delete it first.'; });
  order?.examiners.forEach(e => e.students.forEach(id => { locked[id] = `the answer book is allocated to ${e.name}.`; }));
  const entries = X.cleanAttendance(req.body?.entries, c.students, { elective: c.course.deliverytype === 'Elective', old: c.attendance?.entries, locked });
  if (order?.status === 'Finalised') throw fail('Marks of this course are finalised, so attendance can no longer be changed', 409);
  if ((c.attendance?.revision || 0) !== Number(req.body?.revision || 0)) throw fail(stale, 409);
  const saved = c.attendance ? await Attendance.findOneAndUpdate({ ...c.where, revision: c.attendance.revision }, { $set: { ...c.set, entries }, $inc: { revision: 1 } }, { new: true }).lean() : await Attendance.create({ ...c.where, ...c.set, entries, revision: 1, createdBy: who(req.actor) });
  if (!saved) throw fail(stale, 409);
  res.json({ revision: saved.revision, updatedAt: saved.updatedAt });
}));

// ---------- Files: answer books, OMR sheets and solutions ----------
const uploader = multer({ storage: multer.memoryStorage(), limits: { fileSize: store.S3_LIMIT, files: 1, fields: 5 } }).single('file');
const kinds = { 'answer-sheets': 'answer', omr: 'omr', solutions: 'solution' };
router.post(`${one}/upload`, handle(async (req, res) => {
  only(req, ...Object.keys(kinds));
  await new Promise((ok, no) => uploader(req, res, err => (err ? no(fail(err.code === 'LIMIT_FILE_SIZE' ? 'Each file must be 40 MB or smaller' : err.message)) : ok())));
  const kind = kinds[req.params.page], c = await courseOf(req), studentid = kind === 'solution' ? '' : String(req.body?.studentid || '');
  const s = c.students.find(x => x.studentid === studentid);
  if (kind !== 'solution') {
    if (!s) throw fail('Choose a student of this course');
    if (s.attendance !== 'P') throw fail(`${s.regno} is not marked Present for this course`, 409);
    const order = await Order.findOne(c.where).select('status').lean();
    if (order?.status === 'Finalised') throw fail('Marks of this course are finalised. Reopen it on Finalize marks before uploading.', 409);
  }
  if (!req.file) throw fail('Choose a file');
  const clean = C.cleanFile({ name: req.file.originalname, data: req.file.buffer.toString('base64') }, kind === 'solution' ? ['pdf', 'png', 'jpg', 'docx'] : ['pdf', 'png', 'jpg'], 40);
  if (kind !== 'omr' && await File.countDocuments({ ...c.where, kind, studentid }) >= 20) throw fail('At most 20 files can be uploaded here');
  const place = await store.put(req.actor.colid, clean);
  let row;
  try { row = await File.create({ ...c.where, course: c.course.course, kind, studentid, name: clean.name, mime: clean.mime, size: clean.size, ...place, createdBy: who(req.actor) }); }
  catch (err) { await store.remove({ ...place, colid: req.actor.colid }); throw err; }
  if (kind === 'omr') {
    // A student has one OMR sheet; a new upload replaces the old one, which must be read again.
    const old = await File.find({ ...c.where, kind, studentid, _id: { $ne: row._id } }).select('-data').lean();
    for (const f of old) { await File.deleteOne({ _id: f._id, colid: f.colid }); await store.remove(f); }
    await Omr.updateOne({ ...c.where, studentid }, { $set: { status: 'Needs review', reasons: ['A new OMR sheet was uploaded. Read it again.'] } });
  }
  res.json({ file: { _id: String(row._id), studentid, name: row.name, mime: row.mime, size: row.size, createdAt: row.createdAt } });
}));
router.post('/:page/file/:id/delete', handle(async (req, res) => {
  only(req, ...Object.keys(kinds));
  const f = await File.findOne({ _id: req.params.id, colid: req.actor.colid, kind: kinds[req.params.page] }).select('-data').lean();
  if (!f) throw fail('File not found', 404);
  const where = { colid: f.colid, examid: f.examid, coursecode: f.coursecode }, order = await Order.findOne(where).select('status').lean();
  if (f.kind !== 'solution' && order?.status === 'Finalised') throw fail('Marks of this course are finalised, so its files cannot be deleted', 409);
  if (f.kind === 'omr' && await Omr.exists({ ...where, studentid: f.studentid, status: 'Updated' })) throw fail('Marks were taken from this OMR sheet. Upload a new sheet to replace it.', 409);
  await File.deleteOne({ _id: f._id, colid: f.colid }); await store.remove(f);
  res.json({ ok: true });
}));
router.get('/:page/file/:id', handle(async (req, res) => {
  only(req, ...Object.keys(kinds), 'answer-sheet-view', ...marking);
  const page = req.params.page, f = await File.findOne({ _id: req.params.id, colid: req.actor.colid }).lean();
  if (!f) throw fail('File not found', 404);
  if (marking.includes(page)) {
    // Examiners only open the solutions and the answer books of their own allocation.
    const where = { colid: f.colid, examid: f.examid, coursecode: f.coursecode }, me = req.actor.email || '-';
    const mine = page !== 'recheck-marks' ? (await Order.findOne(where).lean())?.examiners.filter(e => same(e.email, me)) || [] : await Recheck.find({ ...where, email: exact(me) }).lean();
    if (!mine.length || !(f.kind === 'solution' || (f.kind === 'answer' && mine.some(e => e.students.includes(f.studentid))))) throw fail('File not found', 404);
  } else if ((kinds[page] || 'answer') !== f.kind) throw fail('File not found', 404);
  const data = await store.get(f);
  res.set('Content-Type', f.mime); res.set('X-Content-Type-Options', 'nosniff'); res.set('Content-Disposition', `attachment; filename="${f.name}"`); res.send(data);
}));

// ---------- OMR ----------
async function examPapers(colid, c) {
  const Paper = require('../Models/ayurvedaexampaperds'), Old = require('../Models/ayurvedaexamds');
  const papers = await Paper.find({ colid, programcode: exact(c.exam.programcode), semester: exact(c.exam.semester), coursecode: exact(c.course.coursecode), status: 'Open' }).lean();
  const exams = await Old.find({ colid, _id: { $in: papers.map(p => p.examid) } }).lean(), gap = p => Math.abs(Date.parse(p.exam?.startdate) - Date.parse(c.exam.startdate)) || 0;
  return papers.map(p => ({ ...p, exam: exams.find(e => String(e._id) === p.examid) })).map(p => ({ ...p, label: `${p.exam?.title || 'Exam'} · ${p.exam?.month || ''} ${p.exam?.year || ''} · ${p.academicyear}` })).sort((a, b) => gap(a) - gap(b));
}
// Marks already submitted by an examiner cannot change underneath them.
async function omrGuard(c, changes) {
  const order = await Order.findOne(c.where).lean();
  if (!order) return null;
  if (order.status === 'Finalised') throw fail('Marks of this course are finalised. Reopen it on Finalize marks first.', 409);
  const sheets = await Sheet.find({ colid: c.where.colid, orderid: String(order._id) }).lean();
  for (const ch of changes) for (const s of sheets) {
    const e = s.entries?.[ch.studentid];
    if (s.submitted && e && Object.entries(ch.marks).some(([k, v]) => e.answers?.[k] !== v)) throw fail(`${ch.regno}: examiner ${s.slot} has already submitted. Unlock the sheet on Finalize marks first.`, 409);
  }
  return { order, sheets };
}
// Sends OMR marks to Enter marks (new module) and, when chosen, to the external marks sheets of Exam Ayurveda.
async function omrPush(c, key, changes, g) {
  const notes = [];
  if (g) {
    if (!X.keyFits(key, g.order.pattern)) notes.push('The answer key does not match the question pattern in Assessment order');
    else for (const ch of changes) for (const s of g.sheets) if (!s.submitted && s.mode === 'question' && s.entries?.[ch.studentid]) await Sheet.updateOne({ _id: s._id, colid: s.colid, submitted: false }, { $set: { [`entries.${ch.studentid}`]: X.withOmr(s.entries[ch.studentid], ch.marks, g.order.pattern) } });
  }
  if (key.targetpaperid) {
    const Paper = require('../Models/ayurvedaexampaperds'), Ext = require('../Models/ayurvedaexamsheetds'), colid = c.where.colid;
    const paper = await Paper.findOne({ _id: key.targetpaperid, colid }).lean().catch(() => null);
    if (!paper || paper.status !== 'Open') notes.push('Exam Ayurveda was not updated because the course is finalised or deleted');
    else if (!X.keyFits(key, paper.pattern)) notes.push('Exam Ayurveda was not updated because its question pattern is different');
    else for (const ex of paper.examiners) {
      const where = { colid, paperid: String(paper._id), slot: ex.slot }; let s = await Ext.findOne(where).lean();
      if (s?.submitted) { notes.push(`Exam Ayurveda examiner ${ex.slot} has already submitted and was not updated`); continue; }
      if (s?.mode === 'total') { notes.push(`Exam Ayurveda examiner ${ex.slot} enters total marks, so question marks were not added`); continue; }
      const set = {}; changes.forEach(ch => { const old = s?.entries?.[ch.studentid]; if (!old?.absent) set[`entries.${ch.studentid}`] = { ...X.withOmr(old, ch.marks, paper.pattern), regno: ch.regno }; });
      if (Object.keys(set).length) await Ext.updateOne({ ...where, submitted: { $ne: true } }, { $set: { ...set, examineremail: ex.email, updatedBy: 'OMR reading' }, $setOnInsert: { mode: 'question', submitted: false }, $inc: { revision: 1 } }, { upsert: !s });
    }
  }
  return [...new Set(notes)];
}
const omrView = r => ({ fileid: r.fileid, answers: r.answers, total: r.total, status: r.status, reasons: r.reasons, seatno: r.seatno, provider: r.provider, model: r.model });
router.post(`${one}/omr/key`, handle(async (req, res) => {
  only(req, 'omr');
  const c = await courseOf(req), order = await Order.findOne(c.where).select('pattern format').lean(), old = await OmrKey.findOne(c.where).lean();
  const data = X.cleanKey(req.body || {}, order?.pattern || F.formats[formatFor(null, await acceptedOf(c.where))].pattern), target = String(req.body?.targetpaperid || '');
  if (target && !(await examPapers(req.actor.colid, c)).some(p => String(p._id) === target)) throw fail('Choose the Exam Ayurveda course again');
  if ((old?.revision || 0) !== Number(req.body?.revision || 0)) throw fail(stale, 409);
  // A corrected key marks every sheet again from the answers already read.
  const reads = await Omr.find(c.where).lean(), next = reads.map(r => ({ r, s: X.scoreOmr({ answers: r.answers, seatno: r.seatno }, data, null, true) }));
  const live = next.filter(x => x.r.status === 'Updated').map(x => ({ studentid: x.r.studentid, regno: c.students.find(s => s.studentid === x.r.studentid)?.regno || '', marks: x.s.marks }));
  const g = live.length ? await omrGuard(c, live) : null;
  const key = old ? await OmrKey.findOneAndUpdate({ ...c.where, revision: old.revision }, { $set: { ...c.set, ...data, targetpaperid: target }, $inc: { revision: 1 } }, { new: true }).lean() : await OmrKey.create({ ...c.where, ...c.set, ...data, targetpaperid: target, revision: 1 });
  if (!key) throw fail(stale, 409);
  if (next.length) await Omr.bulkWrite(next.map(x => ({ updateOne: { filter: { _id: x.r._id, colid: x.r.colid }, update: { $set: { marks: x.s.marks, total: x.s.total } } } })));
  res.json({ rescored: next.length, notes: live.length ? await omrPush(c, key, live, g) : [] });
}));
async function omrSave(req, c, key, s, read, extra, reviewed) {
  const scored = X.scoreOmr(read, key, s, reviewed), change = [{ studentid: s.studentid, regno: s.regno, marks: scored.marks }];
  const g = scored.status === 'Updated' ? await omrGuard(c, change) : null;
  const row = await Omr.findOneAndUpdate({ ...c.where, studentid: s.studentid }, { $set: { ...c.set, ...extra, answers: read.answers, seatno: read.seatno, ...scored } }, { new: true, upsert: true }).lean();
  return { omr: omrView(row), notes: scored.status === 'Updated' ? await omrPush(c, key, change, g) : [] };
}
router.post(`${one}/omr/read`, handle(async (req, res) => {
  only(req, 'omr');
  const c = await courseOf(req), key = await OmrKey.findOne(c.where).lean(), f = await File.findOne({ ...c.where, _id: req.body?.fileid, kind: 'omr' }).lean();
  if (!key) throw fail('Save the answer key first');
  if (!f) throw fail('Upload the OMR sheet first', 404);
  const s = c.present.find(x => x.studentid === f.studentid);
  if (!s) throw fail('This student is not marked Present', 409);
  const read = await omrReader.read({ colid: req.actor.colid, provider: req.body.provider, model: req.body.model, ollamaConfigId: req.body.ollamaConfigId, count: key.count, file: { data: await store.get(f), mime: f.mime } });
  res.json(await omrSave(req, c, key, s, read, { fileid: String(f._id), provider: req.body.provider, model: text(req.body.model, 120), reviewedBy: '' }, false));
}));
router.post(`${one}/omr/review`, handle(async (req, res) => {
  only(req, 'omr');
  const c = await courseOf(req), [key, old] = await Promise.all([OmrKey.findOne(c.where).lean(), Omr.findOne({ ...c.where, studentid: String(req.body?.studentid || '') }).lean()]), s = c.present.find(x => x.studentid === old?.studentid);
  if (!key || !old || !s) throw fail('Read this OMR sheet first', 404);
  const answers = Array.isArray(req.body.answers) ? req.body.answers.map(a => String(a ?? '').toUpperCase()) : [];
  if (answers.length !== key.count || answers.some(a => !['A', 'B', 'C', 'D', '', 'MULTI'].includes(a))) throw fail(`Check all ${key.count} answers: A, B, C, D, blank or multiple`);
  const file = await File.findOne({ ...c.where, kind: 'omr', studentid: s.studentid }).select('_id').lean();
  if (!file || String(file._id) !== old.fileid) throw fail('A new OMR sheet was uploaded. Read it again before checking.', 409);
  res.json(await omrSave(req, c, key, s, { seatno: old.seatno, answers: answers.map(a => ({ a, sure: true })) }, { reviewedBy: who(req.actor) }, true));
}));

// ---------- Assessment order ----------
const orderView = o => (o ? { ...o, format: F.keyOf(o), _id: String(o._id), examiners: o.examiners.map(e => ({ ...e, id: String(e._id) })) } : null);
router.get(`${one}/order`, handle(async (req, res) => {
  only(req, 'assessment-order');
  const c = await courseOf(req), order = await Order.findOne(c.where).lean();
  const [staff, files, sheets, papers] = await Promise.all([D.staffOf(req.actor.colid), File.find({ ...c.where, kind: 'answer' }).select('studentid').lean(), order ? Sheet.find({ colid: c.where.colid, orderid: String(order._id) }).lean() : [], acceptedOf(c.where)]);
  const scans = {}; files.forEach(f => { scans[f.studentid] = (scans[f.studentid] || 0) + 1; });
  res.json({ exam: c.exam, course: c.course, books: c.present.map(({ photo, ...s }) => ({ ...s, scans: scans[s.studentid] || 0 })), absent: count(c.students, s => s.attendance === 'A'), unmarked: count(c.students, s => !s.attendance), staff: staff.map(u => ({ name: u.name, email: u.email, role: u.role })), defaultPattern: E.defaultPattern, formats: Object.entries(F.formats).map(([key, f]) => ({ key, label: f.label, pattern: f.pattern, total: E.totalOf(f.pattern), page: f.marksTitle })), accepted: papers.length ? F.keyOf(papers[0]) : '', order: orderView(order), marked: Object.fromEntries(sheets.map(s => [s.allotid, { submitted: s.submitted, ids: Object.keys(s.entries || {}).filter(k => typeof s.entries[k]?.total === 'number') }])) });
}));
router.post(`${one}/order`, handle(async (req, res) => {
  only(req, 'assessment-order');
  const c = await courseOf(req), old = await Order.findOne(c.where).lean();
  if (c.course.coursetype === 'Practical') throw fail('Practical marks are entered on Pre Exam Ayurveda > Practical marks entry');
  if (old?.status === 'Finalised') throw fail('Marks of this course are finalised. Reopen it on Finalize marks before changing examiners.', 409);
  if ((old?.revision || 0) !== Number(req.body?.revision || 0)) throw fail(stale, 409);
  const [staff, sheets, key] = await Promise.all([D.staffOf(req.actor.colid), old ? Sheet.find({ colid: c.where.colid, orderid: String(old._id) }).lean() : [], OmrKey.findOne(c.where).lean()]);
  const data = X.cleanOrder(req.body?.data || {}, { staff, present: c.present, old, sheets });
  if (key && !X.keyFits(key, data.pattern)) throw fail(`The OMR answer key has ${key.count} questions of ${key.marks} mark(s) in section ${key.section}. Keep that section, or change the key first.`, 409);
  const saved = old ? await Order.findOneAndUpdate({ ...c.where, status: 'Open', revision: old.revision }, { $set: { ...c.set, ...data }, $inc: { revision: 1 } }, { new: true }).lean() : (await Order.create({ ...c.where, ...c.set, ...data, revision: 1, createdBy: who(req.actor) })).toObject();
  if (!saved) throw fail(stale, 409);
  if (old) await Sheet.deleteMany({ colid: c.where.colid, orderid: String(old._id), allotid: { $nin: saved.examiners.map(e => String(e._id)) } });
  res.json({ order: orderView(saved) });
}));
router.post(`${one}/order/delete`, handle(async (req, res) => {
  only(req, 'assessment-order');
  const c = await courseOf(req), order = await Order.findOne(c.where).lean();
  if (!order) throw fail('Allocation not found', 404);
  const sheets = await Sheet.find({ colid: c.where.colid, orderid: String(order._id) }).lean();
  if (order.status === 'Finalised' || sheets.some(s => Object.values(s.entries || {}).some(e => typeof e?.total === 'number'))) throw fail('Examiners have entered marks, so this allocation cannot be deleted', 409);
  if (!(await Order.deleteOne({ _id: order._id, colid: order.colid, revision: order.revision })).deletedCount) throw fail(stale, 409);
  await Sheet.deleteMany({ colid: order.colid, orderid: String(order._id) });
  res.json({ ok: true });
}));
async function letterOf(req) {
  const c = await courseOf(req), order = await Order.findOne(c.where).lean(), examiner = order?.examiners.find(e => String(e._id) === req.params.allot);
  if (!examiner) throw fail('Examiner not found', 404);
  const exam = examLike(c.exam, await D.institutionOf(req.actor.colid)), paper = { ...order, ...examFields(c.exam) };
  return { order, examiner, subject: `Appointment as Examiner ${examiner.slot}: ${order.course} (${order.coursecode}), ${exam.title}`, html: E.letterHtml({ exam, paper, examiner, issued: today(), menu: `Ayurveda Marks > ${F.formats[F.keyOf(order)].marksTitle}`, books: examiner.students.length }) };
}
router.get(`${one}/letter/:allot`, handle(async (req, res) => { only(req, 'assessment-order'); const l = await letterOf(req); res.json({ html: l.html, subject: l.subject, to: l.examiner.email, sentAt: l.examiner.letterSentAt || null }); }));
router.post(`${one}/letter/:allot/send`, handle(async (req, res) => {
  only(req, 'assessment-order');
  res.json(await sendLetter(req, await letterOf(req)));
}));
async function sendLetter(req, l) {
  const mail = require('../services/crm2DocApprovalMail').deps, config = await mail.config(req.actor.colid);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(l.examiner.email)) throw fail('This examiner has no valid email address');
  if (!config) throw fail('No active email configuration was found for this institution. Add one in Email configuration first.', 409);
  try { await mail.send(config, { to: l.examiner.email, subject: l.subject, html: `<!doctype html><html><body style="margin:0;padding:24px 12px">${l.html}</body></html>` }); } catch (err) { throw fail(`The email could not be sent: ${err.message}`, 502); }
  const sentAt = new Date(); await (l.Model || Order).updateOne({ _id: l.order._id, colid: req.actor.colid, 'examiners._id': l.examiner._id }, { $set: { 'examiners.$.letterSentAt': sentAt } });
  return { sentAt, to: l.examiner.email };
}

// ---------- Enter marks and Rechecking marks: only the signed-in examiner's own books ----------
const recheckPage = req => req.params.page === 'recheck-marks';
const canEnter = (order, job, sheet, isRecheck) => (isRecheck ? order.status === 'Finalised' : order.status === 'Open') && !sheet?.submitted && today() >= job.startdate && today() <= job.enddate;
const jobPaper = (order, job, exam, isRecheck) => ({ _id: String(job.id), ...examFields(exam), course: order.course, coursecode: order.coursecode, format: F.keyOf(order), pattern: order.pattern, totalmarks: order.totalmarks, startdate: job.startdate, enddate: job.enddate, status: isRecheck ? 'Open' : order.status });
router.get('/:page/mine', handle(async (req, res) => {
  only(req, ...marking);
  const colid = req.actor.colid, me = exact(req.actor.email || '-'), re = recheckPage(req);
  let jobs, elsewhere = [];
  if (re) {
    const list = await Recheck.find({ colid, email: me }).lean(), orders = await Order.find({ colid, _id: { $in: list.map(r => r.orderid) } }).lean();
    jobs = list.map(r => ({ order: orders.find(o => String(o._id) === r.orderid), job: { ...r, id: r._id, slot: 0 }, sheet: r })).filter(j => j.order);
  } else {
    const all = await Order.find({ colid, 'examiners.email': me }).lean(), here = o => F.formats[F.keyOf(o)].marks === req.params.page, orders = all.filter(here), mine = orders.flatMap(o => o.examiners.filter(e => same(e.email, req.actor.email)).map(e => ({ order: o, job: { ...e, id: e._id, startdate: o.startdate, enddate: o.enddate } })));
    elsewhere = Object.values(F.formats).filter(f => f.marks !== req.params.page).map(f => ({ title: f.marksTitle, courses: count(all, o => F.formats[F.keyOf(o)] === f) })).filter(x => x.courses);
    const sheets = await Sheet.find({ colid, allotid: { $in: mine.map(m => String(m.job.id)) } }).lean();
    jobs = mine.map(m => ({ ...m, sheet: sheets.find(s => s.allotid === String(m.job.id)) }));
  }
  const exams = new Map((await Exam.find({ colid, _id: { $in: jobs.map(j => j.order.examid) } }).lean()).map(e => [String(e._id), e]));
  res.json({ today: today(), elsewhere, papers: jobs.filter(j => exams.has(j.order.examid)).map(({ order, job, sheet }) => { const exam = exams.get(order.examid), mine = { slot: job.slot, entered: count(job.students, id => typeof sheet?.entries?.[id]?.total === 'number'), submitted: !!sheet?.submitted }; return { ...jobPaper(order, job, exam, re), pattern: undefined, students: job.students.length, exam: examLike(exam), slot: job.slot, mine, open: canEnter(order, job, sheet, re) }; }) });
}));
async function jobOf(req) {
  const colid = req.actor.colid, id = req.params.id, re = recheckPage(req); let order, job, sheet;
  if (re) { sheet = await Recheck.findOne({ _id: id, colid, email: exact(req.actor.email || '-') }).lean(); order = sheet && await Order.findOne({ _id: sheet.orderid, colid }).lean(); job = sheet && { ...sheet, id: sheet._id, slot: 0 }; }
  else { order = await Order.findOne({ colid, 'examiners._id': id }).lean(); const e = order?.examiners.find(x => String(x._id) === id && same(x.email, req.actor.email)); job = e && { ...e, id: e._id, startdate: order.startdate, enddate: order.enddate }; sheet = job && await Sheet.findOne({ colid, allotid: id }).lean(); }
  if (!order || !job) throw fail('This allocation is not assigned to you', 404);
  if (!re && F.formats[F.keyOf(order)].marks !== req.params.page) throw fail(`Marks of this course are entered on ${F.formats[F.keyOf(order)].marksTitle}`, 409);
  const where = { colid, examid: order.examid, coursecode: order.coursecode }, key = await OmrKey.findOne(where).lean();
  const reads = key && X.keyFits(key, order.pattern) ? await Omr.find({ ...where, status: 'Updated', studentid: { $in: job.students } }).lean() : [];
  return { order, job, sheet, re, where, omr: Object.fromEntries(reads.map(r => [r.studentid, r.marks])) };
}
const sheetView = (s, omr) => ({ mode: Object.keys(omr).length ? 'question' : s?.mode || 'question', entries: s?.entries || {}, submitted: !!s?.submitted, revision: s?.revision || 0, updatedAt: s?.updatedAt });
router.get('/:page/sheet/:id', handle(async (req, res) => {
  only(req, ...marking);
  const { order, job, sheet, re, where, omr } = await jobOf(req), colid = req.actor.colid, exam = await Exam.findOne({ _id: order.examid, colid }).lean();
  if (!exam) throw fail('Exam not found', 404);
  const [roll, files, papers] = await Promise.all([approvedOf(colid, { _id: order.examid }), File.find({ ...where, $or: [{ kind: 'solution' }, { kind: 'answer', studentid: { $in: job.students } }] }).select('kind studentid name mime size').sort({ createdAt: 1 }).lean(), acceptedOf(where)]);
  const view = f => ({ _id: String(f._id), name: f.name, mime: f.mime, size: f.size }), books = {}; files.filter(f => f.kind === 'answer').forEach(f => { (books[f.studentid] = books[f.studentid] || []).push(view(f)); });
  res.json({ today: today(), exam: examLike(exam), paper: jobPaper(order, job, exam, re), slot: job.slot, answerKeys: answerKeys(papers, F.keyOf(order)), questions: E.questions(order.pattern), students: roll.filter(r => job.students.includes(r.studentid)).map(r => ({ _id: r.studentid, regno: r.regno, name: r.name, seatno: r.seatno || '' })), sheet: sheetView(sheet, omr), omr, books, solutions: files.filter(f => f.kind === 'solution').map(view), open: canEnter(order, job, sheet, re) || (!!sheet?.submitted && order.status === (re ? 'Finalised' : 'Open')) });
}));
router.post('/:page/sheet/:id/save', handle(async (req, res) => {
  only(req, ...marking);
  const { order, job, sheet, re, omr } = await jobOf(req), colid = req.actor.colid, conflict = 'These marks were saved from another window. Reload before saving again.';
  if (sheet?.submitted) throw fail('You have already submitted these marks. Ask the exam office to unlock them.', 409);
  if (order.status !== (re ? 'Finalised' : 'Open')) throw fail(re ? 'The course was reopened, so rechecking is closed' : 'This course is finalised; marks can no longer be changed', 409);
  if (!canEnter(order, job, sheet, re)) throw fail(`Marks entry is open from ${job.startdate} to ${job.enddate}`, 403);
  if (Number(req.body?.revision || 0) !== (sheet?.revision || 0)) throw fail(conflict, 409);
  const mode = req.body?.mode === 'total' ? 'total' : 'question', rows = Array.isArray(req.body?.rows) ? req.body.rows : [], submit = req.body?.submit === true;
  if (mode === 'total' && Object.keys(omr).length) throw fail('OMR marks are filled for this course, so enter the other marks question-wise');
  const allowed = new Set(job.students), entries = {}, problems = [];
  if (sheet?.mode === mode) Object.entries(sheet.entries || {}).forEach(([id, e]) => { if (allowed.has(id)) entries[id] = e; });
  for (const row of rows) {
    const id = String(row?.studentid);
    if (!allowed.has(id)) { problems.push(`${text(row?.regno, 40) || 'A student'} is not allocated to you`); continue; }
    try { const e = E.cleanEntry({ ...row, absent: false, total: /^ab$/i.test(String(row.total ?? '').trim()) ? 'x' : row.total }, order.pattern, mode); entries[id] = { ...(mode === 'question' ? X.withOmr(e, omr[id], order.pattern) : e), regno: text(row.regno, 60) }; } catch (err) { problems.push(`${text(row.regno, 40)}: ${err.message}`); }
  }
  if (problems.length) throw fail(`${problems.length} row(s) need fixing: ${problems.slice(0, 5).join('; ')}`);
  if (submit) { const blank = job.students.filter(id => typeof entries[id]?.total !== 'number'); if (blank.length) throw fail(`Enter marks for every answer book before submitting. ${blank.length} still blank.`); }
  const set = { mode, entries, updatedBy: who(req.actor), ...(submit ? { submitted: true, submittedAt: new Date() } : {}) };
  const saved = re ? await Recheck.findOneAndUpdate({ _id: sheet._id, colid, revision: sheet.revision, submitted: { $ne: true } }, { $set: set, $inc: { revision: 1 } }, { new: true }).lean()
    : await Sheet.findOneAndUpdate({ colid, allotid: String(job.id), revision: sheet?.revision || 0, submitted: { $ne: true } }, { $set: { ...set, examid: order.examid, coursecode: order.coursecode, course: order.course, orderid: String(order._id), slot: job.slot }, $inc: { revision: 1 } }, { new: true, upsert: !sheet }).lean();
  if (!saved) throw fail(conflict, 409);
  res.json({ sheet: sheetView(saved, omr) });
}));

// ---------- Finalize marks ----------
async function evaluation(req, id, where) {
  const colid = req.actor.colid, order = await Order.findOne(where || { _id: id, colid }).lean();
  if (!order) return null;
  const exam = await examOf({ actor: req.actor, params: { examid: order.examid } }), c = await courseOf({ actor: req.actor, params: { code: order.coursecode } }, exam);
  const [sheets, results] = await Promise.all([Sheet.find({ colid, orderid: String(order._id) }).lean(), Result.find({ colid, orderid: String(order._id) }).sort({ regno: 1 }).lean()]);
  const slots = X.mergeSlots(order, sheets), students = c.students.filter(s => s.attendance !== 'N').map(s => ({ _id: s.studentid, regno: s.regno, name: s.name, seatno: s.seatno, attendance: s.attendance }));
  const bySlot = {}; [1, 2, 3].forEach(n => { bySlot[n] = { ...(slots[n]?.entries || {}) }; students.filter(s => s.attendance === 'A').forEach(s => { bySlot[n][s._id] = { absent: true, total: null }; }); });
  return { order, exam, course: c, slots, students, bySlot, results, unmarked: students.filter(s => !s.attendance), present: count(students, s => s.attendance === 'P') };
}
const evalOf = async req => { const v = await evaluation(req, req.params.id); if (!v) throw fail('Course not found', 404); return v; };
const examinersOf = v => Object.values(v.slots).map(({ entries, ...s }) => ({ ...s, submitted: s.submitted && (s.slot === 3 || s.allocated >= v.present) }));
const paperView = v => ({ ...v.order, _id: String(v.order._id), ...examFields(v.exam), examiners: examinersOf(v) });
router.get('/:page/overview', handle(async (req, res) => {
  only(req, 'finalize');
  const colid = req.actor.colid, orders = await Order.find({ colid }).lean(), ids = [...new Set(orders.map(o => o.examid))];
  const [exams, sheets, atts] = await Promise.all([Exam.find({ colid, _id: { $in: ids } }).sort({ startdate: -1 }).lean(), Sheet.find({ colid, examid: { $in: ids } }).lean(), Attendance.find({ colid, examid: { $in: ids } }).lean()]), by = new Map(exams.map(e => [String(e._id), e]));
  res.json({ today: today(), exams: exams.map(e => examLike({ ...e, _id: String(e._id) })), papers: orders.filter(o => by.has(o.examid)).map(o => { const slots = X.mergeSlots(o, sheets.filter(s => s.orderid === String(o._id))), entries = atts.find(a => a.examid === o.examid && a.coursecode === o.coursecode)?.entries || {}, present = count(Object.values(entries), v => v === 'P'); return { _id: String(o._id), examid: o.examid, ...examFields(by.get(o.examid)), course: o.course, coursecode: o.coursecode, totalmarks: o.totalmarks, status: o.status, startdate: o.startdate, enddate: o.enddate, students: present, examiners: examinersOf({ slots, present }) }; }) });
}));
const ruleOf = b => { const rule = String(b?.rule || 'average12'), limitPercent = Number(b?.limitPercent ?? 15), rounding = String(b?.rounding || 'none'); if (!Object.hasOwn(E.rules, rule)) throw fail('Choose a valid rule'); if (!(limitPercent >= 0 && limitPercent <= 100)) throw fail('Difference limit must be between 0 and 100 percent'); if (!Object.hasOwn(E.roundings, rounding)) throw fail('Choose a valid rounding'); return { rule, limitPercent, rounding }; };
router.get('/:page/paper/:id', handle(async (req, res) => {
  only(req, 'finalize');
  const v = await evalOf(req);
  res.json({ exam: examLike(v.exam, await D.institutionOf(req.actor.colid)), paper: paperView(v), questions: E.questions(v.order.pattern), students: v.students, unmarked: v.unmarked.length, sheets: Object.values(v.slots).filter(s => s.updatedAt).map(s => ({ slot: s.slot, mode: s.mode, entries: s.entries, submitted: s.submitted, examineremail: s.email, updatedAt: s.updatedAt })), results: v.results });
}));
router.post('/:page/paper/:id/preview', handle(async (req, res) => { only(req, 'finalize'); const v = await evalOf(req), options = ruleOf(req.body); res.json({ rows: E.summarise(v.students, v.bySlot, v.order, options), options }); }));
router.post('/:page/paper/:id/finalise', handle(async (req, res) => {
  only(req, 'finalize');
  const colid = req.actor.colid, v = await evalOf(req), options = ruleOf(req.body), used = X.usedSlots(options.rule, v.order);
  if (v.order.status === 'Finalised') throw fail('This course is already finalised', 409);
  if (!v.students.length) throw fail('There are no students in this course');
  if (v.unmarked.length) throw fail(`Mark attendance for every student first. ${v.unmarked.length} left, for example ${v.unmarked[0].regno}.`, 409);
  const waiting = used.flatMap(n => (v.slots[n]?.parts || []).filter(p => !p.submitted).map(p => `${p.name} (examiner ${n})`));
  if (waiting.length) throw fail(`Not submitted yet: ${waiting.slice(0, 4).join(', ')}`, 409);
  const rows = E.summarise(v.students, v.bySlot, v.order, options), missing = rows.filter(r => r.final === null);
  if (missing.length) throw fail(`${missing.length} student(s) have no final marks yet, for example ${missing.slice(0, 3).map(r => `${r.regno} (${r.note})`).join(', ')}. Allocate their answer books on Assessment order.`, 409);
  const third = (v.slots[3]?.parts || []).filter(p => !p.submitted);
  if (options.rule === 'thirdIfDiff' && third.length && rows.some(r => r.note === 'Third evaluation used')) throw fail(`Not submitted yet: ${third[0].name} (examiner 3)`, 409);
  const locked = await Order.findOneAndUpdate({ _id: v.order._id, colid, status: 'Open', revision: v.order.revision }, { $set: { status: 'Finalised', finalrule: options, finalisedBy: who(req.actor), finalisedAt: new Date() }, $inc: { revision: 1 } }, { new: true });
  if (!locked) throw fail(stale, 409);
  const orderid = String(v.order._id); await Result.deleteMany({ colid, orderid });
  await Result.insertMany(rows.map(r => ({ colid, examid: v.order.examid, coursecode: v.order.coursecode, course: v.order.course, orderid, studentid: r.studentid, regno: r.regno, name: r.name, m1: r.m1, m2: r.m2, m3: r.m3, final: r.final, outof: v.order.totalmarks, result: r.result, note: r.note, rule: options.rule })));
  res.json({ ok: true, rows });
}));
router.post('/:page/paper/:id/reopen', handle(async (req, res) => {
  only(req, 'finalize');
  const colid = req.actor.colid, reason = reasonOf(req.body?.reason, 'The reason');
  if (await Recheck.exists({ colid, orderid: req.params.id })) throw fail('Answer books of this course are allocated for rechecking. Cancel the rechecking first.', 409);
  const o = await Order.findOneAndUpdate({ _id: req.params.id, colid, status: 'Finalised' }, { $set: { status: 'Open', finalisedBy: '', updatedBy: `${who(req.actor)}: reopened (${reason})` }, $inc: { revision: 1 } }, { new: true });
  if (!o) throw fail('Only a finalised course can be reopened', 409);
  await Result.deleteMany({ colid, orderid: String(o._id) }); res.json({ ok: true });
}));
router.post('/:page/paper/:id/unlock', handle(async (req, res) => {
  only(req, 'finalize');
  const colid = req.actor.colid, o = await Order.findOne({ _id: req.params.id, colid }).lean();
  if (!o) throw fail('Course not found', 404);
  if (o.status !== 'Open') throw fail('Reopen the course before unlocking an examiner', 409);
  const r = await Sheet.findOneAndUpdate({ colid, orderid: String(o._id), allotid: String(req.body?.allotid || ''), submitted: true }, { $set: { submitted: false, updatedBy: `${who(req.actor)}: unlocked` }, $inc: { revision: 1 } }, { new: true });
  if (!r) throw fail('That examiner has not submitted, so there is nothing to unlock', 409);
  res.json({ ok: true });
}));

// ---------- Rechecking allocation ----------
router.get(`${one}/recheck`, handle(async (req, res) => {
  only(req, 'recheck-allocation');
  const c = await courseOf(req), order = await Order.findOne(c.where).lean(), colid = req.actor.colid;
  if (!order || order.status !== 'Finalised') return res.json({ exam: c.exam, course: c.course, ready: false, books: [], batches: [], staff: [] });
  const [results, list, staff] = await Promise.all([Result.find({ colid, orderid: String(order._id) }).lean(), Recheck.find({ colid, orderid: String(order._id) }).lean(), D.staffOf(colid)]), final = X.applyRecheck(results, list, order);
  res.json({ exam: c.exam, course: c.course, ready: true, totalmarks: order.totalmarks, staff: staff.map(u => ({ name: u.name, email: u.email, role: u.role })), batches: list.map(({ entries, students, ...b }) => ({ ...b, _id: String(b._id), students, entered: count(students, id => typeof entries?.[id]?.total === 'number') })),
    books: c.present.map(({ photo, ...s }) => { const r = final.find(x => x.studentid === s.studentid), b = list.find(x => x.students.includes(s.studentid)); return { ...s, final: r ? r.original ?? r.final : null, result: r?.result || '', recheck: r?.recheck ?? null, batch: b ? String(b._id) : '', batchName: b?.name || '', examiners: order.examiners.filter(e => e.students.includes(s.studentid)).map(e => e.email.toLowerCase()) }; }) });
}));
router.post(`${one}/recheck`, handle(async (req, res) => {
  only(req, 'recheck-allocation');
  const c = await courseOf(req), colid = req.actor.colid, order = await Order.findOne(c.where).lean(), b = req.body || {}, ids = [...new Set((Array.isArray(b.students) ? b.students : []).map(String))];
  if (order?.status !== 'Finalised') throw fail('Finalize the marks of this course before allocating rechecking', 409);
  const dates = X.window(b, 'Rechecking'), reason = reasonOf(b.reason, 'The reason'), person = (await D.staffOf(colid)).find(u => same(u.email, b.email));
  if (!person) throw fail('Choose the rechecking examiner from the staff users');
  if (!ids.length) throw fail('Select at least one answer book');
  const taken = await Recheck.find({ colid, orderid: String(order._id) }).select('students name').lean();
  for (const id of ids) {
    const s = c.present.find(x => x.studentid === id), t = taken.find(x => x.students.includes(id));
    if (!s) throw fail('A selected student was not present. Reload the page.');
    if (t) throw fail(`${s.regno} is already allocated to ${t.name} for rechecking`, 409);
    if (order.examiners.some(e => same(e.email, person.email) && e.students.includes(id))) throw fail(`${person.name} already marked the answer book of ${s.regno}. Choose another examiner.`, 409);
  }
  // The revision step stops two people allocating the same book at the same moment.
  if (!await Order.findOneAndUpdate({ _id: order._id, colid, revision: order.revision, status: 'Finalised' }, { $inc: { revision: 1 } })) throw fail(stale, 409);
  await Recheck.create({ ...c.where, ...c.set, orderid: String(order._id), email: String(person.email).trim(), name: person.name || person.email, students: ids, ...dates, reason, createdBy: who(req.actor) });
  res.json({ ok: true, allocated: ids.length });
}));
router.post('/:page/recheck/:id/:action', handle(async (req, res) => {
  only(req, 'recheck-allocation');
  const colid = req.actor.colid, r = await Recheck.findOne({ _id: req.params.id, colid }).lean();
  if (!r) throw fail('Rechecking not found', 404);
  if (req.params.action === 'unlock') {
    if (!await Recheck.findOneAndUpdate({ _id: r._id, colid, submitted: true }, { $set: { submitted: false, updatedBy: `${who(req.actor)}: unlocked` }, $inc: { revision: 1 } })) throw fail('These marks are not submitted, so there is nothing to unlock', 409);
  } else if (req.params.action === 'cancel') {
    const reason = reasonOf(req.body?.reason, 'The reason');
    if (r.submitted) throw fail('Rechecking marks are already submitted. Unlock them first.', 409);
    console.info(`Rechecking ${r._id} (${r.coursecode}) cancelled by ${who(req.actor)}: ${reason}`);
    if (!(await Recheck.deleteOne({ _id: r._id, colid, revision: r.revision, submitted: { $ne: true } })).deletedCount) throw fail(stale, 409);
  } else throw fail('Unknown action', 404);
  res.json({ ok: true });
}));

// ---------- UFM cases ----------
router.post(`${one}/ufm`, handle(async (req, res) => {
  only(req, 'ufm');
  const c = await courseOf(req), ids = [...new Set((Array.isArray(req.body?.ids) ? req.body.ids : []).map(String))], list = c.students.filter(s => ids.includes(s.studentid));
  if (!ids.length || list.length !== ids.length) throw fail('Select students of this course');
  if (req.body.remove === true) { await Ufm.deleteMany({ ...c.where, studentid: { $in: ids } }); return res.json({ removed: ids.length }); }
  const remarks = reasonOf(req.body.remarks, 'Remarks');
  if (typeof req.body.hold !== 'boolean') throw fail('Choose whether the marksheet is kept on hold');
  await Ufm.bulkWrite(list.map(s => ({ updateOne: { filter: { ...c.where, studentid: s.studentid }, update: { $set: { ...c.set, regno: s.regno, name: s.name, remarks, hold: req.body.hold }, $setOnInsert: { createdBy: who(req.actor) } }, upsert: true } })));
  // A marksheet released earlier is withdrawn when the student is put on hold.
  const withdrawn = req.body.hold ? (await Marksheet.deleteMany({ colid: c.where.colid, examid: c.where.examid, studentid: { $in: ids } })).deletedCount : 0;
  res.json({ saved: list.length, withdrawn });
}));

// ---------- Marksheet and marks dashboard ----------
async function marksheetData(colid, exam) {
  const where = { colid, examid: exam._id }, { Marks } = require('../Models/preexamayurvedaconductds');
  const [roll, courses, orders, results, rechecks, internals, attendance, ufm] = await Promise.all([approvedOf(colid, exam), D.coursesOf(colid, exam), Order.find(where).sort({ coursecode: 1 }).lean(), Result.find(where).lean(), Recheck.find(where).lean(), Marks.find(where).lean(), Attendance.find(where).lean(), Ufm.find(where).lean()]);
  const plain = X.marksheetRows({ roll, takes: D.takes, courses, orders, results, rechecks, internals, attendance, ufm }), graces = await require('../Models/ayurvedapracticalds').Grace.find(where).lean();
  return { orders, internals, rechecks, ufm, graces, plain, rows: require('../services/ayurvedaPracticalGraceRules').applyGrace(plain, graces) };
}
const snapshot = m => ({ subjects: m.subjects.map(({ paperid, ...s }) => s), total: m.total, max: m.max, percentage: m.percentage, result: m.result, failed: m.failed });
router.get(`${base}/marksheets`, handle(async (req, res) => {
  only(req, 'marksheet');
  const exam = await examOf(req), colid = req.actor.colid, [d, released] = await Promise.all([marksheetData(colid, exam), Marksheet.find({ colid, examid: exam._id }).lean()]);
  const columns = new Map(); d.rows.forEach(r => r.subjects.forEach(s => columns.set(s.paperid, { id: s.paperid, coursecode: s.coursecode, course: s.course })));
  res.json({ exam, columns: [...columns.values()], open: d.orders.filter(o => o.status !== 'Finalised').map(o => o.coursecode), unallocated: [...columns.values()].filter(c => c.id.startsWith('none:')).map(c => c.coursecode), drafts: d.internals.filter(m => !m.submitted).map(m => m.coursecode), rechecking: [...new Set(d.rechecks.filter(r => !r.submitted).map(r => r.coursecode))],
    graceStale: [...new Set(d.rows.flatMap(r => r.subjects.filter(s => s.graceStale).map(s => s.coursecode)))],
    marksheets: d.rows.map(r => { const old = released.find(x => x.studentid === r.studentid); return { ...r, releasedAt: old?.releasedAt || null, changed: !!old && JSON.stringify(old.data) !== JSON.stringify(snapshot(r)) }; }) });
}));
router.post(`${base}/release`, handle(async (req, res) => {
  only(req, 'marksheet');
  const exam = await examOf(req), colid = req.actor.colid, ids = new Set((Array.isArray(req.body?.ids) ? req.body.ids : []).map(String));
  if (!ids.size) throw fail('Select at least one student');
  const { rows } = await marksheetData(colid, exam), list = rows.filter(r => ids.has(r.studentid)), held = list.filter(r => r.hold), incomplete = list.filter(r => !r.hold && r.result === 'Incomplete'), ok = list.filter(r => !r.hold && r.result !== 'Incomplete');
  if (!ok.length) throw fail(held.length ? 'The selected students are on hold (UFM) or incomplete, so no marksheet was released' : 'The selected marksheets are incomplete. Finalize every course and submit internal marks first.', 409);
  const releasedAt = new Date();
  await Marksheet.bulkWrite(ok.map(r => ({ updateOne: { filter: { colid, examid: exam._id, studentid: r.studentid }, update: { $set: { regno: r.regno, data: snapshot(r), releasedAt, releasedBy: who(req.actor) } }, upsert: true } })));
  res.json({ exam: examLike(exam, await D.institutionOf(colid)), marksheets: ok, releasedAt, held: held.map(r => r.regno), incomplete: incomplete.map(r => r.regno) });
}));
router.get(`${one}/marks`, handle(async (req, res) => {
  only(req, 'dashboard');
  const c = await courseOf(req), v = await evaluation(req, null, c.where), d = await marksheetData(req.actor.colid, c.exam), order = v?.order;
  const mine = v ? E.summarise(v.students, v.bySlot, order, order.finalrule || { rule: 'average12' }) : [], recheck = order ? X.applyRecheck(v.results, d.rechecks.filter(r => r.orderid === String(order._id)), order) : [], waiting = new Set(d.rechecks.filter(r => order && r.orderid === String(order._id) && !r.submitted).flatMap(r => r.students));
  res.json({ exam: c.exam, course: c.course, institution: await D.institutionOf(req.actor.colid), status: order?.status || 'Not allocated', rule: order?.finalrule ? E.rules[order.finalrule.rule] : '', totalmarks: order?.totalmarks || null, examiners: v ? examinersOf(v).map(e => ({ slot: e.slot, name: e.name })) : [],
    rows: c.students.filter(s => s.attendance !== 'N').map(({ photo, ...s }) => { const m = mine.find(x => x.studentid === s.studentid), r = recheck.find(x => x.studentid === s.studentid), sub = d.rows.find(x => x.studentid === s.studentid)?.subjects.find(x => same(x.coursecode, c.course.coursecode)), u = d.ufm.find(x => x.studentid === s.studentid && same(x.coursecode, c.course.coursecode));
      return { ...s, m1: m?.m1 ?? null, m2: m?.m2 ?? null, m3: m?.m3 ?? null, final: r ? r.original ?? r.final : null, recheck: r?.recheck ?? null, rechecking: waiting.has(s.studentid), internal: sub?.internal ?? null, grace: sub?.grace ?? null, marksheet: sub?.obtained ?? null, max: sub?.max ?? null, status: sub?.result || 'Pending', ufm: u ? (u.hold ? 'On hold' : 'UFM') : '' }; }) });
}));

require('./ayurvedaPracticalGrace').attach(router, { handle, only, who, stale, reasonOf, examOf, courseOf, approvedOf, examLike, examFields, marksheetData, sendLetter });

module.exports = router;
module.exports.guard = guard; module.exports.pages = pages;
