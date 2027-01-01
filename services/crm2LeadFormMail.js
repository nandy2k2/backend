// Automatic email to a lead who submits a CRM 2 lead form, from the template linked to that form.
// The template can include the lead portal username, password and login link. A password is created only for a lead that
// has none; an existing password is never changed or sent because someone filled in the public form again.
// Sent from the sender chosen on the template (Email Configuration or Email settings). With no choice, the institution's
// default is used (same as document approval alerts). A chosen sender is never replaced by another one.
// Never blocks the submission.
const crypto = require('node:crypto');
const derive = require('node:util').promisify(crypto.scrypt);
const { Lead } = require('../Models/crm2ds');
const Institution = require('../Models/institutions');
const EmailConfiguration = require('../Models/emailconfigurationds');
const { Template, EmailLog } = require('../Models/crm2leadformemailds');
const vault = require('./crm2PasswordVault');
const { deps } = require('./crm2DocApprovalMail');
const Look = require('./emailColours');

const text = v => String(v ?? '').trim();
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const PLACEHOLDERS = { name: 'Lead name', email: 'Lead email', phone: 'Lead phone', form: 'Form title', institution: 'Institution name', username: 'Username', password: 'Password', loginlink: 'Login link' };
const TOKEN = /\{\{\s*([^{}]*?)\s*\}\}/g;
const KEEP = 'Use your existing password';
const REPEAT_MS = 10 * 60000;

function cleanTemplate(body) {
  const t = { name: text(body?.name), subject: text(body?.subject).replace(/\s+/g, ' '), body: text(body?.body).replace(/\r\n/g, '\n'), showcredentials: body?.showcredentials === true, showlogin: body?.showlogin === true, active: body?.active !== false };
  t.mailtype = text(body?.mailtype); t.configid = t.mailtype ? text(body?.configid) : '';
  if (t.mailtype && (!['legacy', 'smtp'].includes(t.mailtype) || !/^[a-f\d]{24}$/i.test(t.configid))) throw fail('Choose the sender from the list');
  if (!t.name) throw fail('Enter the template name');
  if (t.name.length > 100) throw fail('Keep the template name under 100 characters');
  if (!t.subject) throw fail('Enter the email subject');
  if (t.subject.length > 200) throw fail('Keep the subject under 200 characters');
  if (!t.body) throw fail('Enter the message');
  if (t.body.length > 10000) throw fail('Keep the message under 10,000 characters');
  for (const m of `${t.subject}\n${t.body}`.matchAll(TOKEN)) if (!PLACEHOLDERS[m[1].toLowerCase()]) throw fail(`{{${m[1]}}} is not a valid placeholder`);
  if ([...t.subject.matchAll(TOKEN)].some(m => m[1].toLowerCase() === 'password')) throw fail('Do not put the password in the subject');
  const c = Look.clean(body?.colours); if (c.errors) throw fail(`Email colours. ${Look.problem(c.errors)}`);
  return { ...t, colours: c.colours, namekey: t.name.toLowerCase() };
}
const settings = () => { const intake = require('../controllers/crm2MailIntake'); return { Model: require('mongoose').models.crm2mailconfig, credentials: intake.smtpCredentials }; };
// Active senders staff can choose from, without passwords.
async function senders(colid) {
  const [legacy, smtp] = await Promise.all([
    EmailConfiguration.find({ colid, isactive: /^yes$/i, username: { $nin: [null, ''] }, password: { $nin: [null, ''] } }).select('username provider type default smtp smptp').sort({ username: 1 }).lean(),
    settings().Model.find({ colid, active: true, smtpHost: { $nin: [null, ''] }, secret: { $nin: [null, ''] } }).select('name username').sort({ name: 1 }).lean()
  ]);
  return [
    ...legacy.filter(r => text(r.smtp || r.smptp) || /gmail/i.test(`${r.provider} ${r.username}`)).map(r => ({ type: 'legacy', id: String(r._id), username: r.username, note: [r.type, r.provider, /^yes$/i.test(r.default) && 'default'].map(text).filter(v => v && v !== 'false').join(' · ') })),
    ...smtp.map(r => ({ type: 'smtp', id: String(r._id), username: r.username, note: text(r.name) }))
  ];
}
// The configuration a template sends from. Throws a readable reason when it cannot be used.
async function senderOf(t, colid) {
  if (!t.mailtype) { const config = await deps.config(colid); if (!config) throw fail('No active email configuration for this institution'); return config; }
  if (t.mailtype === 'smtp') {
    const c = await settings().credentials(colid, t.configid).catch(() => null);
    if (!c) throw fail('The chosen sender in Email settings is inactive, incomplete or deleted');
    return { username: c.username, password: c.password, smtp: c.host, port: c.port, secure: Number(c.port) === 465 ? 'Yes' : 'No' };
  }
  const c = await EmailConfiguration.findOne({ _id: t.configid, colid, isactive: /^yes$/i }).lean();
  if (!c?.username || !c.password) throw fail('The chosen sender in Email Configuration is inactive, incomplete or deleted');
  return c;
}
const uses = (t, ...keys) => [...`${t.subject}\n${t.body}`.matchAll(TOKEN)].some(m => keys.includes(m[1].toLowerCase()));
const needsLogin = t => t.showcredentials || uses(t, 'username', 'password');

