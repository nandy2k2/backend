// Settings > Ayurveda exam dummy data generator (/settings-ayurveda-exam-dummy-data). Only All and Sysadmin, always for the institution of the login.
const router = require('express').Router(), jwt = require('jsonwebtoken');
const User = require('../Models/user'), Run = require('../Models/ayurvedadummyrunds'), S = require('../services/ayurvedaDummyData');
const PATH = '/settings-ayurveda-exam-dummy-data';
router.use(async (req, res, next) => {
  try {
    const token = jwt.verify(String(req.get('authorization') || '').replace(/^Bearer\s+/i, ''), process.env.JWT_SECRET);
    if (token.purpose || typeof token.user !== 'string') return res.sendStatus(401);
    const login = await require('../services/linkedInstitutionSession').actor(token);
    if (!login) return res.sendStatus(401);
    const user = await User.findOne({ _id: login._id, colid: login.authenticationcolid || login.colid }).select('name email role status isdisabled').lean();
    if (!user || user.status === 0 || /^yes$/i.test(user.isdisabled || '') || !/^(All|Sysadmin)$/i.test(user.role)) return res.status(403).json({ message: 'Only users with role All or Sysadmin can generate dummy data' });
    const colid = Number(login.colid);
    if (!/^Sysadmin$/i.test(user.role) && await require('../Models/userPageExclusion').exists({ colid, userid: user._id, role: user.role, denied: PATH })) return res.sendStatus(403);
    req.actor = { ...user, colid }; res.set('Cache-Control', 'no-store'); next();
  } catch { res.status(401).json({ message: 'Please log in again' }); }
});
const handle = fn => async (req, res) => { try { await fn(req, res); } catch (err) { res.status(err.status || (err.name === 'CastError' ? 404 : 400)).json({ message: err.name === 'CastError' ? 'Dummy data not found' : err.message }); } };
const view = async (run, actor) => (run ? { _id: String(run._id), tag: run.tag, status: run.status, program: run.program, students: run.students, staff: run.staff, step: run.step, done: run.done, error: run.error || '', result: run.result || null, createdBy: run.createdBy, createdAt: run.createdAt, finishedAt: run.finishedAt || null, busy: !!run.busyAt, logins: run.status === 'Completed' ? await S.logins(run, actor) : [] } : null);

router.get('/', handle(async (req, res) => {
  const { colid } = req.actor, [run, { staff, students }] = await Promise.all([Run.findOne({ colid }).lean(), S.people(colid)]);
  res.json({ run: await view(run, req.actor), steps: S.steps.map(([title, pages]) => ({ title, pages })), staff: staff.map(u => ({ name: u.name || u.email, email: String(u.email).trim(), role: u.role })), students: students.map(s => ({ name: s.name, regno: s.regno, program: s.program || '' })), suggested: await S.suggest(colid, staff, req.actor) });
}));
router.post('/start', handle(async (req, res) => res.json({ run: await view(await S.start(req.actor, req.body?.examiners), req.actor) })));
router.post('/:id/next', handle(async (req, res) => res.json({ run: await view(await S.next(req.actor, req.params.id), req.actor) })));
router.post('/:id/delete', handle(async (req, res) => {
  const run = await Run.findOne({ _id: req.params.id, colid: req.actor.colid }).lean();
  if (!run) return res.status(404).json({ message: 'Dummy data not found' });
  if (req.body?.confirm !== run.tag) return res.status(400).json({ message: `Type ${run.tag} to confirm` });
  // A step normally takes seconds; one that is still marked busy after 5 minutes was cut off by a server restart.
  if (run.busyAt && Date.now() - new Date(run.busyAt) < 300000) return res.status(409).json({ message: 'A step is still running. Try again in a moment.' });
  res.json({ deleted: await S.remove(run) });
}));
module.exports = router;
