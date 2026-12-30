// Colours of application form emails and lead form templates. Database part: DESK_DB (throwaway replica set).
const test = require('node:test'), assert = require('node:assert/strict'), mongoose = require('mongoose');
const C = require('../services/emailColours'), M = require('../services/crm2LeadFormMail'), Mail = require('../services/applicationFormMail');
const mine = { heading: '#7f1d1d', headingend: '#9f1239', headingtext: '#ffffff', page: '#fdf2f4', card: '#fffefe', text: '#111827', button: '#9f1239', button2: '#57534e', buttontext: '#ffffff' };
const values = { name: 'Asha', institution: 'Demo', form: 'UG', loginlink: 'https://s.test/l', applicationlink: 'https://s.test/a', username: 'u', password: 'p' }, base = { name: 'W', subject: 'Hi', body: 'Go {{loginlink}}', showlogin: true, showapply: true, showcredentials: true };
test('rules', () => {
  assert.equal(C.clean(null).colours, null); assert.equal(C.clean(C.ORIGINAL).colours, null, 'the original look is not kept as a choice'); assert.deepEqual(C.clean({ ...mine, heading: '7F1D1D', headingtext: 'fff' }).colours, mine);
  const e = C.clean({ ...mine, text: '#eee', button: 'red;}', page: '' }).errors; assert.deepEqual(Object.keys(e).sort(), ['button', 'page', 'text']); assert(C.clean('x').errors); assert(C.clean([]).errors);
  assert.throws(() => M.cleanTemplate({ ...base, colours: { ...mine, buttontext: '#9f1239' } }), /Button text: Hard to read/); assert.deepEqual(M.cleanTemplate({ ...base, colours: mine }).colours, mine);
  assert.match(Mail.cleanEvent('welcome', { on: true, subject: 's', html: '<p>x</p>', colours: { ...mine, card: 'x"' } }).errors.colours, /Message background/);
});
test('the email has the colours; without a choice it looks as before', () => {
  const old = M.render(base, values).html; for (const x of ['linear-gradient(120deg,#2563eb,#4f46e5 55%,#7c3aed)', 'background-color:#4f46e5', 'background:#0f766e', 'background:#f1f5f9']) assert(old.includes(x), x);
  const h = M.render({ ...base, colours: mine }, values).html; for (const x of Object.values(mine)) assert(h.includes(x), x); for (const x of ['#4f46e5', '#0f766e', '#2563eb', '#f1f5f9']) assert(!h.includes(x), x);
  assert.equal(M.render({ ...base, colours: { heading: '"><script>' } }, values).html, old, 'damaged colours never reach the email');
});
test('database', { skip: !process.env.DESK_DB }, async t => {
  await mongoose.connect(process.env.DESK_DB, { dbName: 'email_colours_test' }); await mongoose.connection.dropDatabase(); t.after(async () => { await mongoose.connection.dropDatabase(); await mongoose.disconnect(); });
  const { deps } = require('../services/crm2DocApprovalMail'), App = require('../Models/admissionapplicationdynamic'), sent = []; deps.config = async () => ({ username: 'o@example.com', password: 'x' }); deps.send = async (_, m) => { sent.push(m); };
  await require('../Models/admissiondynamicform').collection.insertMany([{ colid: 7, formid: 'ug', title: 'UG' }, { colid: 7, formid: 'pg', title: 'PG' }]);
  const actor = { colid: 7, email: 's@example.com' }, ev = colours => ({ on: true, subject: 'S', html: '<p>Hi {{name}}</p>', showlogin: true, colours }), body = { mailtype: '', welcome: ev(mine), submitted: ev(null) };
  const s = await Mail.save(actor, 'ug', { ...body, appurl: 'https://s.test' }); assert.deepEqual(s.events[0].colours, mine); assert.equal(s.events[1].colours, null);
  await assert.rejects(Mail.save(actor, 'ug', { ...body, welcome: ev({ ...mine, text: '#fff' }) }), e => /Welcome email: Email colours/.test(e.message) && !!e.errors.welcome.colours);
  const app = (await App.create({ colid: 7, formid: 'ug', name: 'Asha', email: 'a@example.com', phone: '9000000001', applicationnumber: 'A1' })).toObject();
  await Mail.send('welcome', app); await Mail.send('submitted', app); assert(sent[0].html.includes('#7f1d1d')); assert(sent[1].html.includes('#2563eb'));
  assert((await Mail.preview(7, 'ug', 'welcome', { event: body.welcome })).html.includes('#fdf2f4'));
  await Mail.applyTo(actor, 'ug', { formids: ['pg'], events: ['welcome'] }); assert.deepEqual((await Mail.read(7, 'pg')).events[0].colours, mine);
});