function render(t, values) {
  const c = Look.look(t.colours);
  const fill = (s, f) => s.replace(TOKEN, (_, k) => f(k.toLowerCase(), values[k.toLowerCase()] ?? ''));
  const link = /^https?:\/\//i.test(values.loginlink || '') ? values.loginlink : '', apply = /^https?:\/\//i.test(values.applicationlink || '') ? values.applicationlink : '';
  const buttons = [t.showlogin && link && [link, 'Log in', c.button], t.showapply && apply && [apply, 'Open application form', c.button2]].filter(Boolean);
  // bodyhtml: a message designed in the email editor, already cleaned and filled in. footer: other small print, or '' for none.
  const body = t.bodyhtml ?? fill(esc(t.body), (k, v) => (k === 'loginlink' && link ? `<a href="${esc(link)}" style="color:${c.link};font-weight:600">${esc(link)}</a>` : esc(v))).replace(/\n/g, '<br>');
  const row = (k, v) => `<tr><td style="padding:10px 16px;color:#64748b;width:34%">${k}</td><td style="padding:10px 16px;font-weight:700;font-family:Consolas,Menlo,monospace;word-break:break-all">${esc(v)}</td></tr>`;
  const html = `<!doctype html><html><body style="margin:0;background:${c.page};font-family:Segoe UI,Roboto,Arial,sans-serif;color:${c.text}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:24px 12px;background:${c.page}"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:580px;background:${c.card};border-radius:18px;overflow:hidden;border:1px solid #e2e8f0">
${t.header === false ? '' : `<tr><td style="padding:24px 28px;background:${c.band};background-color:${c.solid};color:${c.headingtext};font-size:20px;font-weight:700">${esc(values.institution || values.form)}</td></tr>`}
<tr><td style="padding:26px 28px;font-size:15px;line-height:1.6;color:${c.text}">${body}
${t.showcredentials ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:20px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;font-size:14px;color:#0f172a">${row('Username', values.username)}${row('Password', values.password)}</table>` : ''}
${buttons.length ? `<div style="margin-top:22px">${buttons.map(([to, label, color]) => `<a href="${esc(to)}" style="display:inline-block;margin:0 10px 10px 0;padding:13px 26px;background:${color};color:${c.buttontext};text-decoration:none;border-radius:10px;font-weight:700">${label}</a>`).join('')}</div>` : ''}
${t.footer ?? `<p style="margin:26px 0 0;font-size:12px;color:#94a3b8">You receive this automatic email because this address was entered on “${esc(values.form)}”.</p>`}
</td></tr></table></td></tr></table></body></html>`;
  const plain = [fill(t.body, (_, v) => v), t.showcredentials && `Username: ${values.username}\nPassword: ${values.password}`, ...buttons.map(([to, label]) => `${label}: ${to}`)].filter(Boolean).join('\n\n');
  return { subject: fill(t.subject, (_, v) => v).replace(/\s+/g, ' ').trim(), html, text: plain };
}
const institutionName = async colid => { const r = await Institution.findOne({ colid }).select('institutionname').lean(); return text(r?.institutionname); };
// FRONTEND_URL wins; otherwise the site address staff used when saving. Never taken from the public request.
const siteLink = (path, urls) => { const base = [process.env.FRONTEND_URL, ...urls].map(text).find(u => /^https?:\/\//i.test(u)); return base ? `${base.replace(/\/+$/, '')}${path}` : ''; };
const loginLink = (colid, ...urls) => siteLink(`/lead-login?colid=${colid}`, urls);
// The Smart admission form. It holds no application number: a returning applicant uses “Already started? Log in” there.
const applyLink = (colid, form, ...urls) => siteLink(`/admission-apply-smart?colid=${colid}&formid=${encodeURIComponent(text(form?.formid) || 'default')}${text(form?.level) ? `&level=${encodeURIComponent(text(form.level))}` : ''}`, urls);
const SAMPLE = { name: 'Asha Rao', email: 'asha@example.com', phone: '9876543210', username: 'asha@example.com', password: 'Sample@4827' };
async function sample(t, colid, appurl) { return render(t, { ...SAMPLE, form: 'Admission enquiry', institution: await institutionName(colid), loginlink: loginLink(colid, appurl) }); }

function newPassword() {
  const sets = ['ABCDEFGHJKLMNPQRSTUVWXYZ', 'abcdefghijkmnpqrstuvwxyz', '23456789', '@#$%*!'], all = sets.join('');
  const chars = sets.map(s => s[crypto.randomInt(s.length)]);
  while (chars.length < 10) chars.push(all[crypto.randomInt(all.length)]);
  for (let i = chars.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [chars[i], chars[j]] = [chars[j], chars[i]]; }
  return chars.join('');
}
// Username and password to show. reveal is only for staff sending a failed email again.
async function credentials(colid, leadid, reveal) {
  const lead = await Lead.findOne({ _id: leadid, colid }).select('+password +passwordvault email username').lean();
  const username = text(lead?.username || lead?.email);
  if (!lead?.password) {
    const password = newPassword(), salt = crypto.randomBytes(16).toString('hex');
    const r = await Lead.updateOne({ _id: leadid, colid, password: { $in: [null, ''] } }, { $set: { password: `scrypt:${salt}:${(await derive(password, salt, 64)).toString('hex')}`, passwordvault: vault.seal(password) } });
    if (r.modifiedCount) return { username, password };
  }
  return { username, password: (reveal && lead?.password && vault.reveal(lead).password) || KEEP };
}

// Resolves with the log entry, or null when nothing had to be sent. Never rejects.
async function send(form, lead, { reveal = false, resentby } = {}) {
  if (!text(form?.templateid) || !lead?._id) return null;
  const colid = form.colid;
  const entry = { colid, formid: String(form._id), formtitle: form.title, templateid: text(form.templateid), leadid: String(lead._id), leadname: text(lead.name), to: text(lead.email).toLowerCase(), status: 'Not sent', error: '', ...(resentby ? { resentby } : {}) };
  try {
    if (!resentby && await EmailLog.exists({ colid, formid: entry.formid, leadid: entry.leadid, status: 'Sent', createdAt: { $gt: new Date(Date.now() - REPEAT_MS) } })) return null;
    const template = await Template.findOne({ _id: form.templateid, colid }).lean();
    entry.templatename = template?.name || '';
    if (!template) entry.error = 'The email template no longer exists';
    else if (!template.active) entry.error = 'The email template is inactive';
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(entry.to)) entry.error = 'The lead has no valid email';
    else {
      const config = await senderOf(template, colid).catch(e => { entry.error = e.message; return null; });
      if (config) {
        entry.from = config.username;
        const login = needsLogin(template) ? await credentials(colid, lead._id, reveal) : { username: entry.to, password: '' };
        const message = render(template, { name: text(lead.name), email: entry.to, phone: text(lead.phone), form: form.title, institution: await institutionName(colid), loginlink: loginLink(colid, form.appurl, template.appurl), ...login });
        await deps.send(config, { to: entry.to, ...message });
        entry.status = 'Sent';
      }
    }
  } catch (e) { entry.status = 'Failed'; entry.error = text(e.message).slice(0, 300); }
  if (entry.status !== 'Sent') console.warn(`Lead form email ${entry.status.toLowerCase()}: ${entry.error}`);
  await EmailLog.create(entry).catch(() => {});
  return entry;
}
const queue = (form, lead) => { if (text(form?.templateid)) setImmediate(() => { send(form, lead); }); };
module.exports = { senders, senderOf, PLACEHOLDERS, KEEP, cleanTemplate, needsLogin, render, sample, send, queue, credentials, loginLink, applyLink };
