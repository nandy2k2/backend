// Colours of the filled application form PDF sent with emails.
// Database part runs with a throwaway replica set: DESK_DB='mongodb://127.0.0.1:27998/desk?replicaSet=r0'
const test = require('node:test'), assert = require('node:assert/strict'), zlib = require('zlib'), mongoose = require('mongoose');
const C = require('../services/applicationPdfColours'), Pdf = require('../services/applicationMailPdf'); Pdf.deps.logo = async () => null;
// The fill colours used on the pages.
const used = b => { const s = b.toString('latin1'), out = new Set(); for (const m of s.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)) { let t; try { t = zlib.inflateSync(Buffer.from(m[1], 'latin1')).toString('latin1'); } catch { continue; } for (const x of t.matchAll(/([\d.]+) ([\d.]+) ([\d.]+) (?:scn|SCN|rg|RG)/g)) out.add(`#${x.slice(1, 4).map(n => Math.round(n * 255).toString(16).padStart(2, '0')).join('')}`); } return out; };
const view = { form: 'UG', number: 'APP/1', groups: [{ title: 'Personal', facts: [['Name', 'Asha']] }], tenth: [{ subject: 'Maths', marks: 91 }], documents: [{ name: 'Photo', filename: 'p.jpg' }] };
const own = { institution: '#111111', accent: '#222222', section: '#fff000', sectiontext: '#333333', table: '#444444', tabletext: '#fafafa', label: '#555555', value: '#666666' };
test('colour rules', () => {
  assert.deepEqual(C.clean(Pdf.COLOURS), Pdf.COLOURS); assert.equal(C.clean({ ...own, accent: ' 07A ' }).accent, '#0077aa');
  const bad = (o, key, text) => assert.throws(() => C.clean({ ...own, ...o }), e => { assert.deepEqual(Object.keys(e.errors), [key]); assert.match(e.message, text); return true; });
  bad({ label: '' }, 'label', /Choose/); bad({ label: 'red;x' }, 'label', /code/); bad({ label: { $gt: '' } }, 'label', /Choose/); bad({ value: '#eeeeee' }, 'value', /white paper/); bad({ sectiontext: '#ffffff' }, 'sectiontext', /Hard to read/); assert.throws(() => C.clean(null));
});
test('every chosen colour is on the page, and the original ones are not', async () => {
  const mine = used(await Pdf.form(view, { institutionname: 'Demo', address: 'Pune' }, own)); for (const [k, v] of Object.entries(own)) assert(mine.has(v), k); for (const v of new Set(Object.values(Pdf.COLOURS))) if (v !== '#ffffff') assert(!mine.has(v), v);
  assert(used(await Pdf.form(view, {})).has('#4338ca'), 'without a choice: original colours');
});
test('database', { skip: !process.env.DESK_DB }, async t => {
  await mongoose.connect(process.env.DESK_DB, { dbName: 'form_pdf_colours_test' }); await mongoose.connection.dropDatabase();
  process.env.JWT_SECRET = 'test-only'; const User = require('../Models/user'), jwt = require('jsonwebtoken'), express = require('express'); await User.collection.insertMany([['a@x.in', 7, 'Sysadmin'], ['b@x.in', 8, 'Sysadmin'], ['s@x.in', 7, 'Student']].map(([email, colid, role]) => ({ email, colid, role, name: email })));
  const server = express().use(express.json()).use('/f', require('../controllers/crm2formsetupctlrds')).listen(0, '127.0.0.1'); await new Promise(r => server.once('listening', r)); t.after(async () => { server.close(); await mongoose.connection.dropDatabase(); await mongoose.disconnect(); });
  const call = async (user, colid, path, body) => { const r = await fetch(`http://127.0.0.1:${server.address().port}/f${path}`, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', authorization: `Bearer ${jwt.sign({ user, colid }, 'test-only')}` }, body: body && JSON.stringify(body) }); return { status: r.status, ...await r.json() }; };
  assert.equal((await call('s@x.in', 7, '/pdf-colours')).status, 401); assert.deepEqual((await call('a@x.in', 7, '/pdf-colours')).data.colours, Pdf.COLOURS);
  const wrong = await call('a@x.in', 7, '/pdf-colours', { colours: { ...own, value: '#ffffff' } }); assert.equal(wrong.status, 400); assert.match(wrong.errors.value, /white paper/);
  const sample = await call('a@x.in', 7, '/pdf-colours/preview', { colours: own }); assert(used(Buffer.from(sample.data.data, 'base64')).has('#222222')); assert.equal((await call('a@x.in', 7, '/pdf-colours')).data.saved, false, 'a sample saves nothing');
  assert.deepEqual((await call('a@x.in', 7, '/pdf-colours', { colid: 8, colours: own })).data.colours, own); assert.deepEqual((await call('b@x.in', 8, '/pdf-colours')).data.colours, Pdf.COLOURS, 'other institutions keep theirs');
  await require('../Models/admissiondynamicform').collection.insertOne({ colid: 7, formid: 'ug', title: 'UG', isactive: 'Yes' }); const p = await require('../services/applicationFormMail').preview(7, 'ug', 'submitted', { event: { on: true, subject: 's', html: '<p>Hi</p>', attachform: true } }); assert(used(Buffer.from(p.files[0].data, 'base64')).has('#222222'), 'the email attachment has the saved colours');
});
