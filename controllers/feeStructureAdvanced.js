// Fees dashboard admin > Fees setup > Assign structure advanced (/api/v2/fee-structure-dashboard/advanced, behind that page's guard).
const router = require('express').Router(), A = require('../services/feeStructureAdvanced');
const { run } = require('./admissionFees');
router.get('/summary', run(async (req, res) => res.json(await A.summary(req.colid))));
router.get('/list', run(async (req, res) => res.json(await A.list(req.colid))));
router.post('/preview', run(async (req, res) => res.json(await A.preview(req.colid, req.body))));
router.post('/assign', run(async (req, res) => res.json({ success: true, counts: await A.assign(req.actor, req.body) })));
router.post('/remove', run(async (req, res) => res.json({ success: true, removed: await A.remove(req.colid, req.body?.ids) })));
router.post('/upload-check', run(async (req, res) => res.json({ rows: await A.checkRows(req.colid, req.body?.rows) })));
router.post('/upload', run(async (req, res) => res.json({ results: await A.upload(req.actor, req.body?.rows) })));
module.exports = router;
