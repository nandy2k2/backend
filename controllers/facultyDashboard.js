// Dashboard > Faculty dashboard 3 (/api/v2/faculty-dashboard-3): the courses, classes, attendance and online teaching of the
// signed-in teacher. Course records reuse the Academic coordinator API in teacher mode. AI, OTP, photo and attendance saving
// use the existing LMS controllers, always with the institution, teacher, course, class and students read here, never sent in.
const M = n => require(`../Models/${n}`), core = require('./academicCoordinator'), { fail, oid, pick, exact, uniq, context } = core;
const User = M('user'), CourseMap = M('regulationcoursemapds'), Timetable = M('neplmstimetableds'), Attendance = M('neplmsattendanceds'), Otp = M('neplmsattendanceotpds'), ClassGroup = M('neplmsclassgroupds'), Workload = M('workloadassignmentds');
const Resource = M('neplmsresourceds'), Submission = M('neplmsassignmentsubmissionds'), Quiz = M('neplmsquizds'), QuizAttempt = M('neplmsquizattemptds'), DescriptiveAttempt = M('neplmsdescriptiveattemptds'), Progress = M('neplmslessoncontentprogressds'), Content = M('neplmslessoncontentds'), Ollama = M('ollamaconfigurationds');
const attendance = require('./neplmsattendancectlrds'), lms = require('./neplmsctlrds'), lesson = require('./neplmslessoncontentctlrds'), quizzes = require('./neplmsquizctlrds'), live = require('./neplmslivequizctlrds'), photos = require('./studentphotoattendancectlrds');
const R = require('../services/academicCoordinatorRules'), F = require('../services/facultyDashboardRules'), { findCourse } = require('../services/onboardingRules');
const { text, key } = F, PAGE = '/faculty-dashboard-3', ZONE = 'Asia/Kolkata', LIVE = { status: { $not: /^(inactive|cancelled)$/i } };
// Runs an existing controller and returns its answer, so it can be checked before it is sent on.
const relay = (handler, req, body) => new Promise((resolve, reject) => {
  const q = Object.create(req, { body: { value: body }, user: { value: undefined } }), res = { statusCode: 200, status(n) { this.statusCode = n; return this; }, set() { return this; }, json(d) { if (this.statusCode >= 400) reject(fail(d?.message || 'This could not be done', this.statusCode >= 500 ? 502 : this.statusCode)); else resolve(d); return this; } };
  Promise.resolve(handler(q, res)).catch(reject);
});
const typeOf = v => { const t = F.TYPES.find(x => key(x) === key(v || 'Regular')); if (!t) throw fail('Choose Regular or Supplementary'); return t; };
const today = zone => { try { return new Intl.DateTimeFormat('en-CA', { timeZone: zone || 'UTC' }).format(new Date()); } catch { return new Date().toISOString().slice(0, 10); } };
const view = (c, t) => { const w = attendance.buildOtpValidityWindow(c), s = F.span(c); return { _id: String(c._id), ...pick(c, ['academicyear', 'regulation', 'program', 'programcode', 'semester', 'course', 'coursecode', 'section', 'classgroup', 'roomno', 'building', 'period', 'module', 'topic', 'lecturetype', 'workcompleted', 'onlineclasslink', 'durationminutes']), major: text(c.major), date: F.dateOf(c), start: s ? F.clockOf(s.from) : '', end: s ? F.clockOf(Math.min(s.to, 1439)) : '', startsat: w.validfrom || null, endsat: w.validtill || null, marked: t?.n || 0, present: t?.present || 0 }; };
const counts = async (colid, ids) => new Map((await Attendance.aggregate([{ $match: { colid, classid: { $in: ids } } }, { $group: { _id: '$classid', n: { $sum: 1 }, present: { $sum: '$attendance' } } }])).map(g => [String(g._id), g]));

