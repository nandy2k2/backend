// Email templates of CRM 2 lead forms and the log of automatic emails. Added to /api/v2/crm2-lead-forms, behind its staff
// check, so colid always comes from the login.
const mongoose = require('mongoose');
const { Lead } = require('../Models/crm2ds');
const { Template, EmailLog } = require('../Models/crm2leadformemailds');
const mail = require('../services/crm2LeadFormMail');
const { deps } = require('../services/crm2DocApprovalMail');
const oid = v => { if (!mongoose.isValidObjectId(v)) throw Error('Invalid record'); return String(v); };
const origin = req => { const o = String(req.get?.('origin') || '').trim(); return /^https?:\/\/[^\s/]+$/i.test(o) ? o : ''; };

module.exports = function register(router, auth, Form) {
  router.get('/templates', auth(async (req, res, a) => {
    const [templates, forms, sent, config, senders] = await Promise.all([
      Template.find({ colid: a.colid }).select('-namekey').sort({ name: 1 }).lean(), Form.find({ colid: a.colid, templateid: { $nin: [null, ''] } }).select('title templateid active').lean(),
      EmailLog.aggregate([{ $match: { colid: a.colid, status: 'Sent' } }, { $group: { _id: '$templateid', n: { $sum: 1 } } }]), deps.config(a.colid), mail.senders(a.colid)
    ]);
    const sender = t => (t.mailtype ? senders.find(s => s.type === t.mailtype && s.id === t.configid)?.username : config?.username) || '';
    const count = new Map(sent.map(s => [s._id, s.n]));
    res.json({ placeholders: mail.PLACEHOLDERS, automatic: config?.username || '', senders, templates: templates.map(t => ({ ...t, sender: sender(t), forms: forms.filter(f => f.templateid === String(t._id)).map(f => f.title), sent: count.get(String(t._id)) || 0 })) });
  }));
  router.post('/templates/save', auth(async (req, res, a) => {
    const set = { ...mail.cleanTemplate(req.body), updatedby: a.email, ...(origin(req) ? { appurl: origin(req) } : {}) }, id = req.body.id ? oid(req.body.id) : '';
    if (set.mailtype) await mail.senderOf(set, a.colid);
    if (await Template.exists({ colid: a.colid, namekey: set.namekey, ...(id ? { _id: { $ne: id } } : {}) })) throw Error('An email template with this name already exists');
    const row = id ? await Template.findOneAndUpdate({ _id: id, colid: a.colid }, { $set: set }, { new: true }).lean() : await Template.create({ ...set, colid: a.colid, createdby: a.email });
    if (!row) throw Error('Email template not found');
    res.json({ _id: String(row._id), name: row.name, active: row.active, showcredentials: row.showcredentials, showlogin: row.showlogin });
  }));
  router.post('/templates/delete', auth(async (req, res, a) => {
    const id = oid(req.body.id), used = await Form.find({ colid: a.colid, templateid: id }).select('title').lean();
    if (used.length) throw Error(`This template is used by: ${used.map(f => f.title).join(', ')}. Choose another template on ${used.length === 1 ? 'that form' : 'those forms'} first.`);
    const r = await Template.deleteOne({ _id: id, colid: a.colid });
    if (!r.deletedCount) throw Error('Email template not found');
    res.json({ message: 'Email template deleted' });
  }));
  router.post('/templates/preview', auth(async (req, res, a) => { const { subject, html } = await mail.sample(mail.cleanTemplate(req.body), a.colid, origin(req)); res.json({ subject, html }); }));
  // A test goes only to the signed-in staff user, with sample details.
  router.post('/templates/test', auth(async (req, res, a) => {
    const t = mail.cleanTemplate(req.body), config = await mail.senderOf(t, a.colid), message = await mail.sample(t, a.colid, origin(req));
    await deps.send(config, { to: a.email, ...message, subject: `[Test] ${message.subject}` });
    res.json({ message: `Test email sent from ${config.username} to ${a.email}` });
  }));
  router.get('/emails', auth(async (req, res, a) => res.json({ rows: await EmailLog.find({ colid: a.colid, ...(req.query.formid ? { formid: oid(req.query.formid) } : {}) }).sort({ createdAt: -1 }).limit(300).lean() })));
  router.post('/emails/resend', auth(async (req, res, a) => {
    const old = await EmailLog.findOne({ _id: oid(req.body.id), colid: a.colid }).lean();
    if (!old) throw Error('Email not found');
    if (old.status === 'Sent') throw Error('This email was already sent');
    const [form, lead] = await Promise.all([Form.findOne({ _id: old.formid, colid: a.colid }).lean(), Lead.findOne({ _id: old.leadid, colid: a.colid }).select('name email phone').lean()]);
    if (!form || !lead) throw Error('The lead or the form no longer exists');
    if (!form.templateid) throw Error('This form has no email template now');
    const sent = await mail.send(form, lead, { reveal: true, resentby: a.email });
    if (sent.status !== 'Sent') throw Error(`Not sent: ${sent.error}`);
    res.json({ message: `Email sent to ${sent.to}` });
  }));
};
