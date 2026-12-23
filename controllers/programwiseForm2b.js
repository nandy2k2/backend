// Programwise form 2b: same rules as Programwise form 2a, but only the form matched to the chosen exam and exam code.
// The student always comes from the login, never from the request.
const router = require('express').Router(), jwt = require('jsonwebtoken');
const User = require('../Models/user'), session = require('../services/linkedInstitutionSession'), exam = require('./conductexamformctlrds');
router.use(async (req, res, next) => {
  let id; try { id = jwt.verify(String(req.get('authorization') || '').replace(/^Bearer\s+/i, ''), process.env.JWT_SECRET); if (id.purpose) throw Error(); } catch { return res.status(401).json({ message: 'Please log in again' }); }
  try {
    const actor = await session.actor(id);
    const student = actor && await User.findOne({ colid: actor.colid, email: actor.email, role: /^Student$/i }).select('regno').lean();
    if (!student?.regno) return res.status(403).json({ message: 'This page is only for students with a registration number' });
    req.student = { colid: actor.colid, regno: student.regno }; res.set('Cache-Control', 'no-store'); next();
  } catch (e) { res.status(401).json({ message: 'Please log in again' }); }
});
router.get('/context', (req, res) => { Object.assign(req.query, req.student, { examFine: 'Yes', singleSubmission: 'Yes' }); req.matchExamForm = true; return exam.studentContext(req, res); });
router.post('/submit', (req, res) => { req.body = { ...req.body, ...req.student, preapproved: 'No' }; Object.assign(req, { matchExamForm: true, programwiseExamFine: true, singleSubmissionLock: true }); return exam.submitStudentExamForm(req, res); });
module.exports = router;
