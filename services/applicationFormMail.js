// Emails to an applicant: welcome (first save of the form), form submitted, application fee paid and provisional fee paid.
// Set up for each application form on CRM 2 Admin Dashboard 2 > Application forms > Emails.
// Sending never delays or stops a registration, a submission or a payment.
const { Setting, Log } = require('../Models/admissionformmailds');
const Form = require('../Models/admissiondynamicform'), Application = require('../Models/admissionapplicationdynamic'), Institution = require('../Models/institutions');
const M = require('./crm2LeadFormMail');
const { deps } = require('./crm2DocApprovalMail');
const text = v => String(v ?? '').trim(), fail = (message, errors, status = 400) => Object.assign(Error(message), { status, errors });
const COMMON = { name: 'Applicant name', email: 'Applicant email', phone: 'Applicant mobile', applicationno: 'Application number', form: 'Form title', academicyear: 'Academic year', program: 'Program', programcode: 'Program code', institution: 'Institution name', username: 'Username', loginlink: 'Applicant login link' };
const MONEY = { ...COMMON, amount: 'Amount paid', paymentref: 'Payment reference', paymentdate: 'Payment date' };
const END = '\n\nRegards,\nAdmissions, {{institution}}';
const EVENTS = {
  welcome: { title: 'Welcome email', when: 'Sent when an applicant registers, that is, saves the form for the first time', fields: COMMON, subject: 'Welcome to {{institution}}', body: `Dear {{name}},\n\nThank you for registering for {{program}} ({{academicyear}}).\nYour application number is {{applicationno}}. Your username is {{username}}, with the password you chose.\n\nYou can log in at any time to complete your application, upload documents and pay your fees.${END}`, showlogin: true },
  submitted: { title: 'Form submitted', when: 'Sent when an applicant submits the form', fields: COMMON, subject: 'Application received: {{applicationno}}', body: `Dear {{name}},\n\nWe have received your application for {{program}}, academic year {{academicyear}}.\nApplication number: {{applicationno}}\n\nPlease keep this number for future use.${END}`, showlogin: true },
  application: { title: 'Application fee paid', when: 'Sent when the application fee is paid, online or to the admissions office', fields: MONEY, subject: 'Application fee received: {{applicationno}}', body: `Dear {{name}},\n\nWe have received your application fee of {{amount}} for {{program}} on {{paymentdate}}.\nPayment reference: {{paymentref}}\n\nLog in and open Payments to download the receipt.${END}`, showlogin: true },
  provisional: { title: 'Provisional admission fee paid', when: 'Sent when the provisional admission fee is paid, online or to the admissions office', fields: MONEY, subject: 'Provisional admission fee received: {{applicationno}}', body: `Dear {{name}},\n\nWe have received your provisional admission fee of {{amount}} for {{program}} on {{paymentdate}}.\nPayment reference: {{paymentref}}\n\nLog in and open Payments to download the receipt.${END}`, showlogin: true }
};
const TOKEN = /\{\{\s*([^{}]*?)\s*\}\}/g, KEYS = Object.keys(EVENTS);
const formOf = async (colid, formid) => { const f = await Form.findOne({ colid, formid }).select('formid title').lean(); if (!f) throw fail('Form not found', null, 404); return f; };

