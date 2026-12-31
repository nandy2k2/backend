// Predesigned lead forms: name, email, phone, then Level > Type > Program from Program master for the form's academic
// year, then Country > State > District from Address configuration, and City. A submission becomes a CRM 2 lead with that
// program. The email is the username, a random password is created, and the form's own email can carry both.
const crypto = require('node:crypto');
const { Form, File, Entry, Log } = require('../Models/crm2readyformds'), { Image } = require('../Models/admissionformmailds');
const { Lead, masterModels } = require('../Models/crm2ds'), Program = require('../Models/mprograms'), Address = require('../Models/admissionaddressconfiguration'), Institution = require('../Models/institutions');
const Mail = require('./crm2LeadFormMail'), Editor = require('./applicationFormMail'), H = require('./emailHtml'), Colours = require('./readyFormColours'), Link = require('./crm2ApplicationLead');
const { deps } = require('./crm2DocApprovalMail'), { recordDuplicate } = require('./crm2LeadHistory');
const text = v => (typeof v === 'string' || typeof v === 'number' ? String(v).trim() : ''), low = v => text(v).toLowerCase(), one = v => text(v).replace(/\s+/g, ' ');
const fail = (message, errors, status = 400) => Object.assign(Error(message), { status, ...(errors ? { errors } : {}) });
const isId = v => /^[a-f\d]{24}$/i.test(text(v)), isToken = v => /^[a-f\d]{32}$/.test(text(v));
const MB = 1024 * 1024, MAXFILES = 5, FILEBYTES = 5 * MB, ALLBYTES = 10 * MB, IMAGEBYTES = 5 * MB, REPEAT_MS = 10 * 60000, OTHER = 'Other', YEAR = /^\d{4}-(\d{2}|\d{4})$/;
const FIELDS = { name: 'Name', email: 'Email', phone: 'Mobile', program: 'Program', programcode: 'Program code', level: 'Level', type: 'Type', academicyear: 'Academic year', country: 'Country', state: 'State', district: 'District', city: 'City', form: 'Form title', institution: 'Institution name', username: 'Username', password: 'Password', loginlink: 'Login link' };
const START = {
  subject: 'Thank you for your interest in {{program}}',
  html: '<p>Dear {{name}},</p><p>Thank you for your interest in <b>{{program}}</b> at {{institution}} for the academic year {{academicyear}}.</p><p>We have created a login for you. Log in to complete your application, upload documents and follow your admission.</p><p>Our counselor will contact you soon.</p><p>Regards,<br>Admissions, {{institution}}</p>'
};
// Sections of the form in the usual order. Every form has all of them; staff only choose the order.
const SECTIONS = ['details', 'program', 'place'];
const sectionsOf = v => { const own = [...new Set(Array.isArray(v) ? v : [])].filter(k => SECTIONS.includes(k)); return [...own, ...SECTIONS.filter(k => !own.includes(k))]; };
const startEmail = () => ({ on: true, mailtype: '', configid: '', subject: START.subject, html: START.html, header: true, showlogin: true, showcredentials: true, colours: null, files: [] });

/* ---------- masters ---------- */
// Programs of one year. A program without a level or a type is kept under “Other”, so it can still be chosen.
async function programsOf(colid, year) {
  const rows = await Program.find({ colid, year: text(year) }).select('program programcode level type excluded Order').sort({ Order: 1, program: 1 }).lean(), seen = new Set(), names = { level: new Map(), type: new Map() };
  const nice = (k, v) => { const s = one(v) || OTHER, key = low(s); if (!names[k].has(key)) names[k].set(key, s); return names[k].get(key); };
  return rows.filter(r => { const c = low(r.programcode); if (!c || !text(r.program) || /^yes$/i.test(text(r.excluded)) || seen.has(c)) return false; seen.add(c); return true; })
    .map(r => ({ program: one(r.program), programcode: text(r.programcode), level: nice('level', r.level), type: nice('type', r.type) }));
}
async function placesOf(colid) { return (await Address.find({ colid, isactive: { $not: /^no$/i } }).select('country state district -_id').sort({ country: 1, state: 1, district: 1 }).lean()).map(r => ({ country: one(r.country), state: one(r.state), district: one(r.district) })); }
async function years(colid) {
  const all = (await Program.distinct('year', { colid })).map(text).filter(Boolean).sort().reverse();
  return Promise.all(all.map(async year => { const p = await programsOf(colid, year); return { year, programs: p.length, incomplete: p.filter(x => x.level === OTHER || x.type === OTHER).length }; })).then(r => r.filter(y => y.programs));
}

