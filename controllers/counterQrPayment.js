// Counter QR payments and receipts. `staff` sits behind the Fees dashboard admin guard (/api/v2/fee-structure-dashboard/qr);
// `publicRouter` serves the page the QR code opens (/api/v2/public/counter-fee-pay/:token), where the secret token is the key.
const express = require('express');
const mongoose = require('mongoose');
const Qr = require('../Models/counterqrpaymentds');
const Receipt = require('../Models/counterfee2transactionds');
const Institution = require('../Models/insdetails');
const Note = require('../Models/feesreceiptnoteds');
const P = require('../services/counterQrPayment');

const text = v => String(v ?? '').trim();
const run = fn => async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try { await fn(req, res); } catch (e) {
    const status = e.status || 500; if (status === 500) console.error('Counter QR', e);
    res.status(status).json({ success: false, message: status === 500 ? 'Something went wrong. Please try again.' : e.message, ...(e.extra || {}) });
  }
};
// A cheque that is not realised yet has no posted receipt: its receipt is read from the cheque records.
async function receiptOf(colid, transactionid) {
  const [posted, institution, note, settings] = await Promise.all([Receipt.findOne({ colid, transactionid: text(transactionid) }).lean(), Institution.findOne({ colid }).select('institutionname logolink address').lean(), Note.findOne({ colid, isactive: 'Yes', note: { $ne: '' } }).sort({ updatedAt: -1 }).lean(), require('../services/feeReceiptSettings').forReceipt(colid)]);
  // Once the cheque is realised, its own fees receipt takes the place of the first one.
  const cheque = posted ? null : await require('../Models/chequefeespaymentds').findOne({ colid, transactionid: text(transactionid), feereceiptid: { $gt: '' }, status: 'Paid' }).select('feereceiptid').lean();
  const data = posted || cheque && await Receipt.findOne({ colid, transactionid: cheque.feereceiptid }).lean() || await require('../services/feeStructureAdvanced').chequeReceipt(colid, transactionid);
  if (!data) throw P.fail('Receipt not found', 404);
  return { receipt: await require('../services/feeReceiptSettings').withYear(colid, settings, data), institution: institution || {}, note: note?.note || '', settings };
}

const staff = express.Router();
const own = async req => { const row = mongoose.isValidObjectId(req.params.id) && await Qr.findOne({ _id: req.params.id, colid: req.colid }).lean(); if (!row) throw P.fail('QR payment not found', 404); return row; };
staff.get('/gateways', run(async (req, res) => res.json({ gateways: await P.gateways(req.colid, req.query.programcode) })));
staff.get('/list', run(async (req, res) => {
  await P.sweep(req.colid);
  const base = { colid: req.colid, createdAt: { $gte: new Date(Date.now() - 60 * 86400000) } };
  const [rows, check] = await Promise.all([Qr.find(base).sort({ createdAt: -1 }).limit(500).lean(), Qr.find({ colid: req.colid, status: { $in: ['Paid', 'Review'] } }).sort({ createdAt: -1 }).limit(200).lean()]);
  const seen = new Set(check.map(r => String(r._id)));
  res.json({ rows: [...check, ...rows.filter(r => !seen.has(String(r._id)))].map(P.view) });
}));
staff.post('/create', run(async (req, res) => res.json({ success: true, data: P.view(await P.create(req.actor, req.body)) })));
staff.get('/:id', run(async (req, res) => res.json({ data: P.view(await P.refresh(await own(req))) })));
staff.post('/:id/check', run(async (req, res) => res.json({ data: P.view(await P.refresh(await own(req), true)) })));
staff.post('/:id/cancel', run(async (req, res) => res.json({ data: P.view(await P.cancel(await own(req), req.actor)) })));
staff.post('/:id/retry', run(async (req, res) => res.json({ data: P.view(await P.retry(await own(req))) })));
staff.post('/:id/close', run(async (req, res) => res.json({ data: P.view(await P.close(await own(req), req.actor, req.body?.note)) })));

const publicRouter = express.Router();
const byToken = async req => { const t = text(req.params.token), row = /^[a-f0-9]{64}$/.test(t) && await Qr.findOne({ token: t }).lean(); if (!row) throw P.fail('This payment link is not valid. Ask the counter for a new QR code.', 404); return row; };
async function publicView(row) {
  const status = P.statusOf(row), out = { student: row.student, regno: row.regno, amount: row.amount, creditamount: row.creditamount || 0, items: row.items.map(i => ({ feeitem: i.feeitem, semester: i.semester, amount: i.amount })), gateway: P.NAMES[row.gateway],
    status: ['Paid', 'Review', 'Closed'].includes(status) ? 'Received' : status, expiresAt: row.expiresAt };
  if (status === 'Posted') {
    const r = await receiptOf(row.colid, row.transactionid); for (const o of [r.receipt, ...r.receipt.items]) { delete o.address; delete o.phone; delete o.email; }
    return { ...out, ...r };
  }
  return { ...out, institution: await Institution.findOne({ colid: row.colid }).select('institutionname logolink').lean() || {} };
}
publicRouter.post('/:token/verify', run(async (req, res) => res.json({ data: await publicView(await P.refresh(await byToken(req))) })));
publicRouter.post('/:token/start', run(async (req, res) => {
  const { row, ...go } = await P.start(await byToken(req), req);
  res.json({ success: true, ...go, ...(go.sessionid || go.paymenturl ? {} : { data: await publicView(row) }) });
}));
module.exports = { staff, publicRouter, receiptOf, run };
