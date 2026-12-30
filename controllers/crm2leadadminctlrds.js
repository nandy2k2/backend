// CRM 2 lead admin: portal login (username / password), manual payments and online pay links (QR) for a lead.
// Staff routes: /api/v2/crm2-lead-admin (colid from the JWT, staff only). Page access to the new lead screens covers all
// leads; otherwise a counselor manages only leads assigned to them (counselloremail).
// Public routes: /api/v2/public/crm2-lead-pay/:token (the lead opens the link or scans the QR and pays via Cashfree).
const crypto = require('node:crypto');
const derive = require('node:util').promisify(crypto.scrypt);
const express = require('express');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const User = require('../Models/user');
const { Lead } = require('../Models/crm2ds');
const Application = require('../Models/admissionapplicationdynamic');
const Payment = require('../Models/crm2leadpaymentds');
const Config = require('../Models/cashfreeconfigds');
const Log = require('../Models/cashfreepaymentlogds');
const Ins = require('../Models/insdetails');
const vault = require('../services/crm2PasswordVault');
const { canOpen } = require('../services/crm2PageAccess');
const creditRef = payment => require('../services/crm2LeadFees').creditRef(payment);

const PAGES = ['/crm2-lead-edit-2', '/crm2-lead-view', '/crm2-admin-dashboard-2'];
const METHODS = ['Cash', 'UPI', 'Card', 'Cheque', 'Demand draft', 'Bank transfer', 'Other'];
const text = v => String(v ?? '').trim();
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const escape = v => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const oid = v => { if (!mongoose.isValidObjectId(v)) throw fail('Invalid record'); return new mongoose.Types.ObjectId(String(v)); };
const money = v => {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 1 || n > 10000000 || Math.abs(n * 100 - Math.round(n * 100)) > 1e-6) throw fail('Amount must be between ₹1 and ₹1,00,00,000 with at most two decimals');
  return Math.round(n * 100) / 100;
};
const receipt = () => `LP-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
const activeConfig = colid => Config.findOne({ colid, isactive: true, $or: [{ configscope: 'Admin' }, { configscope: { $exists: false } }, { configscope: '' }] }).sort({ updatedAt: -1 }).lean();

async function gateway(config, path, body) {
  const base = config.environment === 'production' ? 'https://api.cashfree.com/pg' : 'https://sandbox.cashfree.com/pg';
  const response = await fetch(base + path, {
    method: body ? 'POST' : 'GET', signal: AbortSignal.timeout(30000),
    headers: { 'Content-Type': 'application/json', 'x-client-id': config.appid, 'x-client-secret': config.secretkey, 'x-api-version': config.apiVersion || '2023-08-01' },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw fail(data.message || 'Payment gateway request failed');
  return data;
}

// Marks a pending payment paid exactly once and, when linked, adds it to the application's payment.
async function markPaid(payment, { gatewayref, paiddate = new Date(), by } = {}) {
  // Credit is used first; using it again for the same payment never takes more.
  const credits = require('../services/creditLedger'), ref = payment.creditamount ? creditRef(payment) : '';
  let creditused = 0;
  if (ref) creditused = await credits.use(payment.colid, { lead: true, leadid: String(payment.leadid), email: payment.leademail, phone: payment.leadphone }, ref, credits.paise(payment.creditamount), { by: payment.leademail, byname: payment.lead, purpose: 'Lead portal fees', items: (payment.items || []).map(i => ({ feeitem: i.feeitem, amount: i.amount })) }) / 100;
  const done = await Payment.findOneAndUpdate({ _id: payment._id, status: 'Pending' }, { $set: { status: 'Paid', paiddate, gatewayref, receiptno: payment.receiptno || receipt(), updatedby: by, ...(ref ? { creditused } : {}) } }, { new: true }).lean();
  if (!done) { const now = await Payment.findById(payment._id).lean(); if (ref && now?.status !== 'Paid') await credits.giveBack(payment.colid, ref, 'Payment not completed', null); return now; }
  await credits.fromLeadPayment(done);
  if (done.applicationid) await Application.updateOne({ _id: done.applicationid, colid: done.colid }, { $set: { paymentstatus: 'Paid', paiddate, paymentrefno: gatewayref || done.reference || done.receiptno }, $inc: { paidamount: done.amount } });
  // Program fee payments from the lead portal are also posted to the Student ledger (once, on this Pending -> Paid move).
  if (done.items?.length) {
    try { await require('../services/crm2LeadFees').postToLedger(done); await Payment.updateOne({ _id: done._id }, { $set: { ledgerposted: new Date(), ...(creditused < (done.creditamount || 0) ? { ledgererror: `₹${Math.round((done.creditamount - creditused) * 100) / 100} of the credit was no longer available and is still due` } : {}) }, ...(creditused < (done.creditamount || 0) ? {} : { $unset: { ledgererror: '' } }) }); done.ledgerposted = new Date(); }
    catch (error) { await Payment.updateOne({ _id: done._id }, { $set: { ledgererror: String(error.message).slice(0, 300) } }); done.ledgererror = error.message; }
  }
  return done;
}
// Checks the latest gateway order of an online payment and records it when paid.
async function refresh(payment) {
  if (payment.mode !== 'Online' || payment.status !== 'Pending' || !payment.orderid) return payment;
  const config = await Config.findOne({ _id: payment.configid, colid: payment.colid }).lean();
  if (!config) throw fail('Payment gateway configuration not found');
  const data = await gateway(config, `/orders/${encodeURIComponent(payment.orderid)}`);
  if (data.order_id !== payment.orderid || Number(data.order_amount) !== payment.amount || data.order_currency !== 'INR') throw fail('Gateway order details do not match this payment');
  if (data.order_status !== 'PAID') return payment;
  const done = await markPaid(payment, { gatewayref: text(data.cf_order_id) || payment.orderid });
  await Log.updateOne({ colid: payment.colid, orderid: payment.orderid }, { $set: { status: 'PAID', paymentstatus: 'Paid', paidamount: payment.amount, paiddate: done.paiddate, verifyresponse: data } });
  return done;
}
async function expire(payment) {
  if (payment.status === 'Pending' && payment.expiresAt && new Date(payment.expiresAt) < new Date()) {
    await Payment.updateOne({ _id: payment._id, status: 'Pending' }, { $set: { status: 'Expired' } });
    if (payment.creditamount) await require('../services/creditLedger').release(payment.colid, creditRef(payment));
    return { ...payment, status: 'Expired' };
  }
  return payment;
}
// Applications that belong to the lead: linked by CRM lead id, or with the lead's email.
const leadApplications = (lead) => Application.find({ colid: lead.colid, $or: [{ crmleadid: lead._id }, ...(lead.email ? [{ email: new RegExp(`^${escape(text(lead.email))}$`, 'i') }] : [])] })
  .select('applicationid applicationnumber academicyear programapplied programcode applicationstatus paymentstatus applicationfeeamount paidamount').sort({ createdAt: -1 }).limit(50).lean();

/* ---------- staff ---------- */
const router = express.Router();
const wrap = fn => async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    const token = text(req.get('authorization') || req.body?.token || req.query.token).replace(/^Bearer\s+/i, '');
    const identity = jwt.verify(token, process.env.JWT_SECRET);
    const actor = await User.findOne({ colid: Number(identity.colid), email: text(identity.user || identity.email).toLowerCase(), role: { $not: /^(Student|Agent|Publisher)$/i } }).select('_id role colid email name').lean();
    if (!actor) throw fail('Authorized staff login required', 401);
    // Page access covers every lead of the institution; without it a counselor may manage only leads assigned to them.
    req.actor = actor; req.colid = actor.colid; req.pageAccess = await canOpen(actor, PAGES);
    await fn(req, res);
  } catch (e) {
    const status = e.name === 'JsonWebTokenError' || e.name === 'TokenExpiredError' ? 401 : e.status || (e.code === 11000 ? 409 : 400);
    res.status(status).json({ success: false, message: e.code === 11000 ? 'This username is already used by another lead' : e.message });
  }
};
const owned = req => (req.pageAccess ? {} : { counselloremail: new RegExp(`^${escape(text(req.actor.email))}$`, 'i') });
const denied = () => fail('You can manage login and payments only for leads assigned to you', 403);
const leadFor = async (req, select = '') => {
  const lead = await Lead.findOne({ _id: oid(req.params.id), colid: req.colid, ...owned(req) }).select(`name email phone academicyear colid username ${select}`).lean();
  if (!lead) throw req.pageAccess ? fail('Lead not found', 404) : denied();
  return lead;
};
const paymentFor = async req => {
  const payment = await Payment.findOne({ _id: oid(req.params.pid), colid: req.colid }).lean();
  if (!payment) throw fail('Payment not found', 404);
  if (!req.pageAccess && !await Lead.exists({ _id: payment.leadid, colid: req.colid, ...owned(req) })) throw denied();
  return payment;
};

router.get('/lead/:id/login', wrap(async (req, res) => {
  const lead = await leadFor(req, '+password');
  res.json({ success: true, username: lead.username || '', email: lead.email, password: vault.reveal(lead).state });
}));
router.post('/lead/:id/credentials', wrap(async (req, res) => {
  const lead = await leadFor(req, '+password +passwordvault');
  const { state, password } = vault.reveal(lead);
  res.json({ success: true, username: lead.username || lead.email || '', state, password });
}));
router.post('/lead/:id/login', wrap(async (req, res) => {
  const lead = await leadFor(req, '+password');
  const set = { updatedby: req.actor.email }, unset = {};
  if (req.body.username !== undefined) {
    const username = text(req.body.username).toLowerCase();
    if (!username || username === text(lead.email).toLowerCase()) { unset.username = ''; unset.usernamekey = ''; }
    else {
      if (!/^[a-z0-9][a-z0-9._@-]{2,59}$/.test(username)) throw fail('Username must be 3 to 60 characters: letters, numbers, dot, dash, underscore or @');
      if (await Lead.exists({ colid: req.colid, _id: { $ne: lead._id }, $or: [{ usernamekey: username }, { emailkey: username }] })) throw fail('This username is already used by another lead', 409);
      set.username = username; set.usernamekey = username;
    }
  }
  if (req.body.password !== undefined && text(req.body.password)) {
    const password = String(req.body.password);
    if (password.length < 8 || password.length > 128) throw fail('Password must be 8 to 128 characters');
    const salt = crypto.randomBytes(16).toString('hex');
    set.password = `scrypt:${salt}:${(await derive(password, salt, 64)).toString('hex')}`;
    set.passwordvault = vault.seal(password);
  }
  await Lead.updateOne({ _id: lead._id, colid: req.colid }, { $set: set, ...(Object.keys(unset).length ? { $unset: unset } : {}) }, { runValidators: true });
  if (set.password) await require('../services/crm2ApplicationLead').followLeadPassword(lead, String(req.body.password));
  const saved = await leadFor(req, '+password');
  res.json({ success: true, message: set.password ? 'Login saved. The lead must use the new password from now on.' : 'Username saved', username: saved.username || '', email: saved.email, password: vault.reveal(saved).state });
}));

// Program fees of the lead (from fee configuration, with this lead's adjustments) and changing one item's amount.
const feeLead = req => leadFor(req, 'gender quota category feecategory programsinterested');
router.get('/lead/:id/fees', wrap(async (req, res) => {
  const lead = await feeLead(req);
  const programs = (lead.programsinterested || []).filter(row => text(row.academicyear) && text(row.programcode)).map(row => ({ academicyear: text(row.academicyear), programcode: text(row.programcode), program: text(row.program) }));
  const pick = programs.find(row => row.academicyear === text(req.query.academicyear) && row.programcode.toLowerCase() === text(req.query.programcode).toLowerCase()) || programs[0];
  const data = pick ? await require('../services/crm2LeadFees').feeStructure(lead, pick) : null;
  res.json({ success: true, programs, data });
}));
router.post('/lead/:id/fees/adjust', wrap(async (req, res) => {
  const lead = await feeLead(req);
  const result = await require('../services/crm2LeadFees').adjustFee(lead, req.body, { actor: req.actor });
  res.json({ success: true, message: result.reset ? 'Adjustment removed. The configured fee applies again.' : 'Fee adjusted', ...result });
}));

router.get('/lead/:id/payments', wrap(async (req, res) => {
  const lead = await leadFor(req);
  const [rows, applications, config] = await Promise.all([Payment.find({ colid: req.colid, leadid: lead._id }).sort({ createdAt: -1 }).limit(200).lean(), leadApplications(lead), activeConfig(req.colid)]);
  const data = await Promise.all(rows.map(expire));
  res.json({ success: true, data, applications, methods: METHODS, gateway: config ? { ready: true, environment: config.environment } : { ready: false } });
}));
// Application fee and provisional admission fee of the programs the candidate chose, shared with the application and the lead login.
const Fee = () => require('../services/leadFeePay'), programLead = req => leadFor(req, 'programsinterested');
router.get('/lead/:id/program-fees', wrap(async (req, res) => res.json({ success: true, ...(await Fee().overview(await programLead(req), req.query.check === '1')) })));
router.post('/lead/:id/program-fees/record', wrap(async (req, res) => {
  const data = await Fee().record(req.actor, await programLead(req), req.body);
  res.json({ success: true, message: data.status === 'Paid' ? `${data.purpose} of ₹${data.amount.toLocaleString('en-IN')} recorded` : 'Cheque recorded. The fee is marked paid after the cheque is cleared.', data, receipt: await Fee().receiptOf(data) });
}));
router.post('/lead/:id/program-fees/link', wrap(async (req, res) => res.json({ success: true, message: 'QR code and link are ready', data: await Fee().link(req.actor, await programLead(req), req.body) })));
router.post('/lead/:id/program-fees/receipt', wrap(async (req, res) => res.json({ success: true, data: await Fee().receiptFor(await programLead(req), req.body) })));
router.post('/payments/:pid/receipt', wrap(async (req, res) => res.json({ success: true, data: await Fee().receiptOf(await paymentFor(req)) })));
router.post('/payments/:pid/cheque', wrap(async (req, res) => { const data = await Fee().cheque(req.actor, await paymentFor(req), req.body); res.json({ success: true, message: data.status === 'Paid' ? 'Cheque cleared. The fee is marked paid.' : 'Cheque returned. The fee is to be paid again.', data }); }));
async function paymentBase(req, lead) {
  const purpose = text(req.body.purpose);
  if (!purpose || purpose.length > 120) throw fail('Enter what the payment is for (up to 120 characters)');
  const base = { colid: req.colid, leadid: lead._id, lead: lead.name, leademail: lead.email, leadphone: lead.phone, academicyear: lead.academicyear, purpose, amount: money(req.body.amount), notes: text(req.body.notes).slice(0, 500), createdby: req.actor.email };
  if (text(req.body.applicationid)) {
    const app = (await leadApplications(lead)).find(a => String(a._id) === text(req.body.applicationid));
    if (!app) throw fail('Select an application of this lead');
    Object.assign(base, { applicationid: app._id, program: app.programapplied, programcode: app.programcode, academicyear: app.academicyear || base.academicyear });
  }
  return base;
}
router.post('/lead/:id/payments/manual', wrap(async (req, res) => {
  const lead = await leadFor(req);
  const base = await paymentBase(req, lead);
  const method = text(req.body.method);
  if (!METHODS.includes(method)) throw fail('Select how the payment was received');
  const reference = text(req.body.reference).slice(0, 120);
  if (method !== 'Cash' && !reference) throw fail('Enter the transaction, cheque or reference number');
  const paiddate = req.body.paiddate ? new Date(req.body.paiddate) : new Date();
  if (Number.isNaN(paiddate.getTime()) || paiddate > new Date(Date.now() + 60000)) throw fail('Payment date cannot be in the future');
  const created = await Payment.create({ ...base, mode: 'Manual', method, reference, status: 'Pending' });
  const data = await markPaid(created.toObject(), { paiddate, by: req.actor.email });
  res.json({ success: true, message: `Payment of ₹${data.amount.toLocaleString('en-IN')} recorded. Receipt ${data.receiptno}`, data });
}));
router.post('/lead/:id/payments/link', wrap(async (req, res) => {
  const lead = await leadFor(req);
  const base = await paymentBase(req, lead);
  const config = await activeConfig(req.colid);
  if (!config) throw fail('Online payment is not set up. Add an active Admin Cashfree configuration first.');
  const days = Math.min(30, Math.max(1, Math.round(Number(req.body.validdays) || 7)));
  const data = await Payment.create({ ...base, mode: 'Online', method: 'Payment link', status: 'Pending', token: crypto.randomBytes(32).toString('hex'), expiresAt: new Date(Date.now() + days * 86400000), configid: config._id, environment: config.environment });
  res.json({ success: true, message: 'Payment link created', data: data.toObject() });
}));
router.post('/payments/:pid/cancel', wrap(async (req, res) => {
  if (Fee().isHeld(await paymentFor(req))) throw fail('Use Cheque returned for a cheque');
  const done = await Payment.findOneAndUpdate({ _id: oid(req.params.pid), colid: req.colid, status: 'Pending' }, { $set: { status: 'Cancelled', updatedby: req.actor.email } }, { new: true }).lean();
  if (!done) throw fail('Only a pending payment can be cancelled');
  if (done.creditamount) await require('../services/creditLedger').release(done.colid, creditRef(done));
  res.json({ success: true, message: 'Payment link cancelled', data: done });
}));
router.post('/payments/:pid/check', wrap(async (req, res) => {
  const row = await expire(await paymentFor(req)), data = row.feekind && row.token ? await Fee().check(row) : await refresh(row);
  res.json({ success: true, data, message: data.status === 'Paid' ? 'Payment received' : `Payment is ${data.status.toLowerCase()}` });
}));

/* ---------- public (lead pays) ---------- */
const publicRouter = express.Router();
const pub = fn => async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    if (!/^[a-f0-9]{64}$/.test(text(req.params.token))) throw fail('Invalid payment link');
    const payment = await Payment.findOne({ token: req.params.token }).lean();
    if (!payment) throw fail('Payment link not found', 404);
    req.payment = await expire(payment);
    await fn(req, res);
  } catch (e) { res.status(e.status || 400).json({ success: false, message: e.message }); }
};
const publicView = async p => {
  const ins = await Ins.findOne({ colid: p.colid }).select('institutionname logolink logo').lean().catch(() => null);
  return { feekind: p.feekind || '', institution: ins?.institutionname || '', logo: ins?.logolink || ins?.logo || '', name: p.lead, purpose: p.purpose, program: p.program || '', amount: p.amount, creditamount: p.creditamount || 0,
    items: (p.items || []).map(item => ({ semester: item.semester, feegroup: item.feegroup, feeitem: item.feeitem, amount: item.amount })), status: p.status, receiptno: p.status === 'Paid' ? p.receiptno : '', paiddate: p.paiddate, expiresAt: p.expiresAt };
};
publicRouter.get('/:token', pub(async (req, res) => res.json({ success: true, data: await publicView(req.payment) })));
publicRouter.post('/:token/start', pub(async (req, res) => {
  if (req.payment.feekind) throw fail('Choose how to pay on the payment page');
  let payment = await refresh(req.payment);
  if (payment.status !== 'Pending') return res.json({ success: true, data: await publicView(payment) });
  const origin = new URL(text(req.body.origin));
  if (!['http:', 'https:'].includes(origin.protocol) || origin.username || origin.password) throw fail('Invalid return address');
  const config = await Config.findOne({ _id: payment.configid, colid: payment.colid, isactive: true }).lean();
  if (!config) throw fail('Online payment is not available right now. Please contact the institution.');
  const phone = text(payment.leadphone).replace(/\D/g, '').slice(-10), email = text(payment.leademail);
  if (phone.length !== 10) throw fail('A valid 10-digit phone number is needed to pay online. Please contact the institution.');
  const orderid = `CRMPAY-${crypto.randomBytes(14).toString('hex')}`;
  const data = await gateway(config, '/orders', {
    order_id: orderid, order_amount: payment.amount, order_currency: 'INR',
    customer_details: { customer_id: String(payment.leadid), customer_name: payment.lead || 'Applicant', customer_email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : undefined, customer_phone: phone },
    order_note: payment.purpose.slice(0, 100),
    order_meta: { return_url: `${origin.origin}/crm2-lead-pay?token=${payment.token}` }
  });
  if (!data.payment_session_id) throw fail('The payment gateway did not start a payment');
  await Payment.updateOne({ _id: payment._id, status: 'Pending' }, { $set: { orderid }, $push: { orderids: orderid } });
  await Log.create({ colid: payment.colid, orderid, amount: payment.amount, originalamount: payment.amount, configid: String(config._id), configscope: 'Admin', environment: config.environment, source: 'CRM2LeadPayment', sourceid: String(payment._id), customername: payment.lead, customeremail: email, customerphone: phone, description: payment.purpose, paymentsessionid: data.payment_session_id, cashfreeorderid: String(data.cf_order_id || ''), status: 'CREATED', paymentstatus: 'Initiated' });
  res.json({ success: true, sessionid: data.payment_session_id, mode: config.environment });
}));
publicRouter.post('/:token/verify', pub(async (req, res) => {
  const payment = req.payment.feekind ? await Fee().check(req.payment) : await refresh(req.payment);
  res.json({ success: true, data: await publicView(payment) });
}));
publicRouter.post('/:token/receipt', pub(async (req, res) => res.json({ success: true, data: await Fee().receiptOf(req.payment) })));

module.exports = { router, publicRouter, markPaid, gateway, expire, activeConfig };