module.exports = core.build({ faculty: true, page: PAGE, extend(router, { run, courseOf, contexts, usage, documentOf }) {
  const classOf = async (a, id) => { const c = await Timetable.findOne({ _id: oid(id), colid: a.colid }).lean(); if (!c || !F.isMine(c, a.scope, a.email)) throw fail('This class is not one of your classes', 404); return c; };
  const started = c => { if (F.dateOf(c) > today(c.timezone)) throw fail(`This class is on ${F.dateOf(c)}. Attendance can be taken from that day`); };
  router.get('/home', run(async (req, res, a) => {
    const ollama = await Ollama.find({ colid: a.colid, active: /^yes$/i }).select('name modelname').lean();
    res.json({ name: a.name, email: a.email, ollama: ollama.map(o => ({ _id: String(o._id), name: o.name, model: o.modelname })) });
  }));

  /* ---------- classes ---------- */
  router.get('/classes', run(async (req, res, a) => {
    const year = text(req.query.academicyear), codes = uniq(a.scope.filter(s => !year || s.academicyear === key(year)).map(s => s.coursecode)); if (!codes.length) return res.json({ rows: [] });
    const list = (await Timetable.find({ colid: a.colid, ...(year ? { academicyear: exact(year) } : {}), coursecode: { $in: codes.map(exact) }, facultyemail: { $in: [exact(a.email), '', null] }, ...LIVE }).sort({ localclassdate: -1, classdate: -1 }).limit(5000).lean()).filter(c => F.isMine(c, a.scope, a.email)), n = await counts(a.colid, list.map(c => c._id));
    res.json({ rows: list.map(c => view(c, n.get(String(c._id)))) });
  }));
  // The students of a class: its section, one of its class groups, or the whole class.
  async function studentsOf(a, c, { mode, section, group }) {
    if (mode === 'group') {
      if (!text(group)) throw fail('Choose the class group', 400, { errors: { group: 'Choose the class group' } });
      const rows = await ClassGroup.find({ colid: a.colid, facultyemail: exact(a.email), groupname: exact(group), academicyear: c.academicyear, programcode: c.programcode, semester: c.semester, coursecode: c.coursecode }).sort({ student: 1 }).lean();
      const known = new Map((await User.find({ colid: a.colid, _id: { $in: rows.map(r => r.studentid).filter(Boolean) } }).select('photo rollno').lean()).map(u => [String(u._id), u]));
      return [...new Map(rows.map(r => { const id = String(r.studentid || r._id), u = known.get(id) || {}; return [id, { _id: id, name: r.student, email: r.studentemail, phone: r.studentphone, regno: r.regno, rollno: u.rollno, photo: u.photo, programcode: r.programcode, semester: r.semester, section: r.section, groupname: r.groupname }]; })).values()];
    }
    const q = { colid: a.colid, role: /^Student$/i, academicyear: exact(c.academicyear), programcode: exact(c.programcode), semester: exact(c.semester) }; if (text(c.major)) q.Major = exact(c.major); if (mode === 'section' && text(section)) q.section = exact(section);
    return (await User.find(q).select('name email phone regno rollno photo program programcode semester section Major').sort({ name: 1, regno: 1 }).limit(2000).lean()).map(u => ({ ...u, _id: String(u._id) }));
  }
  const how = (b, c) => { const mode = ['section', 'group', 'class'].includes(b.mode) ? b.mode : 'section'; return { mode, section: text(c.section) || text(b.section), group: text(c.classgroup) || text(b.group) }; };
  router.get('/class', run(async (req, res, a) => {
    const c = await classOf(a, req.query.id), n = await counts(a.colid, [c._id]), q = { colid: a.colid, role: /^Student$/i, academicyear: exact(c.academicyear), programcode: exact(c.programcode), semester: exact(c.semester), ...(text(c.major) ? { Major: exact(c.major) } : {}) };
    const [sections, groups] = await Promise.all([User.distinct('section', q), ClassGroup.distinct('groupname', { colid: a.colid, facultyemail: exact(a.email), academicyear: c.academicyear, programcode: c.programcode, semester: c.semester, coursecode: c.coursecode })]);
    res.json({ ...view(c, n.get(String(c._id))), sections: uniq(sections), groups: uniq(groups) });
  }));
  router.get('/class/students', run(async (req, res, a) => {
    const c = await classOf(a, req.query.classid), type = typeOf(req.query.type), h = how(req.query, c), rows = await studentsOf(a, c, h), marked = new Map((await Attendance.find({ colid: a.colid, classid: c._id, type }).select('studentid attendance').lean()).map(x => [String(x.studentid), x.attendance]));
    res.json({ ...h, rows: rows.map(s => ({ ...pick(s, ['_id', 'name', 'regno', 'rollno', 'section', 'photo']), marked: marked.has(s._id) ? marked.get(s._id) : null })) });
  }));
  router.post('/class/attendance', run(async (req, res, a) => {
    const b = req.body || {}, c = await classOf(a, b.classid), type = typeOf(b.type), h = how(b, c), list = new Map((await studentsOf(a, c, h)).map(s => [s._id, s])); started(c);
    const given = Array.isArray(b.students) ? b.students : []; if (!given.length) throw fail('Choose at least one student'); if (given.some(s => ![0, 1].includes(s?.attendance))) throw fail('Mark every student Present or Absent');
    if (new Set(given.map(s => s.id)).size !== given.length || given.some(s => !list.has(s.id))) throw fail('The student list has changed. Open the class again', 409);
    const before = new Map((await Attendance.find({ colid: a.colid, classid: c._id, type }).select('studentid attendance').lean()).map(x => [String(x.studentid), x.attendance])), changed = given.filter(s => before.has(s.id) && before.get(s.id) !== s.attendance).length, comments = text(b.comments).slice(0, 500);
    if (changed && comments.length < 5) throw fail(`You are changing saved attendance of ${changed} ${changed === 1 ? 'student' : 'students'}. Enter the reason`, 400, { errors: { comments: 'Enter the reason (at least 5 characters)' } });
    const mail = await User.findOne({ colid: a.colid, _id: a._id }).select('name').lean(), info = { ...c, faculty: text(c.faculty) || mail?.name || a.name, facultyemail: text(c.facultyemail) || a.email, ...(h.mode === 'section' && h.section ? { section: h.section } : {}), ...(h.mode === 'group' ? { classgroup: h.group } : {}) };
    const out = await relay(attendance.saveAttendance, req, { colid: a.colid, user: a.email, role: a.role, classInfo: info, type, comments, students: given.map(s => ({ ...list.get(s.id), studentid: s.id, attendance: s.attendance })) });
    const present = given.filter(s => s.attendance).length; res.json({ message: `Attendance saved: ${present} present, ${given.length - present} absent`, saved: out.saved });
  }));
  router.post('/class/otp', run(async (req, res, a) => {
    const c = await classOf(a, req.body.classid), type = typeOf(req.body.type), section = text(c.section) || text(req.body.section);
    const out = await relay(attendance.createAttendanceOtps, req, { colid: a.colid, user: a.email, type, classInfo: { ...c, section, faculty: text(c.faculty) || a.name, facultyemail: text(c.facultyemail) || a.email } });
    res.json({ otps: out.otps, validtill: out.validtill, seconds: Math.max(1, Math.round((new Date(out.validtill) - Date.now()) / 1000)) });
  }));
  router.get('/class/otp-status', run(async (req, res, a) => {
    const c = await classOf(a, req.query.classid), type = typeOf(req.query.type), rows = await Attendance.find({ colid: a.colid, classid: c._id, type, attendance: 1 }).select('student regno updatedAt').sort({ updatedAt: -1 }).limit(500).lean();
    res.json({ present: rows.map(r => ({ name: r.student, regno: r.regno })), active: !!await Otp.exists({ colid: a.colid, classid: c._id, type, status: 'Active', validtill: { $gt: new Date() } }) });
  }));
  router.post('/class/photo', (req, res, next) => photos.groupPhotosMiddleware(req, res, e => (e ? res.status(400).json({ message: e.code === 'LIMIT_FILE_SIZE' ? 'A photo is larger than 12 MB' : e.message }) : next())), run(async (req, res, a) => {
    const c = await classOf(a, req.body.classid); started(c); const h = how(req.body, c), list = await studentsOf(a, c, h); if (!list.length) throw fail('This class has no students');
    const out = await relay(photos.analyzePhotoAttendance, req, { colid: a.colid, user: a.email, students: JSON.stringify(list.map(s => ({ ...s, studentid: s._id }))) });
    res.json({ rows: out.data.map(r => ({ id: r.studentid, name: r.name, regno: r.regno, attendance: r.attendance, confidence: r.confidence, reason: r.reason })), withoutphoto: out.missingPhotos });
  }));
  const sameDay = (a, date, id) => Timetable.find({ colid: a.colid, $or: [{ localclassdate: date }, { localclassdate: { $in: ['', null] }, classdate: date }], ...LIVE, ...(id ? { _id: { $ne: id } } : {}) }).lean();
  const classBody = async (a, c, value) => { const w = await Workload.findOne({ colid: a.colid, facultyemail: exact(a.email), coursecode: exact(c.coursecode), academicyear: exact(c.academicyear), programcode: exact(c.programcode) }).select('facultyname').lean(); return { ...context(c), major: c.subject, coursemapid: String(c._id), ...value, faculty: text(w?.facultyname) || a.name, facultyemail: a.email, timezone: ZONE, localclassdate: value.classdate, localclasstime: value.classtime, colid: a.colid, user: a.email }; };
  router.post('/class/save', run(async (req, res, a) => {
    const b = req.body || {}, old = b.id ? await classOf(a, b.id) : null, c = old ? old : await courseOf(a, b.courseid), taken = !!old && !!await Attendance.exists({ colid: a.colid, classid: old._id }), date = text(b.classdate);
    const { value, errors } = F.cleanClass(b, { course: old ? { ...old, subject: old.major } : c, others: F.isDate(date) ? await sameDay(a, date, old?._id) : [], email: a.email, taken, old }); if (Object.keys(errors).length) throw fail(Object.values(errors)[0], 400, { errors });
    // An existing class keeps its own time zone and everything this form does not show.
    if (old) await relay(lms.updateTimetable, req, { ...old, ...value, id: String(old._id), localclassdate: value.classdate, localclasstime: key(value.classtime) === key(F.clockOf(F.span(old)?.from || 0)) && Number(value.durationminutes) === (F.span(old)?.to - F.span(old)?.from) ? F.timeOf(old) : value.classtime, user: a.email });
    else {
      const until = text(b.repeatuntil), days = []; if (until) { const last = F.isDate(until) ? until : ''; if (!last || last <= date) throw fail('Choose a date after the first class', 400, { errors: { repeatuntil: 'Choose a date after the first class' } }); for (let t = Date.parse(date) + 7 * 864e5; t <= Date.parse(last); t += 7 * 864e5) days.push(new Date(t).toISOString().slice(0, 10)); if (days.length > 30) throw fail('Repeat for at most 30 weeks', 400, { errors: { repeatuntil: 'Repeat for at most 30 weeks' } }); }
      // Every week is checked before anything is saved; weeks that clash are listed and left out only when the teacher agrees.
      const good = [], bad = []; for (const day of days) { const v = F.cleanClass({ ...b, classdate: day }, { course: c, others: await sameDay(a, day), email: a.email }); if (Object.keys(v.errors).length) bad.push(day); else good.push(v.value); }
      if (bad.length && b.confirm !== true) throw fail(`${bad.length} ${bad.length === 1 ? 'week clashes' : 'weeks clash'} with another class: ${bad.slice(0, 6).join(', ')}${bad.length > 6 ? ' and more' : ''}.`, 409, { code: 'OVERLAP' });
      for (const v of [value, ...good]) await relay(lms.createTimetable, req, await classBody(a, c, v)); if (days.length) return res.json({ message: `${good.length + 1} weekly classes added${bad.length ? `, ${bad.length} left out` : ''}` });
    }
    res.json({ message: old ? 'Class updated' : 'Class added' });
  }));
  router.post('/class/delete', run(async (req, res, a) => {
    const c = await classOf(a, req.body.id); if (await Attendance.exists({ colid: a.colid, classid: c._id })) throw fail('Attendance is taken for this class, so it cannot be deleted', 409);
    await Timetable.deleteOne({ _id: c._id, colid: a.colid }); res.json({ message: 'Class deleted' });
  }));
  async function classRows(raw, a) {
    if (!Array.isArray(raw) || !raw.length) throw fail('There are no rows to upload'); if (raw.length > 1000) throw fail('Upload at most 1,000 classes at a time');
    const rows = raw.map((r, i) => ({ ...(r && typeof r === 'object' ? r : {}), rowNumber: Number(r?.rowNumber) || i + 2 })), courses = await CourseMap.find({ colid: a.colid, academicyear: { $in: uniq(rows.map(r => r.academicyear)) }, status: { $not: /^inactive$/i } }).lean(), days = new Map();
    const out = []; for (const r of rows) {
      const missing = [['academicyear', 'Academic year'], ['regulation', 'Regulation'], ['programcode', 'Program code'], ['coursecode', 'Course code']].filter(([f]) => !text(r[f])).map(([, l]) => l); if (missing.length) { out.push({ ...r, error: `${missing.join(', ')} required` }); continue; }
      const f = findCourse(r, courses), c = f.course; if (!c || !a.scope.some(s => ['academicyear', 'programcode', 'semester', 'coursecode', 'regulation'].every(k => s[k] === key(c[k])))) { out.push({ ...r, error: f.error || 'This course is not assigned to you' }); continue; }
      const date = text(r.classdate); if (F.isDate(date) && !days.has(date)) days.set(date, await sameDay(a, date));
      const { value, errors } = F.cleanClass(r, { course: c, others: days.get(date) || [], email: a.email }); if (/^sample/i.test(value.topic)) errors.sample = 'This is a sample row. Enter the real class'; const error = [...new Set(Object.values(errors))].join('. ');
      if (!error) days.get(date).push({ ...value, ...context(c), major: c.subject, facultyemail: a.email }); out.push({ ...r, ...pick(c, ['program', 'course', 'coursecode', 'semester']), error, value, found: c });
    } return out;
  }
  router.post('/classes/check', run(async (req, res, a) => res.json({ rows: (await classRows(req.body.rows, a)).map(({ value, found, ...r }) => r) })));
  router.post('/classes/bulk', run(async (req, res, a) => {
    const results = []; for (const r of await classRows(req.body.rows, a)) { let error = r.error; if (!error) try { await relay(lms.createTimetable, req, await classBody(a, r.found, r.value)); } catch (e) { error = e.message; } results.push({ rowNumber: r.rowNumber, course: r.course || r.coursecode || '', item: `${text(r.classdate)} ${text(r.classtime)}`, status: error ? 'Failed' : 'Saved', error }); }
    res.json({ results });
  }));

  /* ---------- submitted work ---------- */
  const mineOnly = (a, r) => { if (!r || (text(r.facultyemail) && key(r.facultyemail) !== key(a.email)) || !a.scope.some(s => s.coursecode === key(r.coursecode) && ['academicyear', 'programcode', 'semester'].every(f => !text(r[f]) || s[f] === key(r[f])))) throw fail('Record not found', 404); return r; };
  const assignmentOf = async (a, id) => mineOnly(a, await Resource.findOne({ _id: oid(id), colid: a.colid, resourcetype: 'Assignment' }).lean());
  router.get('/submissions', run(async (req, res, a) => {
    const x = await assignmentOf(a, req.query.assignmentid), rows = await Submission.find({ colid: a.colid, assignmentid: x._id }).sort({ submitteddate: -1 }).lean(), graded = r => /graded|evaluated/i.test(r.status || '');
    res.json({ assignment: { ...pick(x, ['title', 'duedate', 'fullmarks', 'description', 'url']), _id: String(x._id) }, rows: rows.map(r => ({ ...pick(r, ['student', 'regno', 'email', 'comments', 'facultycomments', 'url', 'originalname', 'submitteddate', 'status', 'plagiarismpercentage', 'aicontentreview', 'gradedby', 'gradeddate']), _id: String(r._id), marks: graded(r) ? r.marks : null, graded: graded(r), late: !!(x.duedate && r.submitteddate && new Date(r.submitteddate) > new Date(`${text(x.duedate).slice(0, 10)}T23:59:59+05:30`)) })) });
  }));
  const submissionOf = async (a, id) => { const s = await Submission.findOne({ _id: oid(id), colid: a.colid }).lean(); if (!s) throw fail('Submission not found', 404); return { s, x: await assignmentOf(a, String(s.assignmentid)) }; };
  router.post('/submissions/grade', run(async (req, res, a) => {
    const { s, x } = await submissionOf(a, req.body.id), full = Number(x.fullmarks || s.fullmarks || 0), m = F.cleanMark(req.body.marks, full); if (m.error) throw fail(m.error, 400, { errors: { marks: m.error } });
    await relay(lms.gradeAssignmentSubmission, req, { colid: a.colid, id: String(s._id), marks: m.value, fullmarks: full, facultycomments: text(req.body.facultycomments).slice(0, 5000), gradedby: a.name || a.email, user: a.email }); res.json({ message: `Marks saved for ${s.student || s.regno}` });
  }));
  const ai = b => { const provider = text(b.provider) || 'Gemini'; if (!/^(gemini|ollama|claude|chatgpt)$/i.test(provider)) throw fail('Choose the AI provider', 400, { errors: { provider: 'Choose the AI provider' } }); if (/^ollama$/i.test(provider) && !text(b.ollamaConfigId)) throw fail('Choose the Ollama configuration', 400, { errors: { ollamaConfigId: 'Choose the Ollama configuration' } }); return { provider, model: text(b.model), ...(text(b.ollamaConfigId) ? { ollamaConfigId: oid(b.ollamaConfigId) } : {}), language: text(b.language) || 'English', difficulty: ['Easy', 'Medium', 'Hard'].includes(b.difficulty) ? b.difficulty : 'Medium', additionalprompt: text(b.additionalprompt).slice(0, 4000) }; };
  // The screens that have their own files: online examination, teaching tools and the attendance cards.
  require('./facultyExams').attach(router, { run, relay, courseOf, contexts, ai }); require('./facultyTools').attach(router, { run, relay, courseOf, mineOnly, ai }); require('./attendanceInsights').attach(router, { run });
  router.post('/submissions/ai', run(async (req, res, a) => {
    const { s, x } = await submissionOf(a, req.body.id), out = await relay(lms.aiEvaluateAssignmentSubmission, req, { ...ai(req.body), colid: a.colid, id: String(s._id), fullmarks: x.fullmarks, checkPlagiarism: req.body.checkPlagiarism === true, checkAiContent: req.body.checkAiContent === true, gradedby: a.name || a.email, user: a.email });
    res.json({ message: `AI gave ${out.data.marks} marks to ${s.student || s.regno}. Check them before you share the result`, marks: out.data.marks });
  }));
  router.get('/results', run(async (req, res, a) => {
    const kind = req.query.kind === 'descriptive' ? 'descriptive' : 'quiz', x = mineOnly(a, await (kind === 'quiz' ? Quiz : M('neplmsdescriptiveassessmentds')).findOne({ _id: oid(req.query.id), colid: a.colid }).lean());
    const rows = kind === 'quiz' ? await QuizAttempt.find({ colid: a.colid, quizid: x._id }).sort({ submitteddate: -1 }).lean() : await DescriptiveAttempt.find({ colid: a.colid, assessmentid: x._id }).sort({ createdAt: -1 }).lean();
    res.json({ title: x.title, kind, rows: rows.map(({ colid, ...r }) => ({ ...r, _id: String(r._id) })) });
  }));
  router.get('/progress', run(async (req, res, a) => {
    const x = mineOnly(a, await Content.findOne({ _id: oid(req.query.id), colid: a.colid }).lean()); res.json({ title: x.title, rows: (await Progress.find({ colid: a.colid, contentid: x._id }).sort({ completedat: -1 }).lean()).map(r => ({ _id: String(r._id), student: r.student, regno: r.regno, completedat: r.completedat })) });
  }));

  /* ---------- live quiz: the board while students answer ---------- */
  const Live = M('neplmslivequizds'), LiveAttempt = M('neplmslivequizattemptds'), liveOf = async (a, id) => mineOnly(a, await Live.findOne({ _id: oid(id), colid: a.colid }).lean());
  router.get('/live/board', run(async (req, res, a) => {
    const x = await liveOf(a, req.query.id), questions = x.sections.flatMap(s => s.questions), rows = await LiveAttempt.find({ colid: a.colid, livequizid: x._id }).sort({ obtainedmarks: -1, lastactivitydate: 1 }).lean(), marks = questions.reduce((n, q) => n + Number(q.score || 0), 0);
    res.json({ now: new Date(), quiz: { _id: String(x._id), ...pick(x, ['title', 'startdatetime', 'enddatetime', 'status']), marks, questions: questions.length },
      // How many students got each question right, to talk about in class.
      questions: questions.map(q => { const given = rows.map(r => (r.answers || []).find(v => v.questionid === String(q._id))).filter(v => v?.selectedoptions?.length); return { question: q.question, answer: q.options.filter(o => o.iscorrect).map(o => o.text).join(', '), answered: given.length, right: given.filter(v => v.score > 0).length }; }),
      rows: rows.map(r => ({ _id: String(r._id), ...pick(r, ['student', 'regno', 'obtainedmarks', 'totalmarks', 'status', 'scorecomments']), answered: (r.answers || []).filter(v => v.selectedoptions?.length).length })) });
  }));
  router.post('/live/end', run(async (req, res, a) => {
    const x = await liveOf(a, req.body.id), now = new Date(); if (x.startdatetime > now) throw fail('This live quiz has not started. Change its time instead', 409); if (x.enddatetime <= now) throw fail('This live quiz has already ended', 409);
    await Live.updateOne({ _id: x._id, colid: a.colid }, { $set: { enddatetime: now, user: a.email } }); res.json({ message: 'Live quiz ended' });
  }));
  router.post('/live/score', run(async (req, res, a) => {
    const r = await LiveAttempt.findOne({ _id: oid(req.body.id), colid: a.colid }).lean(); if (!r) throw fail('Record not found', 404); await liveOf(a, String(r.livequizid));
    const m = F.cleanMark(req.body.marks, Number(r.totalmarks || 0)), note = text(req.body.comments).slice(0, 500), errors = {}; if (m.error) errors.marks = m.error; if (note.length < 5) errors.comments = 'Enter the reason (at least 5 characters)'; if (Object.keys(errors).length) throw fail(Object.values(errors)[0], 400, { errors });
    await relay(live.updateAttemptScore, req, { colid: a.colid, id: String(r._id), totalmarks: r.totalmarks, obtainedmarks: m.value, scorecomments: note, user: a.email }); res.json({ message: `Score saved for ${r.student || r.regno}` });
  }));

  /* ---------- AI ---------- */
  // Modules and topics must be in the syllabus of the course; without a choice the whole syllabus is used.
  async function aiBody(a, b) {
    const c = await courseOf(a, b.courseid), x = (await contexts(a, [c])).get(String(c._id)), all = uniq(x.lists.syllabus.map(s => s.module)); if (!all.length) throw fail('This course has no syllabus yet. AI needs its modules and topics', 400, { errors: { modules: 'Ask your coordinator to add the syllabus first' } });
    const asked = (Array.isArray(b.modules) ? b.modules : []).map(text).filter(Boolean); if (asked.some(m => !all.includes(m))) throw fail('This module is not in the syllabus', 400, { errors: { modules: 'Choose modules from the list' } });
    const modules = asked.length ? asked : all, topics = uniq(x.lists.syllabus.filter(s => modules.includes(text(s.module))).map(s => s.syllabus)), title = text(b.title); if (!title || title.length > 200) throw fail('Enter the title', 400, { errors: { title: title ? 'Use at most 200 characters' : 'Enter the title' } });
    return { c, x, modules, topics, title, body: { ...documentOf(a, c, {}), title, modules, topics, faculty: x.teachers[0]?.name || a.name, facultyemail: a.email, ...ai(b) } };
  }
  const refuse = errors => { if (Object.keys(errors).length) throw fail(Object.values(errors)[0], 400, { errors }); };
  router.post('/ai/:kind', run(async (req, res, a) => {
    const kind = req.params.kind, b = req.body || {}, area = { assignment: 'assignment', material: 'material', lesson: 'lesson', ppt: 'material' }[kind];
    if (area) {
      const g = await aiBody(a, b), extra = { module: g.modules.join(', '), topic: '', description: 'AI', ...(kind === 'assignment' ? pick(b, ['duedate', 'fullmarks']) : {}), title: g.title }, others = g.x.lists[area]; if (/^(claude|chatgpt)$/i.test(g.body.provider)) throw fail('Use Gemini or Ollama here', 400, { errors: { provider: 'Use Gemini or Ollama here' } });
      refuse(R.clean(area, { ...extra, facultyemail: a.email }, { others, teachers: g.x.teachers, groups: g.x.groups }).errors);
      const body = { ...g.body, ...(kind === 'assignment' ? { duedate: text(b.duedate), fullmarks: Number(b.fullmarks) } : {}), noofclasses: Math.min(60, Math.max(1, Number(b.noofclasses) || 4)), order: area === 'assignment' ? '' : Math.min(999, Math.max(0, ...others.map(o => Number(o.order || 0))) + 1), ...(kind === 'ppt' ? {} : { resourcetype: R.RESOURCE[area] }) };
      const out = await relay(kind === 'ppt' ? lms.generateAiPptResource : lms.generateAiResource, req, body); return res.json({ message: `${{ ppt: 'Presentation', assignment: 'Assignment', material: 'Course material', lesson: 'Lesson plan' }[kind]} created`, url: out.url, id: String(out.data._id) });
    }
    if (kind === 'quiz' || kind === 'live') {
      const count = Number(b.questioncount); if (!Number.isInteger(count) || count < 1 || count > 50) throw fail('Enter 1 to 50 questions', 400, { errors: { questioncount: 'Enter 1 to 50' } });
      const isLive = kind === 'live', Model = isLive ? Live : Quiz, g = await aiBody(a, b); if (isLive ? /^(claude|chatgpt)$/i.test(g.body.provider) : /^ollama$/i.test(g.body.provider)) { const use = isLive ? 'Use Gemini or Ollama here' : 'Use Gemini, Claude or ChatGPT'; throw fail(use, 400, { errors: { provider: use } }); }
      const ask = quiz => { const section = quiz.sections[quiz.sections.length - 1], base = { ...ai(b), colid: a.colid, sectionid: String(section._id), questioncount: count }; return isLive ? relay(live.generateQuestions, req, { ...base, livequizid: String(quiz._id), geminiModel: base.model, syllabusReferences: g.x.lists.syllabus.filter(s => g.modules.includes(text(s.module))).map(s => ({ module: s.module, topic: s.syllabus })) }) : relay(quizzes.generateQuestions, req, { ...base, quizid: String(quiz._id), coursematerialid: text(b.materialid) && g.x.lists.material.some(m => m._id === b.materialid) ? b.materialid : '' }); };
      if (text(b.addto)) { // more questions for a quiz nobody has taken
        const old = g.x.lists[kind].find(q => q._id === text(b.addto)); if (!old?.sections?.length) throw fail('Choose the quiz', 400, { errors: { addto: 'Choose the quiz' } }); if ((await usage(a.colid, g.x.lists))[old._id]) throw fail('Students have already taken this, so no questions can be added', 409, { errors: { addto: 'Students have already taken this' } });
        const out = await ask(old); return res.json({ message: `${out.generated} questions added to ${old.title}. Check them before it starts`, id: old._id });
      }
      const r = R.clean(kind, { ...pick(b, ['startdatetime', 'enddatetime', 'coursegroup']), title: g.title, module: g.modules.join(', '), topic: g.topics.join(', ').slice(0, 2000), facultyemail: a.email, status: 'Active' }, { others: isLive ? g.x.lists.live : [...g.x.lists.quiz, ...g.x.lists.descriptive], teachers: g.x.teachers, groups: g.x.groups, cos: [] }); delete r.errors.questions; refuse(r.errors); if (r.warning && b.confirm !== true) throw fail(r.warning, 409, { code: 'OVERLAP' });
      // The quiz stays hidden from students until its questions are there.
      const quiz = await Model.create(documentOf(a, g.c, { ...r.value, status: 'Inactive', sections: [{ title: 'Section A', questions: [] }] }));
      try { const out = await ask(quiz); await Model.updateOne({ _id: quiz._id }, { $set: { status: 'Active' } }); return res.json({ message: `${isLive ? 'Live quiz' : 'Quiz'} created with ${out.generated} questions. Check them before it starts`, id: String(quiz._id) }); }
      catch (e) { await Model.deleteOne({ _id: quiz._id, colid: a.colid }); throw e; }
    }
    if (kind === 'step') {
      const g = await aiBody(a, b), plan = g.x.lists.lesson.find(l => l._id === text(b.lessonresourceid)), cards = b.contenttype === 'Flash Card', n = Number(b.flashcardcount || 6); refuse({ ...(plan ? {} : { lessonresourceid: 'Choose the lesson plan' }), ...(cards && !(Number.isInteger(n) && n >= 1 && n <= 50) ? { flashcardcount: 'Enter 1 to 50' } : {}), ...(/^(claude|chatgpt)$/i.test(g.body.provider) ? { provider: 'Use Gemini or Ollama here' } : {}) });
      const step = Math.max(0, ...g.x.lists.sequence.filter(s => String(s.lessonresourceid) === plan._id).map(s => Number(s.sequence || 0))) + 1, body = { ...g.body, lessonresourceid: plan._id, lessonplantitle: plan.title, topics: g.topics.join(', '), contenttype: cards ? 'Flash Card' : 'Text', flashcardcount: n };
      const out = await relay(cards ? lesson.generateFlashcards : lesson.generateFile, req, body), v = R.clean('sequence', { lessonresourceid: plan._id, title: g.title, sequence: step, topics: body.topics, ...(cards ? { contenttype: 'Flash Card', flashcards: out.data } : { contenttype: 'Text', filelink: out.url, description: `AI generated reading on ${g.modules.join(', ')}` }) }, { others: g.x.lists.sequence, lessons: g.x.lists.lesson }); refuse(v.errors);
      await Content.create(documentOf(a, g.c, v.value)); return res.json({ message: `Learning step ${step} created`, url: out.url || '' });
    }
    throw fail('Unknown AI action', 404);
  }));
} });
Object.assign(module.exports, { PAGE });
