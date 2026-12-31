// Emails to an applicant: welcome (first save of the form), form submitted, application fee paid, provisional fee paid and entrance test fee paid.
// Set up for each application form on CRM 2 Admin Dashboard 2 > Application forms > Emails.
// Sending never delays or stops a registration, a submission or a payment.
const { Setting, Log, Image } = require('../Models/admissionformmailds'), crypto = require('node:crypto');
const H = require('./emailHtml'), Pdf = require('./applicationMailPdf'), Stats = require('./applicationMailAnalytics');
const Form = require('../Models/admissiondynamicform'), Application = require('../Models/admissionapplicationdynamic'), Institution = require('../Models/institutions');
const M = require('./crm2LeadFormMail');
const { deps } = require('./crm2DocApprovalMail'), Look = require('./emailColours');
const { TrackingSettings } = require('../Models/crm2campaignds'), { trackingOrigin } = require('../utils/crm2Campaign');
const text = v => String(v ?? '').trim(), fail = (message, errors, status = 400) => Object.assign(Error(message), { status, errors });
const COMMON = { name: 'Applicant name', email: 'Applicant email', phone: 'Applicant mobile', applicationno: 'Application number', form: 'Form title', academicyear: 'Academic year', program: 'Program', programcode: 'Program code', institution: 'Institution name', username: 'Username', password: 'Password', loginlink: 'Lead login link', applicationlink: 'Application form link' };
const MONEY = { ...COMMON, amount: 'Amount paid', paymentref: 'Payment reference', paymentdate: 'Payment date' };
const END = '\n\nRegards,\nAdmissions, {{institution}}';
const EVENTS = {
  welcome: { title: 'Welcome email', when: 'Sent when an applicant registers, that is, saves the form for the first time', fields: COMMON, subject: 'Welcome to {{institution}}', body: `Dear {{name}},\n\nThank you for registering for {{program}} ({{academicyear}}).\nYour application number is {{applicationno}}. Your username is {{username}}, with the password you chose.\n\nYou can log in at any time to complete your application, upload documents and pay your fees.${END}`, showlogin: true },
  submitted: { title: 'Form submitted', when: 'Sent when an applicant submits the form', fields: COMMON, subject: 'Application received: {{applicationno}}', body: `Dear {{name}},\n\nWe have received your application for {{program}}, academic year {{academicyear}}.\nApplication number: {{applicationno}}\n\nPlease keep this number for future use.${END}`, showlogin: true },
  application: { title: 'Application fee paid', when: 'Sent when the application fee is paid, online or to the admissions office', fields: MONEY, subject: 'Application fee received: {{applicationno}}', body: `Dear {{name}},\n\nWe have received your application fee of {{amount}} for {{program}} on {{paymentdate}}.\nPayment reference: {{paymentref}}\n\nLog in and open Payments to download the receipt.${END}`, showlogin: true },
  provisional: { title: 'Provisional admission fee paid', when: 'Sent when the provisional admission fee is paid, online or to the admissions office', fields: MONEY, subject: 'Provisional admission fee received: {{applicationno}}', body: `Dear {{name}},\n\nWe have received your provisional admission fee of {{amount}} for {{program}} on {{paymentdate}}.\nPayment reference: {{paymentref}}\n\nLog in and open Payments to download the receipt.${END}`, showlogin: true },
  entrance: { title: 'Entrance test fee paid', when: 'Sent when the entrance test fee is paid, online or to the admissions office', fields: MONEY, subject: 'Entrance test fee received: {{applicationno}}', body: `Dear {{name}},\n\nWe have received your entrance test fee of {{amount}} for {{program}} on {{paymentdate}}.\nPayment reference: {{paymentref}}\n\nLog in and open Payments to download the receipt.${END}`, showlogin: true }
};
// Files that can go with each email. A receipt exists only after a payment, and a form only after it is submitted.
const ATTACH = { welcome: [], submitted: ['form'], application: ['form', 'receipt'], provisional: ['form', 'receipt'], entrance: ['form', 'receipt'] };
const PAID = { application: ['Application', 'Application-fee'], provisional: ['Provisional', 'Provisional-admission-fee'], entrance: ['Entrance', 'Entrance-test-fee'] }, feeOf = id => PAID[id] && require('./applicantFeePay').FIELDS[PAID[id][0]];
const TITLES = Object.fromEntries(Object.entries(EVENTS).map(([id, e]) => [id, e.title])), MAXHTML = 90000, MAXIMAGES = 10, IMAGEBYTES = 1024 * 1024, ALLBYTES = 5 * IMAGEBYTES;
const TOKEN = /\{\{\s*([^{}]*?)\s*\}\}/g, KEYS = Object.keys(EVENTS);
const formOf = async (colid, formid) => { const f = await Form.findOne({ colid, formid }).select('formid title level').lean(); if (!f) throw fail('Form not found', null, 404); return f; };

