// Needs a throwaway database: DESK_DB=mongodb://127.0.0.1:27998/desk?replicaSet=r0
const test = require('node:test'), assert = require('node:assert/strict'), mongoose = require('mongoose');
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test'; delete process.env.FRONTEND_URL;
const URL = process.env.DESK_DB, skip = URL ? false : 'DESK_DB is not set', C = 991, actor = { colid: C, email: 'staff@x.in' };
const { Form, File, Entry, Log } = require('../Models/crm2readyformds'), { Lead, masterModels } = require('../Models/crm2ds'), { Mapping, Assignment } = require('../Models/crm2programds');
const Program = require('../Models/mprograms'), Address = require('../Models/admissionaddressconfiguration'), Institution = require('../Models/institutions'), User = require('../Models/user');
const { History } = require('../services/crm2LeadHistory'), { deps } = require('../services/crm2DocApprovalMail'), R = require('../services/crm2ReadyForms');
const sent = [], until = async f => { for (let i = 0; i < 100; i++) { const v = await f(); if (v) return v; await new Promise(r => setTimeout(r, 30)); } throw Error('Timed out'); };
const base = { title: 'Admission 2027', heading: 'Ask us', source: 'Web', utmsource: 'Ad', academicyear: '2027-28', active: true }, person = { name: 'Asha Rao', email: 'Asha@X.in', phone: '98765 43210', programcode: 'BCA', country: 'india', state: 'Gujarat', district: 'Anand', city: 'Anand' };
const errorsOf = async p => { try { await p; } catch (e) { return e.errors || { message: e.message }; } throw Error('It was accepted'); };
let form;
test.before(async () => {
  if (skip) return; await mongoose.connect(URL); await Promise.all([Form, File, Entry, Log, Lead, Mapping, Assignment, Program, Address, Institution, User, History, masterModels.source, masterModels.utmsource].map(m => m.deleteMany({ colid: C }))); await Form.init();
  await masterModels.source.collection.insertOne({ colid: C, name: 'Web', namekey: 'web' }); await masterModels.utmsource.collection.insertOne({ colid: C, name: 'Ad', namekey: 'ad' });
  await Program.collection.insertMany([['BCA', 'BCA', 'UG', 'Degree'], ['MCA', 'MCA', 'PG', 'Degree'], ['DCA', 'DCA', 'ug ', ''], ['OLD', 'Hidden', 'UG', 'Degree', 'Yes']].map(([programcode, program, level, type, excluded]) => ({ colid: C, year: '2027-28', programcode, program, level, type, excluded })).concat({ colid: C, year: '2026-27', programcode: 'BBA', program: 'BBA', level: 'UG', type: 'Degree' }));
  await Address.insertMany([['India', 'Gujarat', 'Anand'], ['India', 'Kerala', 'Kochi']].map(([country, state, district]) => ({ colid: C, country, state, district }))); await Institution.collection.insertOne({ colid: C, institutionname: 'My College' });
  await User.collection.insertOne({ colid: C, name: 'Counsel One', email: 'c1@x.in', role: 'Counsellor' }); await Mapping.create({ colid: C, program: 'BCA', programcode: 'BCA', counselloremail: 'c1@x.in' });
  deps.config = async () => ({ username: 'office@x.in' }); deps.send = async (c, m) => { if (m.to === 'fail@x.in') throw Error('SMTP down'); sent.push(m); };
});
test.after(async () => { if (!skip) await mongoose.disconnect(); });

