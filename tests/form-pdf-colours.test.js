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
// Two small pictures and where they are drawn: [width, height, x].
const png = (w, h) => { const chunk = (t, d) => { const b = Buffer.concat([Buffer.from(t), d]), l = Buffer.alloc(4), c = Buffer.alloc(4); l.writeUInt32BE(d.length); c.writeUInt32BE(zlib.crc32(b)); return Buffer.concat([l, b, c]); }, i = Buffer.alloc(13); i.writeUInt32BE(w); i.writeUInt32BE(h, 4); i.set([8, 2], 8); return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', i), chunk('IDAT', zlib.deflateSync(Buffer.alloc((w * 3 + 1) * h))), chunk('IEND', Buffer.alloc(0))]); };
const streams = b => [...b.toString('latin1').matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)].map(m => { try { return zlib.inflateSync(Buffer.from(m[1], 'latin1'), { finishFlush: zlib.constants.Z_SYNC_FLUSH }).toString('latin1'); } catch { return ''; } });
const words = b => streams(b).flatMap(s => [...s.matchAll(/\[(.*?)\] TJ/g)].map(m => [...m[1].matchAll(/<([\da-f]+)>/g)].map(x => Buffer.from(x[1], 'hex').toString('latin1')).join(''))).join('|');
const drawn = b => { const m = /([\d.]+) 0 0 -([\d.]+) ([\d.]+) [\d.]+ cm\s+\/I\d+ Do/.exec(streams(b).join('\n')); return m && m.slice(1, 4).map(n => Math.round(+n)); };
test('receipt logo, header and footer: position, size, every page, and a missing logo', async t => {
  const old = Pdf.deps.logo, asked = []; t.after(() => { Pdf.deps.logo = old; }); Pdf.deps.logo = async url => { asked.push(url); return /good/.test(url) ? png(100, 50) : null; };
  const lay = o => ({ ...Pdf.LAYOUT, logo: 'link', logolink: 'https://a.in/good.png', ...o }), make = o => Pdf.receipt(slip, undefined, lay(o));
  assert.deepEqual(drawn(await make({})), [90, 45, 42]); assert.deepEqual(drawn(await make({ position: 'right' })), [90, 45, 463]); assert.deepEqual(drawn(await make({ position: 'center', size: 'large' })), [150, 75, 223]); assert.equal(drawn(await make({ logo: 'none' })), null);
  const full = words(await make({ showname: false, header: 'GST 27ABC', footer: 'Not refundable' })); assert.match(full, /GST 27ABC/); assert.match(full, /Not refundable/); assert.doesNotMatch(full, /Demo/); assert.match(words(await make({ showname: false, logolink: 'https://a.in/bad.png' })), /Demo/, 'the name is printed when the logo is missing');
  assert.equal(words(await Pdf.receipt(slip)).includes('Demo'), true);
  const long = { ...slip, receipt: { ...slip.receipt, items: Array.from({ length: 60 }, (_, i) => ({ feeitem: `Fee ${i}`, amount: 1, paidamount: 1 })) }, settings: { terms: { title: 'Terms', text: 'No refund. '.repeat(400) } } }, pages = words(await Pdf.receipt(long, undefined, lay({ footer: 'A\nB\nC\nEnd line' }))); const n = +/Page 1 of (\d+)/.exec(pages)[1]; assert(n > 1); assert.equal(pages.split('End line').length - 1, n, 'footer on every page');
  const bad = async (o, key, re) => assert.rejects(C.cleanLayout(lay(o)), e => { assert.deepEqual(Object.keys(e.errors.layout), [key]); assert.match(e.message, re); return true; });
  for (const logolink of ['http://a.in/good.png', 'https://localhost/good.png', 'https://10.0.0.1/good.png', 'https://db.internal/good.png', 'javascript:good']) await bad({ logolink }, 'logolink', /https/); assert(!asked.some(u => /localhost|10\.0|internal|^http:/.test(u)));
  await bad({ logolink: '' }, 'logolink', /Enter the logo/); await bad({ logolink: 'https://a.in/bad.png' }, 'logolink', /does not open/); await bad({ position: 'top' }, 'position', /position/); await bad({ header: 'x'.repeat(301) }, 'header', /300/); await bad({ footer: '1\n2\n3\n4\n5' }, 'footer', /4 lines/); await bad({ footer: 'शुल्क' }, 'footer', /English/); await assert.rejects(C.cleanLayout(null));
  assert.equal((await C.cleanLayout(lay({ logolink: 'https://a.in/bad.png' }), { logolink: 'https://a.in/bad.png' })).logo, 'link', 'a link that was saved before is not opened again');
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
  // Logo, header and footer: saved alone, kept by a colour save, and used in the email.
  const wrongLay = await call('a@x.in', 7, '/pdf-colours', { layout: { ...Pdf.LAYOUT, footer: 'x'.repeat(401) } }); assert.equal(wrongLay.status, 400); assert.match(wrongLay.errors.layout.footer, /400/);
  const lay = { ...Pdf.LAYOUT, position: 'right', header: 'Phone 123', footer: 'Thank you' }; assert.deepEqual((await call('a@x.in', 7, '/pdf-colours', { layout: lay })).data.receipt.layout, lay); await call('a@x.in', 7, '/pdf-colours', { receipt: mine }); assert.deepEqual((await call('a@x.in', 7, '/pdf-colours')).data.receipt, { colours: mine, original: Pdf.RECEIPT, layout: lay }); assert.deepEqual((await call('b@x.in', 8, '/pdf-colours')).data.receipt.layout, Pdf.LAYOUT);
  for (const id of ['application', 'provisional', 'entrance']) { const m = await require('../services/applicationFormMail').preview(7, 'ug', id, { event: { on: true, subject: 's', html: '<p>Hi</p>', attachreceipt: true } }); assert.match(words(Buffer.from(m.files[0].data, 'base64')), /Phone 123.*Thank you/, id); }
});
