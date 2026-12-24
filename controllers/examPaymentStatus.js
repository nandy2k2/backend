// Conduct Examination > Examroll paid report 2, mounted at /api/v2/examroll-paid-report-2. Reads only; the one thing it writes is
// the email log. colid and the user come from the login token.
const router = require('express').Router(), mongoose = require('mongoose');
const Exam = require('../Models/conductexamds'), ExamCourse = require('../Models/conductexamcourseds'), Roll = require('../Models/conductexamrollds'), Form = require('../Models/conductexamformsubmissionds'), Barred = require('../Models/conductexampreexameligibilityds'), Marks = require('../Models/examinationmodel2vivamarksds');
const User = require('../Models/user'), Ledger = require('../Models/ledgerstud'), Email = require('../Models/emailconfigurationds'), Log = require('../Models/bulkemaillogds'), Refund = require('../Models/admissionrefundds');
require('./crm2MailIntake');
const { text, key, exact, natural, fail, run, guard } = require('../services/staffGuard'), rules = require('../services/examPaymentStatus');
const PAGE = '/conduct-exam-examroll-paid-report-2', USER = 'name regno email phone section photo program programcode semester regulation academicyear status1 excluded';
const chunks = (list, n = 1000) => { const out = []; for (let i = 0; i < list.length; i += n) out.push(list.slice(i, i + n)); return out; };
const findIn = async (Model, query, regnos, fields) => (await Promise.all(chunks(regnos).map(c => Model.find({ ...query, regno: { $in: c } }).select(fields).lean()))).flat();

async function report(colid, q) {
  const academicyear = text(q.academicyear), examcode = text(q.examcode); if (!academicyear) throw fail('Choose the academic year'); if (!examcode) throw fail('Choose the exam');
  const scope = { colid, academicyear, examcode };
  const [exam, courses, rolls, forms, barred] = await Promise.all([Exam.findOne(scope).lean(), ExamCourse.find(scope).select('program programcode semester regulation course coursecode coursetype').lean(), Roll.find(scope).select('exam regno student email phone section program programcode semester regulation course coursecode papertype coursetype subjecttype paymentstatus atkt remarks').lean(),
    Form.find({ ...scope, status: { $not: /^draft$/i } }).select('exam examtype regno student email phone section program programcode semester regulation totalfee courses.course courses.coursecode status createdAt').lean(), Barred.find({ ...scope, status: { $not: /^inactive$/i } }).select("regno student program programcode semester regulation coursecode status").lean()]);
  if (!exam && !rolls.length && !forms.length && !courses.length) throw fail('This exam was not found', 404);
  const supplementary = /^supplementary$/i.test(text(exam?.type)), classes = rules.classesOf({ exam, courses, rolls });
  const failed = supplementary && courses.length ? (await Marks.find({ colid, academicyear, status: /^fail$/i, coursecode: { $in: [...new Set(courses.map(c => c.coursecode))] } }).select('regno student program programcode semester regulation course coursecode').lean()).filter(m => courses.some(c => ['programcode', 'semester', 'coursecode'].every(k => key(c[k]) === key(m[k])))) : [];
  const known = [...new Set([...rolls, ...forms, ...failed].map(r => text(r.regno)).filter(Boolean))], student = { colid, role: /^student$/i };
  const [inClasses, others] = await Promise.all([classes.length ? User.find({ ...student, programcode: { $in: [...new Set(classes.map(c => c.programcode))].map(exact) }, academicyear: { $in: [exact(academicyear), '', null] } }).select(USER).lean() : [], findIn(User, student, known, USER)]);
  const users = [...new Map([...inClasses, ...others].map(u => [String(u._id), u])).values()], regnos = [...new Set([...known, ...users.map(u => u.regno)])];
  const [ledger, gone] = await Promise.all([findIn(Ledger, { colid, feecategory: /^\s*exam fee\s*$/i }, regnos, 'regno feeid amount paid concession balance status academicyear feeitem duedate'), findIn(Refund, { colid }, regnos, 'regno')]);
  const out = new Set(gone.map(r => key(r.regno))); for (const u of users) if (out.has(key(u.regno))) u.cancelled = true;
  const students = rules.build({ exam, academicyear, users, classes, failed, rolls, forms, ledger, barred }), warnings = [];
  if (!supplementary && !classes.length) warnings.push('No courses or classes are set for this exam, so students who are not on the exam roll cannot be found. Add them in Exam courses.');
  const left = rules.excludedOf(users, classes, academicyear, students); if (left) warnings.push(`${left} student${left === 1 ? ' is' : 's are'} marked Excluded in the student list and not on the exam roll, so ${left === 1 ? 'is' : 'are'} not listed.`);
  if (supplementary) warnings.push('This is a supplementary exam: it lists students on the exam roll, students who sent a form, and students who failed its courses in this academic year.');
  return { exam: { academicyear, examcode, exam: text(exam?.examname) || text(rolls[0]?.exam) || text(forms[0]?.exam) || examcode, type: text(exam?.type) }, students, courses: rules.courseList({ rolls, courses }), warnings, statuses: rules.STATUSES };
}

