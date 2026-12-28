const test = require('node:test'), assert = require('node:assert/strict');
const Y = require('../utils/admissionYears');
test('years are checked, and one default is always kept', () => {
  assert.deepEqual(Y.cleanYears(['2028-29', ' 2026-27 ', ''], '2028-29'), { academicyears: ['2026-27', '2028-29'], defaultacademicyear: '2028-29' });
  assert.equal(Y.cleanYears(['2028-29', '2026-27'], '').defaultacademicyear, '2026-27'); assert.deepEqual(Y.cleanYears([], ''), { academicyears: [], defaultacademicyear: '' });
  assert.deepEqual(Y.cleanYears(['2026'], '', ['2026']).academicyears, ['2026']);
  for (const [list, def, why] of [[['2027-29'], '', /Write it like/], [['abc'], '', /Write it like/], [[{ $ne: 1 }, 'x'], '', /Write it like/], [['2027-28', '2027-2028'], '', /twice/], [['2027-28'], '2026-27', /not in the list/], ['2027-28', '', /list/], [Array.from({ length: 11 }, (_, i) => `20${20 + i}-${21 + i}`), '', /at most/]]) assert.throws(() => Y.cleanYears(list, def), why);
  assert.deepEqual(Y.yearsOf(null), { years: ['2027-28'], defaultyear: '2027-28' }); assert.equal(Y.yearsOf({ academicyears: ['2026-27'], defaultacademicyear: 'gone' }).defaultyear, '2026-27');
});
test('database: builder saves years; the public form and saving use only them', { skip: !process.env.DESK_DB }, async () => {
  process.env.JWT_SECRET = 'test-only'; const M = require('mongoose'), express = require('express'), jwt = require('jsonwebtoken');
  await M.connect(process.env.DESK_DB.replace(/(\?|$)/, '_formyears$1')); await M.connection.dropDatabase();
  const C = require('../controllers/admissiondynamiccontroller'), Form = require('../Models/admissiondynamicform'), App = require('../Models/admissionapplicationdynamic');
  const app = express().use(express.json()).use('/f', require('../controllers/crm2formsetupctlrds')); app.get('/form', C.getForm); app.post('/draft', C.saveDraftApplication); app.post('/submit', C.submitDraftApplication); const srv = app.listen(0);
  try {
    await require('../Models/user').collection.insertOne({ colid: 7, email: 'boss@x.in', role: 'All', status: 1 });
    const call = async (p, body) => { const r = await fetch(`http://127.0.0.1:${srv.address().port}${p}`, { method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${jwt.sign({ user: 'boss@x.in', colid: 7 }, 'test-only')}`, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }); return { code: r.status, ...(await r.json()) }; };
    const save = form => call('/f/forms/save', { form: { formid: 'ug', title: 'UG', ...form }, fields: [{ label: 'Name', type: 'text', page: 'P', section: 'S' }], criteria: {} }), years = async (id = 'ug') => { const f = await call(`/form?colid=7&formid=${id}`); return [f.academicyears, f.defaultacademicyear]; };
    await Form.create({ colid: 7, formid: 'ug', title: 'UG' }); assert.deepEqual(await years(), [['2027-28'], '2027-28']);
    const app = (academicyear, more) => ({ colid: 7, formid: 'ug', smartform: true, academicyear, programcode: 'BCA', name: 'A', email: 'a@example.com', phone: '9000000001', dateofbirth: '2000-01-01', ...more });
    assert.match((await call('/draft', app('2026-27'))).msg, /not open on this form. Choose 2027-28/);
    assert.equal((await save({ academicyears: ['2028-29', '2026-27'], defaultacademicyear: '2028-29' })).code, 200); assert.deepEqual(await years(), [['2026-27', '2028-29'], '2028-29']);
    assert.equal((await save({ academicyears: ['bad'] })).code, 400); await save({ title: 'UG 2' }); assert.deepEqual(await years(), [['2026-27', '2028-29'], '2028-29']);
    const copy = await call('/f/forms/ug/duplicate', { title: 'Copy', active: true }); assert.deepEqual(await years(copy.formid), [['2026-27', '2028-29'], '2028-29']);
    const d = await call('/draft', app('2026-27')); assert.equal(d.code, 200, d.msg); await save({ academicyears: ['2028-29'], defaultacademicyear: '2028-29' });
    const id = String(d._id); assert.equal((await call('/draft', app('2026-27', { id }))).code, 200); assert.match((await call('/submit', app('2026-27', { id }))).msg, /not open/); assert.match((await call('/draft', app('2027-28', { id }))).msg, /not open/); assert.equal((await call('/draft', app('2028-29', { id }))).code, 200);
    assert.equal((await App.findById(id).lean()).academicyear, '2028-29'); await save({ academicyears: [] }); assert.deepEqual(await years(), [['2027-28'], '2027-28']);
  } finally { srv.close(); await M.connection.dropDatabase(); await M.disconnect(); }
});