/* ---------- staff: forms ---------- */
async function cleanEmail(colid, v) {
  const { out, errors } = Editor.cleanEvent('', { ...v, html: typeof v?.html === 'string' ? v.html : '' }, { fields: FIELDS });
  const email = { on: out.on, subject: out.subject, body: out.body, html: out.html, header: out.header, showlogin: out.showlogin, showcredentials: out.showcredentials, colours: out.colours, mailtype: text(v?.mailtype), configid: text(v?.mailtype) ? text(v?.configid) : '', files: [...new Set((Array.isArray(v?.files) ? v.files : []).map(f => text(f?.token || f)).filter(Boolean))] };
  if (email.mailtype && !(await Mail.senders(colid)).some(s => s.type === email.mailtype && s.id === email.configid)) errors.sender = 'Choose a sender from the list';
  const used = [...new Set([...email.html.matchAll(/image:([a-f\d]{32})/g)].map(m => m[1]))];
  if (!errors.body && used.length) { const found = await Image.find({ colid, token: { $in: used } }).select('size').lean(); if (found.length < used.length) errors.body = 'An image is missing. Remove it and add it again.'; else if (found.reduce((a, x) => a + x.size, 0) > IMAGEBYTES) errors.body = 'The images are more than 5 MB together. Use smaller images.'; }
  if (email.files.length > MAXFILES) errors.files = `Attach at most ${MAXFILES} files`;
  else if (email.files.length) { const found = await File.find({ colid, token: { $in: email.files.filter(isToken) } }).select('size').lean(); if (found.length < email.files.length) errors.files = 'A file is missing. Remove it and add it again.'; else if (found.reduce((a, x) => a + x.size, 0) > ALLBYTES) errors.files = 'The files are more than 10 MB together. Remove one or use smaller files.'; }
  return { email, errors };
}
async function check(colid, b, { id, masters } = {}) {
  const f = { title: one(b?.title), heading: text(b?.heading), thanks: text(b?.thanks), source: text(b?.source), utmsource: text(b?.utmsource), academicyear: text(b?.academicyear), active: b?.active !== false }, errors = {};
  if (!f.title) errors.title = 'Enter the form title'; else if (f.title.length > 100) errors.title = 'Use at most 100 letters';
  else if (await Form.exists({ colid, titlekey: low(f.title), ...(id ? { _id: { $ne: id } } : {}) })) errors.title = 'Another predesigned form has this title';
  if (f.heading.length > 300) errors.heading = 'Use at most 300 letters'; if (f.thanks.length > 300) errors.thanks = 'Use at most 300 letters';
  const has = async k => (masters ? masters[k].has(f[k]) : !!await masterModels[k].exists({ colid, name: f[k] }));
  for (const [k, label] of [['source', 'source'], ['utmsource', 'UTM source']]) if (!f[k]) errors[k] = `Choose the ${label}`; else if (!await has(k)) errors[k] = `This ${label} is not in the master. Choose one from the list.`;
  if (!f.academicyear) errors.academicyear = 'Choose the academic year'; else if (!YEAR.test(f.academicyear)) errors.academicyear = 'Write the year like 2027-28';
  else if (!(masters ? masters.years.has(f.academicyear) : (await programsOf(colid, f.academicyear)).length)) errors.academicyear = `Program master has no programs for ${f.academicyear}`;
  return { f, errors };
}
const site = v => (/^https?:\/\/[^\s/]+$/i.test(text(v)) ? { appurl: text(v) } : {});
async function save(actor, b, origin) {
  const colid = actor.colid, id = text(b?.id); if (id && !isId(id)) throw fail('Form not found', null, 404);
  const old = id ? await Form.findOne({ _id: id, colid }).lean() : null; if (id && !old) throw fail('This form was deleted. Close and open the list again.', null, 404);
  const [{ f, errors }, mail] = await Promise.all([check(colid, b, { id }), cleanEmail(colid, b?.email)]); if (Object.keys(mail.errors).length) errors.email = mail.errors;
  // A page opened before this option was added does not send the order: the saved one stays.
  if (b?.sections !== undefined && !(Array.isArray(b.sections) && b.sections.length === SECTIONS.length && SECTIONS.every(k => b.sections.includes(k)))) errors.sections = 'The order of the sections is not complete. Close the form and open it again.';
  const paint = Colours.clean(b?.colours); if (paint.errors) errors.colours = paint.errors;
  const first = Object.entries(errors)[0]; if (first) throw fail(first[0] === 'colours' ? `Colours: ${Colours.problem(first[1])}` : first[0] === 'email' ? `Email: ${Object.values(first[1])[0]}` : first[1], errors);
  const set = { ...f, titlekey: low(f.title), colours: paint.colours, sections: sectionsOf(b?.sections ?? old?.sections), email: mail.email, ...site(origin), updatedby: actor.email }; let row;
  try { row = old ? await Form.findOneAndUpdate({ _id: id, colid }, { $set: set }, { new: true }).lean() : (await Form.create({ ...set, colid, key: crypto.randomBytes(16).toString('hex'), createdby: actor.email })).toObject(); }
  catch (e) { if (e.code === 11000) throw fail('Another predesigned form has this title', { title: 'Another predesigned form has this title' }, 409); throw e; }
  if (!row) throw fail('This form was deleted. Close and open the list again.', null, 404);
  if (old) await dropFiles(colid, (old.email?.files || []).filter(t => !mail.email.files.includes(t)));
  return { _id: String(row._id), key: row.key, message: old ? 'Form saved' : 'Form created. Share its link or QR code.' };
}
// A copied form shares its files with the first one, so a file goes only when no form uses it.
async function dropFiles(colid, tokens) { for (const token of tokens) if (!await Form.exists({ colid, 'email.files': token })) await File.deleteOne({ colid, token }); }
async function remove(actor, id) {
  const colid = actor.colid, row = isId(id) ? await Form.findOne({ _id: id, colid }).lean() : null; if (!row) throw fail('Form not found', null, 404);
  if (await Entry.exists({ colid, formid: String(row._id) })) throw fail('People have already filled this form, so it cannot be deleted. Switch it off instead.', null, 409);
  await Form.deleteOne({ _id: row._id, colid }); await dropFiles(colid, row.email?.files || []); return { message: 'Form deleted' };
}
async function setup(colid) {
  const [forms, entries, mails, sources, utmsources, yearList, senders, automatic, places] = await Promise.all([
    Form.find({ colid }).select('-titlekey').sort({ createdAt: -1 }).lean(),
    Entry.aggregate([{ $match: { colid } }, { $group: { _id: '$formid', n: { $sum: 1 }, fresh: { $sum: { $cond: [{ $eq: ['$result', 'New'] }, 1, 0] } }, last: { $max: '$createdAt' } } }]),
    Log.aggregate([{ $match: { colid } }, { $group: { _id: '$formid', sent: { $sum: { $cond: [{ $eq: ['$status', 'Sent'] }, 1, 0] } }, notsent: { $sum: { $cond: [{ $eq: ['$status', 'Sent'] }, 0, 1] } } } }]),
    masterModels.source.distinct('name', { colid }), masterModels.utmsource.distinct('name', { colid }), years(colid), Mail.senders(colid), deps.config(colid), Address.countDocuments({ colid, isactive: { $not: /^no$/i } })
  ]);
  const tokens = [...new Set(forms.flatMap(f => f.email?.files || []))], files = new Map((tokens.length ? await File.find({ colid, token: { $in: tokens } }).select('token name mime size -_id').lean() : []).map(x => [x.token, x])), sort = a => a.map(text).filter(Boolean).sort((x, y) => x.localeCompare(y));
  return { fields: FIELDS, start: startEmail(), sources: sort(sources), utmsources: sort(utmsources), years: yearList, senders, automatic: automatic?.username || '', places,
    forms: forms.map(f => { const id = String(f._id), n = entries.find(x => x._id === id), m = mails.find(x => x._id === id), e = f.email || {}; return { ...f, _id: id, sections: sectionsOf(f.sections), email: { ...startEmail(), ...e, files: (e.files || []).map(t => files.get(t)).filter(Boolean) }, sender: e.mailtype ? senders.find(s => s.type === e.mailtype && s.id === e.configid)?.username || '' : automatic?.username || '', programs: yearList.find(y => y.year === f.academicyear)?.programs || 0, responses: n?.n || 0, newleads: n?.fresh || 0, last: n?.last || null, sent: m?.sent || 0, notsent: m?.notsent || 0 }; }) };
}
// Excel upload: every row is checked first, and nothing is saved while any row is wrong. New forms start with the standard email.
async function bulk(actor, rows, origin) {
  const colid = actor.colid; if (!Array.isArray(rows) || !rows.length) throw fail('The file has no rows'); if (rows.length > 200) throw fail('Upload at most 200 forms at a time');
  const [source, utmsource, yearList] = await Promise.all([masterModels.source.distinct('name', { colid }), masterModels.utmsource.distinct('name', { colid }), years(colid)]);
  const masters = { source: new Set(source), utmsource: new Set(utmsource), years: new Set(yearList.map(y => y.year)) }, spell = (list, v) => list.find(x => low(x) === low(v)) || text(v), seen = new Map(), wrong = [], ready = [];
  for (const [i, r] of rows.entries()) {
    const row = i + 2, yes = low(r?.active) || 'yes', { f, errors } = await check(colid, { ...r, source: spell(source, r?.source), utmsource: spell(utmsource, r?.utmsource), active: yes === 'yes' }, { masters });
    if (!['yes', 'no'].includes(yes)) errors.active = 'Active must be Yes or No';
    const key = low(f.title); if (key && seen.has(key)) errors.title = `Same title as row ${seen.get(key)}`; else if (key) seen.set(key, row);
    if (Object.keys(errors).length) wrong.push({ row, title: f.title, problem: Object.values(errors).join('. ') }); else ready.push(f);
  }
  if (wrong.length) throw fail(`${wrong.length} of ${rows.length} rows need correction. Nothing was saved.`, { rows: wrong });
  const { email } = await cleanEmail(colid, startEmail());
  try { await Form.insertMany(ready.map(f => ({ ...f, colid, titlekey: low(f.title), key: crypto.randomBytes(16).toString('hex'), email, ...site(origin), createdby: actor.email, updatedby: actor.email }))); }
  catch (e) { if (e.code === 11000) throw fail('A form with one of these titles was just added. Open the list again.', null, 409); throw e; }
  return { created: ready.length, message: `${ready.length} form${ready.length === 1 ? '' : 's'} created with the standard email` };
}
const KINDS = [['pdf', b => b.subarray(0, 5).toString() === '%PDF-', 'application/pdf'], ['png', b => b.subarray(0, 4).toString('hex') === '89504e47', 'image/png'], ['jpg', b => b.subarray(0, 3).toString('hex') === 'ffd8ff', 'image/jpeg'],
  ...[['docx', 'wordprocessingml.document'], ['xlsx', 'spreadsheetml.sheet'], ['pptx', 'presentationml.presentation']].map(([x, m]) => [x, b => b.subarray(0, 4).toString('hex') === '504b0304', `application/vnd.openxmlformats-officedocument.${m}`])];
