// Settings > Menu dummy data generator (/settings-menu-dummy-data). Only All and Sysadmin, always for the institution of the login.
const router = require('express').Router(), jwt = require('jsonwebtoken');
const User = require('../Models/user'), Run = require('../Models/menudummyrunds'), S = require('../services/menuDummyData'), R = require('../services/menuDummyRun');
const PATH = '/settings-menu-dummy-data';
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
const view = async run => (run ? { _id: String(run._id), tag: run.tag, status: run.status, program: run.program, step: run.step, done: run.done, error: run.error || '', result: run.result || null, createdBy: run.createdBy, createdAt: run.createdAt, busy: R.state(run), ...await R.choices(run), logins: run.status === 'Completed' ? await S.logins(run) : [] } : null);

router.get('/', handle(async (req, res) => res.json({ run: await view(await Run.findOne({ colid: req.actor.colid }).lean()), steps: S.steps.map(([title, pages]) => ({ title, pages })), menus: [...S.PAGES, ...S.examGroups].map(([group, pages]) => ({ group, pages: pages.length })) })));
router.post('/start', handle(async (req, res) => res.json({ run: await view(await S.start(req.actor)) })));
router.post('/:id/next', handle(async (req, res) => res.json({ run: await view(await R.next(req.actor, req.params.id)) })));
router.post('/:id/abort', handle(async (req, res) => res.json({ run: await view(await R.abort(req.actor, req.params.id)) })));
// Runs again from this step (0 is the first). The page then asks for the steps one by one, as usual.
router.post('/:id/repeat', handle(async (req, res) => res.json({ run: await view(await R.repeat(req.actor, req.params.id, req.body?.step)) })));
router.post('/:id/delete', handle(async (req, res) => {
  const run = await Run.findOne({ _id: req.params.id, colid: req.actor.colid }).lean(); if (!run) return res.status(404).json({ message: 'Dummy data not found' });
  if (req.body?.confirm !== run.tag) return res.status(400).json({ message: `Type ${run.tag} to confirm` });
  res.json({ deleted: await R.remove(run) });
}));
module.exports = router;
