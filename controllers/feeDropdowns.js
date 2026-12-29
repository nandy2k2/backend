// Fees setup > Quotas and categories (/api/v2/fee-structure-dashboard/dropdowns, behind that page's guard).
const router = require('express').Router(), D = require('../services/feeDropdowns');
const { run } = require('./admissionFees');
router.get('/list', run(async (req, res) => res.json(await D.list(req.colid))));
router.get('/summary', run(async (req, res) => res.json(await D.summary(req.colid))));
router.post('/add', run(async (req, res) => res.json(await D.add(req.actor, req.body))));
router.post('/update', run(async (req, res) => res.json(await D.update(req.actor, req.body))));
router.post('/delete', run(async (req, res) => res.json(await D.remove(req.actor, req.body))));
router.post('/upload-check', run(async (req, res) => res.json({ rows: await D.checkRows(req.colid, req.body?.rows) })));
router.post('/upload', run(async (req, res) => res.json({ results: await D.upload(req.actor, req.body?.rows) })));
module.exports = router;
