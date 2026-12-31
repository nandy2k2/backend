const test = require('node:test'), assert = require('node:assert/strict');
const P = require('../utils/admissionFormPrograms');
test('the choice is all programs unless the form says linked', () => {
  assert.equal(P.choiceOf(null), 'All'); assert.equal(P.choiceOf({}), 'All'); assert.equal(P.choiceOf({ programchoice: 'Linked' }), 'Linked');
  for (const bad of ['', 'x', null, ['Linked'], { $ne: 1 }]) assert.throws(() => P.cleanChoice(bad), /Choose all programs/); assert.equal(P.cleanChoice('Linked'), 'Linked');
});
test('database: a form with only linked programs offers and takes just those', { skip: !process.env.DESK_DB }, async () => {
  process.env.JWT_SECRET = 'test-only'; const M = require('mongoose'), express = require('express'), jwt = require('jsonwebtoken');
  await M.connect(process.env.DESK_DB.replace(/(\?|$)/, '_formprograms$1')); await M.connection.dropDatabase();
  const C = require('../controllers/admissiondynamiccontroller'), Form = require('../Models/admissiondynamicform'), Program = require('../Models/mprograms'), { FormMapping } = require('../Models/crm2configurationds');
  const app = express().use(express.json()).use('/f', require('../controllers/crm2formsetupctlrds')); app.get('/form', C.getForm); app.get('/programs', C.getPrograms); app.get('/types', C.getProgramTypes); app.get('/levels', C.getProgramLevels); app.post('/new', C.createApplication); app.post('/draft', C.saveDraftApplication); app.post('/submit', C.submitDraftApplication); const srv = app.listen(0);
  try {
    await require('../Models/user').collection.insertOne({ colid: 7, email: 'boss@x.in', role: 'All', status: 1 });
    await Program.collection.insertMany([['BCA', 'UG', 'Degree'], ['BBA', 'UG', 'Degree'], ['MCA', 'PG', 'Masters'], ['OLD', 'UG', '']].flatMap(([programcode, level, type]) => ['2027-28', '2028-29'].map(year => ({ colid: 7, year, program: `${programcode} program`, programcode, level, type }))));
    await Program.collection.insertOne({ colid: 8, year: '2027-28', program: 'Other college', programcode: 'BCA', level: 'UG', type: 'Degree' });
    const call = async (p, body) => { const r = await fetch(`http://127.0.0.1:${srv.address().port}${p}`, { method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${jwt.sign({ user: 'boss@x.in', colid: 7 }, 'test-only')}`, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }), data = await r.json(); return Array.isArray(data) ? data : { code: r.status, ...data }; };
    const save = form => call('/f/forms/save', { form: { formid: 'ug', title: 'UG', academicyears: ['2027-28', '2028-29'], ...form }, fields: [{ label: 'Name', type: 'text', page: 'P', section: 'S' }], criteria: {} }), codes = async q => (await call(`/programs?colid=7&year=2027-28&formid=ug${q || ''}`)).map(p => p.programcode).sort();
    await Form.create({ colid: 7, formid: 'ug', title: 'UG', level: 'UG' }); const link = (programcode, academicyear = '2027-28', formid = 'ug') => FormMapping.create({ colid: 7, formid, academicyear, programcode, program: programcode });
    await link('BCA'); await link('OLD'); await link('MCA', '2028-29'); await link('BBA', '2027-28', 'other');
    // Not chosen: everything, as before.
    assert.equal((await call('/form?colid=7&formid=ug')).programchoice, 'All'); assert.deepEqual(await codes(), ['BBA', 'BCA', 'MCA', 'OLD']); assert.ok((await call('/levels?colid=7&formid=ug')).includes('School'));
    assert.equal((await save({ programchoice: 'Some' })).code, 400); assert.equal((await save({ programchoice: 'Linked' })).code, 200); assert.equal((await call('/form?colid=7&formid=ug')).programchoice, 'Linked');
    assert.deepEqual(await codes(), ['BCA', 'OLD']); assert.deepEqual(await codes('&type=Degree&level=UG'), ['BCA']); assert.deepEqual((await call('/programs?colid=7&year=2027-28&formid=UG')).length, 2);
    assert.deepEqual(await call('/types?colid=7&year=2027-28&formid=ug'), ['Degree']); assert.deepEqual(await call('/types?colid=7&year=2028-29&formid=ug'), ['Masters']); assert.deepEqual(await call('/levels?colid=7&year=2027-28&formid=ug'), ['UG']);
    assert.equal((await call('/programs?colid=7&year=2027-28')).length, 4); // other screens ask without a form
    const rows = (await call('/f/forms/ug/linked-programs')).rows; assert.deepEqual(rows.map(r => [r.academicyear, r.programcode, r.problem]), [['2028-29', 'MCA', ''], ['2027-28', 'BCA', ''], ['2027-28', 'OLD', 'No program type in Program master']]);
    // Saving: the server refuses a program that is not linked, on every applicant page.
    let n = 0; const body = (programcode, more) => ({ colid: 7, formid: 'ug', smartform: true, academicyear: '2027-28', programcode, programapplied: programcode, name: 'A', email: `a${++n}@example.com`, phone: `90000000${String(n).padStart(2, '0')}`, dateofbirth: '2000-01-01', ...more });
    assert.match((await call('/draft', body('BBA'))).msg, /BBA \(2027-28\) is not offered on this form/); assert.match((await call('/new', body('BBA', { smartform: undefined }))).msg, /not offered on this form/); assert.match((await call('/draft', body('MCA'))).msg, /not offered/);
    const first = body('BCA'), d = await call('/draft', first); assert.equal(d.code, 200, d.msg); const id = String(d._id);
    // The link is removed later: the started application goes on, but cannot change to another unlinked program.
    await FormMapping.deleteOne({ colid: 7, formid: 'ug', programcode: 'BCA' }); assert.equal((await call('/draft', { ...first, id })).code, 200); assert.match((await call('/draft', { ...first, id, programcode: 'BBA' })).msg, /not offered/); assert.match((await call('/submit', { ...first, id, programcode: 'BBA' })).msg, /not offered/); assert.doesNotMatch((await call('/submit', { ...first, id })).msg || '', /not offered/);
    // An older screen that does not send the choice keeps it; a copy keeps it and says programs are needed.
    await save({ title: 'UG 2' }); assert.equal((await Form.findOne({ formid: 'ug' }).lean()).programchoice, 'Linked'); const copy = await call('/f/forms/ug/duplicate', { title: 'Copy', active: true }); assert.match(copy.message, /assign programs/); assert.deepEqual(await call(`/programs?colid=7&year=2027-28&formid=${copy.formid}`), []);
    assert.equal((await call('/f/forms')).rows.find(r => r.formid === 'ug').programchoice, 'Linked'); await save({ programchoice: 'All' }); assert.equal((await codes()).length, 4);
  } finally { srv.close(); await M.connection.dropDatabase(); await M.disconnect(); }
});
