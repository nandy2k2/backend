const test = require('node:test'), assert = require('node:assert/strict'), mongoose = require('mongoose');
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test';
const { Lead } = require('../Models/crm2ds'), Institution = require('../Models/institutions'), { Template, EmailLog } = require('../Models/crm2leadformemailds');
const mail = require('../services/crm2LeadFormMail'), { deps } = require('../services/crm2DocApprovalMail'), { photoOf, linkPhoto } = require('../utils/admissionPhoto');
const chain = v => ({ select: () => chain(v), sort: () => chain(v), lean: async () => v });
const id = '1'.repeat(24), base = { name: 'Welcome', subject: 'Hi {{name}}', body: 'Dear {{ name }}\nLog in: {{loginlink}}', showcredentials: true, showlogin: true, active: true };
const form = { _id: id, colid: 42, title: 'Enquiry', templateid: id, appurl: 'https://site.test' }, lead = { _id: id, name: 'A <b>', email: 'A@x.in', phone: '9' };
function setup(t, { template = base, saved = { email: 'a@x.in' }, config = { username: 'u' }, recent = null } = {}) {
  const sent = [], logs = []; delete process.env.FRONTEND_URL;
  t.mock.method(Template, 'findOne', q => { assert.equal(q.colid, 42); return chain(template); }); t.mock.method(Institution, 'findOne', () => chain({ institutionname: 'My College' }));
  t.mock.method(EmailLog, 'exists', async () => recent); t.mock.method(EmailLog, 'create', async e => { logs.push(e); }); t.mock.method(Lead, 'findOne', q => { assert.equal(q.colid, 42); return chain(saved); });
  const update = t.mock.method(Lead, 'updateOne', async () => ({ modifiedCount: 1 })); t.mock.method(deps, 'config', async () => config); t.mock.method(deps, 'send', async (_, m) => { sent.push(m); }); t.mock.method(console, 'warn', () => {});
  return { sent, logs, update };
}
test('templates are validated and values are escaped', () => {
  for (const [bad, re] of [[{ name: '' }, /template name/], [{ subject: '' }, /subject/], [{ body: ' ' }, /message/], [{ body: '{{nmae}}' }, /not a valid placeholder/], [{ subject: '{{password}}' }, /password in the subject/]]) assert.throws(() => mail.cleanTemplate({ ...base, ...bad }), re);
  const r = mail.render(base, { name: '<i>x</i>', username: 'u', password: 'p&1', loginlink: 'https://s.test/lead-login', form: 'F' });
  assert.match(r.html, /&lt;i&gt;x/); assert(!r.html.includes('<i>x')); assert.match(r.html, /p&amp;1/); assert.match(r.html, /href="https:\/\/s.test\/lead-login"/); assert.match(r.text, /Password: p&1/); assert.equal(r.subject, 'Hi <i>x</i>');
});
test('a new lead gets a working password and login link; the log never holds the password', async t => {
  const { sent, logs, update } = setup(t); assert.equal((await mail.send(form, lead)).status, 'Sent');
  const password = /Password: (\S+)/.exec(sent[0].text)[1], set = update.mock.calls[0].arguments[1].$set;
  assert(await require('../services/crm2LeadPortalAuth').verify(password, set.password)); assert.equal(sent[0].to, 'a@x.in'); assert.match(sent[0].text, /https:\/\/site\.test\/lead-login\?colid=42/);
  assert(!JSON.stringify(logs).includes(password)); assert.deepEqual(update.mock.calls[0].arguments[0].password, { $in: [null, ''] });
});
test('an existing password is neither changed nor sent; repeats, missing setup and failures are handled', async t => {
  let x = setup(t, { saved: { email: 'a@x.in', password: 'plain-old' } }); await mail.send(form, lead); assert.equal(x.update.mock.callCount(), 0); assert.match(x.sent[0].text, /Use your existing password/); assert(!x.sent[0].text.includes('plain-old'));
  await mail.send(form, lead, { reveal: true, resentby: 's' }); assert.match(x.sent[1].text, /plain-old/);
  t.mock.restoreAll(); x = setup(t, { recent: { _id: 1 } }); assert.equal(await mail.send(form, lead), null); assert.equal(await mail.send({ ...form, templateid: '' }, lead), null); assert.equal(x.sent.length, 0);
  t.mock.restoreAll(); x = setup(t, { config: null }); assert.match((await mail.send(form, lead)).error, /No active email configuration/); assert.equal(x.update.mock.callCount(), 0);
  t.mock.restoreAll(); x = setup(t, { template: { ...base, active: false } }); assert.match((await mail.send(form, lead)).error, /inactive/);
  t.mock.restoreAll(); setup(t); t.mock.method(deps, 'send', async () => { throw Error('SMTP down'); }); const f = await mail.send(form, lead); assert.deepEqual([f.status, f.error], ['Failed', 'SMTP down']);
});
test('the uploaded photo goes to the right lead', async t => {
  const documents = [{ documenttype: 'Photo', url: 'https://f/1.jpg' }, { documenttype: 'photo', url: 'https://f/2.jpg' }, { documenttype: 'Photo', url: 'javascript:1' }, { documenttype: 'ID', url: 'https://f/3.jpg' }];
  assert.equal(photoOf({ documents }), 'https://f/2.jpg'); assert.equal(photoOf({}), '');
  const up = t.mock.method(Lead, 'updateOne', async () => ({ modifiedCount: 1 }));
  assert(await linkPhoto({ colid: 42, crmleadid: id, documents })); assert.equal(up.mock.calls[0].arguments[0]._id, id); assert.deepEqual(up.mock.calls[0].arguments[1], { $set: { photo: 'https://f/2.jpg' } });
  await linkPhoto({ colid: 42, email: 'a@x.in', phone: '+91 98765 43210', documents }); const q = up.mock.calls[1].arguments[0]; assert.equal(q.colid, 42); assert(q.email.test('A@x.in')); assert(q.phonekey.test('9876543210')); assert.deepEqual(q.photo, { $in: [null, ''] });
  assert.equal(await linkPhoto({ colid: 42, email: 'a@x.in', phone: '12', documents }), false);
});
test('the chosen sender is used, never replaced, and scoped to the institution', async t => {
  const Email = require('../Models/emailconfigurationds'), intake = require('../controllers/crm2MailIntake'), used = [];
  let x = setup(t, { template: { ...base, mailtype: 'legacy', configid: id } }); t.mock.method(deps, 'send', async c => { used.push(c); });
  let row = { username: 'office@x.in', password: 'p', smtp: 's' }; t.mock.method(Email, 'findOne', q => { assert.equal(q.colid, 42); assert.equal(q._id, id); return chain(row); });
  assert.deepEqual([(await mail.send(form, lead)).status, x.logs[0].from, used[0].username], ['Sent', 'office@x.in', 'office@x.in']);
  row = null; const e = await mail.send(form, lead); assert.equal(e.status, 'Not sent'); assert.match(e.error, /Email Configuration is inactive/); assert.equal(used.length, 1);
  t.mock.method(intake, 'smtpCredentials', async (colid, cid) => { assert.deepEqual([colid, cid], [42, id]); return { host: 'smtp.x.in', port: 465, username: 'set@x.in', password: 'q' }; });
  assert.deepEqual(await mail.senderOf({ mailtype: 'smtp', configid: id }, 42), { username: 'set@x.in', password: 'q', smtp: 'smtp.x.in', port: 465, secure: 'Yes' });
  for (const bad of [{ mailtype: 'x', configid: id }, { mailtype: 'smtp', configid: '' }]) assert.throws(() => mail.cleanTemplate({ ...base, ...bad }), /sender from the list/);
  assert.equal(mail.cleanTemplate({ ...base, mailtype: '', configid: id }).configid, '');
});
