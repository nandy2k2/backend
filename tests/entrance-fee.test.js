// Entrance test fee, receipt settings of the three admission fees, email links and applying emails to other forms.
// Runs only with a throwaway replica set: DESK_DB='mongodb://127.0.0.1:27998/desk?replicaSet=r0'
const test = require('node:test'), assert = require('node:assert/strict'), mongoose = require('mongoose');
const F = require('../services/admissionFees'), P = require('../services/applicantFeePay'), L = require('../services/leadFeePay'), S = require('../services/feeReceiptSettings'), Mail = require('../services/applicationFormMail'), H = require('../services/emailHtml'), LM = require('../services/crm2LeadFormMail');
test('links and buttons to the application form', () => {
  assert.match(H.clean('<a href="{{ApplicationLink}}">Open</a>').html, /href="\{\{applicationlink\}\}"/); assert.match(H.fill('<a href="{{applicationlink}}">Open</a>', { applicationlink: 'https://e.in/a?x=1&formid=ug' }), /href="https:\/\/e.in\/a\?x=1&amp;formid=ug"/);
  const old = process.env.FRONTEND_URL; delete process.env.FRONTEND_URL; assert.equal(LM.applyLink(7, { formid: 'ug form', level: 'UG' }, 'https://e.in/'), 'https://e.in/admission-apply-smart?colid=7&formid=ug%20form&level=UG'); assert.equal(LM.applyLink(7, { formid: 'x' }, 'javascript:1'), ''); if (old !== undefined) process.env.FRONTEND_URL = old;
  const v = { name: 'A', loginlink: 'https://e.in/login', applicationlink: 'https://e.in/apply' }, r = o => LM.render({ subject: 's', body: 'Hi', ...o }, v);
  const both = r({ showlogin: true, showapply: true }); assert.match(both.html, />Log in</); assert.match(both.html, />Open application form</); assert.match(both.text, /Open application form: https:\/\/e.in\/apply/);
  assert(!/Open application form/.test(r({ showlogin: true }).html)); assert(!/>Log in</.test(r({ showapply: true }).html));
});
test('entrance fee end to end', { skip: !process.env.DESK_DB }, async t => {
  await mongoose.connect(process.env.DESK_DB, { dbName: 'entrance_fee_test' }); await mongoose.connection.dropDatabase(); t.after(async () => { await mongoose.connection.dropDatabase(); await mongoose.disconnect(); });
  const M = m => require(`../Models/${m}`), App = M('admissionapplicationdynamic'), Pay = M('crm2leadpaymentds'), Credit = M('creditledgerds'), Form = M('admissiondynamicform'), { Lead } = M('crm2ds'), { Setting } = M('admissionformmailds'), actor = { colid: 7, email: 'staff@example.com', name: 'Staff' }, day = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
  await Promise.all([Pay.init(), Credit.init(), M('feereceiptsettingds').Setting.init()]);
  await M('mprograms').collection.insertMany(['BCA', 'BBA'].map(c => ({ colid: 7, year: '2027-28', program: `Program ${c}`, programcode: c })));
  // Fees setup: same rules as the other two fees
  await F.save(actor, 'entrance', { academicyear: '2027-28', programcodes: ['BCA'], amount: 1000, active: 'Yes', description: 'Test on 5 May' });
  const row = await M('entrancefeeds').findOne({ colid: 7 }).lean(); assert.equal(row.amount, 1000); assert.equal(row.description, 'Test on 5 May'); assert.equal(row.active, 'Yes');
  await assert.rejects(F.save(actor, 'entrance', { academicyear: '2027-28', programcodes: ['BCA'], amount: 5 }), /already has an entrance test fee/);
  const lead = async (n, codes) => { const _id = new mongoose.Types.ObjectId(); await Lead.collection.insertOne({ _id, colid: 7, name: `Lead ${n}`, email: `l${n}@example.com`, phone: `90000000${10 + n}`, emailkey: `l${n}`, phonekey: `${n}`, programsinterested: codes.map(c => ({ academicyear: '2027-28', program: `Program ${c}`, programcode: c })) }); return Lead.findById(_id).lean(); };
  const app = async (n, code, o = {}) => (await App.create({ colid: 7, formid: 'ug', name: `Lead ${n}`, email: `l${n}@example.com`, phone: `90000000${10 + n}`, applicationnumber: `APP/${n}`, academicyear: '2027-28', programapplied: `Program ${code}`, programcode: code, applicationstatus: 'Applied', ...o })).toObject();
  // Shown only when it is set for the program and active
  const kinds = async a => (await P.options({ colid: 7, applicationid: String(a._id) })).fees.map(f => f.kind);
  const a = await app(1, 'BCA'), b = await app(2, 'BBA'); assert.deepEqual(await kinds(a), ['Entrance']); assert.deepEqual(await kinds(b), []);
  const x = await lead(3, ['BCA', 'BBA']), o = await L.overview(x); assert(o.programs[0].fees.some(f => f.kind === 'Entrance')); assert(!o.programs[1].fees.some(f => f.kind === 'Entrance')); assert(o.programs[1].fees.some(f => f.kind === 'Application'), 'the other two still say that they are not set');
  await M('entrancefeeds').updateOne({}, { $set: { active: 'No' } }); assert.deepEqual(await kinds(a), []); await M('entrancefeeds').updateOne({}, { $set: { active: 'Yes' } });
  // Receipt settings: own settings for one fee only
  await assert.rejects(S.save(actor, 'heading', 'X', 'entrance'), /Switch on/); await assert.rejects(S.save(actor, 'own', true, 'constructor'), /which receipt/); await assert.rejects(S.save(actor, 'own', 'yes', 'entrance'), /Choose/);
  await S.save(actor, 'terms', { on: true, title: 'Rules', text: 'No refund' }); await S.save(actor, 'number', { on: true, format: 'RC/{FY}/{NO}', digits: 4, reset: 'fy' });
  let s = await S.save(actor, 'own', true, 'entrance'); assert.equal(s.fees.entrance.terms.text, 'No refund', 'starts with a copy'); assert.equal(s.fees.entrance.number.on, false); assert.equal(s.fees.application.own, false);
  await S.save(actor, 'heading', 'Entrance test hall fee', 'entrance'); await S.save(actor, 'terms', { on: true, title: 'Rules', text: 'Bring an ID card' }, 'entrance');
  await assert.rejects(S.save(actor, 'number', { on: true, format: 'rc/{FY}/{NO}', digits: 4, reset: 'fy' }, 'entrance'), /already used for the fees receipt/);
  s = await S.save(actor, 'number', { on: true, format: 'ENT/{FY}/{NO}', digits: 3, reset: 'fy', next: 7 }, 'entrance'); assert.equal(s.fees.entrance.next.fy, 7); assert.equal(s.next.fy, 1);
  assert.equal((await S.forReceipt(7)).terms.text, 'No refund'); assert.equal((await S.forReceipt(7, 'application')).terms.text, 'No refund'); assert.equal((await S.forReceipt(7, 'entrance')).terms.text, 'Bring an ID card');
  // Staff record it: once, own number and heading, and no credit
  const key = (await L.programsOf(x))[0].key, body = { key, kind: 'Entrance', amount: 1000, method: 'Cash', paiddate: day }, two = await Promise.allSettled([L.record(actor, x, body), L.record(actor, x, body)]); assert.equal(two.filter(r => r.status === 'fulfilled').length, 1);
  const paid = await Pay.findOne({ leadid: x._id, status: 'Paid' }).lean(), printed = await L.receiptOf(paid); assert.match(paid.receiptno, /^ENT\/\d{4}-\d\d\/00[78]$/); assert.equal(printed.receipt.heading, 'Entrance test hall fee'); assert.equal(printed.settings.terms.text, 'Bring an ID card'); assert.equal(await Credit.countDocuments({}), 0);
  assert.equal((await L.overview(x)).programs[0].fees.find(f => f.kind === 'Entrance').status, 'Paid');
  const later = await app(3, 'BCA', { crmleadid: x._id }), seen = await P.options({ colid: 7, applicationid: String(later._id) }); assert.equal(seen.fees[0].status, 'Paid'); assert.equal((await P.receipt({ colid: 7, applicationid: String(later._id), kind: 'Entrance' })).receipt.receiptno, paid.receiptno);
  const n = await S.nextNumber({ colid: 7, paiddate: new Date() }, 'entrance'); assert.notEqual(n, paid.receiptno); assert.match(await S.nextNumber({ colid: 7, paiddate: new Date() }, 'application'), /^RC\//);
  s = await S.save(actor, 'own', false, 'entrance'); assert.equal((await S.forReceipt(7, 'entrance')).terms.text, 'No refund'); s = await S.save(actor, 'own', true, 'entrance'); assert.equal(s.fees.entrance.terms.text, 'Bring an ID card', 'kept for later');
  // The same emails for other forms
  await Form.collection.insertMany([{ colid: 7, formid: 'ug', title: 'UG' }, { colid: 7, formid: 'pg', title: 'PG' }, { colid: 7, formid: 'phd', title: 'PhD' }, { colid: 8, formid: 'zz', title: 'Other' }]);
  await assert.rejects(Mail.applyTo(actor, 'ug', { formids: ['pg'], events: ['entrance'] }), /Save the email setup/); const e = (html, more) => ({ on: true, subject: 'S', html, ...more });
  await Mail.save(actor, 'pg', { welcome: e('<p>PG hello</p>'), submitted: { on: false }, application: { on: false }, provisional: { on: false }, entrance: { on: false } }, 'https://e.in');
  await Mail.save(actor, 'ug', { welcome: e('<p>UG hello</p>', { showapply: true }), submitted: { on: false }, application: { on: false }, provisional: { on: false }, entrance: e('<p>{{amount}} <a href="{{applicationlink}}">form</a></p>', { attachreceipt: true }) }, 'https://e.in');
  assert.deepEqual((await Mail.targets(7, 'ug')).forms.map(f => [f.formid, f.on]), [['pg', 1], ['phd', null]]);
  for (const [bad, why] of [[{ formids: [], events: ['welcome'] }, /at least one form/], [{ formids: ['pg'], events: [] }, /at least one email/], [{ formids: ['ug'], events: ['welcome'] }, /another form/], [{ formids: ['zz'], events: ['welcome'] }, /deleted/], [{ formids: ['pg'], events: ['colid'] }, /from the list/]]) await assert.rejects(Mail.applyTo(actor, 'ug', bad), why);
  assert.deepEqual(await Mail.applyTo(actor, 'ug', { formids: ['pg', 'phd'], events: ['entrance'] }), { forms: 2, emails: 1 });
  const pg = await Mail.read(7, 'pg'), ev = id => pg.events.find(z => z.id === id); assert.match(ev('welcome').html, /PG hello/, 'emails not chosen stay'); assert.equal(ev('entrance').on, true); assert.equal(ev('entrance').attachreceipt, true); assert.equal((await Mail.read(7, 'phd')).events.filter(z => z.on).length, 1);
  await Mail.applyTo(actor, 'ug', { formids: ['pg'], events: ['welcome'], sender: true }); assert.equal((await Mail.read(7, 'pg')).events[0].showapply, true); assert.equal(await Setting.countDocuments({ colid: 8 }), 0);
  const p = await Mail.preview(7, 'ug', 'entrance', { event: e('<p>{{amount}} <a href="{{applicationlink}}">form</a></p>', { attachreceipt: true }), appurl: 'https://e.in' }); assert.match(p.html, /1,?000/); assert.match(p.html, /admission-apply-smart\?colid=7&amp;formid=ug/); assert.match(p.files[0].filename, /^Entrance-test-fee-receipt/);
});
