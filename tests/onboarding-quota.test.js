const test = require('node:test'), assert = require('node:assert/strict'), ExcelJS = require('exceljs'), mongoose = require('mongoose'), jwt = require('jsonwebtoken');
const { parseWorkbook, fields } = require('../services/studentUploadFormat1'), { format1 } = require('../services/studentTemplate'), quota = require('../services/quotaMaster');
test('the template has a Quota dropdown and is read back with the quota', async () => {
  const buffer = Buffer.from(await format1({ headers: Object.values(fields), samples: [{ [fields.name]: 'Ravi', Regno: 'SAMPLE-001' }], quotas: ['Management', 'Merit'] }), 'base64'), book = new ExcelJS.Workbook(); await book.xlsx.load(buffer);
  const sheet = book.getWorksheet('Upload'), col = sheet.getRow(1).values.indexOf('Quota'); assert.equal(sheet.getCell(2, col).dataValidation.formulae[0], 'Quotas!$A$2:$A$3');
  const { rows, warnings } = await parseWorkbook(buffer); assert.deepEqual(warnings, []); assert.equal(rows.length, 1); assert.equal(rows[0].quota, 'Management');
  assert.equal(quota.match(' merit ', ['Merit']), 'Merit'); assert.equal(quota.match('x', ['Merit']), '');
});
test('quota is checked with the list of the same institution and saved', { skip: !process.env.ONBOARDING_DB && 'set ONBOARDING_DB to a throwaway database' }, async t => {
  process.env.JWT_SECRET ||= 'test-only'; assert.match(process.env.ONBOARDING_DB, /127\.0\.0\.1/);
  await mongoose.connect(process.env.ONBOARDING_DB); await mongoose.connection.dropDatabase();
  const User = require('../Models/user'), Ins = require('../Models/insdetails'), express = require('express'), app = express(); app.use(express.json()); app.use('/o', require('../controllers/onboarding')); const srv = app.listen(0);
  t.after(async () => { srv.close(); await mongoose.disconnect(); });
  await Ins.collection.insertOne({ colid: 7, institutionname: 'City College' });
  await User.collection.insertOne({ colid: 7, name: 'Clerk', email: 'clerk@x.test', role: 'All', regno: 'E1', status: 1 });
  await User.collection.insertOne({ colid: 7, name: 'Old', email: 'old@x.test', role: 'Student', regno: 'R0', quota: 'Gone', status: 1, password: 'x', phone: '9', programcode: 'B', semester: '1', section: 'A', admissionyear: '2026-27', gender: 'Male', department: 'NA' });
  await quota.add(8, 'Other college', 'x');
  const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${jwt.sign({ user: 'clerk@x.test', colid: 7 }, process.env.JWT_SECRET)}` }, call = async (p, body) => { const r = await fetch(`http://127.0.0.1:${srv.address().port}/o/students${p}`, { method: body ? 'POST' : 'GET', headers, body: body && JSON.stringify(body) }); return { status: r.status, ...(await r.json()) }; };
  assert.deepEqual((await call('/quotas', { name: 'Merit' })).quotas, ['Merit']); assert.equal((await call('/quotas', { name: 'merit' })).status, 409); assert.deepEqual((await call('/setup')).quotas, ['Merit']);
  const row = { name: 'Mia', regno: 'R9', gender: 'Female', contact: '9876543210', context: { academicyear: '2026-27', program: 'BCA', programcode: 'BCA', semester: '1', section: 'A' }, defaultPassword: 'made-up-1' };
  const bad = await call('/save', { ...row, quota: 'Other college', createOnly: true, rowNumber: 2 }); assert.equal(bad.status, 400); assert.match(bad.errors.quota, /not in the quota list/); assert.equal(await User.countDocuments({ regno: 'R9' }), 0);
  const made = await call('/save', { ...row, quota: 'MERIT', createOnly: true, rowNumber: 2 }); assert.equal(made.status, 200, made.message); const now = async r => (await User.findOne({ colid: 7, regno: r }).lean()).quota; assert.equal(await now('R9'), 'Merit');
  assert.equal((await call('/save', { ...row, quota: '', rowNumber: 2 })).action, 'Updated'); assert.equal(await now('R9'), 'Merit');
  assert.equal((await call('/save', { id: made.id, name: 'Mia', regno: 'R9', quota: '' })).status, 200); assert.equal(await now('R9'), '');
  const old = await User.findOne({ regno: 'R0' }).lean(), kept = await call('/save', { id: String(old._id), name: 'Old A', regno: 'R0', quota: 'Gone' }); assert.equal(kept.status, 200, kept.message); assert.equal(await now('R0'), 'Gone');
  assert.equal((await call(`?filters=${encodeURIComponent(JSON.stringify([{ field: 'quota', value: 'gone' }]))}`)).total, 1);
});
