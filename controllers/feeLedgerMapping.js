// Fees dashboard admin > Ledger mapping (/api/v2/fee-structure-dashboard/ledger-mapping, behind that page's guard).
const router = require('express').Router(), M = require('../services/feeLedgerMapping'), { run } = require('./admissionFees');
router.get('/summary', run(async (req, res) => res.json(await M.summary(req.colid))));
router.get('/coverage', run(async (req, res) => res.json(await M.coverage(req.colid))));
router.post('/save', run(async (req, res) => res.json(await M.save(req.actor, req.body))));
router.post('/copy', run(async (req, res) => res.json(await M.copy(req.actor, req.body))));
router.post('/upload-check', run(async (req, res) => res.json({ rows: await M.checkRows(req.colid, req.body?.rows) })));
router.post('/upload', run(async (req, res) => res.json({ results: await M.upload(req.actor, req.body?.rows) })));
router.post('/analyse', run(async (req, res) => res.json(await M.analyse(req.colid, req.body))));
router.post('/post', run(async (req, res) => res.json(await M.post(req.actor, req.body))));
router.get('/history', run(async (req, res) => res.json({ rows: await M.runs(req.colid) })));
router.post('/undo', run(async (req, res) => res.json(await M.undo(req.actor, req.body?.run))));
// A new ledger in the chart of accounts, with the same checks as Financial Accounting.
router.post('/account', run(async (req, res) => {
  const Record = require('../Models/finledgerds'), Audit = require('../Models/finledgerauditds'), { actorName } = require('../services/finLedgerStore'), who = actorName(req.actor), b = req.body || {};
  const data = await require('./finLedger').normalize(req, 'account', { code: b.code, name: b.name, nature: b.nature, subtype: b.subtype, group: b.group, cashflow: 'Operating', opening: 0, openingtype: 'Dr', active: 'Yes' });
  const row = await Record.create({ colid: req.colid, module: 'fa', kind: 'account', key: data.code.toLowerCase(), data, createdBy: who, updatedBy: who });
  await Audit.create({ colid: req.colid, module: 'fa', kind: 'account', recordid: String(row._id), label: data.code, action: 'Create', actor: who, reason: 'Added from Ledger mapping', before: null, after: data });
  res.json({ account: { code: data.code, name: data.name, nature: data.nature, subtype: data.subtype, active: 'Yes' } });
}));
module.exports = router;
