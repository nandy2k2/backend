// Student login > Fees payment > Pay fees online 2 with credit, Pay fees Cashfree with credit (/api/v2/student-fee-credit).
// The student always comes from the login token. Amounts come from the ledger, never from the page. Only past due fees can be paid.
const router = require('express').Router(), jwt = require('jsonwebtoken'), User = require('../Models/user'), Ledger = require('../Models/ledgerstud'), Qr = require('../Models/counterqrpaymentds'), Credit = require('../Models/creditledgerds'), Receipt = require('../Models/counterfee2transactionds'), DateSetup = require('../Models/feesdatesetupds');
const { run, receiptOf } = require('./counterQrPayment'), P = require('../services/counterQrPayment'), C = require('../services/creditLedger'), F = require('../services/feesCollection'), Make = require('../services/ledgerFromStructure');
const text = v => (typeof v === 'string' || typeof v === 'number' ? String(v).trim() : ''), low = v => text(v).toLowerCase(), { fail, paise } = C, PATHS = { online: '/student-pay-fees-credit', cashfree: '/student-pay-fees-cashfree-credit' };
router.use(run2);
async function run2(req, res, next) {
  res.set('Cache-Control', 'no-store');
  try {
    let id; try { id = jwt.verify(text(req.get('authorization')).replace(/^Bearer\s+/i, ''), process.env.JWT_SECRET); if (id.purpose || !id.user || !Number(id.colid)) throw Error(); } catch { return res.status(401).json({ message: 'Please log in again' }); }
    const s = await User.findOne({ colid: Number(id.colid), email: Make.exact(id.user), role: /^student$/i }).lean(); if (!s) return res.status(403).json({ message: 'This page is for students. Log in as a student.' });
    if (!text(s.regno)) return res.status(400).json({ message: 'Your registration number is not set. Please contact the office.' });
    req.student = s; req.colid = Number(s.colid); req.actor = { colid: Number(s.colid), email: s.email, name: s.name }; next();
  } catch (e) { console.error('Student fee credit', e.message); res.status(500).json({ message: 'Something went wrong. Please try again.' }); }
}
const isFine = l => /^fine:/.test(text(l.feeid)), gone = { feetransferretired: { $ne: true } };
// The last moment of today in India, so a fee is payable from its due date.
const endOfToday = () => new Date(+F.toDate(F.todayIndia()) + 86400000 - 1);
const item = l => ({ _id: String(l._id), feeitem: l.feeitem, feegroup: l.feegroup, academicyear: l.academicyear, semester: l.semester, programcode: l.programcode, duedate: l.duedate ? F.dayKey(l.duedate) : '', amount: Number(l.amount) || 0, paid: Number(l.paid) || 0, concession: Number(l.concession) || 0, balance: Number(l.balance) || 0, isfine: isFine(l) });
// Creates the present semester's ledger when it is missing and its last date has come, then brings late fines up to date.
async function refresh(s, actor) {
  const colid = Number(s.colid), today = F.todayIndia(), scope = { academicyear: text(s.academicyear), programcode: text(s.programcode), semester: text(s.semester) }, out = { created: 0, upcoming: null, message: '' };
  if (Object.values(scope).some(v => !v)) out.message = 'Your academic year, program or semester is not set, so new fees cannot be prepared. Please contact the office.';
  else if (!(await Make.existing(colid, s, scope)).length) {
    const setup = await Make.setupFor(colid, scope), due = setup ? F.dayKey(setup.enddate) : '', p = await Make.plan(colid, s, scope, { gender: true, quota: true });
    if (p.conflicts.length) { console.error('Student fees', colid, s.regno, Make.conflictText(p.conflicts, s)); out.message = 'Your fees for this semester are not ready yet. Ask the office to check your fee category, gender and quota.'; }
    else if (p.fees.length && due && due <= today) out.created = (await Make.ensure(colid, s, scope, { gender: true, quota: true }, actor, setup)).created;
    else if (p.fees.length) out.upcoming = { ...scope, duedate: due, total: p.total, fees: p.fees.map(f => ({ feeitem: f.feeeitem, amount: f.amount })) };
  }
  const setups = await DateSetup.find({ colid, enddate: { $lte: endOfToday() } }).lean(), dues = await Ledger.aggregate([{ $match: { colid, regno: s.regno, balance: { $gt: 0 }, duedate: { $lte: endOfToday() }, feetransferretired: { $ne: true } } }, { $group: { _id: { y: '$academicyear', p: '$programcode', m: '$semester' } } }]);
  for (const { _id: d } of dues) { const setup = setups.find(x => low(x.academicyear) === low(d.y) && low(x.programcode) === low(d.p) && low(x.semester) === low(d.m)); if (setup) await Make.refreshFine(colid, s, { academicyear: d.y, programcode: d.p, semester: d.m }, setup, today, actor); }
  return out;
}
const openQ = s => ({ colid: Number(s.colid), regno: s.regno, kind: { $ne: 'Credit' }, $or: [{ status: 'Waiting', expiresAt: { $gt: new Date() } }, { status: { $in: ['Paid', 'Review'] } }] });
const pay = r => ({ token: r.channel === 'Student' ? r.token : '', status: P.statusOf(r), amount: r.amount, credit: r.creditamount || 0, gateway: P.NAMES[r.gateway], items: r.items.map(i => i.feeitem), expiresAt: r.expiresAt, at: r.createdAt, transactionid: r.status === 'Posted' ? r.transactionid : '', counter: r.channel !== 'Student' });
router.get('/home', run(async (req, res) => {
  const s = req.student, colid = req.colid; await P.sweep(colid, { regno: s.regno });
  const made = await refresh(s, req.actor), [all, credits, gateways, open, recent, institution] = await Promise.all([Ledger.find({ colid, regno: s.regno, balance: { $gt: 0 }, ...gone }).sort({ duedate: 1, feeitem: 1 }).lean(), Credit.find({ colid, ...C.whoseQuery(C.ofStudent(s)), status: { $ne: 'Cancelled' } }).sort({ createdAt: -1 }).limit(100).lean(), P.gateways(colid, s.programcode), Qr.find(openQ(s)).sort({ createdAt: -1 }).lean(), Receipt.find({ colid, regno: s.regno, cancelled: { $ne: true } }).select('transactionid receiptno totalpaid paymode paiddate createdAt').sort({ createdAt: -1 }).limit(8).lean(), require('../Models/insdetails').findOne({ colid }).select('institutionname logolink').lean()]);
  const end = endOfToday(), due = all.filter(l => l.duedate && new Date(l.duedate) <= end), later = all.filter(l => l.duedate && new Date(l.duedate) > end), undated = all.filter(l => !l.duedate);
  res.json({ ...made, today: F.todayIndia(), student: { name: s.name, regno: s.regno, photo: s.photo || '', program: s.program, programcode: s.programcode, academicyear: s.academicyear, semester: s.semester, quota: s.quota || '', gender: s.gender || '' }, institution: institution || {}, due: due.map(item), later: later.map(item), undated: undated.map(item), gateways,
    credit: credits.reduce((t, r) => t + C.freeOf(r), 0) / 100, credits: credits.map(r => ({ creditno: r.creditno, feeitem: r.feeitem, source: r.source, amount: r.amount, used: r.used || 0, balance: r.balance, free: C.freeOf(r) / 100, status: r.status, date: r.datepaid })), open: open.map(pay), receipts: recent.map(({ _id, ...r }) => r) });
}));
router.post('/pay', run(async (req, res) => {
  const s = req.student, colid = req.colid, b = req.body || {}, page = Object.hasOwn(PATHS, b.page) ? b.page : ''; if (!page) throw fail('Reload the page and try again');
  const ids = [...new Set((Array.isArray(b.ids) ? b.ids : []).map(text))]; if (!ids.length) throw fail('Select at least one fee'); if (ids.length > 100 || ids.some(i => !/^[a-f\d]{24}$/i.test(i))) throw fail('Select valid fees');
  const rows = await Ledger.find({ _id: { $in: ids }, colid, regno: s.regno, balance: { $gt: 0 }, duedate: { $lte: endOfToday() }, ...gone }).lean(); if (rows.length !== ids.length) throw fail('A selected fee is already paid or not due yet. Refresh the page.', 409);
  const items = ids.map(id => rows.find(l => String(l._id) === id)).map(l => ({ id: String(l._id), amount: paise(l.balance) / 100 })), totalP = items.reduce((t, i) => t + paise(i.amount), 0); if (totalP !== paise(b.total)) throw fail('The amount to pay has changed. Refresh the page.', 409);
  await P.sweep(colid, { regno: s.regno });
  const open = await Qr.findOne({ $and: [openQ(s), { 'items.ledgerid': { $in: ids } }] }).lean(); if (open) throw fail(open.status === 'Waiting' ? 'A payment for one of these fees is already open. Continue it or cancel it first.' : 'A payment for one of these fees was received and is being checked. Please contact the office.', 409);
  const { creditP } = C.splitCredit(items.map(i => ({ paise: paise(i.amount) })), b.credit || 0), body = { studentid: String(s._id), items, credit: creditP / 100, remarks: 'Paid from student login' };
  if (creditP === totalP) { const out = await C.payFees(req.actor, { ...body, paiddate: '' }); return res.json({ paid: true, transactionid: out.credit.transactionid, credit: out.creditused }); }
  if (totalP - creditP < 100) throw fail('The online amount must be at least ₹1. Use a little less credit.');
  if (page === 'cashfree' && b.gateway !== 'cashfree') throw fail('This page pays through Cashfree only');
  const row = await P.create(req.actor, { ...body, gateway: b.gateway, minutes: 30, origin: b.origin }, { channel: 'Student', returnpath: PATHS[page] });
  res.json({ paid: false, ...await begin(row, req) });
}));
async function begin(row, req) { const { row: r, ...go } = await P.start(row, req); return { token: row.token, ...go, ...(go.sessionid || go.paymenturl ? {} : { payment: pay(r) }) }; }
const own = async req => { const t = text(req.params.token), row = /^[a-f\d]{64}$/.test(t) && await Qr.findOne({ token: t, colid: req.colid, regno: req.student.regno, channel: 'Student' }).lean(); if (!row) throw fail('Payment not found', 404); return row; };
router.post('/payment/:token/check', run(async (req, res) => res.json({ data: pay(await P.refresh(await own(req), true)) })));
router.post('/payment/:token/continue', run(async (req, res) => res.json(await begin(await own(req), req))));
router.post('/payment/:token/cancel', run(async (req, res) => res.json({ data: pay(await P.cancel(await own(req), req.actor)) })));
router.get('/receipt/:id', run(async (req, res) => { if (!await Receipt.exists({ colid: req.colid, regno: req.student.regno, transactionid: text(req.params.id) })) throw fail('Receipt not found', 404); res.json(await receiptOf(req.colid, req.params.id)); }));
module.exports = router;