function cleanEvent(id, v) {
  const e = EVENTS[id], out = { on: v?.on === true, subject: text(v?.subject).replace(/\s+/g, ' '), body: text(v?.body).replace(/\r\n?/g, '\n'), showlogin: v?.showlogin === true }, errors = {};
  if (out.on && !out.subject) errors.subject = 'Enter the subject'; else if (out.subject.length > 200) errors.subject = 'Use at most 200 letters';
  if (out.on && !out.body) errors.body = 'Enter the message'; else if (out.body.length > 10000) errors.body = 'Use at most 10,000 letters';
  for (const k of ['subject', 'body']) { const bad = [...out[k].matchAll(TOKEN)].find(m => !Object.hasOwn(e.fields, m[1].toLowerCase())); if (bad && !errors[k]) errors[k] = `{{${bad[1]}}} cannot be used here`; }
  return { out, errors };
}
async function clean(colid, b) {
  const out = { mailtype: text(b?.mailtype), configid: text(b?.mailtype) ? text(b?.configid) : '' }, errors = {};
  if (out.mailtype && !(await M.senders(colid)).some(s => s.type === out.mailtype && s.id === out.configid)) errors.sender = 'Choose a sender from the list';
  for (const id of KEYS) { const x = cleanEvent(id, b?.[id]); out[id] = x.out; if (Object.keys(x.errors).length) errors[id] = x.errors; }
  const first = errors.sender || Object.entries(errors).map(([id, e]) => `${EVENTS[id].title}: ${Object.values(e)[0]}`)[0];
  if (first) throw fail(first, errors); return out;
}
async function read(colid, formid) {
  const form = await formOf(colid, formid), [row, senders, automatic, counts] = await Promise.all([Setting.findOne({ colid, formid: form.formid }).lean(), M.senders(colid), deps.config(colid), Log.aggregate([{ $match: { colid, formid: form.formid } }, { $group: { _id: { e: '$event', s: '$status' }, n: { $sum: 1 } } }])]);
  const events = KEYS.map(id => { const { title, when, fields, subject, body, showlogin } = EVENTS[id], s = row?.[id]; return { id, title, when, fields, on: row ? !!s?.on : true, subject: s?.subject || subject, body: s?.body || body, showlogin: row ? !!s?.showlogin : showlogin, sent: counts.find(c => c._id.e === id && c._id.s === 'Sent')?.n || 0, failed: counts.find(c => c._id.e === id && c._id.s === 'Failed')?.n || 0 }; });
  return { form, saved: !!row, updatedAt: row?.updatedAt || null, updatedby: row?.updatedby || '', mailtype: row?.mailtype || '', configid: row?.configid || '', senders, automatic: automatic?.username || '', events };
}
async function save(actor, formid, body) {
  const colid = actor.colid, form = await formOf(colid, formid), set = await clean(colid, body), url = text(body?.appurl);
  await Setting.updateOne({ colid, formid: form.formid }, { $set: { ...set, ...(/^https?:\/\/[^\s]+$/i.test(url) ? { appurl: url.slice(0, 200) } : {}), updatedby: actor.email } }, { upsert: true });
  return read(colid, form.formid);
}
// A new form made by Duplicate keeps the emails of the first one.
async function copy(colid, from, to, user) { const row = await Setting.findOne({ colid, formid: from }).lean(); if (!row) return; const { _id, __v, createdAt, updatedAt, ...rest } = row; await Setting.create({ ...rest, formid: to, updatedby: user }); }
// Number of emails switched on for each form; a form without a setup is left out.
async function states(colid) { return new Map((await Setting.find({ colid }).lean()).map(r => [r.formid, KEYS.filter(k => r[k]?.on).length])); }

