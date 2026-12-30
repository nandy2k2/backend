// Fees receipt settings, mounted at /api/v2/fee-receipt-settings. colid and the user come from the login token.
const router = require('express').Router(), jwt = require('jsonwebtoken'), User = require('../Models/user'), S = require('../services/feeReceiptSettings');
const { canOpen } = require('../services/crm2PageAccess'), PAGE = '/fee-receipt-settings';
const run = fn => async (req, res) => { res.set('Cache-Control', 'no-store'); try { res.json(await fn(req)); } catch (e) { if (!e.status) console.error('Fees receipt settings', e); res.status(e.status || 500).json({ message: e.status ? e.message : 'Something went wrong. Try again.', errors: e.errors }); } };
router.use(async (req, res, next) => {
  try {
    const t = jwt.verify(String(req.get('authorization') || '').replace(/^Bearer\s+/i, ''), process.env.JWT_SECRET), colid = Number(t.colid); if (!t.user || !colid) throw Error();
    req.actor = await User.findOne({ colid, email: t.user }).select('colid email name role').lean(); if (!req.actor) throw Error(); next();
  } catch { res.status(401).json({ message: 'Please log in again' }); }
});
// Any logged-in user of the institution, students included: only what is printed on a receipt.
router.get('/view', run(req => S.forReceipt(req.actor.colid)));
router.use(async (req, res, next) => { try { if (/^Student$/i.test(req.actor.role || '') || !await canOpen(req.actor, [PAGE, '/fees-dashboard-admin'])) return res.status(403).json({ message: 'You do not have access to Fees receipt settings. Ask your administrator to allow it in Menu access.' }); next(); } catch (e) { next(e); } });
router.get('/', run(req => S.forAdmin(req.actor.colid)));
router.post('/save', run(async req => ({ message: 'Saved', data: await S.save(req.actor, req.body?.part, req.body?.value, req.body?.scope) })));
module.exports = router;