async function addFile(actor, file) {
  const b = file?.buffer, ext = low(/\.([a-z\d]+)$/i.exec(text(file?.originalname))?.[1]).replace('jpeg', 'jpg'); if (!b?.length) throw fail('Choose a file'); if (b.length > FILEBYTES) throw fail('Choose a file of at most 5 MB');
  const kind = KINDS.find(([x, ok]) => x === ext && ok(b)); if (!kind) throw fail('Choose a PDF, JPG, PNG, Word, Excel or PowerPoint file');
  const name = `${text(file.originalname).replace(/\.[^.]*$/, '').replace(/[^\p{L}\p{M}\d ._-]+/gu, '-').slice(0, 80) || 'file'}.${ext}`, token = crypto.randomBytes(16).toString('hex');
  await File.create({ colid: actor.colid, token, name, mime: kind[2], size: b.length, data: b, createdby: actor.email }); return { token, name, mime: kind[2], size: b.length };
}

/* ---------- the email ---------- */
async function compose(colid, email, values) {
  const mail = Mail.render({ subject: email.subject, body: email.body, showlogin: !!email.showlogin, showcredentials: !!email.showcredentials, colours: email.colours, header: email.header !== false, bodyhtml: H.fill(email.html, values) }, values);
  const used = [...new Set([...mail.html.matchAll(/src="image:([a-f\d]{32})"/g)].map(m => m[1]))], bytes = d => Buffer.from(d.buffer || d);
  const [pictures, files] = await Promise.all([used.length ? Image.find({ colid, token: { $in: used } }).lean() : [], email.files?.length ? File.find({ colid, token: { $in: email.files } }).lean() : []]);
  return { mail: { ...mail, pictures: pictures.map(p => ({ token: p.token, name: p.name, mime: p.mime, data: bytes(p.data) })) }, files: files.map(f => ({ filename: f.name, content: bytes(f.data), contentType: f.mime })) };
}
const institution = async colid => text((await Institution.findOne({ colid }).select('institutionname').lean())?.institutionname) || 'Admissions';
const SAMPLE = { name: 'Asha Rao', email: 'asha@example.com', phone: '9876543210', username: 'asha@example.com', password: 'Sample@4827', program: 'Bachelor of Commerce', programcode: 'BCOM', level: 'UG', type: 'Degree', academicyear: '2027-28', country: 'India', state: 'Gujarat', district: 'Anand', city: 'Anand' };
async function sample(colid, b, origin) {
  const { email, errors } = await cleanEmail(colid, { ...b?.email, on: true }); if (Object.keys(errors).length) throw fail(Object.values(errors)[0], { email: errors });
  const [p] = await programsOf(colid, b?.academicyear), values = { ...SAMPLE, ...(p ? { ...p, academicyear: text(b.academicyear) } : {}), form: one(b?.title) || 'Admission enquiry', institution: await institution(colid), loginlink: Mail.loginLink(colid, text(origin)) };
  return { email, ...await compose(colid, email, values) };
}
async function preview(colid, b, origin) {
  const { mail, files } = await sample(colid, b, origin);
  return { subject: mail.subject, html: H.images(mail.html, t => { const p = mail.pictures.find(x => x.token === t); return p ? `data:${p.mime};base64,${p.data.toString('base64')}` : ''; }), files: files.map(f => ({ filename: f.filename, type: f.contentType, size: f.content.length, data: f.content.toString('base64') })) };
}
// A test goes only to the signed-in staff user.
async function test(actor, b, origin) {
  const { email, mail, files } = await sample(actor.colid, b, origin), config = await Mail.senderOf(email, actor.colid);
  try { await deps.send(config, { to: actor.email, ...Editor.packed(mail, files), subject: `Test: ${mail.subject}` }); } catch (e) { throw fail(`The email was not sent: ${text(e.message).slice(0, 200)}`); }
  return { message: `Test sent to ${actor.email} from ${config.username}` };
}
// Never throws. login: the username and password just made for a new lead; otherwise the existing password is not sent,
// except when staff send a failed email again.
async function send(form, entry, { login, resentby } = {}) {
  const { colid } = form, formid = String(form._id), email = form.email || {}; if (!email.on) return null;
  const row = { colid, formid, entryid: String(entry._id), leadid: entry.leadid, leadname: entry.name, programcode: entry.programcode, to: '', status: 'Not sent', error: '', attachments: [], ...(resentby ? { resentby } : {}) };
  try {
    const lead = await Lead.findOne({ _id: entry.leadid, colid }).select('name email phone').lean(); if (!lead) throw fail('The lead no longer exists'); row.to = low(lead.email);
    if (!resentby && await Log.exists({ colid, formid, leadid: entry.leadid, programcode: entry.programcode, status: 'Sent', createdAt: { $gt: new Date(Date.now() - REPEAT_MS) } })) return null;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.to)) throw fail('The lead has no valid email');
    const config = await Mail.senderOf(email, colid), who = login || await Mail.credentials(colid, entry.leadid, !!resentby); row.from = config.username; row.status = 'Failed';
    const pick = Object.fromEntries(['program', 'programcode', 'level', 'type', 'academicyear', 'country', 'state', 'district', 'city'].map(k => [k, text(entry[k])]));
    const { mail, files } = await compose(colid, email, { ...pick, name: text(lead.name), email: row.to, phone: text(lead.phone), form: form.title, institution: await institution(colid), loginlink: Mail.loginLink(colid, form.appurl), ...who });
    await deps.send(config, { to: row.to, ...Editor.packed(mail, files) }); row.status = 'Sent'; row.attachments = files.map(f => f.filename);
  } catch (e) { row.error = text(e.message).slice(0, 300) || 'Unknown problem'; console.warn(`Predesigned form email ${row.status.toLowerCase()}: ${row.error}`); }
  await Log.create(row).catch(() => {}); return row;
}
async function resend(actor, id) {
  const colid = actor.colid, old = isId(id) ? await Log.findOne({ _id: id, colid }).lean() : null; if (!old) throw fail('Email not found', null, 404); if (old.status === 'Sent') throw fail('This email was already sent', null, 409);
  const [form, entry] = await Promise.all([Form.findOne({ _id: old.formid, colid }).lean(), Entry.findOne({ _id: old.entryid, colid }).lean()]); if (!form || !entry) throw fail('The form or the response no longer exists', null, 409); if (!form.email?.on) throw fail('Switch on the email of this form first', null, 409);
  const done = await send(form, entry, { resentby: actor.email }); if (done.status !== 'Sent') throw fail(`Not sent: ${done.error}`); return { message: `Email sent to ${done.to}` };
}
const ownForm = async (colid, id) => { const f = isId(id) ? await Form.findOne({ _id: id, colid }).select('_id').lean() : null; if (!f) throw fail('Form not found', null, 404); return String(f._id); };
const responses = async (colid, id) => ({ rows: await Entry.find({ colid, formid: await ownForm(colid, id) }).sort({ createdAt: -1 }).limit(5000).lean() });
const emails = async (colid, id) => ({ rows: await Log.find({ colid, formid: await ownForm(colid, id) }).sort({ createdAt: -1 }).limit(1000).lean() });