const inr = n => `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`, day = v => (v ? new Date(v).toLocaleDateString('en-IN', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' }) : '');
async function message(set, id, app, form) {
  const pay = id === 'application' ? [app.paidamount || app.applicationfeeamount, app.paymentrefno, app.paiddate] : id === 'provisional' ? [app.provisionalpaidamount || app.provisionalfeeamount, app.provisionalpaymentrefno, app.provisionalpaiddate] : [];
  const inst = await Institution.findOne({ colid: app.colid }).select('institutionname').lean(), number = text(app.applicationnumber) || String(app._id);
  return M.render({ ...set[id], showcredentials: false }, { name: text(app.name) || 'Applicant', email: text(app.email), phone: text(app.phone), applicationno: number, form: text(form?.title) || 'Admission application', academicyear: text(app.academicyear), program: text(app.programapplied) || text(app.programcode), programcode: text(app.programcode), institution: text(inst?.institutionname) || 'Admissions', username: text(app.email).toLowerCase(), loginlink: M.loginLink(app.colid, set.appurl), amount: inr(pay[0]), paymentref: text(pay[1]), paymentdate: day(pay[2]) });
}
async function deliver(entry, set, app) {
  const done = { status: 'Sent', error: '', sentAt: new Date() };
  try {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(entry.to)) throw Error('The applicant has no valid email');
    const config = await M.senderOf(set, app.colid); done.from = config.username;
    await deps.send(config, { to: entry.to, ...await message(set, entry.event, app, await Form.findOne({ colid: app.colid, formid: entry.formid }).select('title').lean()) });
  } catch (e) { Object.assign(done, { status: 'Failed', error: text(e.message).slice(0, 300), sentAt: null }); console.warn('Application form email', entry.event, done.error); }
  return Log.findOneAndUpdate({ _id: entry._id }, { $set: done }, { new: true }).lean();
}
const settingOf = app => Setting.findOne({ colid: app.colid, formid: text(app.formid) || 'default' }).lean();
// Resolves with the log entry, or null when the email is off, not set up or already sent. Never rejects.
async function send(id, app) {
  try {
    const set = await settingOf(app); if (!set?.[id]?.on) return null;
    const row = { colid: app.colid, formid: set.formid, event: id, applicationid: String(app._id), applicationno: text(app.applicationnumber) || String(app._id), name: text(app.name), to: text(app.email).toLowerCase(), key: `${app._id}|${id}` };
    if (Log.db.readyState === 1) await Log.init().catch(() => {}); // the unique key keeps each email to once, so its index must be ready
    let entry; try { entry = (await Log.create(row)).toObject(); } catch (e) { if (e.code === 11000) return null; throw e; }
    return await deliver(entry, set, app);
  } catch (e) { console.error('Application form email', id, e.message); return null; }
}
const queue = (id, app) => { if (app?._id) setImmediate(() => { send(id, app); }); };
// After a confirmed payment the application is read again, so the email has the saved amount and reference.
const paid = (kind, colid, applicationid) => setImmediate(async () => { try { const app = await Application.findOne({ _id: applicationid, colid }).lean(); if (app) await send(kind === 'Provisional' ? 'provisional' : 'application', app); } catch (e) { console.error('Application form email', e.message); } });
// 'custom': this form's own email is queued. 'off': switched off in its setup. '': no setup, so the older standard email goes out.
async function submitted(app) { const set = await settingOf(app).catch(() => null); if (!set) return ''; if (!set.submitted?.on) return 'off'; queue('submitted', app); return 'custom'; }

async function log(colid, formid) { return { rows: (await Log.find({ colid, formid }).sort({ createdAt: -1 }).limit(1000).lean()).map(({ key, colid: c, ...r }) => ({ ...r, _id: String(r._id), title: EVENTS[r.event]?.title || r.event })) }; }
async function resend(actor, formid, id) {
  if (!/^[a-f\d]{24}$/i.test(text(id))) throw fail('Email not found', null, 404);
  const stuck = { status: 'Sending', updatedAt: { $lt: new Date(Date.now() - 2 * 60000) } }, entry = await Log.findOneAndUpdate({ _id: id, colid: actor.colid, formid, $or: [{ status: 'Failed' }, stuck] }, { $set: { status: 'Sending', resentby: actor.email } }, { new: true }).lean();
  if (!entry) throw fail('Only an email that failed can be sent again', null, 409);
  const [set, app] = await Promise.all([Setting.findOne({ colid: actor.colid, formid }).lean(), Application.findOne({ _id: entry.applicationid, colid: actor.colid }).lean()]);
  if (!app || !set) { await Log.updateOne({ _id: entry._id }, { $set: { status: 'Failed' } }); throw fail(app ? 'Save the email setup first' : 'This application was deleted', null, 409); }
  // The address may have been corrected since then.
  const to = text(app.email).toLowerCase(); await Log.updateOne({ _id: entry._id }, { $set: { to } });
  const done = await deliver({ ...entry, to }, { ...set, [entry.event]: set[entry.event]?.body ? set[entry.event] : EVENTS[entry.event] }, app); if (done.status !== 'Sent') throw fail(done.error || 'The email was not sent'); return done;
}
const SAMPLE = { _id: '65f0c0c0c0c0c0c0c0c0c0c0', applicationnumber: 'APP-1024', name: 'Asha Rao', email: 'asha@example.com', phone: '9876543210', academicyear: '2027-28', programapplied: 'Bachelor of Commerce', programcode: 'BCOM', paidamount: 500, provisionalpaidamount: 5000, paymentrefno: 'PAY-4471', provisionalpaymentrefno: 'PAY-4472', paiddate: new Date(), provisionalpaiddate: new Date() };
async function sample(colid, formid, id, body) {
  if (!Object.hasOwn(EVENTS, text(id))) throw fail('Choose an email'); const form = await formOf(colid, formid), { out, errors } = cleanEvent(id, { ...body?.event, on: true }); if (Object.keys(errors).length) throw fail(Object.values(errors)[0], { [id]: errors });
  return message({ [id]: out, appurl: text(body?.appurl) }, id, { ...SAMPLE, colid }, form);
}
async function test(actor, formid, id, body) {
  const m = await sample(actor.colid, formid, id, body), pick = { mailtype: text(body?.mailtype), configid: text(body?.configid) }; if (pick.mailtype && !(await M.senders(actor.colid)).some(s => s.type === pick.mailtype && s.id === pick.configid)) throw fail('Choose a sender from the list', { sender: 'Choose a sender from the list' });
  const config = await M.senderOf(pick, actor.colid); try { await deps.send(config, { to: actor.email, ...m, subject: `Test: ${m.subject}` }); } catch (e) { throw fail(`The email was not sent: ${text(e.message).slice(0, 200)}`); } return { to: actor.email, from: config.username };
}
module.exports = { EVENTS, KEYS, cleanEvent, read, save, copy, states, send, queue, paid, submitted, log, resend, sample, test };
