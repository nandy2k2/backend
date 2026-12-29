const router = require('express').Router();
const jwt = require('jsonwebtoken');
const User = require('../Models/user'), T = require('../services/institutionTransfer');
const escape = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
router.use(async (req, res, next) => {
  try {
    const identity = jwt.verify(String(req.get('authorization') || '').replace(/^Bearer\s+/i, ''), process.env.JWT_SECRET);
    const actor = await require('../services/linkedInstitutionSession').actor(identity);
    if (!actor || !/^(All|Sysadmin|Super\s*admin)$/i.test(actor.role)) return res.status(403).json({ message: 'Super administrator access required' });
    if (req.body.password !== 'Pablo1803') return res.status(403).json({ message: 'Incorrect access password' });
    req.actor = actor;
    next();
  } catch { res.status(401).json({ message: 'Please log in again' }); }
});
const run = fn => async (req, res) => { try { res.json(await fn(req)); } catch (err) { res.status(err.status || 400).json({ message: err.code === 11000 ? 'This username already exists in this institution' : err.message }); } };
router.post('/summary', run(req => T.summary(req.actor)));
router.post('/search', run(async req => {
  const email = String(req.body.email || '').trim();
  if (!email || !email.includes('@')) throw Error('Enter a valid email');
  const rows = await User.find({ email: new RegExp(`^${escape(email)}$`, 'i') }).select(T.FIELDS).lean(), place = await T.names(rows.map(r => r.colid));
  return { rows: rows.map(r => ({ ...r, institutionname: place.get(Number(r.colid)) || '', self: String(r._id) === String(req.actor._id) })), targetcolid: req.actor.colid };
}));
router.post('/move', run(async req => {
  const [u] = await T.transfer(req.actor, [{ id: req.body.userid, oldcolid: req.body.oldcolid }], 'Single');
  return { message: `${u.name} is now in this institution` };
}));
// Bulk: check reads the Excel rows; transfer moves up to 200 checked users in one transaction.
router.post('/bulk/check', run(req => T.check(req.actor, req.body.rows)));
router.post('/bulk/transfer', run(async req => {
  const items = Array.isArray(req.body.rows) ? req.body.rows : []; await T.transfer(req.actor, items, 'Bulk');
  return { results: items.map(r => ({ rowNumber: r.rowNumber, username: r.username, name: r.name, status: 'Saved' })) };
}));
module.exports = router;
