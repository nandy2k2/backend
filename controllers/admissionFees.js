// staff: Fees dashboard admin > Fees setup (/api/v2/fee-structure-dashboard/admission-fees, behind that page's guard).
// publicRouter: paying after the Smart admission form (/api/v2/public/applicant-fee). No login: the application id is the key. Only a paid receipt has the name; phone, email and address are never returned.
const express = require('express');
const F = require('../services/admissionFees'), P = require('../services/applicantFeePay');
const run = fn => async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try { await fn(req, res); } catch (e) { const status = e.status || 500; if (status === 500) console.error('Admission fees', e); res.status(status).json({ success: false, message: status === 500 ? 'Something went wrong. Please try again.' : e.message, ...(e.extra || {}) }); }
};
const staff = express.Router();
staff.get('/summary', run(async (req, res) => res.json(await F.summary(req.colid, F.text(req.query.academicyear)))));
staff.post('/payments/:id/check', run(async (req, res) => res.json({ data: await P.recheck(req.colid, req.params.id) })));
staff.post('/payments/:id/close', run(async (req, res) => res.json({ data: await P.close(req.actor, req.params.id, req.body?.note) })));
staff.get('/:kind/list', run(async (req, res) => res.json(await F.list(req.colid, req.params.kind))));
staff.get('/:kind/payments', run(async (req, res) => res.json(await P.payments(req.colid, req.params.kind))));
staff.post('/:kind/save', run(async (req, res) => res.json({ success: true, ...(await F.save(req.actor, req.params.kind, req.body)) })));
staff.post('/:kind/delete', run(async (req, res) => { await F.remove(req.colid, req.params.kind, req.body?.id); res.json({ success: true }); }));
staff.post('/:kind/upload-check', run(async (req, res) => res.json({ rows: await F.checkRows(req.colid, req.params.kind, req.body?.rows) })));
staff.post('/:kind/upload', run(async (req, res) => res.json({ results: await F.upload(req.actor, req.params.kind, req.body?.rows) })));
const publicRouter = express.Router();
publicRouter.post('/options', run(async (req, res) => res.json(await P.options(req.body))));
publicRouter.post('/receipt', run(async (req, res) => res.json({ data: await P.receipt(req.body) })));
publicRouter.post('/start', run(async (req, res) => res.json(await P.start(req.body, req))));
module.exports = { staff, publicRouter, run };