/* ---------- the public form ---------- */
const openForm = async key => (/^[a-f\d]{32}$/.test(text(key)) ? Form.findOne({ key, active: true }).lean() : null);
async function view(form) {
  const [programs, places, inst] = await Promise.all([programsOf(form.colid, form.academicyear), placesOf(form.colid), Institution.findOne({ colid: form.colid }).select('institutionname logolink').lean()]);
  return { title: form.title, heading: form.heading || '', academicyear: form.academicyear, colours: form.colours || null, sections: sectionsOf(form.sections), institution: { institutionname: text(inst?.institutionname), logolink: text(inst?.logolink) }, programs, places };
}
// A place from the master gets the master's spelling. A typed one (after “Other”) is kept as typed.
function placeOf(b, rows, errors) {
  const out = {}; let list = rows;
  for (const k of ['country', 'state', 'district']) {
    const v = one(b?.[k]), hit = list.find(r => low(r[k]) === low(v)); out[k] = hit ? hit[k] : v;
    if (!v) errors[k] = `Choose or type the ${k}`; else if (/^others?$/i.test(v) || !/\p{L}/u.test(v)) errors[k] = `Type the ${k} name`; else if (v.length > 100) errors[k] = 'Use at most 100 letters';
    list = hit ? list.filter(r => r[k] === hit[k]) : [];
  }
  out.city = one(b?.city); if (!out.city) errors.city = 'Enter the city'; else if (!/\p{L}/u.test(out.city)) errors.city = 'Type the city name'; else if (out.city.length > 100) errors.city = 'Use at most 100 letters';
  return out;
}
async function inputOf(form, b) {
  const errors = {}, name = one(b?.name), email = low(b?.email), phone = text(b?.phone), digits = phone.replace(/\D/g, '');
  if (!name) errors.name = 'Enter your name'; else if (name.length > 100 || !/\p{L}/u.test(name)) errors.name = 'Enter a valid name';
  if (!email) errors.email = 'Enter your email'; else if (email.length > 150 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.email = 'Enter a valid email';
  if (!phone) errors.phone = 'Enter your mobile number'; else if (!/^[+\d\s().-]+$/.test(phone) || digits.length < 7 || digits.length > 15) errors.phone = 'Enter a valid mobile number';
  const [programs, places] = await Promise.all([programsOf(form.colid, form.academicyear), placesOf(form.colid)]), program = programs.find(p => low(p.programcode) === low(b?.programcode));
  if (!text(b?.programcode)) errors.program = 'Choose the program'; else if (!program) errors.program = 'This program is not available now. Choose another one.';
  const place = placeOf(b, places, errors); if (Object.keys(errors).length) throw fail('Correct the fields marked in red', errors);
  return { person: { name, email, phone }, digits, program, place };
}
async function submit(form, b) {
  const { person, digits, program, place } = await inputOf(form, b), { colid } = form, year = form.academicyear, by = `Predesigned form: ${form.title}`;
  const query = { colid, $or: [{ emailkey: person.email }, { email: Link.exact(person.email) }, { phonekey: { $in: Link.phoneKeys(person.phone) } }] }, find = () => Lead.find(query).limit(10).lean();
  let matches = await find(), lead, login;
  if (!matches.length) {
    try { lead = (await Lead.create({ ...person, ...place, colid, emailkey: person.email, phonekey: digits, academicyear: year, source: form.source, utmsource: form.utmsource, active: 'Yes', admitted: 'No', addedby: 'Predesigned lead form', user: 'Public lead form', createdby: by, dateadded: new Date(), crm2profileversion: 2 })).toObject(); }
    catch (e) { if (e.code !== 11000) throw e; matches = await find(); if (!matches.length) throw e; }
  }
  const fresh = !!lead;
  // The username is the email. The random password is made now, whether or not the email carries it.
  if (fresh) login = await Mail.credentials(colid, lead._id).catch(e => { console.error('Predesigned form password:', e.message); return undefined; });
  else {
    // When the email and the mobile belong to two leads, the one with this email is used.
    lead = matches.find(l => low(l.email) === person.email) || matches[0];
    for (const m of matches) await recordDuplicate(m, person, 'Public lead form', `${by} | ${form.source} | ${form.utmsource}`);
    const blank = Object.fromEntries(Object.entries({ academicyear: year, ...place }).filter(([k]) => !text(lead[k])));
    // A place is filled only as a whole, so an old state never joins a new city.
    if (['country', 'state', 'district', 'city'].some(k => text(lead[k]))) for (const k of Object.keys(place)) delete blank[k];
    if (Object.keys(blank).length) { await Lead.updateOne({ _id: lead._id, colid }, { $set: blank }); Object.assign(lead, blank); }
  }
  const counselor = await Link.addProgram(lead, { academicyear: year, program: program.program, programcode: program.programcode }, by);
  const entry = (await Entry.create({ colid, formid: String(form._id), leadid: String(lead._id), result: fresh ? 'New' : 'Existing', ...person, academicyear: year, ...program, ...place, counselor })).toObject();
  setImmediate(() => { send(form, entry, { login }); });
  return { message: form.thanks || 'Thank you for your interest. Our team will contact you soon.', program: program.program, email: !!form.email?.on, loginlink: `/lead-login?colid=${colid}` };
}
module.exports = { FIELDS, SECTIONS, sectionsOf, startEmail, programsOf, placesOf, years, setup, save, remove, bulk, addFile, preview, test, send, resend, responses, emails, openForm, view, submit, inputOf, FILEBYTES };
