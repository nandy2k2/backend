// Fees dashboard admin: miscellaneous fees, refunds, receipt cancellation and PDC (/api/v2/fee-structure-dashboard/desk).
// Behind the dashboard's own login and menu access guard; everything is colid scoped.
const router = require('express').Router(), { run } = require('./counterQrPayment');
const Report = require('../services/feesDeskReport'), Misc = require('../services/miscFees'), Refunds = require('../services/feesRefundDesk'), Pdc = require('../services/pdcDesk'), Admission = require('../services/admissionDesk'), Transfer = require('../services/programTransfer'), Cheques = require('../services/chequeDesk'), Receipt = require('../Models/counterfee2transactionds');
const institution = async colid => await require('../Models/insdetails').findOne({ colid }).select('institutionname logolink address').lean() || {};
router.get('/summary', run(async (req, res) => {
  const start = new Date(Misc.today()), [refunds, pdc, admission, transfer, [misc]] = await Promise.all([Refunds.summary(req.actor), Pdc.summary(req.colid), Admission.summary(req.colid), Transfer.summary(req.colid), Receipt.aggregate([{ $match: { colid: req.colid, cancelled: { $ne: true }, ...Report.CONF.misc.base } }, { $group: { _id: null, count: { $sum: 1 }, amount: { $sum: '$totalpaid' }, outsiders: { $sum: { $cond: [{ $eq: ['$misctype', 'Non student'] }, 1, 0] } }, today: { $sum: { $cond: [{ $gte: ['$paiddate', start] }, '$totalpaid', 0] } } } }])]);
  res.json({ awards: await require('../services/feeAwards').summary(req.colid), cheques: await Cheques.summary(req.colid), refunds, pdc, admission, transfer, misc: { count: misc?.count || 0, amount: Report.r2(misc?.amount), outsiders: misc?.outsiders || 0, today: Report.r2(misc?.today) } });
}));
router.post('/report/:kind', run(async (req, res) => { const [data, institution] = await Promise.all([req.params.kind === 'cancellations' ? Admission.report(req.colid, req.body) : req.params.kind === 'cheques' ? Cheques.report(req.colid, req.body) : Report.report(req.colid, req.params.kind, req.body), require('../Models/insdetails').findOne({ colid: req.colid }).select('institutionname logolink address').lean()]);
  if (req.params.kind === 'receipts') data.rows = data.rows.map(r => ({ ...r, blocked: Refunds.blocked(r) })); res.json({ ...data, institution: institution || {} }); }));
router.get('/values/:kind', run(async (req, res) => res.json({ values: req.params.kind === 'cancellations' ? await Admission.values(req.colid, String(req.query.field || ''), req.query.search) : req.params.kind === 'cheques' ? await Cheques.values(req.colid, String(req.query.field || ''), req.query.search) : await Report.values(req.colid, req.params.kind, String(req.query.field || ''), req.query.search) })));

router.get('/misc/options', run(async (req, res) => res.json(await Misc.options(req.colid))));
router.post('/misc/collect', run(async (req, res) => res.json({ data: await Misc.collect(req.actor, req.body) })));
router.post('/misc/:who/upload-check', run(async (req, res) => res.json({ rows: (await Misc.checkUpload(req.colid, req.body?.rows, req.params.who === 'nonstudents')).map(({ data, ...r }) => r) })));
router.post('/misc/:who/upload', run(async (req, res) => res.json({ results: await Misc.upload(req.actor, req.body?.rows, req.params.who === 'nonstudents') })));

router.get('/refund/flows', run(async (req, res) => res.json(await Refunds.flows(req.actor))));
router.post('/refund/flows', run(async (req, res) => res.json({ data: await Refunds.saveFlow(req.actor, req.body) })));
router.post('/refund/flows/delete', run(async (req, res) => { await Refunds.deleteFlow(req.actor, req.body?.id); res.json({ success: true }); }));
router.get('/refund/student/:id', run(async (req, res) => res.json(await Refunds.forStudent(req.colid, req.params.id))));
router.get('/refund/queue', run(async (req, res) => res.json({ rows: await Refunds.queue(req.actor) })));
router.post('/refund/create', run(async (req, res) => res.json({ data: await Refunds.create(req.actor, req.body) })));
router.post('/refund/upload-check', run(async (req, res) => res.json({ rows: (await Refunds.checkUpload(req.colid, req.body?.rows)).rows.map(({ group, ...r }) => r) })));
router.post('/refund/upload', run(async (req, res) => res.json({ results: await Refunds.upload(req.actor, req.body?.rows) })));
router.get('/refund/:id', run(async (req, res) => res.json(await Refunds.get(req.actor, req.params.id))));
for (const act of ['review', 'withdraw', 'pay']) router.post(`/refund/:id/${act}`, run(async (req, res) => { await Refunds[act](req.actor, req.params.id, req.body); res.json(await Refunds.get(req.actor, req.params.id)); }));
router.post('/cancel-receipts', run(async (req, res) => res.json(await Refunds.cancelReceipts(req.actor, req.body))));