// `e` describes the email. Predesigned lead forms use the same checks with their own list of details.
function cleanEvent(id, v, e = EVENTS[id]) {
  const can = ATTACH[id] || [], designed = typeof v?.html === 'string' ? H.clean(v.html.slice(0, MAXHTML * 3)) : null;
  const out = { on: v?.on === true, subject: text(v?.subject).replace(/\s+/g, ' '), body: designed ? designed.text || (designed.html.includes('<img') ? '[Image]' : '') : text(v?.body).replace(/\r\n?/g, '\n'), html: designed && (designed.text || designed.html.includes('<img')) ? designed.html : '', header: v?.header !== false, attachform: v?.attachform === true && can.includes('form'), attachreceipt: v?.attachreceipt === true && can.includes('receipt'), showlogin: v?.showlogin === true, showcredentials: v?.showcredentials === true, showapply: v?.showapply === true }, errors = {}, look = Look.clean(v?.colours);
  out.colours = look.colours; if (look.errors) errors.colours = `Email colours. ${Look.problem(look.errors)}`;
  if (out.on && !out.subject) errors.subject = 'Enter the subject'; else if (out.subject.length > 200) errors.subject = 'Use at most 200 letters';
  if (out.on && !out.body) errors.body = 'Enter the message'; else if (out.html.length > MAXHTML) errors.body = 'This message is too long for an email. Make it shorter.'; else if (out.body.length > 10000) errors.body = 'Use at most 10,000 letters'; else if (designed && designed.images.length > MAXIMAGES) errors.body = `Use at most ${MAXIMAGES} images`;
  for (const k of ['subject', 'body']) { const bad = [...out[k].matchAll(TOKEN)].find(m => !Object.hasOwn(e.fields, m[1].toLowerCase())); if (bad && !errors[k]) errors[k] = `{{${bad[1]}}} cannot be used here`; }
  if (out.html && !errors.body) {
    const inLinks = H.hrefs(out.html).flatMap(H.tokens);
    if (inLinks.includes('password')) errors.body = 'Do not put the password in a link'; else if (inLinks.some(k => !Object.hasOwn(e.fields, k))) errors.body = 'A link has a detail that cannot be used here';
    // {{na<b>me}}</b> would reach the applicant as typed.
    else if (/\{\{|\}\}/.test(out.html.replace(TOKEN, (m, k) => (k.includes('<') ? '{{' : '')))) errors.body = 'A detail such as {{name}} is broken by formatting. Delete it and insert it again.';
  }
  // The subject shows in notifications and mail lists.
  if (!errors.subject && [...out.subject.matchAll(TOKEN)].some(m => m[1].toLowerCase() === 'password')) errors.subject = 'Do not put the password in the subject';
  return { out, errors };
}
async function clean(colid, b) {
  const out = { mailtype: text(b?.mailtype), configid: text(b?.mailtype) ? text(b?.configid) : '' }, errors = {};
  if (out.mailtype && !(await M.senders(colid)).some(s => s.type === out.mailtype && s.id === out.configid)) errors.sender = 'Choose a sender from the list';
  for (const id of KEYS) { const x = cleanEvent(id, b?.[id]); out[id] = x.out; if (Object.keys(x.errors).length) errors[id] = x.errors; }
  const used = id => [...new Set([...(out[id].html || '').matchAll(/image:([a-f\d]{32})/g)].map(m => m[1]))];
  for (const id of KEYS) if (!errors[id] && used(id).length) { const list = used(id), found = await Image.find({ colid, token: { $in: list } }).select('size').lean(); if (found.length < list.length) errors[id] = { body: 'An image is missing. Remove it and add it again.' }; else if (found.reduce((a, x) => a + x.size, 0) > ALLBYTES) errors[id] = { body: 'The images are more than 5 MB together. Use smaller images.' }; }
  const first = errors.sender || Object.entries(errors).map(([id, e]) => `${EVENTS[id].title}: ${Object.values(e)[0]}`)[0];
  if (first) throw fail(first, errors); return out;
}
async function read(colid, formid) {
  const form = await formOf(colid, formid), [row, senders, automatic, counts] = await Promise.all([Setting.findOne({ colid, formid: form.formid }).lean(), M.senders(colid), deps.config(colid), Log.aggregate([{ $match: { colid, formid: form.formid } }, { $group: { _id: { e: '$event', s: '$status' }, n: { $sum: 1 } } }])]);
  const events = KEYS.map(id => { const { title, when, fields, subject, body, showlogin } = EVENTS[id], s = row?.[id]; return { id, title, when, fields, on: row ? !!s?.on : true, subject: s?.subject || subject, body: s?.body || body, showlogin: row ? !!s?.showlogin : showlogin, showcredentials: !!s?.showcredentials, showapply: !!s?.showapply, colours: s?.colours || null, html: s?.html || H.fromText(s?.body || body), starthtml: H.fromText(body), startsubject: subject, header: s?.header !== false, attach: ATTACH[id], attachform: !!s?.attachform, attachreceipt: row ? !!s?.attachreceipt : ATTACH[id].includes('receipt'), sent: counts.find(c => c._id.e === id && c._id.s === 'Sent')?.n || 0, failed: counts.find(c => c._id.e === id && c._id.s === 'Failed')?.n || 0 }; });
  const base = await trackBase(colid, row);
  return { tracking: !!base, form, saved: !!row, updatedAt: row?.updatedAt || null, updatedby: row?.updatedby || '', mailtype: row?.mailtype || '', configid: row?.configid || '', senders, automatic: automatic?.username || '', events };
}
// The server's own public address: the one in CRM 2 email tracking configuration, else the address staff used when saving.
const publicUrl = v => { try { return trackingOrigin(text(v)); } catch { return ''; } };
async function trackBase(colid, set) { const row = await TrackingSettings.findById(colid).select('publicUrl').lean(), url = publicUrl(row?.publicUrl) || publicUrl(set?.apiurl); return url ? `${url}/api/v2/public/application-email` : ''; }
async function save(actor, formid, body, host) {
  const colid = actor.colid, form = await formOf(colid, formid), set = await clean(colid, body), url = text(body?.appurl), api = publicUrl(host);
  await Setting.updateOne({ colid, formid: form.formid }, { $set: { ...set, ...(/^https?:\/\/[^\s]+$/i.test(url) ? { appurl: url.slice(0, 200) } : {}), ...(api ? { apiurl: api } : {}), updatedby: actor.email } }, { upsert: true });
  return read(colid, form.formid);
}
// A new form made by Duplicate keeps the emails of the first one.
async function copy(colid, from, to, user) { const row = await Setting.findOne({ colid, formid: from }).lean(); if (!row) return; const { _id, __v, createdAt, updatedAt, ...rest } = row; await Setting.create({ ...rest, formid: to, updatedby: user }); }
// The other forms this setup can be applied to. on = emails switched on there, null = no setup yet.
async function targets(colid, formid) {
  await formOf(colid, formid); const [forms, on, source] = await Promise.all([Form.find({ colid, formid: { $ne: formid } }).select('formid title isactive').sort({ title: 1 }).lean(), states(colid), Setting.exists({ colid, formid })]);
  return { saved: !!source, forms: forms.map(f => ({ formid: f.formid, title: text(f.title) || f.formid, active: f.isactive !== 'No', on: on.has(f.formid) ? on.get(f.formid) : null })) };
}
// Copies the chosen saved emails to other forms. Emails that are not chosen stay as they are there.
async function applyTo(actor, formid, body) {
  const colid = actor.colid, list = v => (Array.isArray(v) ? [...new Set(v.map(text).filter(Boolean))] : []), ids = list(body?.formids), events = list(body?.events), errors = {};
  if (!ids.length) errors.forms = 'Choose at least one form'; else if (ids.length > 200) errors.forms = 'Choose at most 200 forms'; else if (ids.includes(formid)) errors.forms = 'Choose another form';
  if (!events.length) errors.events = 'Choose at least one email'; else if (events.some(e => !KEYS.includes(e))) errors.events = 'Choose emails from the list';
  if (Object.keys(errors).length) throw fail(Object.values(errors)[0], errors); await formOf(colid, formid);
  const [row, found] = await Promise.all([Setting.findOne({ colid, formid }).lean(), Form.distinct('formid', { colid, formid: { $in: ids } })]);
  if (!row) throw fail('Save the email setup of this form first', null, 409); if (found.length < ids.length) throw fail('A chosen form was deleted. Open this list again.', null, 409);
  const set = { ...Object.fromEntries(events.map(id => [id, row[id] || { on: false }])), ...(body.sender === true ? { mailtype: row.mailtype, configid: row.configid } : {}), updatedby: actor.email }, first = Object.fromEntries(['appurl', 'apiurl'].filter(k => row[k]).map(k => [k, row[k]]));
  await Setting.bulkWrite(ids.map(id => ({ updateOne: { filter: { colid, formid: id }, update: { $set: set, $setOnInsert: first }, upsert: true } })), { ordered: false });
  return { forms: ids.length, emails: events.length };
}
// Number of emails switched on for each form; a form without a setup is left out.
async function states(colid) { return new Map((await Setting.find({ colid }).lean()).map(r => [r.formid, KEYS.filter(k => r[k]?.on).length])); }

