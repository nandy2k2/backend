// Faculty dashboard 3 > My payslips and Form 16, mounted at /api/v2/my-payslip. Every answer is about the person who is logged in; no employee id is ever taken from the request.
const express = require('express'), router = express.Router(), jwt = require('jsonwebtoken'), User = require('../Models/user'), { Slip } = require('../Models/payrolldashboardds');
const { canOpen } = require('../services/crm2PageAccess'), D = require('../services/payrollPaperData'), R = require('../services/payrollRules'), T = require('../services/payrollTax'), S = require('../services/payrollStatutory'), { file } = require('./payrollPapers'), { text, key } = R, { fail } = D;
const send = (res, e) => { const status = e.status || 500; if (status === 500) console.error('My payslip', e); res.status(status).json({ message: status === 500 ? 'Something went wrong. Please try again.' : e.message }); };
router.use(async (req, res, next) => {
  try {
    let id; try { id = jwt.verify(text(req.get('authorization')).replace(/^Bearer\s+/i, ''), process.env.JWT_SECRET); } catch { return res.status(401).json({ message: 'Please log in again' }); }
    const a = id.user && Number(id.colid) ? await User.findOne({ colid: Number(id.colid), email: S.exact(id.user) }).select('colid name email role').lean() : null; if (!a || /^student$/i.test(a.role)) return res.status(403).json({ message: 'Staff login required' });
    if (!await canOpen(a, ['/faculty-dashboard-3', '/my-salary-tax'])) return res.status(403).json({ message: 'You do not have access to this page. Ask your administrator to allow it in Menu access.' }); req.actor = a; req.empid = key(a.email); res.set('Cache-Control', 'no-store'); return next();
  } catch (e) { return send(res, e); }
});
const mine = (req, more) => Slip.find({ colid: req.actor.colid, empid: req.empid, status: 'Processed', ...more }).sort({ period: -1 });
router.get('/home', async (req, res) => {
  try {
    const all = await mine(req).select('period gross deductions net paid paydate payrunid lines').lean(), slips = all.filter(D.released), years = [...new Set(all.map(s => T.taxYearOf(s.period)))].filter(T.yearOk);
    res.json({ employee: req.actor.name, waiting: all.filter(s => !D.released(s)).map(s => R.periodOf(s.period).label), slips: slips.map(s => ({ period: s.period, label: R.periodOf(s.period).label, taxyear: T.taxYearOf(s.period), gross: s.gross, deductions: s.deductions, net: s.net, paydate: s.paydate || '', lines: s.lines.map(l => ({ item: l.item, type: l.type, amount: l.amount })) })), years: years.map(ty => { const own = all.filter(s => T.taxYearOf(s.period) === ty); return { taxyear: ty, certificate: T.forms(ty).certificate, old: T.forms(ty).oldcertificate, months: own.length, gross: R.sum(own, s => s.gross), tds: R.sum(own.flatMap(s => s.lines.filter(l => l.type === 'Deduction' && T.isTds(l.item))), l => l.amount), over: R.today() > T.endOf(ty) }; }) });
  } catch (e) { send(res, e); }
});
router.get('/payslip', async (req, res) => { try { const p = R.periodOf(req.query.period); if (!p) throw fail('Choose the month'); const s = await mine(req, { period: p.period }).lean(); if (!s.length) throw fail(`No salary of ${p.label} is processed for you`, 404); if (!D.released(s[0])) throw fail(`The salary of ${p.label} is not paid yet. The payslip comes after that.`, 409); file(res, `Payslip_${p.period}.pdf`, await D.slipPdf(req.actor.colid, s)); } catch (e) { send(res, e); } });
router.get('/form16', async (req, res) => { try { const ty = text(req.query.taxyear); if (!T.yearOk(ty)) throw fail('Choose the tax year'); const d = await D.certificate(req.actor.colid, req.empid, ty, req.actor.name); file(res, `${d.forms.certificate.replace(' ', '')}_${ty}.pdf`, await D.certificatePdf(req.actor.colid, [d])); } catch (e) { send(res, e); } });
module.exports = router;
