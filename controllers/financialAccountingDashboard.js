// Financial Accounting Dashboard (/financial-accounting-dashboard): home figures, account drill-down, bank reconciliation,
// fee posting and refunds. Statements, vouchers, budgets and cost pages use /api/v2/fin-ledger.
const router = require('express').Router(), finance = require('./finLedger'), handle = finance.wrap;
const Record = require('../Models/finledgerds'), contract = require('../services/finLedgerContract'), engine = require('../services/finLedgerEngine'), validation = require('../services/finLedgerValidation');
const Bank = require('../services/finBankRecon'), Fees = require('../services/finFeePosting'), { fail } = require('../services/finLedgerStore');
router.use((req, res, next) => { req.params = { module: 'desk', view: 'dashboard' }; return finance.guard(req, res, next); });
const col = req => req.actor.colid, text = v => String(v ?? '').trim();

router.post('/summary', handle(async (req, res) => {
  const colid = col(req), data = await finance.loadAll(colid), input = validation.checkReportInput({ financialyear: text(req.body?.financialyear) });
  data.audit = await require('../Models/finledgerauditds').find({ colid }).select('-before -after').sort({ date: -1 }).limit(5000).lean(); data.audit.reverse();
  const [banks, fees] = await Promise.all([Bank.overview(colid, data.accounts), Fees.overview(colid)]), year = engine.dashboard('fa', data, input).period.financialyear;
  const pl = engine.report('fa', 'profit-loss', data, { financialyear: year });
  const years = [...new Set([year, engine.fyOf(engine.today()), ...data.vouchers.map(v => v.financialyear), ...data.budgets.map(b => b.financialyear)].filter(Boolean))].sort().reverse();
  const pages = module => { const m = contract.modules[module]; return { titles: { ...Object.fromEntries(Object.entries(m.setup).map(([v, k]) => [v, contract.kinds[k].title])), ...m.reports }, setup: Object.keys(m.setup) }; };
  res.json({ financialyear: year, years, pages: { fa: pages('fa'), budget: pages('budget'), cost: pages('cost') }, fa: engine.dashboard('fa', data, input), budget: engine.dashboard('budget', data, input), cost: engine.dashboard('cost', data, input), result: pl.totals, banks, fees,
    accounts: data.accounts.map(a => ({ code: a.code, name: a.name, nature: a.nature, subtype: a.subtype, active: a.active })), costcentres: data.costcentres.map(c => ({ code: c.code, name: c.name, active: c.active })), parties: data.parties.map(p => ({ code: p.code, name: p.name, active: p.active })), department: [...new Set(data.costcentres.map(c => c.department).filter(Boolean))].sort() });
}));
// One account: its vouchers in the period with a running balance.
router.post('/ledger', handle(async (req, res) => {
  const colid = col(req), code = text(req.body?.account), input = validation.checkReportInput({ financialyear: text(req.body?.financialyear), from: text(req.body?.from), to: text(req.body?.to) }), p = engine.period(input);
  const account = (await Record.findOne({ colid, kind: 'account', void: false, 'data.code': code }).lean())?.data; if (!account) throw fail('Account not found', 404);
  const ie = ['Income', 'Expenditure'].includes(account.nature), rows = (await Record.find({ colid, kind: 'voucher', void: false, 'data.lines.account': code, 'data.date': { $lte: p.to, ...(ie ? { $gte: p.fyStart } : {}) } }).lean()).flatMap(v => v.data.lines.filter(l => l.account === code).map((l, i) => ({ id: `${v._id}-${i}`, voucherid: String(v._id), date: v.data.date, voucherno: v.data.voucherno, vouchertype: v.data.vouchertype, narration: v.data.narration || '', reference: v.data.reference || '', party: l.party || '', debit: engine.r2(l.debit), credit: engine.r2(l.credit) }))).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.voucherno.localeCompare(b.voucherno, undefined, { numeric: true })));
  let running = ie ? 0 : engine.opening(account); for (const r of rows) if (r.date < p.from) running = engine.r2(running + r.debit - r.credit);
  const opening = running, inside = rows.filter(r => r.date >= p.from); for (const r of inside) { running = engine.r2(running + r.debit - r.credit); r.balance = running; }
  res.json({ account, period: p, opening, closing: running, rows: inside });
}));
router.get('/voucher/:id', handle(async (req, res) => {
  const v = /^[a-f\d]{24}$/i.test(req.params.id) && await Record.findOne({ _id: req.params.id, colid: col(req), kind: 'voucher', void: false }).lean(); if (!v) throw fail('Voucher not found', 404);
  const names = new Map((await Record.find({ colid: col(req), kind: 'account', void: false, 'data.code': { $in: v.data.lines.map(l => l.account) } }).lean()).map(a => [a.data.code, a.data.name]));
  res.json({ ...v.data, _id: String(v._id), createdBy: v.createdBy, createdAt: v.createdAt, lines: v.data.lines.map(l => ({ ...l, accountname: names.get(l.account) || '' })) });
}));

router.post('/bank/view', handle(async (req, res) => res.json(await Bank.view(col(req), req.body?.account, text(req.body?.to)))));
router.post('/bank/auto', handle(async (req, res) => res.json({ rows: await Bank.auto(col(req), req.body?.account, req.body?.days) })));
router.post('/bank/match', handle(async (req, res) => res.json({ matched: await Bank.match(req.actor, req.body?.account, req.body?.pairs) })));
router.post('/bank/unmatch', handle(async (req, res) => res.json({ lines: await Bank.unmatch(req.actor, req.body?.account, req.body?.matchid) })));
router.post('/bank/record', handle(async (req, res) => res.json(await Bank.record(req.actor, req.body?.lineid, req.body || {}, v => finance.normalize(req, 'voucher', v)))));
router.post('/bank/finish', handle(async (req, res) => res.json(await Bank.finish(req.actor, req.body?.account, req.body))));
router.post('/bank/reopen', handle(async (req, res) => res.json({ date: await Bank.reopen(req.actor, req.body?.account) })));

router.post('/fees/preview', handle(async (req, res) => res.json(await Fees.preview(col(req), req.body))));
router.post('/fees/post', handle(async (req, res) => res.json(await Fees.post(req.actor, req.body))));
router.get('/fees/runs', handle(async (req, res) => res.json({ rows: await Fees.runs(col(req)) })));
router.post('/fees/undo', handle(async (req, res) => res.json(await Fees.undo(req.actor, req.body?.run))));
router.get('/refunds', handle(async (req, res) => res.json(await Fees.refunds(col(req)))));
module.exports = router;
