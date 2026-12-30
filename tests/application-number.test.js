// Application number format and the password in applicant emails.
// Database part runs with a throwaway replica set: DESK_DB='mongodb://127.0.0.1:27998/desk?replicaSet=r0'
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), path = require('path'), mongoose = require('mongoose');
const N = require('../services/applicationNumber'), Mail = require('../services/applicationFormMail'), read = f => fs.readFileSync(path.resolve(__dirname, '..', f), 'utf8');
const f = (o = {}) => ({ on: true, format: 'APP/{AY}/{NO}', digits: 5, reset: 'ay', ...o }), errors = fn => { try { fn(); } catch (e) { return e.errors; } return {}; };
test('format rules', () => {
  for (const format of ['APP/{AY}/{NO}', '{PROGRAM}/{AYS}/{NO}', '{NO}-{AY}']) assert.deepEqual(errors(() => N.clean(f({ format }))), {}, format);
  for (const o of [{ format: '' }, { format: 'APP/{AY}' }, { format: '{AY}{NO}' }, { format: '{AY}/2{NO}' }, { format: '{NO}/{AY}/{NO}' }, { format: '<{AY}/{NO}' }, { format: '{X}/{NO}' }, { format: 'A-{NO}' }, { format: 'A-{NO}', reset: 'year' }, { format: '{MM}-{NO}', reset: 'month' }]) assert(errors(() => N.clean(f(o))).format, JSON.stringify(o));
  assert(errors(() => N.clean(f({ digits: 9 }))).digits); assert(errors(() => N.clean(f({ reset: 'fy' }))).reset); assert(errors(() => N.clean(f({ next: 0 }))).next);
  for (const y of ['2027-28', '2027-2028', '2027/28', '2027']) assert.equal(N.year(y), '2027-28', y); assert.equal(N.values({ academicyear: '2027-2028', programcode: 'B.COM<b>' }).AYS, '27-28');
  const id = '65f0c0c0c0c0c0c0c0c0c0c0'; assert(N.automatic({ _id: id, applicationnumber: id })); assert(N.automatic({})); assert(!N.automatic({ _id: id, applicationid: id, applicationnumber: 'OLD-7' })); assert(!N.automatic({ applicationid: 'A-12', applicationnumber: 'A-12' }));
});
test('email password rules and connections', () => {
  const c = Mail.cleanEvent('welcome', { on: true, subject: 'Hi', body: '{{password}}', showcredentials: true }); assert.deepEqual(c.errors, {}); assert.equal(c.out.showcredentials, true);
  assert.match(Mail.cleanEvent('welcome', { on: true, subject: '{{ Password }}', body: 'x' }).errors.subject, /password/);
  for (const s of ['Application number card', 'Add the username and password']) assert(read('services/aiHelpKnowledge.js').includes(s), s);
});
test('database', { skip: !process.env.DESK_DB }, async t => {
  await mongoose.connect(process.env.DESK_DB, { dbName: 'application_number_test' }); await mongoose.connection.dropDatabase(); t.after(async () => { await mongoose.connection.dropDatabase(); await mongoose.disconnect(); });
  const App = require('../Models/admissionapplicationdynamic'), { Counter } = require('../Models/admissionnumberds'), { Lead } = require('../Models/crm2ds'), D = require('../controllers/admissiondynamiccontroller'), actor = { colid: 7, email: 'staff@example.com', name: 'Staff' }; await Promise.all([App.init(), Counter.init()]);
  await require('../Models/mprograms').collection.insertMany(['2026-27', '2027-28'].map(year => ({ colid: 7, year, program: 'BCom', programcode: 'BCOM' })));
  let n = 0; const row = (o = {}) => { const _id = new mongoose.Types.ObjectId(); n++; return { _id, applicationid: String(_id), applicationnumber: String(_id), colid: 7, formid: 'ug', name: `A${n}`, email: `a${n}@example.com`, phone: String(9000000000 + n), academicyear: '2027-28', programcode: 'BCOM', ...o }; };
  const long = await App.create(row()); assert.equal(long.applicationnumber, String(long._id), 'off: the long ID stays');
  const s = await N.save(actor, f()); assert.equal(s.on, true); assert.equal(s.next.ay['2027-28'], 1); assert.deepEqual(s.years, ['2027-28', '2026-27']);
  // Many at the same moment: every number once
  const made = await Promise.all(Array.from({ length: 12 }, () => App.create(row()))); assert.deepEqual(made.map(a => a.applicationnumber).sort(), Array.from({ length: 12 }, (_, i) => `APP/2027-28/${String(i + 1).padStart(5, '0')}`));
  assert.equal((await App.create(row({ academicyear: '2026-27' }))).applicationnumber, 'APP/2026-27/00001'); const other = await App.create(row({ colid: 8 })); assert.equal(other.applicationnumber, String(other._id), 'another institution');
  // Upload: typed numbers are kept, and a number already used is passed over
  const up = [row({ applicationnumber: 'APP/2027-28/00014' }), row(), row()]; await App.insertMany(up, { ordered: false }); const typed = (await App.find({ _id: { $in: up.map(x => x._id) } }).lean()).map(x => x.applicationnumber).sort(); assert.equal(new Set(typed).size, 3); assert(typed.includes('APP/2027-28/00014')); assert(typed.every(x => /^APP/.test(x)));
  await App.create(row({ applicationnumber: 'APP/2027-28/00020' })); await assert.rejects(N.save(actor, f({ next: 20, academicyear: '2027-28' })), e => e.status === 409 && /21/.test(e.errors.next)); await assert.rejects(N.save(actor, f({ next: 30 })), /academic year/);
  assert.equal((await N.save(actor, f({ next: 101, academicyear: '2027-28' }))).next.ay['2027-28'], 101); assert.equal(up[1].applicationnumber.startsWith('APP/'), true);
  // Through the applicant form: the number is given once and no later save can change it
  const call = async (fn, body) => { let out, code = 200; await fn({ body, query: {} }, { status(c) { code = c; return this; }, json(x) { out = x; } }); return { code, ...out }; }, person = { colid: 7, formid: 'ug', name: 'Asha', email: 'asha@example.com', phone: '9888888888', academicyear: '2027-28', programcode: 'BCOM', programapplied: 'BCom', password: 'Chosen#1' };
  const draft = await call(D.saveDraftApplication, { ...person, applicationnumber: 'HACK' }); assert.equal(draft.applicationnumber, 'APP/2027-28/00101', JSON.stringify(draft)); const id = String(draft._id);
  assert.equal((await call(D.saveDraftApplication, { ...person, id, applicationid: id })).applicationnumber, 'APP/2027-28/00101'); assert.equal((await call(D.saveDraftApplication, { ...person, id, applicationnumber: 'HACK' })).applicationnumber, 'APP/2027-28/00101');
  assert.equal((await call(D.submitDraftApplication, { ...person, id, applicationid: id })).applicationnumber, 'APP/2027-28/00101'); assert.equal((await call(D.updateApplication, { ...person, id, applicationid: id })).applicationnumber, 'APP/2027-28/00101');
  // Password in the email: the one chosen, unless the lead login has a different one
  const { deps } = require('../services/crm2DocApprovalMail'), sent = []; deps.config = async () => ({ username: 'office@example.com', password: 'x' }); deps.send = async (_, m) => { sent.push(m); };
  await require('../Models/admissiondynamicform').collection.insertOne({ colid: 7, formid: 'ug', title: 'UG', defaultacademicyear: '2027-28' }); const setup = on => ({ mailtype: '', ...Object.fromEntries(Mail.KEYS.map(k => [k, { on: true, subject: k, body: 'Hello', showcredentials: on }])) });
  await Mail.save(actor, 'ug', setup(true)); assert.equal((await Mail.read(7, 'ug')).events[0].showcredentials, true); await Mail.send('welcome', await App.findById(id).lean()); assert.match(sent[0].text, /Username: asha@example.com\nPassword: Chosen#1/);
  const linked = await App.findById(id).lean(); assert(linked.crmleadid, 'the lead was made'); await App.updateOne({ _id: id }, { $set: { password: 'Different#2' } }); await Mail.send('application', await App.findById(id).lean()); assert.match(sent[1].text, /Use your existing password/); assert(!sent[1].text.includes('Different#2'));
  await Mail.save(actor, 'ug', setup(false)); await Mail.send('provisional', linked); assert(!/assword/.test(sent[2].text)); assert(!JSON.stringify((await Mail.log(7, 'ug')).rows).includes('Chosen#1'), 'never in the log');
  assert.match((await Mail.preview(7, 'ug', 'welcome', { event: { subject: 'x', body: 'x', showcredentials: true } })).text, /Sample@4827/);
  // Off again
  await N.save(actor, { on: false }); const last = await App.create(row()); assert.equal(last.applicationnumber, String(last._id));
});
