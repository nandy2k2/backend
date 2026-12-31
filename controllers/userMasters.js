// User management dashboard > Masters, mounted at /api/v2/user-masters. colid and the user come from the login token.
const router = require('express').Router(), jwt = require('jsonwebtoken'), User = require('../Models/user'), S = require('../services/userMasters');
const { canOpen } = require('../services/crm2PageAccess'), PAGE = '/user-management-dashboard', exact = v => new RegExp(`^${String(v || '').trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
const run = fn => async (req, res) => { try { res.json(await fn(req, req.actor)); } catch (e) { const twice = e.code === 11000; if (!e.status && !twice) console.error('Masters', e); res.status(e.status || (twice ? 409 : 500)).json({ message: twice ? 'This was just added by someone else. Refresh the page.' : e.status ? e.message : 'Something went wrong. Try again.', errors: e.errors }); } };
router.use(async (req, res, next) => {
  try {
    let id; try { id = jwt.verify(String(req.get('authorization') || '').replace(/^Bearer\s+/i, ''), process.env.JWT_SECRET); } catch { return res.status(401).json({ message: 'Please log in again' }); }
    const a = id.user && Number(id.colid) ? await User.findOne({ colid: Number(id.colid), email: exact(id.user) }).select('colid name email role').lean() : null;
    if (!a || /^student$/i.test(a.role)) return res.status(403).json({ message: 'Staff login required' });
    if (!await canOpen(a, [PAGE])) return res.status(403).json({ message: 'You do not have access to the User management dashboard. Ask your administrator to allow it in Menu access.' });
    req.actor = a; res.set('Cache-Control', 'no-store'); next();
  } catch (e) { console.error('Masters', e); res.status(500).json({ message: 'Something went wrong. Try again.' }); }
});
router.get('/summary', run((req, a) => S.summary(Number(a.colid))));
router.get('/list/:kind', run((req, a) => S.list(Number(a.colid), req.params.kind)));
router.post('/save', run((req, a) => S.save(a, req.body)));
router.post('/active', run((req, a) => S.setActive(a, req.body)));
router.post('/delete', run((req, a) => S.remove(a, req.body)));
router.post('/upload/check', run(async (req, a) => ({ rows: await S.checkRows(Number(a.colid), req.body?.kind, req.body?.rows) })));
router.post('/upload', run(async (req, a) => ({ results: await S.upload(a, req.body?.kind, req.body?.rows) })));
module.exports = router;