test('programs come from Program master of the year, with blanks under Other', { skip }, async () => {
  assert.deepEqual((await R.programsOf(C, '2027-28')).map(p => [p.programcode, p.level, p.type]), [['BCA', 'UG', 'Degree'], ['DCA', 'UG', 'Other'], ['MCA', 'PG', 'Degree']]);
  assert.deepEqual(await R.years(C), [{ year: '2027-28', programs: 3, incomplete: 1 }, { year: '2026-27', programs: 1, incomplete: 0 }]);
});
test('a form is checked field by field, and titles are not repeated', { skip }, async () => {
  const bad = await errorsOf(R.save(actor, { source: 'Nope', academicyear: '2030-31', email: { on: true, subject: '{{password}}', html: '<p>{{wrong}}</p>', mailtype: 'smtp', configid: 'x', files: ['zz'] } }));
  assert.deepEqual(Object.keys(bad).sort(), ['academicyear', 'email', 'source', 'title', 'utmsource']); assert.deepEqual(Object.keys(bad.email).sort(), ['body', 'files', 'sender', 'subject']);
  const pdf = await R.addFile(actor, { originalname: 'Our brochure.pdf', buffer: Buffer.from('%PDF-1.4 x') }); await assert.rejects(R.addFile(actor, { originalname: 'a.pdf', buffer: Buffer.from('MZ-exe') }), /Choose a PDF/); await assert.rejects(R.addFile(actor, { originalname: 'a.exe', buffer: Buffer.from('%PDF-') }), /Choose a PDF/);
  const saved = await R.save(actor, { ...base, email: { ...R.startEmail(), colours: null, files: [pdf] } }, 'https://site.test'); form = await Form.findById(saved._id).lean(); assert.equal(form.appurl, 'https://site.test');
  assert.match((await errorsOf(R.save(actor, { ...base, title: ' admission  2027 ', email: R.startEmail() }))).title, /has this title/);
  assert.equal(await errorsOf(R.save({ ...actor, colid: 992 }, { ...base, id: saved._id, email: R.startEmail() })).then(e => e.message), 'This form was deleted. Close and open the list again.');
  const p = await R.preview(C, { ...base, email: R.startEmail() }, 'https://site.test'); assert.match(p.html, /Asha Rao/); assert.match(p.html, /Sample@4827/); assert.equal((await R.setup(C)).forms[0].email.files[0].name, 'Our brochure.pdf');
});
test('the public form checks every field and never trusts the program or “Other”', { skip }, async () => {
  assert.deepEqual(Object.keys(await errorsOf(R.inputOf(form, {}))).sort(), ['city', 'country', 'district', 'email', 'name', 'phone', 'program', 'state']);
  for (const programcode of ['BBA', 'OLD', { $ne: 1 }]) assert.ok((await errorsOf(R.inputOf(form, { ...person, programcode }))).program);
  assert.ok((await errorsOf(R.inputOf(form, { ...person, country: 'Other' }))).country); assert.ok((await errorsOf(R.inputOf(form, { ...person, email: 'a@b', phone: 'abc' }))).phone);
  assert.equal((await R.inputOf(form, person)).place.country, 'India'); assert.deepEqual((await R.inputOf(form, { ...person, country: 'Nepal', state: 'Gandaki', district: 'Kaski', city: 'Pokhara' })).place, { country: 'Nepal', state: 'Gandaki', district: 'Kaski', city: 'Pokhara' });
});
test('a new person becomes a lead with the program, a counselor, a working random password and one email', { skip }, async () => {
  const r = await R.submit(form, person); assert.equal(r.program, 'BCA'); const mail = await until(() => sent[0]), lead = await Lead.findOne({ colid: C }).select('+password').lean();
  assert.deepEqual([lead.email, lead.source, lead.utmsource, lead.academicyear, lead.country, lead.district, lead.city, lead.counselloremail], ['asha@x.in', 'Web', 'Ad', '2027-28', 'India', 'Anand', 'Anand', 'c1@x.in']);
  assert.deepEqual(lead.programsinterested.map(p => [p.academicyear, p.program, p.programcode]), [['2027-28', 'BCA', 'BCA']]);
  const password = /Password: (\S+)/.exec(mail.text)[1]; assert(await require('../services/crm2LeadPortalAuth').verify(password, lead.password)); assert.match(mail.text, /Username: asha@x\.in/); assert.match(mail.html, /https:\/\/site\.test\/lead-login\?colid=991/); assert.deepEqual(mail.attachments.map(a => a.filename), ['Our brochure.pdf']);
  const log = await until(() => Log.findOne({ colid: C }).lean()); assert.equal(log.status, 'Sent'); assert(!JSON.stringify([log, await Entry.find({ colid: C }).lean()]).includes(password));
});
test('the same person again keeps one lead and the old password, and adds the new program', { skip }, async () => {
  const before = await Lead.findOne({ colid: C }).select('+password').lean(); await R.submit(form, { ...person, phone: '+91 9876543210', programcode: 'MCA', city: 'Surat' }); const mail = await until(() => sent[1]), rows = await Lead.find({ colid: C }).select('+password').lean();
  assert.equal(rows.length, 1); assert.equal(rows[0].password, before.password); assert.equal(rows[0].city, 'Anand'); assert.deepEqual(rows[0].programsinterested.map(p => p.programcode), ['BCA', 'MCA']); assert.match(mail.text, /Use your existing password/); assert.equal(await History.countDocuments({ colid: C }), 1);
  assert.deepEqual((await Entry.find({ colid: C }).sort({ createdAt: 1 }).lean()).map(e => e.result), ['New', 'Existing']);
  await until(async () => await Log.countDocuments({ colid: C }) === 2); await R.submit(form, { ...person, programcode: 'MCA' }); await new Promise(r => setTimeout(r, 300)); assert.equal(sent.length, 2);
});
test('two submissions at the same moment make one lead', { skip }, async () => {
  await Lead.init(); const p = { ...person, email: 'twin@x.in', phone: '9000000001' }; await Promise.all([R.submit(form, p), R.submit(form, p)]); assert.equal(await Lead.countDocuments({ colid: C, email: 'twin@x.in' }), 1);
});
test('a failed email never loses the lead and can be sent again', { skip }, async () => {
  await R.submit(form, { ...person, email: 'fail@x.in', phone: '9000000002' }); const log = await until(() => Log.findOne({ colid: C, to: 'fail@x.in' }).lean()); assert.deepEqual([log.status, log.error], ['Failed', 'SMTP down']); assert.ok(await Lead.exists({ colid: C, email: 'fail@x.in' }));
  const old = deps.send, n = sent.length; deps.send = async (c, m) => { sent.push(m); }; await assert.rejects(R.resend({ ...actor, colid: 992 }, String(log._id)), /not found/); await R.resend(actor, String(log._id)); deps.send = old; assert.match(sent[n].text, /Password: (?!Use your)\S+/);
  await assert.rejects(R.remove(actor, String(form._id)), /cannot be deleted/); assert.equal((await R.responses(C, String(form._id))).rows.length, 6); await assert.rejects(R.responses(992, String(form._id)), /not found/);
});
test('Excel upload saves all rows or none', { skip }, async () => {
  const row = { title: 'Fair', source: 'web', utmsource: 'AD', academicyear: '2027-28', active: 'Yes' }, bad = await errorsOf(R.bulk(actor, [row, { ...row, title: 'fair' }, { ...row, title: 'Admission 2027', active: 'maybe' }])); assert.deepEqual(bad.rows.map(r => r.row), [3, 4]); assert.equal(await Form.countDocuments({ colid: C }), 1);
  assert.equal((await R.bulk(actor, [row, { ...row, title: 'Fair 2', active: 'No' }])).created, 2); const f = await Form.findOne({ colid: C, title: 'Fair 2' }).lean(); assert.equal(f.active, false); assert.equal(f.source, 'Web'); assert.equal(await R.openForm(f.key), null); assert.ok(f.email.html); await R.remove(actor, String(f._id));
});
test('the public address needs no login; staff addresses do; the CAPTCHA is checked', { skip }, async t => {
  const app = require('express')(); app.use(require('express').json()); app.use('/f', require('../controllers/crm2PublicLeadForms')); const server = app.listen(0); t.after(() => server.close()); const at = `http://127.0.0.1:${server.address().port}/f/ready`, post = (u, b) => fetch(at + u, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
  assert.equal((await fetch(`${at}/setup`)).status, 401); assert.equal((await post('/files', {})).status, 401); assert.equal((await fetch(`${at}/public/${'0'.repeat(32)}`)).status, 404);
  const view = await (await fetch(`${at}/public/${form.key}`)).json(); assert.equal(view.programs.length, 3); assert.equal(view.places.length, 2); assert(!JSON.stringify(view).includes('office@x.in')); assert.equal(view.email, undefined);
  const p = { ...person, email: 'web@x.in', phone: '9000000003', captchaid: view.captcha.id }; assert.ok((await (await post(`/public/${form.key}`, { ...p, name: '' })).json()).errors.name); // the sum is still valid
  const sum = view.captcha.question.split('+').reduce((a, x) => a + Number(x), 0), ok = await post(`/public/${form.key}`, { ...p, captchaanswer: String(sum) }); assert.equal(ok.status, 200); assert.ok((await (await post(`/public/${form.key}`, { ...p, captchaanswer: String(sum) })).json()).errors.captcha);
});

test('form colours match the screen rules and are saved, copied to the page and checked', { skip }, async () => {
  const K = require('../services/readyFormColours'), dark = { heading: '#1E1B4B', headingend: '4338ca', headingtext: '#fff', page: '#0f172a', card: '#1e293b', text: '#f1f5f9', button: '#a5b4fc', buttontext: '#0f172a' }, front = require('fs').readFileSync(require('path').resolve(__dirname, '../../ep3-main/src/pages/readyFormColours.js'), 'utf8'); for (const [k, name] of Object.entries(K.NAMES)) assert(front.includes(`['${k}', '${name}']`), k);
  assert.deepEqual(K.clean(K.ORIGINAL), { colours: null, errors: null }); assert.deepEqual(Object.keys(K.clean({ ...K.ORIGINAL, text: '#eee', page: 'red' }).errors).sort(), ['page', 'text']);
  const { _id } = await R.save(actor, { ...base, title: 'Colour form', colours: dark, email: R.startEmail() }), row = await Form.findById(_id).lean(); assert.equal(row.colours.headingend, '#4338ca'); assert.equal((await R.view(row)).colours.card, '#1e293b'); assert.ok((await errorsOf(R.save(actor, { ...base, title: 'Bad colours', colours: { ...dark, text: '#000' }, email: R.startEmail() }))).colours.text);
});
test('sections keep the chosen order; old forms and old screens keep working', { skip }, async () => {
  const usual = ['details', 'program', 'place'], mine = ['program', 'place', 'details']; assert.deepEqual(R.sectionsOf(), usual); assert.deepEqual(R.sectionsOf(['place', 'x', 'place']), ['place', 'details', 'program']);
  for (const sections of [['program'], [...usual, 'place'], ['program', 'program', 'place'], 'program', null]) assert.match((await errorsOf(R.save(actor, { ...base, title: 'Order', sections, email: R.startEmail() }))).sections, /not complete/);
  const { _id } = await R.save(actor, { ...base, title: 'Order', sections: mine, email: R.startEmail() }), row = () => Form.findById(_id).lean(); assert.deepEqual((await R.view(await row())).sections, mine); assert.deepEqual((await R.setup(C)).forms.find(f => f._id === _id).sections, mine);
  await R.save(actor, { ...base, id: _id, title: 'Order', email: R.startEmail() }); assert.deepEqual((await row()).sections, mine, 'without an order the saved one stays');
  await Form.updateOne({ _id }, { $unset: { sections: 1 } }); assert.deepEqual((await R.view(await row())).sections, usual);
});
