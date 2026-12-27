// Settings > Finance dummy data generator (/settings-finance-dummy-data). Only All and Sysadmin, always for the institution of the login.
const router = require('express').Router(), jwt = require('jsonwebtoken');
const User = require('../Models/user'), Run = require('../Models/finledgerdummyrunds'), S = require('../services/financeDummyData');
const PATH = '/settings-finance-dummy-data';
router.use(async (req, res, next) => {
  try {
    const token = jwt.verify(String(req.get('authorization') || '').replace(/^Bearer\s+/i, ''), process.env.JWT_SECRET);
    if (token.purpose || typeof token.user !== 'string') return res.sendStatus(401);
    const login = await require('../services/linkedInstitutionSession').actor(token); if (!login) return res.sendStatus(401);
    const user = await User.findOne({ _id: login._id, colid: login.authenticationcolid || login.colid }).select('name email role status isdisabled').lean();
    if (!user || user.status === 0 || /^yes$/i.test(user.isdisabled || '') || !/^(All|Sysadmin)$/i.test(user.role)) return res.status(403).json({ message: 'Only users with role All or Sysadmin can generate dummy data' });
    const colid = Number(login.colid);
    if (!/^Sysadmin$/i.test(user.role) && await require('../Models/userPageExclusion').exists({ colid, userid: user._id, role: user.role, denied: PATH })) return res.sendStatus(403);
    req.actor = { ...user, colid }; res.set('Cache-Control', 'no-store'); next();
  } catch { res.status(401).json({ message: 'Please log in again' }); }
});
const handle = fn => async (req, res) => { try { await fn(req, res); } catch (err) { res.status(err.status || (err.name === 'CastError' ? 404 : 400)).json({ message: err.name === 'CastError' ? 'Dummy data not found' : err.message }); } };
const view = run => (run ? { _id: String(run._id), tag: run.tag, status: run.status, financialyear: run.financialyear, existingusers: run.existingusers, existingprograms: run.existingprograms, programs: run.programs, students: run.students.length, staff: run.staff.length, step: run.step, done: run.done, error: run.error || '', result: run.result || null, createdBy: run.createdBy, createdAt: run.createdAt, finishedAt: run.finishedAt || null } : null);

router.get('/', handle(async (req, res) => {
  const { colid } = req.actor, [run, programs, staff, own] = await Promise.all([Run.findOne({ colid }).lean(), S.programs(colid), S.staff(colid), S.own(colid)]);
  res.json({ run: view(run), steps: S.steps.map(([title, pages]) => ({ title, pages })), programs, staff, own, years: S.years(), limit: S.LIMIT });
}));
router.post('/students', handle(async (req, res) => res.json({ students: await S.students(req.actor.colid, req.body || {}) })));
router.post('/start', handle(async (req, res) => res.json({ run: view(await S.start(req.actor, req.body || {})) })));
router.post('/:id/next', handle(async (req, res) => res.json({ run: view(await S.next(req.actor, req.params.id)) })));
router.post('/:id/delete', handle(async (req, res) => {
  const run = await Run.findOne({ _id: req.params.id, colid: req.actor.colid }).lean(); if (!run) return res.status(404).json({ message: 'Dummy data not found' });
  if (req.body?.confirm !== run.tag) return res.status(400).json({ message: `Type ${run.tag} to confirm` });
  // A step normally takes seconds; one still marked busy after 5 minutes was cut off by a server restart.
  if (run.busyAt && Date.now() - new Date(run.busyAt) < 300000) return res.status(409).json({ message: 'A step is still running. Try again in a moment.' });
  res.json({ deleted: await S.remove(run) });
}));
module.exports = router;