router.use(guard(() => [PAGE]));
router.get('/options', run(async (req, a) => {
  const colid = a.colid, group = Model => Model.aggregate([{ $match: { colid } }, { $group: { _id: { y: '$academicyear', c: '$examcode' }, exam: { $last: '$exam' } } }]);
  const [exams, rolls, forms, legacy, smtp] = await Promise.all([Exam.find({ colid }).select('academicyear examname examcode type').lean(), group(Roll), group(Form), Email.find({ colid, isactive: /^yes$/i }).select('username provider').lean(), mongoose.model('crm2mailconfig').find({ colid, active: true, smtpHost: { $nin: ['', null] } }).select('name username').lean()]);
  const m = new Map(), add = (y, c, exam, type = '') => { if (text(y) && text(c) && !m.has(`${y}|${c}`)) m.set(`${y}|${c}`, { academicyear: y, examcode: c, exam: text(exam) || c, type }); };
  exams.forEach(e => add(e.academicyear, e.examcode, e.examname, text(e.type))); [...rolls, ...forms].forEach(r => add(r._id.y, r._id.c, r.exam));
  return { exams: [...m.values()].sort((x, y) => natural(y.academicyear, x.academicyear) || natural(x.exam, y.exam)), senders: [...legacy.map(r => ({ id: String(r._id), mode: 'legacy', label: `Email configuration: ${text(r.username)}` })), ...smtp.map(r => ({ id: String(r._id), mode: 'smtp', label: `Email settings: ${text(r.name)} (${text(r.username)})` }))] };
}));
router.get('/report', run((req, a) => report(a.colid, req.query)));
router.get('/student', run(async (req, a) => {
  const regno = text(req.query.regno), scope = { colid: a.colid, academicyear: text(req.query.academicyear), examcode: text(req.query.examcode), regno: exact(regno) }; if (!regno || !scope.academicyear || !scope.examcode) throw fail('Choose a student');
  const [rolls, forms, barred, ledger] = await Promise.all([Roll.find(scope).select('course coursecode program programcode semester papertype coursetype examdate examslot admitcardeligible examseatno seatno').sort({ coursecode: 1 }).lean(), Form.find({ ...scope, status: { $not: /^draft$/i } }).select('formname examtype totalfee basefee fineamount status createdAt courses').sort({ createdAt: -1 }).lean(), Barred.find({ ...scope, status: { $not: /^inactive$/i } }).select('course coursecode note').lean(), Ledger.find({ colid: a.colid, regno: exact(regno), feecategory: /^\s*exam fee\s*$/i }).select('feeid feeitem amount paid concession balance status academicyear duedate').lean()]);
  const mine = r => forms.some(f => text(r.feeid).startsWith(`${f._id}-`));
  return { rolls, forms, barred, fees: ledger.filter(mine), otherfees: ledger.filter(r => !mine(r) && !/^[a-f\d]{24}-/i.test(text(r.feeid)) && key(r.academicyear) === key(scope.academicyear)) };
}));
// Up to 50 students a call; the page sends the rest in turn. The figures in each email are worked out again here.
router.post('/send', run(async (req, a) => {
  const b = req.body || {}, errors = {}, subject = text(b.subject), message = typeof b.message === 'string' ? b.message.trim() : '', regnos = [...new Set((Array.isArray(b.regnos) ? b.regnos : []).map(text).filter(Boolean))];
  if (!regnos.length || regnos.length > 50) throw fail('Select 1 to 50 students'); if (!subject) errors.subject = 'Enter the subject'; else if (subject.length > 200) errors.subject = 'Use at most 200 characters'; if (!message) errors.message = 'Enter the message'; else if (message.length > 10000) errors.message = 'Use at most 10,000 characters'; if (!mongoose.isValidObjectId(b.configid) || !['legacy', 'smtp'].includes(b.mode)) errors.sender = 'Choose who sends the email'; if (Object.keys(errors).length) throw fail(Object.values(errors)[0], 400, errors);
  const r = await report(a.colid, b), by = new Map(r.students.map(s => [key(s.regno), s])), results = []; let mail;
  try { mail = await require('./crm2campaignctlrds').mailTransport({ colid: a.colid }, { configid: b.configid, mailType: b.mode }); } catch (e) { throw fail(e.message || 'The email configuration does not work'); }
  try {
    for (const regno of regnos) {
      const s = by.get(key(regno)), to = key(s?.email); if (!s) { results.push({ regno, student: regno, status: 'Failed', error: 'Not in this exam' }); continue; }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) { results.push({ regno, student: s.student, status: 'Failed', error: 'No valid email address' }); continue; }
      const mine = { subject: rules.fill(subject, s, r.exam.exam).replace(/[\r\n]+/g, ' '), text: rules.fill(message, s, r.exam.exam) };
      const log = await Log.create({ colid: a.colid, module: 'User', recipienttype: 'Exam payment', recipientid: s.regno, recipientname: s.student, recipientemail: to, subject: mine.subject, body: mine.text, emailconfigid: b.configid, fromemail: mail.from, status: 'Pending', user: a.email });
      try { await mail.transport.sendMail({ from: mail.from, to, ...mine }); log.status = 'Sent'; log.sentat = new Date(); } catch (e) { log.status = 'Failed'; log.error = e.message; }
      await log.save(); results.push({ regno: s.regno, student: s.student, status: log.status, error: log.error });
    }
  } finally { mail.transport.close(); }
  return { results, sent: results.filter(x => x.status === 'Sent').length, failed: results.filter(x => x.status === 'Failed').length };
}));
module.exports = router; module.exports.report = report;
