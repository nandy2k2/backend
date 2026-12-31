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
router.post('/account', run(async (req, res) => res.json({ account: await require('../services/ledgerAccount').addAccount({ ...req.actor, colid: req.colid }, req.body) })));
module.exports = router;
