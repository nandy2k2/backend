// Colours of the filled application form PDF and of the fee receipt PDF sent with emails.
// Database part runs with a throwaway replica set: DESK_DB='mongodb://127.0.0.1:27998/desk?replicaSet=r0'
const test = require('node:test'), assert = require('node:assert/strict'), zlib = require('zlib'), mongoose = require('mongoose');
const C = require('../services/applicationPdfColours'), Pdf = require('../services/applicationMailPdf'); Pdf.deps.logo = async () => null;
// The fill colours used on the pages. The last byte of a stream can look like a line break, so a missing end is accepted.
const used = b => { const s = b.toString('latin1'), out = new Set(); for (const m of s.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)) { let t; try { t = zlib.inflateSync(Buffer.from(m[1], 'latin1'), { finishFlush: zlib.constants.Z_SYNC_FLUSH }).toString('latin1'); } catch { continue; } for (const x of t.matchAll(/([\d.]+) ([\d.]+) ([\d.]+) (?:scn|SCN|rg|RG)/g)) out.add(`#${x.slice(1, 4).map(n => Math.round(n * 255).toString(16).padStart(2, '0')).join('')}`); } return out; };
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
const mine = { institution: '#111111', accent: '#222222', table: '#fff000', tabletext: '#333333', total: '#444444', label: '#555555', value: '#666666' };
const slip = { receipt: { receiptno: 'R1', student: 'Asha', paiddate: new Date(), totalpaid: 500, paymode: 'Online', items: [{ feeitem: 'Fee', amount: 500, paidamount: 500 }] }, institution: { institutionname: 'Demo', address: 'Pune' }, note: 'Keep this', settings: { terms: { title: 'Terms', text: 'No refund' } } };
test('the fee receipt has its own colours, and the first ones without a choice', async () => {
  assert.deepEqual(C.clean(Pdf.RECEIPT, 'receipt'), Pdf.RECEIPT); assert.deepEqual(Object.keys(C.RECEIPT_NAMES), Object.keys(Pdf.RECEIPT));
  assert.throws(() => C.clean({ ...mine, total: '#eee', tabletext: '#ffffff' }, 'receipt'), e => { assert.deepEqual(Object.keys(e.errors.receipt).sort(), ['tabletext', 'total']); assert.match(e.message, /^Fees receipt: Text on table heading/); return true; });
  const now = used(await Pdf.receipt(slip, mine)); for (const [k, v] of Object.entries(mine)) assert(now.has(v), k); for (const v of new Set(Object.values(Pdf.RECEIPT))) if (v !== '#ffffff') assert(!now.has(v), v);
  assert(used(await Pdf.receipt(slip)).has('#0f766e'));
  const front = require('fs').readFileSync(require('path').resolve(__dirname, '../../ep3-main/src/pages/Crm2PdfColours.jsx'), 'utf8'); for (const [k, name] of [...Object.entries(C.NAMES), ...Object.entries(C.RECEIPT_NAMES)]) assert(front.includes(`['${k}', '${name}']`), k);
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
  // Fee receipt: checked, saved without touching the form colours, and used in the email attachment.
  const no = await call('a@x.in', 7, '/pdf-colours', { receipt: { ...mine, value: '#ffffff' } }); assert.equal(no.status, 400); assert.match(no.errors.receipt.value, /white paper/);
  const slipSample = await call('a@x.in', 7, '/pdf-colours/preview', { kind: 'receipt', colours: mine }); assert(used(Buffer.from(slipSample.data.data, 'base64')).has('#444444')); assert.equal(slipSample.data.filename, 'Sample-fees-receipt.pdf');
  const both = (await call('a@x.in', 7, '/pdf-colours', { receipt: mine })).data; assert.deepEqual(both.receipt.colours, mine); assert.deepEqual(both.colours, own); assert.deepEqual((await call('b@x.in', 8, '/pdf-colours')).data.receipt.colours, Pdf.RECEIPT);
  const half = await call('a@x.in', 7, '/pdf-colours', { colours: Pdf.COLOURS, receipt: { ...mine, total: '' } }); assert.equal(half.status, 400); assert.deepEqual((await call('a@x.in', 7, '/pdf-colours')).data.colours, own, 'one wrong set saves nothing');
  const mail = await require('../services/applicationFormMail').preview(7, 'ug', 'application', { event: { on: true, subject: 's', html: '<p>Hi</p>', attachreceipt: true } }); assert(used(Buffer.from(mail.files[0].data, 'base64')).has('#444444'), 'the attached receipt has the saved colours');
});
