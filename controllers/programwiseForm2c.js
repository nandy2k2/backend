// Programwise form 2c: a copy of Programwise form 2b. Only the remedial (supplementary) fee differs: it is the Supplementary fee
// of the selected exam code for the same course code (services/selectedExamFee.js). The server sets it again on submit.
// The student always comes from the login, never from the request.
const router = require('express').Router(), jwt = require('jsonwebtoken');
const User = require('../Models/user'), session = require('../services/linkedInstitutionSession'), exam = require('./conductexamformctlrds');
const Exam = require('../Models/conductexamds'), Marks = require('../Models/examinationmodel2marksds'), selectedExamFee = require('../services/selectedExamFee');
const text = value => String(value ?? '').trim(), typeOf = value => /^Supplementary$/i.test(text(value)) ? 'Supplementary' : 'Regular';
router.use(async (req, res, next) => {
  let id; try { id = jwt.verify(String(req.get('authorization') || '').replace(/^Bearer\s+/i, ''), process.env.JWT_SECRET); if (id.purpose) throw Error(); } catch { return res.status(401).json({ message: 'Please log in again' }); }
  try {
    const actor = await session.actor(id);
    const student = actor && await User.findOne({ colid: actor.colid, email: actor.email, role: /^Student$/i }).select('regno programcode semester').lean();
    if (!student?.regno) return res.status(403).json({ message: 'This page is only for students with a registration number' });
    req.student = { colid: actor.colid, regno: student.regno }; req.profile = student; res.set('Cache-Control', 'no-store'); next();
  } catch (e) { res.status(401).json({ message: 'Please log in again' }); }
});
router.get('/context', (req, res) => {
  Object.assign(req.query, req.student, { examtype: typeOf(req.query.examtype), examFine: 'Yes', singleSubmission: 'Yes' }); delete req.query.mode;
  Object.assign(req, { matchExamForm: true, selectedExamFee });
  return exam.studentContext(req, res);
});
router.post('/submit', async (req, res) => {
  try {
    const body = req.body = { ...req.body, ...req.student, examtype: typeOf(req.body?.examtype), preapproved: 'No' };
    if (body.examtype === 'Supplementary' && Array.isArray(body.courses)) {
      const scope = { colid: req.student.colid, academicyear: text(body.academicyear), examcode: text(body.examcode) };
      const master = await Exam.findOne(scope).select('examname semester').lean();
      const semester = text(master?.semester) || text(req.profile.semester);
      // Course names come from the failed marks, the same list the form shows, never from the browser.
      const failed = await Marks.find({ colid: scope.colid, academicyear: scope.academicyear, programcode: req.profile.programcode, semester, regno: req.student.regno, status: 'Fail' }).select('course coursecode').lean();
      const rows = await selectedExamFee.rowsFor({ colid: scope.colid, coursecodes: failed.map(row => row.coursecode) });
      const names = new Map(); failed.forEach(row => { if (!names.has(text(row.coursecode))) names.set(text(row.coursecode), text(row.course)); });
      if (body.courses.some(row => !names.has(text(row?.coursecode)))) return res.status(400).json({ message: 'A selected course is not in your failed courses for this exam. Load the form again.' });
      body.courses = body.courses.map(({ feenote, ...row }) => { const course = names.get(text(row.coursecode)); return { ...row, course, fee: selectedExamFee.pick(rows, { academicyear: scope.academicyear, examcode: scope.examcode, exam: master?.examname, course, coursecode: row.coursecode, programcode: req.profile.programcode }).fee }; });
    }
    Object.assign(req, { matchExamForm: true, programwiseExamFine: true, singleSubmissionLock: true });
    return await exam.submitStudentExamForm(req, res);
  } catch (e) { res.status(500).json({ message: 'Unable to submit exam form' }); }
});
module.exports = router;
