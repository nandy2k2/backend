// Credit ledger API, behind the Fees dashboard admin guard (/api/v2/fee-structure-dashboard/credit).
const router = require('express').Router(), mongoose = require('mongoose');
const S = require('../services/creditLedger'), { run } = require('./counterQrPayment'), P = require('../services/counterQrPayment'), Credit = require('../Models/creditledgerds');
const id = req => { if (!mongoose.isValidObjectId(req.params.id)) throw S.fail('Credit not found', 404); return req.params.id; };
router.get('/summary', run(async (req, res) => {
  const [data, institution] = await Promise.all([S.summary(req.colid), require('../Models/insdetails').findOne({ colid: req.colid }).select('institutionname logolink address').lean()]);
  res.json({ data, institution: institution || {} });
}));
router.post('/report', run(async (req, res) => res.json(await S.report(req.colid, req.body))));
router.get('/values', run(async (req, res) => res.json({ values: await S.values(req.colid, String(req.query.field || ''), req.query.search) })));
router.get('/student/:id', run(async (req, res) => { const { student, ...r } = await S.forStudent(req.colid, req.params.id); res.json({ data: r }); }));
router.post('/collect', run(async (req, res) => res.json({ success: true, data: S.view(await S.collect(req.actor, req.body)) })));
router.post('/qr', run(async (req, res) => res.json({ success: true, data: P.view(await S.createQr(req.actor, req.body)) })));
router.post('/pay', run(async (req, res) => { const { changed, ...data } = await S.payFees(req.actor, req.body); res.json({ success: true, data }); }));
router.post('/upload-check', run(async (req, res) => res.json({ rows: (await S.checkUpload(req.colid, req.body?.rows)).map(({ data, ...r }) => r) })));
router.post('/upload', run(async (req, res) => res.json({ results: await S.upload(req.actor, req.body?.rows) })));
router.get('/:id', run(async (req, res) => { const row = await Credit.findOne({ _id: id(req), colid: req.colid }).lean(); if (!row) throw S.fail('Credit not found', 404); res.json({ data: S.view(row) }); }));
router.post('/:id/confirm', run(async (req, res) => res.json({ data: S.view(await S.confirm(req.actor, id(req))) })));
router.post('/:id/cancel', run(async (req, res) => res.json({ data: S.view(await S.cancel(req.actor, id(req), req.body?.reason)) })));
module.exports = router;