const inr = n => `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`, day = v => (v ? new Date(v).toLocaleDateString('en-IN', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' }) : '');
// The password the applicant chose on the form. Someone whose lead login has a different password is told to use that one,
// because the Log in button opens the lead login. The password is never kept in the email log.
async function passwordOf(app) {
  if (app.samplepassword) return app.samplepassword;
  const row = await Application.findOne({ _id: app._id, colid: app.colid }).select('password crmleadid').lean(), password = text(row?.password); if (!password) return M.KEEP;
  const lead = row.crmleadid && await require('../Models/crm2ds').Lead.findOne({ _id: row.crmleadid, colid: app.colid }).select('+password').lean();
  return lead?.password && !await require('./crm2LeadPortalAuth').verify(password, lead.password) ? M.KEEP : password;
}
const showsPassword = v => !!v.showcredentials || [...text(v.html || v.body).matchAll(TOKEN)].some(m => m[1].toLowerCase() === 'password');
async function message(set, id, app, form) {
  const f = feeOf(id), pay = f ? [app[f.paid] || app[f.amount], app[f.ref], app[f.date]] : [];
  const inst = await Institution.findOne({ colid: app.colid }).select('institutionname').lean(), number = text(app.applicationnumber) || String(app._id);
  const values = { password: showsPassword(set[id]) ? await passwordOf(app) : '', name: text(app.name) || 'Applicant', email: text(app.email), phone: text(app.phone), applicationno: number, form: text(form?.title) || 'Admission application', academicyear: text(app.academicyear), program: text(app.programapplied) || text(app.programcode), programcode: text(app.programcode), institution: text(inst?.institutionname) || 'Admissions', username: text(app.email).toLowerCase(), loginlink: M.loginLink(app.colid, set.appurl), applicationlink: M.applyLink(app.colid, form || { formid: app.formid }, set.appurl), amount: inr(pay[0]), paymentref: text(pay[1]), paymentdate: day(pay[2]) }, e = set[id];
  const mail = M.render({ on: e.on, subject: e.subject, body: e.body, showlogin: !!e.showlogin, showcredentials: !!e.showcredentials, showapply: !!e.showapply, colours: e.colours, header: e.header !== false, ...(e.html ? { bodyhtml: H.fill(e.html, values) } : {}) }, values), used = [...new Set([...mail.html.matchAll(/src="image:([a-f\d]{32})"/g)].map(m => m[1]))];
  const pictures = used.length ? await Image.find({ colid: app.colid, token: { $in: used } }).lean() : []; return { ...mail, pictures: pictures.map(p => ({ token: p.token, name: p.name, mime: p.mime, data: Buffer.from(p.data.buffer || p.data) })) };
}
// The message as mail programs want it: images inside the email, so they show without asking for them from a website.
const packed = ({ pictures, ...mail }, files = []) => ({ ...mail, html: H.images(mail.html, t => (pictures.some(p => p.token === t) ? `cid:${t}@email` : '')), attachments: [...pictures.map(p => ({ filename: p.name || 'image', content: p.data, contentType: p.mime, cid: `${p.token}@email`, contentDisposition: 'inline' })), ...files] });
const part = v => text(v).replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
// PDFs chosen for this email. A file that cannot be made never stops the email: the reason is kept in the log.
async function filesOf(e, id, app, view) {
  const files = [], problems = [], add = async (label, make) => { try { files.push({ contentType: 'application/pdf', ...await make() }); } catch (x) { problems.push(`${label} not attached: ${text(x.message).slice(0, 120)}`); console.warn('Application form email', label, x.message); } };
  const no = part(app.applicationnumber || app._id);
  if (e.attachform && ATTACH[id].includes('form')) await add('Application form', async () => { const v = view || await require('./studentProfile').applicationView(app); if (!v) throw Error('the application was not found'); return { filename: `Application-form-${no}.pdf`, content: await Pdf.form(v, await Institution.findOne({ colid: app.colid }).select('institutionname address logolink').lean(), await require('./applicationPdfColours').of(app.colid)) }; });
  if (e.attachreceipt && ATTACH[id].includes('receipt')) await add('Fee receipt', async () => { const r = await require('./applicantFeePay').receipt({ kind: PAID[id][0], load: async () => app }); return { filename: `${PAID[id][1]}-receipt-${no}.pdf`, content: await Pdf.receipt(r, ...await require('./applicationPdfColours').receiptLook(app.colid)) }; });
  return { files, note: problems.join('. ') };
}
async function deliver(entry, set, app) {
  const done = { status: 'Sent', error: '', sentAt: new Date() };
  try {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(entry.to)) throw Error('The applicant has no valid email');
    const config = await M.senderOf(set, app.colid); done.from = config.username;
    const mail = packed(await message(set, entry.event, app, await Form.findOne({ colid: app.colid, formid: entry.formid }).select('formid title level').lean())), { files, note } = await filesOf(set[entry.event], entry.event, app), base = await trackBase(app.colid, set);
    mail.attachments.push(...files); Object.assign(done, { attachments: files.map(f => f.filename), attachnote: note, tracked: !!base });
    if (base) { const token = entry.token || crypto.randomBytes(24).toString('hex'), t = H.track(mail.html, base, token); mail.html = t.html; await Log.updateOne({ _id: entry._id }, { $set: { token, links: t.links } }); }
    await deps.send(config, { to: entry.to, ...mail });
  } catch (e) { Object.assign(done, { status: 'Failed', error: text(e.message).slice(0, 300), sentAt: null, tracked: false }); console.warn('Application form email', entry.event, done.error); }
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
const paid = (kind, colid, applicationid) => setImmediate(async () => { try { const app = await Application.findOne({ _id: applicationid, colid }).lean(); if (app) await send(Object.keys(PAID).find(k => PAID[k][0] === kind), app); } catch (e) { console.error('Application form email', e.message); } });
// 'custom': this form's own email is queued. 'off': switched off in its setup. '': no setup, so the older standard email goes out.
async function submitted(app) { const set = await settingOf(app).catch(() => null); if (!set) return ''; if (!set.submitted?.on) return 'off'; queue('submitted', app); return 'custom'; }

async function log(colid, formid) { return { rows: (await Log.find({ colid, formid }).sort({ createdAt: -1 }).select('-token -links').limit(1000).lean()).map(({ key, colid: c, ...r }) => ({ ...r, _id: String(r._id), title: EVENTS[r.event]?.title || r.event })) }; }
const analytics = (colid, q) => Stats.analytics(colid, q || {}, TITLES);
async function addImage(actor, file) {
  const b = file?.buffer, hex = b?.subarray(0, 4).toString('hex') || '', mime = hex === '89504e47' ? 'image/png' : hex.startsWith('ffd8ff') ? 'image/jpeg' : hex === '47494638' ? 'image/gif' : '';
  if (!b?.length) throw fail('Choose an image'); if (!mime) throw fail('Choose a JPG, PNG or GIF image'); if (b.length > IMAGEBYTES) throw fail('Choose an image of at most 1 MB');
  const token = crypto.randomBytes(16).toString('hex'), ext = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif' }[mime], name = `${part(text(file.originalname).replace(/\.[^.]*$/, '')) || 'image'}.${ext}`;
  await Image.create({ colid: actor.colid, token, mime, size: b.length, name, data: b, createdby: actor.email }); return { token, name };
}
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
const SAMPLE = { samplepassword: 'Sample@4827', _id: '65f0c0c0c0c0c0c0c0c0c0c0', applicationnumber: 'APP-1024', name: 'Asha Rao', email: 'asha@example.com', phone: '9876543210', academicyear: '2027-28', programapplied: 'Bachelor of Commerce', programcode: 'BCOM', paidamount: 500, provisionalpaidamount: 5000, paymentrefno: 'PAY-4471', provisionalpaymentrefno: 'PAY-4472', paiddate: new Date(), provisionalpaiddate: new Date(), entrancepaidamount: 1000, entrancepaymentrefno: 'PAY-4473', entrancepaiddate: new Date() };
async function sample(colid, formid, id, body) {
  if (!Object.hasOwn(EVENTS, text(id))) throw fail('Choose an email'); const form = await formOf(colid, formid), { out, errors } = cleanEvent(id, { ...body?.event, on: true }); if (Object.keys(errors).length) throw fail(Object.values(errors)[0], { [id]: errors });
  const app = { ...SAMPLE, colid, paymentstatus: 'SUCCESS', provisionalpaymentstatus: 'SUCCESS', entrancepaymentstatus: 'SUCCESS', applicationfeeamount: 500, provisionalfeeamount: 5000, entrancefeeamount: 1000 }, mail = await message({ [id]: out, appurl: text(body?.appurl) }, id, app, form);
  const view = { form: form.title, number: app.applicationnumber, groups: [{ title: 'Application', facts: [['Application number', app.applicationnumber], ['Academic year', app.academicyear], ['Program applied', app.programapplied], ['Program code', app.programcode]] }, { title: 'Personal details', facts: [['Name', app.name], ['Email', app.email], ['Phone', app.phone]] }], documents: [{ name: 'Photo', filename: 'photo.jpg' }] };
  return { mail, ...await filesOf(out, id, app, view) };
}
// For the screen: images and sample PDFs travel inside the answer.
async function preview(colid, formid, id, body) {
  const { mail: { pictures, ...mail }, files, note } = await sample(colid, formid, id, body);
  return { ...mail, html: H.images(mail.html, t => { const p = pictures.find(x => x.token === t); return p ? `data:${p.mime};base64,${p.data.toString('base64')}` : ''; }), files: files.map(f => ({ filename: f.filename, size: f.content.length, data: f.content.toString('base64') })), note };
}
async function test(actor, formid, id, body) {
  const m = await sample(actor.colid, formid, id, body), pick = { mailtype: text(body?.mailtype), configid: text(body?.configid) }; if (pick.mailtype && !(await M.senders(actor.colid)).some(s => s.type === pick.mailtype && s.id === pick.configid)) throw fail('Choose a sender from the list', { sender: 'Choose a sender from the list' });
  const config = await M.senderOf(pick, actor.colid); try { await deps.send(config, { to: actor.email, ...packed(m.mail, m.files), subject: `Test: ${m.mail.subject}` }); } catch (e) { throw fail(`The email was not sent: ${text(e.message).slice(0, 200)}`); } return { to: actor.email, from: config.username };
}
module.exports = { EVENTS, KEYS, cleanEvent, read, save, copy, targets, applyTo, states, send, queue, paid, submitted, log, resend, sample, preview, test, analytics, addImage, packed };
