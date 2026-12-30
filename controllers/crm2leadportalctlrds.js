const router = require('express').Router();
const { fields, Lead, masterModels } = require('../Models/crm2ds');
const Session = require('../Models/crm2leadportalsessionds');
const { randomBytes, scrypt } = require('node:crypto');
const derive = require('node:util').promisify(scrypt);
const { login, authenticate, verify, digest } = require('../services/crm2LeadPortalAuth');
const Payment = require('../Models/crm2leadpaymentds');
const vault = require('../services/crm2PasswordVault');
const Program = require('../Models/mprograms');
const Application = require('../Models/admissionapplicationdynamic');
const { Address } = require('../Models/crm2configurationds');
const crm = require('./crm2ctlrds');
const applications = require('./crm2applicationsctlrds').router;
const text = value => String(value ?? '').trim();
const escaped = value => text(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const exact = value => new RegExp(`^${escaped(value)}$`, 'i');
const internal = new Set(['uilanguage', 'scholarshipapplicationrevision', 'feecategory', 'feecategorytransferrevision', 'comments', 'enrollmentprofilerevision', 'degree', 'academicyear', 'department', 'joiningdate', 'utmsource', 'password', 'active', 'admitted', 'admissionstatus', 'isdisabled', 'scholarship', 'followupdate', 'campusvisitdate', 'campuscounsellor', 'campuscounseloremail', 'agentname', 'agentemail', 'admissionoffice', 'admissionofficeid', 'telecallername', 'telecalleremail', 'dateadded']);
const profileFields = fields.filter(field => !internal.has(field.field) && ['Identity', 'Family & Address', 'Education & Work', 'Additional Details'].includes(field.group) && ['String','Number','Date','Boolean'].includes(field.type));
// Explicitly exclude operational fields even when they originate in the general User schema.
const blocked = /password|token|secret|authenticat|approval|status|permission|access|payment|paid|balance|salary|role|colid|createdby|updatedby|lastlogin|^login|^expiry|^isadmin|^mfa|^otp|^excluded|^menu|^user$|^addedby$/i;
const editable = profileFields.filter(field => !blocked.test(field.field));
const allowed = new Set([...editable.map(field => field.field), 'education', 'documents', 'programsinterested']);
function profile(lead) {
  return { _id: lead._id, colid: lead.colid, ...Object.fromEntries([...allowed].filter(key => lead[key] !== undefined).map(key => [key, lead[key]])) };
}
const wrap = fn => async (req, res) => { try { await fn(req, res); } catch (error) { res.status(error.status || 400).json({ success: false, message: error.code === 11000 ? 'Email or phone already belongs to another lead' : error.message }); } };
const attempts = new Map();
router.post('/login', wrap(async (req, res) => {
  const key = req.ip || req.socket.remoteAddress || 'unknown', now = Date.now();
  for (const [ip, row] of attempts) if (row.until < now) attempts.delete(ip);
  const attempt = attempts.get(key) || { count: 0, until: now + 15 * 60 * 1000 };
  if (attempt.count >= 15) return res.status(429).json({ message: 'Too many login attempts. Try again in 15 minutes' });
  attempt.count++; attempts.set(key, attempt);
  const data = await login(req.body.email, req.body.password, req.body.colid);
  attempts.delete(key); res.json({ success: true, ...data });
}));
router.use(authenticate);
router.use('/queries', require('./crm2leadqueryctlrds').portal);
router.post('/logout', wrap(async (req, res) => { await Session.deleteOne({ _id: req.portalSession._id }); res.json({ success: true }); }));
router.get('/profile', (req, res) => res.json({ success: true, data: profile(req.portalLead), fields: editable }));
router.post('/profile', wrap(async (req, res) => {
  const body = Object.fromEntries([...allowed].filter(field => req.body[field] !== undefined).map(field => [field, req.body[field]]));
  if (body.email !== undefined && text(body.email).toLowerCase() !== text(req.portalLead.email).toLowerCase() || body.phone !== undefined && text(body.phone) !== text(req.portalLead.phone)) {
    await Application.updateMany({ colid: req.portalLead.colid, crmleadid: { $exists: false }, email: exact(req.portalLead.email), phone: text(req.portalLead.phone) }, { $set: { crmleadid: req.portalLead._id } });
  }
  const saved = await crm.saveLead({ ...body, id: req.portalLead._id, user: req.portalLead.email }, req.portalLead.colid);
  res.json({ success: true, data: profile(saved) });
}));
router.get('/academic-years', wrap(async (req, res) => {
  const data = await Program.distinct('year', { colid: req.portalLead.colid, year: { $ne: '' } });
  res.json({ success: true, data: data.filter(Boolean).sort().reverse() });
}));
router.get('/programs', wrap(async (req, res) => {
  if (!text(req.query.academicyear)) return res.json({ success: true, data: [] });
  const query = { colid: req.portalLead.colid, year: text(req.query.academicyear) };
  if (text(req.query.search)) query.$or = ['program','programcode'].map(key => ({ [key]: new RegExp(escaped(req.query.search), 'i') }));
  const data = await Program.find(query).select('program programcode year').sort({ program: 1 }).limit(100).lean();
  res.json({ success: true, data: data.map(row => ({ ...row, name: `${row.program} (${row.programcode})` })) });
}));
router.get('/options', wrap(async (req, res) => {
  const field = text(req.query.field), colid = req.portalLead.colid, search = new RegExp(escaped(req.query.search), 'i');
  const masters = { quota: 'quota', Mediumofinstruction: 'mediumofinstruction', document: 'document' };
  if (masters[field]) {
    const data = await masterModels[masters[field]].find({ colid, status: 'Active', name: search }).select('name').sort({ name: 1 }).limit(100).lean();
    return res.json({ success: true, data });
  }
  if (!['country','state','city'].includes(field)) throw new Error('Invalid dropdown');
  if (field !== 'country' && !text(req.query.country) || field === 'city' && !text(req.query.state)) return res.json({ success: true, data: [] });
  const query = { colid, [field]: search };
  if (field !== 'country') query.country = exact(req.query.country);
  if (field === 'city') query.state = exact(req.query.state);
  const values = await Address.distinct(field, query);
  res.json({ success: true, data: values.filter(Boolean).sort().slice(0,100).map(name => ({ name })) });
}));
router.post('/upload', (req, res, next) => {
  req.url = '/upload';
  // The CRM upload uses only the authenticated institution, never a multipart colid supplied by the lead.
  req.query = { colid: req.portalLead.colid };
  req.portalUpload = true;
  crm(req, res, next);
});
// The lead's own payments (manual receipts and QR / link payments). A pending online payment carries its pay link token.
// Approval status of the lead's own documents (latest request per file). Approver names and emails are not shown.
router.get('/documents/status', wrap(async (req, res) => {
  const { ApprovalRequest } = require('../Models/crm2docapprovalds');
  const rows = await ApprovalRequest.find({ colid: req.portalLead.colid, leadid: req.portalLead._id, status: { $ne: 'Withdrawn' } }).select('url documentname status currentstep steps.name steps.status steps.remarks updatedAt').sort({ createdAt: -1 }).lean();
  const data = rows.map(r => {
    const back = r.steps.find(st => st.status === 'Sent back');
    return { url: r.url, documentname: r.documentname, status: r.status, step: r.status === 'Pending' ? r.currentstep + 1 : null, steps: r.steps.length,
      stepname: r.status === 'Pending' ? r.steps[r.currentstep]?.name : '', remarks: back?.remarks || '', updatedAt: r.updatedAt };
  });
  res.json({ success: true, data });
}));
router.get('/payments', wrap(async (req, res) => {
  const { expire } = require('./crm2leadadminctlrds');
  const rows = await Payment.find({ colid: req.portalLead.colid, leadid: req.portalLead._id, status: { $ne: 'Cancelled' } }).sort({ createdAt: -1 }).limit(100).lean();
  const data = [];
  for (const row of rows) {
    const p = await expire(row);
    data.push({ _id: p._id, purpose: p.purpose, program: p.program, programcode: p.programcode, academicyear: p.academicyear, amount: p.amount, creditamount: p.creditamount || 0, mode: p.mode, method: p.method, status: p.feekind && p.mode === 'Manual' && p.status === 'Pending' ? 'Being checked' : p.status, receiptno: p.status === 'Paid' ? p.receiptno : '', paiddate: p.paiddate, createdAt: p.createdAt, expiresAt: p.expiresAt, paytoken: p.status === 'Pending' && p.mode === 'Online' && p.token ? p.token : '',
      items: (p.items || []).map(item => ({ semester: item.semester, feegroup: item.feegroup, feeitem: item.feeitem, amount: item.amount })) });
  }
  res.json({ success: true, data });
}));
router.post('/payments/:pid/receipt', wrap(async (req, res) => {
  const row = /^[a-f0-9]{24}$/i.test(req.params.pid) && await Payment.findOne({ _id: req.params.pid, colid: req.portalLead.colid, leadid: req.portalLead._id }).lean();
  if (!row) return res.status(404).json({ success: false, message: 'Payment not found' });
  res.json({ success: true, data: await require('../services/leadFeePay').receiptOf(row) });
}));
// Program fees from fee configuration for one of the lead's programs interested (due, paid and upcoming items).
router.get('/fees', wrap(async (req, res) => {
  const { feeStructure } = require('../services/crm2LeadFees');
  const l = req.portalLead, [data, credit] = await Promise.all([feeStructure(l, { academicyear: req.query.academicyear, programcode: req.query.programcode }), require('../services/creditLedger').available(l.colid, { lead: true, leadid: String(l._id), email: l.email, phone: l.phone })]);
  res.json({ success: true, data: { ...data, credit } });
}));
// Starts an online payment for the selected due fee items; the lead completes it on the secure pay page.
router.post('/fees/pay', wrap(async (req, res) => {
  const { createFeePayment } = require('../services/crm2LeadFees');
  const { activeConfig, markPaid } = require('./crm2leadadminctlrds');
  let payment = await createFeePayment(req.portalLead, req.body, { config: await activeConfig(req.portalLead.colid) });
  // The credit covers everything, so there is nothing to pay online.
  if (payment.amount === 0 && payment.creditamount > 0) payment = await markPaid(payment, { by: req.portalLead.email });
  res.json({ success: true, data: { _id: payment._id, amount: payment.amount, creditamount: payment.creditamount || 0, status: payment.status, receiptno: payment.status === 'Paid' ? payment.receiptno : '', paytoken: payment.status === 'Pending' ? payment.token : '', expiresAt: payment.expiresAt } });
}));
// Self-service password change. Other sessions end; this browser gets a fresh session token.
router.post('/password', wrap(async (req, res) => {
  const current = String(req.body.current || ''), next = String(req.body.password || '');
  if (!await verify(current, req.portalLead.password)) throw new Error('Your current password is not correct');
  if (next.length < 8 || next.length > 128) throw new Error('New password must be 8 to 128 characters');
  if (next === current) throw new Error('Choose a new password that is different from the current one');
  const salt = randomBytes(16).toString('hex'), hash = `scrypt:${salt}:${(await derive(next, salt, 64)).toString('hex')}`;
  const { _id, colid } = req.portalLead;
  await Lead.updateOne({ _id, colid }, { $set: { password: hash, passwordvault: vault.seal(next) } });
  await require('../services/crm2ApplicationLead').followLeadPassword(req.portalLead, next);
  await Session.deleteMany({ leadid: _id, colid });
  const token = randomBytes(32).toString('hex');
  await Session.create({ tokenhash: digest(token), leadid: _id, colid, credentialhash: digest(hash), expiresAt: new Date(Date.now() + 12 * 60 * 60 * 1000) });
  res.json({ success: true, token, message: 'Password changed. Other devices have been signed out.' });
}));
router.use('/applications', applications);
module.exports = { router, allowed, profile, editable };
