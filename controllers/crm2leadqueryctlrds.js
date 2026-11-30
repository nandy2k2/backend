const express = require('express');
const jwt = require('jsonwebtoken');
const Query = require('../Models/crm2leadqueryds');
const User = require('../Models/user');
const Notification = require('../Models/userinboxnotification');
const text = value => typeof value === 'string' ? value.trim() : '';
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const oid = value => /^[a-f\d]{24}$/i.test(text(value));
function content(body) {
  const value = text(body.body), requestid = text(body.requestid);
  if (!/^[\w-]{16,100}$/.test(requestid)) throw fail('Invalid message identifier');
  if (value.length > 20000 || !Array.isArray(body.attachments || []) || (body.attachments || []).length > 10) throw fail('Use up to 20,000 characters and 10 attachments');
  const attachments = (body.attachments || []).map(file => {
    let url; try { url = new URL(file.url); } catch { throw fail('Invalid attachment URL'); }
    if (url.protocol !== 'https:') throw fail('Attachments must use HTTPS');
    return { name: text(file.name).slice(0, 250) || 'Attachment', url: url.href };
  });
  if (!value && !attachments.length) throw fail('Enter a message or attach a document');
  return { body: value, attachments, requestid };
}
const protect = fn => async (req, res, next) => {
  try { await fn(req, res, next); }
  catch (err) { res.status(err.status || 400).json({ message: err.code === 11000 ? 'Query already submitted. Refresh your inbox.' : err.message }); }
};
function routes(portal) {
  const router = express.Router();
  router.use(protect(async (req, res, next) => {
    if (portal) {
      if (!req.portalLead) throw fail('Lead login required', 401);
      const lead = req.portalLead;
      req.queryIdentity = { colid: lead.colid, lead, actor: { name: lead.name, email: lead.email }, scope: { colid: lead.colid, lead: lead._id } };
    } else {
      let identity;
      try { identity = jwt.verify(text(req.get('authorization')).replace(/^Bearer\s+/i, ''), process.env.JWT_SECRET); } catch { throw fail('Sign in to continue', 401); }
      const colid = Number(identity.colid), email = text(identity.user || identity.email).toLowerCase();
      if (!(colid > 0) || !email) throw fail('Sign in to continue', 401);
      const actor = await User.findOne({ colid, email }).select('name email role').lean();
      if (!actor || /^(Student|Agent|Publisher)$/i.test(actor.role)) throw fail('Staff login required', 403);
      req.queryIdentity = { colid, actor, scope: { colid, ...(/^(All|CRMAdmin)$/i.test(actor.role) ? {} : { counselloremail: email }) } };
    }
    next();
  }));
  router.get('/', protect(async (req, res) => {
    const scope = { ...req.queryIdentity.scope };
    if (req.query.unread === 'Yes') scope[portal ? 'unreadLead' : 'unreadStaff'] = true;
    const data = await Query.find(scope).select('-messages -requestid').sort({ updatedAt: -1 }).lean();
    res.json({ data: data.map(row => ({ ...row, status: row.status || 'Open' })) });
  }));
  if (!portal) router.get('/report-options', protect(async (req, res) => {
    const { colid, actor, scope } = req.queryIdentity;
    const emails = await Query.distinct('counselloremail', scope);
    const query = { colid, ...(scope.counselloremail ? { email: actor.email } : { $or: [{ role: /^counsel+or$/i }, { email: { $in: emails } }] }) };
    res.json({ data: await User.find(query).select('name email').sort({ name: 1 }).lean() });
  }));
  if (!portal) router.get('/report', protect(async (req, res) => {
    const scope = reportQuery(req.queryIdentity.scope, req.query);
    const rows = await Query.find(scope).select('-messages -requestid').sort({ createdAt: -1 }).lean();
    res.json({ data: rows.map(row => ({ ...row, status: row.status || 'Open' })) });
  }));
  if (portal) router.get('/unread-count', protect(async (req, res) => {
    const rows = await Query.aggregate([
      { $match: { ...req.queryIdentity.scope, unreadLead: true } },
      { $project: { count: { $size: { $filter: { input: { $ifNull: ['$messages', []] }, as: 'message', cond: { $and: [{ $eq: ['$$message.sender', 'Counsellor'] }, { $ne: ['$$message.readLead', true] }] } } } } } },
      { $group: { _id: null, count: { $sum: '$count' } } }
    ]);
    res.json({ count: rows[0]?.count || 0 });
  }));
  if (!portal) router.post('/upload', (req, res, next) => {
    req.url = '/upload'; req.query = { colid: req.queryIdentity.colid };
    req.portalLead = { colid: req.queryIdentity.colid }; req.portalUpload = true;
    require('./crm2ctlrds')(req, res, next);
  });
  if (portal) router.post('/', protect(async (req, res) => {
    const { lead, colid } = req.queryIdentity, subject = text(req.body.subject);
    if (!subject || subject.length > 200) throw fail('Enter a subject up to 200 characters');
    if (!text(lead.counselloremail)) throw fail('No counsellor is assigned to your profile. Please contact admissions.');
    const message = { ...content(req.body), sender: 'Lead', name: lead.name, email: lead.email };
    const data = await Query.findOneAndUpdate({ colid, lead: lead._id, requestid: message.requestid }, { $setOnInsert: { colid, lead: lead._id, leadname: lead.name, leademail: lead.email, counsellorname: lead.counsellorname, counselloremail: text(lead.counselloremail).toLowerCase(), subject, requestid: message.requestid, status: 'Open', messages: [message], unreadStaff: true, unreadLead: false } }, { upsert: true, new: true, runValidators: true });
    await Notification.updateOne({ _id: data._id, colid, recipient: data.counselloremail }, { $setOnInsert: { colid, recipient: data.counselloremail, title: 'New lead query', text: `${data.leadname}: ${data.subject}`, link: `/crm2-lead-messages?query=${data._id}`, read: false } }, { upsert: true });
    res.json({ data });
  }));
  router.get('/:id', protect(async (req, res) => {
    if (!oid(req.params.id)) throw fail('Invalid query');
    const data = await Query.findOne({ ...req.queryIdentity.scope, _id: req.params.id }).lean();
    if (!data) throw fail('Query not found', 404);
    await Query.updateOne({ ...req.queryIdentity.scope, _id: data._id, updatedAt: data.updatedAt }, { $set: { [portal ? 'unreadLead' : 'unreadStaff']: false, ...(portal ? { 'messages.$[reply].readLead': true } : {}) } }, { timestamps: false, ...(portal ? { arrayFilters: [{ 'reply.sender': 'Counsellor' }] } : {}) });
    res.json({ data: { ...data, status: data.status || 'Open' } });
  }));
  if (!portal) router.post('/:id/status', protect(async (req, res) => {
    if (!oid(req.params.id) || !['Open', 'Pending', 'Closed'].includes(req.body.status)) throw fail('Select Open, Pending or Closed');
    const data = await Query.findOneAndUpdate({ ...req.queryIdentity.scope, _id: req.params.id }, { $set: { status: req.body.status } }, { new: true, runValidators: true });
    if (!data) throw fail('Query not found', 404);
    res.json({ data });
  }));
  router.post('/:id/replies', protect(async (req, res) => {
    if (!oid(req.params.id)) throw fail('Invalid query');
    const { scope, actor } = req.queryIdentity, message = { ...content(req.body), sender: portal ? 'Lead' : 'Counsellor', name: actor.name, email: actor.email, sentat: new Date() };
    const data = await Query.findOneAndUpdate({ ...scope, _id: req.params.id, 'messages.requestid': { $ne: message.requestid } }, { $push: { messages: message }, $set: { [portal ? 'unreadStaff' : 'unreadLead']: true, ...(portal ? { status: 'Open' } : {}) } }, { new: true, runValidators: true });
    if (!data) {
      if (!await Query.exists({ ...scope, _id: req.params.id })) throw fail('Query not found', 404);
      return res.json({ success: true, duplicate: true });
    }
    res.json({ data });
  }));
  return router;
}
function reportQuery(scope, input) {
  require('../services/crm2MonthlyComparison').range(input.from, input.to);
  const query = { ...scope, createdAt: { $gte: new Date(`${input.from}T00:00:00+05:30`), $lte: new Date(`${input.to}T23:59:59.999+05:30`) } };
  if (text(input.counsellor)) {
    if (scope.counselloremail && scope.counselloremail !== text(input.counsellor).toLowerCase()) throw fail('This counsellor is not available to you', 403);
    query.counselloremail = text(input.counsellor).toLowerCase();
  }
  if (text(input.status)) {
    if (!['Open', 'Pending', 'Closed'].includes(input.status)) throw fail('Invalid status');
    if (input.status === 'Open') query.$or = [{ status: 'Open' }, { status: { $exists: false } }, { status: null }, { status: '' }];
    else query.status = input.status;
  }
  return query;
}
module.exports = { staff: routes(false), portal: routes(true), content, reportQuery };
