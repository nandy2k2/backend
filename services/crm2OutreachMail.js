// The email itself, for campaigns and for one lead: checks, details such as {{name}}, pictures, attachments, tracking and
// the "stop these emails" link. The editor, its rules and the file store are the ones used by predesigned lead forms.
const crypto = require('node:crypto');
const { Delivery, Stop } = require('../Models/crm2outreachds'), { Image } = require('../Models/admissionformmailds'), { File } = require('../Models/crm2readyformds'), Form = require('../Models/admissiondynamicform'), Institution = require('../Models/institutions');
const Editor = require('./applicationFormMail'), Mail = require('./crm2LeadFormMail'), H = require('./emailHtml'), A = require('./crm2OutreachAudience'), { deps } = require('./crm2DocApprovalMail');
const { TrackingSettings } = require('../Models/crm2campaignds'), { trackingOrigin } = require('../utils/crm2Campaign'), { Lead } = require('../Models/crm2ds'), S = require('./staffGuard');
const { text, fail } = S, low = A.low, MAXFILES = 5, ALLBYTES = 10 * 1048576, IMAGEBYTES = 5 * 1048576, ROOT = '/api/v2/public/crm2-outreach';
// No password here: a campaign or a personal email never carries one.
const FIELDS = { name: 'Lead name', email: 'Lead email', phone: 'Lead mobile', program: 'Program', programcode: 'Program code', academicyear: 'Academic year', city: 'City', counselor: 'Counselor', institution: 'Institution name', username: 'Username', loginlink: 'Lead login link', applicationlink: 'Application form link' };
const site = v => (/^https?:\/\/[^\s/]+$/i.test(text(v)) ? text(v) : ''), origin = v => { try { return trackingOrigin(text(v)); } catch { return ''; } };
async function trackBase(colid, apiurl) { const row = await TrackingSettings.findById(colid).select('publicUrl').lean(), url = origin(row?.publicUrl) || origin(apiurl); return url ? `${url}${ROOT}` : ''; }
async function clean(colid, v) {
  const { out, errors } = Editor.cleanEvent('', { ...v, on: true, html: typeof v?.html === 'string' ? v.html : '' }, { fields: FIELDS });
  const email = { subject: out.subject, body: out.body, html: out.html, header: out.header, showlogin: out.showlogin, showapply: out.showapply, formid: text(v?.formid), colours: out.colours, mailtype: text(v?.mailtype), configid: text(v?.mailtype) ? text(v?.configid) : '', files: [...new Set((Array.isArray(v?.files) ? v.files : []).map(f => text(f?.token || f)).filter(Boolean))] };
  if (email.mailtype && !(await Mail.senders(colid)).some(s => s.type === email.mailtype && s.id === email.configid)) errors.sender = 'Choose a sender from the list';
  if (email.showapply || /\{\{\s*applicationlink\s*\}\}/i.test(`${email.subject} ${email.html}`)) { if (!email.formid) errors.formid = 'Choose the application form'; else if (!await Form.exists({ colid, formid: email.formid, isactive: { $not: /^no$/i } })) errors.formid = 'This form is not active. Choose another one.'; }
  const used = [...new Set([...email.html.matchAll(/image:([a-f\d]{32})/g)].map(m => m[1]))];
  if (!errors.body && used.length) { const found = await Image.find({ colid, token: { $in: used } }).select('size').lean(); if (found.length < used.length) errors.body = 'An image is missing. Remove it and add it again.'; else if (found.reduce((a, x) => a + x.size, 0) > IMAGEBYTES) errors.body = 'The images are more than 5 MB together. Use smaller images.'; }
  if (email.files.length > MAXFILES) errors.files = `Attach at most ${MAXFILES} files`; else if (email.files.length) { const found = await File.find({ colid, token: { $in: email.files } }).select('size').lean(); if (found.length < email.files.length) errors.files = 'A file is missing. Remove it and add it again.'; else if (found.reduce((a, x) => a + x.size, 0) > ALLBYTES) errors.files = 'The files are more than 10 MB together. Remove one or use smaller files.'; }
  return { email, errors };
}
const bytes = d => Buffer.from(d.buffer || d);
// Things that are the same for every person, read once.
async function kit(colid, email, appurl) {
  const used = [...new Set([...text(email.html).matchAll(/image:([a-f\d]{32})/g)].map(m => m[1]))], [inst, form, pictures, files] = await Promise.all([Institution.findOne({ colid }).select('institutionname').lean(), email.formid ? Form.findOne({ colid, formid: email.formid }).select('formid level').lean() : null, used.length ? Image.find({ colid, token: { $in: used } }).lean() : [], email.files?.length ? File.find({ colid, token: { $in: email.files } }).lean() : []]);
  return { colid, email, institution: text(inst?.institutionname) || 'Admissions', loginlink: Mail.loginLink(colid, site(appurl)), applicationlink: form ? Mail.applyLink(colid, form, site(appurl)) : '', pictures: pictures.map(p => ({ token: p.token, name: p.name, mime: p.mime, data: bytes(p.data) })), files: files.map(f => ({ filename: f.name, content: bytes(f.data), contentType: f.mime })) };
}
const valuesOf = (l, k) => { const p = A.first(l); return { name: text(l.name) || 'Student', email: text(l.email), phone: text(l.phone), program: text(p.program), programcode: text(p.programcode), academicyear: text(p.academicyear) || text(l.academicyear), city: text(l.city), counselor: text(l.counsellorname) || 'Admissions team', institution: k.institution, username: text(l.username) || text(l.email), loginlink: k.loginlink, applicationlink: k.applicationlink }; };
const small = s => `<p style="margin:26px 0 0;font-size:12px;color:#94a3b8">${s}</p>`;
function render(k, lead, { campaign = true, stoplink = '' } = {}) {
  const e = k.email, v = valuesOf(lead, k), foot = campaign ? small(`You receive this email because you asked ${H.esc(k.institution)} about admission. ${stoplink ? `<a href="${H.esc(stoplink)}" style="color:#64748b">Stop these emails</a>` : 'To stop these emails, reply with the word STOP.'}`) : '';
  const m = Mail.render({ subject: e.subject, body: e.body, showlogin: !!e.showlogin, showapply: !!e.showapply, colours: e.colours, header: e.header !== false, bodyhtml: H.fill(e.html, v), footer: foot }, v);
  return { ...m, text: `${m.text}${campaign ? `\n\n${stoplink ? `Stop these emails: ${stoplink}` : 'To stop these emails, reply with the word STOP.'}` : ''}`, pictures: k.pictures };
}
// Everything the mail program needs. The stop link itself is not counted as a click.
function pack(k, lead, { campaign = true, base = '', token = '' } = {}) {
  const stoplink = campaign && base ? `${base}/stop/${token}` : '', mail = render(k, lead, { campaign, stoplink }), content = mail.html; let links = [];
  if (base) { const mark = `href="${H.esc(stoplink)}"`, safe = stoplink ? mail.html.replace(mark, 'data-stop=""') : mail.html, t = H.track(safe, base, token); links = t.links; mail.html = t.html.replace('data-stop=""', mark); }
  return { links, content, mail: { ...Editor.packed(mail, k.files), ...(stoplink ? { headers: { 'List-Unsubscribe': `<${stoplink}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } } : {}) } };
}
const inline = (html, pictures) => H.images(html, t => { const p = pictures.find(x => x.token === t); return p ? `data:${p.mime};base64,${p.data.toString('base64')}` : ''; });
const SAMPLE = { name: 'Asha Rao', email: 'asha@example.com', phone: '9876543210', city: 'Anand', counsellorname: 'Meera Shah', programsinterested: [{ program: 'Bachelor of Commerce', programcode: 'BCOM', academicyear: '2027-28' }] };
const checked = async (colid, v) => { const { email, errors } = await clean(colid, v); if (Object.keys(errors).length) throw fail(Object.values(errors)[0], 400, { email: errors }); return email; };
async function preview(colid, b, lead) {
  const campaign = !lead, k = await kit(colid, await checked(colid, b?.email), b?.appurl), m = render(k, lead || SAMPLE, { campaign, stoplink: campaign ? '#' : '' });
  return { subject: m.subject, html: inline(m.html, m.pictures), files: k.files.map(f => ({ filename: f.filename, type: f.contentType, size: f.content.length, data: f.content.toString('base64') })) };
}
// Goes only to the signed-in staff user, never to a lead.
async function test(actor, b, lead) {
  const email = await checked(actor.colid, b?.email), k = await kit(actor.colid, email, b?.appurl), config = await Mail.senderOf(email, actor.colid), { mail } = pack(k, lead || SAMPLE, { campaign: !lead });
  try { await deps.send(config, { to: actor.email, ...mail, subject: `Test: ${mail.subject}` }); } catch (e) { throw fail(`The email was not sent: ${text(e.message).slice(0, 200)}`); } return { message: `Test sent to ${actor.email} from ${config.username}` };
}
const token = () => crypto.randomBytes(24).toString('hex');

/* ---------- one lead ---------- */
async function ownLead(colid, id, own) { const l = /^[a-f\d]{24}$/i.test(text(id)) && await Lead.findOne({ _id: id, colid, ...(own ? { counselloremail: S.exact(own) } : {}) }).select(A.SELECT).lean(); if (!l) throw fail('Lead not found', 404); return l; }
async function sendLead(actor, lead, b, apiurl) {
  const colid = actor.colid, email = await checked(colid, b?.email), to = low(lead.email), requestid = text(b?.requestid); if (!A.validEmail(to)) throw fail('This lead has no valid email. Correct it in Edit lead.'); if (!/^[\w-]{8,64}$/.test(requestid)) throw fail('Open the email again and send it');
  const k = await kit(colid, email, b?.appurl), config = await Mail.senderOf(email, colid), base = await trackBase(colid, apiurl), t = token(), { mail, links, content } = pack(k, lead, { campaign: false, base, token: t }), secret = text(require('./crm2PasswordVault').reveal(await Lead.findById(lead._id).select('+password +passwordvault')).password); let row;
  // The lead's login password, when staff put it in the email, is hidden in the saved copy.
  const copy = secret.length > 3 ? content.split(H.esc(secret)).join('••••••••') : content;
  // The same click sent twice (slow network) makes one email.
  await Delivery.init(); try { row = await Delivery.create({ colid, kind: 'Lead', channel: 'Email', leadid: String(lead._id), name: text(lead.name), to, status: 'Sending', from: config.username, sentby: actor.email, sentbyname: actor.name, subject: mail.subject, content: copy, files: k.files.map(f => f.filename), requestid, token: t, tracked: !!base, links }); } catch (e) { if (e.code === 11000) throw fail('This email is already being sent', 409); throw e; }
  const done = set => Delivery.updateOne({ _id: row._id }, { $set: set });
  try { await deps.send(config, { to, ...mail }); } catch (e) { await done({ status: 'Failed', error: text(e.message).slice(0, 300), tracked: false }); throw fail(`The email was not sent: ${text(e.message).slice(0, 200)}`); }
  await done({ status: 'Sent', sentAt: new Date() }); return { message: `Email sent to ${to}` };
}
async function history(colid, lead) {
  const { Campaign } = require('../Models/crm2outreachds'), rows = await Delivery.find({ colid, leadid: String(lead._id), status: { $ne: 'Pending' } }).sort({ createdAt: -1 }).limit(200).select('-token -links -hits').lean(), names = new Map((await Campaign.find({ colid, _id: { $in: rows.map(r => r.campaignid).filter(Boolean) } }).select('name').lean()).map(c => [String(c._id), c.name]));
  return { rows: rows.map(r => ({ ...r, _id: String(r._id), campaign: names.get(r.campaignid) || '' })), stopped: !!await Stop.exists({ colid, channel: 'Email', key: low(lead.email) }) };
}
async function show(colid, lead, id) {
  const r = /^[a-f\d]{24}$/i.test(text(id)) && await Delivery.findOne({ _id: id, colid, leadid: String(lead._id) }).select('+content').lean(); if (!r) throw fail('Email not found', 404); let html = r.content || '', subject = r.subject;
  if (!html && r.campaignid) { const c = await require('../Models/crm2outreachds').Campaign.findById(r.campaignid).lean(); if (c?.email?.html) { const k = await kit(colid, c.email, c.appurl), m = render(k, lead, { stoplink: '#' }); return { subject: m.subject, html: inline(m.html, m.pictures), files: [] }; } }
  if (!html) throw fail('This message has no copy to show', 404); const used = [...new Set([...html.matchAll(/image:([a-f\d]{32})/g)].map(m => m[1]))], pictures = used.length ? (await Image.find({ colid, token: { $in: used } }).lean()).map(p => ({ token: p.token, mime: p.mime, data: bytes(p.data) })) : [];
  return { subject, html: inline(html, pictures), files: [] };
}
module.exports = { FIELDS, SAMPLE, clean, checked, kit, valuesOf, pack, preview, test, token, trackBase, site, ownLead, sendLead, history, show, origin };