router.post('/pdc/load', run(async (req, res) => { const { student: s, ...r } = await Pdc.load(req.colid, String(req.body?.studentid || ''), req.body?.scope, /^[a-f\d]{24}$/i.test(req.body?.except || '') ? req.body.except : null); res.json({ ...r, student: { _id: s._id, name: s.name, regno: s.regno } }); }));
router.get('/pdc/alerts', run(async (req, res) => res.json(await Pdc.alerts(req.colid))));
router.post('/pdc/accept', run(async (req, res) => { const list = await Pdc.accept(req.actor, req.body); res.json(await Pdc.get(req.colid, String(list[0]._id))); }));
router.post('/pdc/upload-check', run(async (req, res) => res.json({ rows: (await Pdc.checkUpload(req.colid, req.body?.rows)).rows })));
router.post('/pdc/upload', run(async (req, res) => res.json({ results: await Pdc.upload(req.actor, req.body?.rows) })));
router.get('/pdc/:id', run(async (req, res) => res.json(await Pdc.get(req.colid, req.params.id))));
for (const act of ['edit', 'realise', 'close']) router.post(`/pdc/:id/${act}`, run(async (req, res) => { await Pdc[act](req.actor, req.params.id, req.body); res.json(await Pdc.get(req.colid, req.params.id)); }));
router.get('/cheques/alerts', run(async (req, res) => res.json(await Cheques.alerts(req.colid))));
router.get('/cheques/accounts', run(async (req, res) => res.json({ rows: await Cheques.accounts(req.colid) })));
router.post('/cheques/deposit', run(async (req, res) => res.json(await Cheques.deposit(req.actor, req.body))));
router.post('/cheques/accept', run(async (req, res) => res.json(await Cheques.accept(req.actor, req.body))));
router.post('/cheques/statement-check', run(async (req, res) => res.json({ rows: await Cheques.check(req.colid, req.body?.rows) })));
router.post('/cheques/statement-post', run(async (req, res) => res.json(await Cheques.reconcile(req.actor, req.body))));
router.get('/cheques/one/:key', run(async (req, res) => res.json({ data: await Cheques.get(req.colid, req.params.key) })));
for (const act of ['edit', 'close']) router.post(`/cheques/one/:key/${act}`, run(async (req, res) => res.json({ data: await Cheques[act](req.actor, req.params.key, req.body) })));

router.get('/admission/student/:id', run(async (req, res) => res.json(await Admission.load(req.colid, req.params.id))));
router.post('/admission/save', run(async (req, res) => res.json({ data: await Admission.save(req.actor, req.body), institution: await institution(req.colid) })));
router.post('/admission/upload-check', run(async (req, res) => res.json({ rows: (await Admission.checkUpload(req.colid, req.body?.rows)).rows })));
router.post('/admission/upload', run(async (req, res) => res.json({ results: await Admission.upload(req.actor, req.body?.rows) })));

router.get('/transfer/student/:id', run(async (req, res) => res.json(await Transfer.load(req.colid, req.params.id))));
router.post('/transfer/target', run(async (req, res) => res.json(await Transfer.target(req.colid, req.body))));
router.post('/transfer/save', run(async (req, res) => res.json({ data: await Transfer.save(req.actor, req.body), institution: await institution(req.colid) })));
router.post('/transfer/upload-check', run(async (req, res) => res.json({ rows: (await Transfer.checkUpload(req.colid, req.body?.rows)).map(({ data, ...r }) => r) })));
router.post('/transfer/upload', run(async (req, res) => res.json({ results: await Transfer.upload(req.actor, req.body?.rows) })));
module.exports = router;
