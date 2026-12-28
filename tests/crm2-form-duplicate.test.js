const test = require('node:test'), assert = require('node:assert/strict');
test('duplicate a form and keep the new order after a field is removed', { skip: !process.env.DESK_DB }, async () => {
  process.env.JWT_SECRET = 'test-only';
  const M = require('mongoose'), express = require('express'), jwt = require('jsonwebtoken');
  await M.connect(process.env.DESK_DB.replace(/(\?|$)/, '_formcopy$1')); await M.connection.dropDatabase();
  const [Form, Field, Criteria, Doc, App] = ['admissiondynamicform', 'admissionformfield', 'admissionvalidationcriteria', 'admissionformdocument', 'admissionapplicationdynamic'].map(m => require(`../Models/${m}`)), { FormMapping } = require('../Models/crm2configurationds'), User = require('../Models/user');
  const srv = express().use(express.json()).use('/f', require('../controllers/crm2formsetupctlrds')).listen(0);
  try {
    await Promise.all([Form, Field, Criteria, Doc].map(async m => { await m.createCollection(); await m.syncIndexes(); }));
    await User.collection.insertMany([{ colid: 7, email: 'boss@x.in', role: 'All', status: 1 }, { colid: 8, email: 'other@x.in', role: 'All', status: 1 }]);
    const call = async (p, body, who = 'boss', colid = 7) => { const r = await fetch(`http://127.0.0.1:${srv.address().port}/f${p}`, { method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${jwt.sign({ user: `${who}@x.in`, colid }, 'test-only')}`, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }); return { status: r.status, ...(await r.json()) }; };
    const f = (label, page, section, more) => ({ label, type: 'text', page, section, ...more });
    const list = [f('Name', 'Personal', 'Basic', { isrequired: true }), f('Old', 'Personal', 'Basic'), f('Caste', 'Personal', 'Category', { type: 'dropdown', options: ['A', 'B'] }), f('Marks', 'Education', 'School', { isactive: 'No' })];
    const made = await call('/forms/save', { form: { title: 'UG form', level: 'UG', description: 'd' }, fields: list, criteria: { mandatorycriteria: 'At least 50%' }, documents: [{ documentname: 'Marksheet', required: 'Yes', allowedfiletypes: 'pdf' }] }); assert.equal(made.status, 200, made.message);
    // Education first, Category before Basic, "Old" taken out: reopening shows exactly that order
    const saved = await call('/forms/save', { form: { formid: 'ug_form', title: 'UG form', level: 'UG', description: 'd' }, fields: [list[3], list[2], list[0]], criteria: { mandatorycriteria: 'At least 50%' } }); assert.deepEqual([saved.status, saved.removed], [200, ['old']]);
    assert.deepEqual((await call('/forms/ug_form')).fields.map(x => x.fieldname), ['marks', 'caste', 'name', 'old']);
    await Criteria.updateOne({ colid: 7, formid: 'ug_form' }, { $set: { ai: { provider: 'Claude', keyid: 'k', model: 'm', lasterror: 'x' } } }); await FormMapping.collection.insertOne({ colid: 7, formid: 'ug_form', academicyear: '2026-27', programcode: 'BBA' });
    const url = '/forms/ug_form/duplicate';
    for (const [b, s, why] of [[{ title: '' }, 400, /Enter a title/], [{ title: 'x'.repeat(201) }, 400, /too long/], [{ title: ' ug FORM ' }, 409, /already named/], [{ title: 'New', newformid: 'UG form' }, 409, /already used/]]) { const r = await call(url, b); assert.equal(r.status, s); assert.match(r.message, why); }
    assert.equal((await call('/forms/nope/duplicate', { title: 'N' })).status, 404); assert.equal((await call(url, { title: 'N' }, 'other', 8)).status, 404); assert.equal(await Form.countDocuments(), 1);
    // Records left by an older form with the same ID are never picked up
    await App.collection.insertOne({ colid: 7, formid: 'ug_form_copy' });
    const copy = await call(url, { title: 'UG form copy' }); assert.deepEqual([copy.status, copy.formid], [200, 'ug_form_copy_2'], copy.message);
    const one = await call('/forms/ug_form_copy_2'), old = await call('/forms/ug_form'), view = r => r.fields.map(x => [x.fieldname, x.label, x.type, x.options, x.page, x.section, x.isrequired, x.isactive]);
    assert.deepEqual([one.form.title, one.form.level, one.form.description, one.form.isactive], ['UG form copy', 'UG', 'd', 'No']); assert.deepEqual(view(one), view(old)); assert.deepEqual(one.documents.map(d => [d.documentname, d.required, d.allowedfiletypes, d.formname]), old.documents.map(d => [d.documentname, d.required, d.allowedfiletypes, 'UG form copy']));
    assert.deepEqual(one.criteria, { mandatorycriteria: 'At least 50%', validationcriteria: '', ai: { provider: 'Claude', keyid: 'k', model: 'm' } }); assert.deepEqual(one.mappings, []); assert.equal(old.mappings.length, 1);
    // Editing the copy leaves the original alone
    await call('/forms/save', { form: { formid: 'ug_form_copy_2', title: 'UG form copy' }, fields: [f('Only', 'P', 'S')], criteria: {} }); assert.deepEqual(view(await call('/forms/ug_form')), view(old));
    assert.equal((await call(url, { title: 'Live', newformid: 'live 1', active: true, level: '' })).formid, 'live_1'); assert.deepEqual((({ isactive, level }) => [isactive, level])(await Form.findOne({ formid: 'live_1' }).lean()), ['Yes', '']);
    // A failure half way leaves nothing behind
    const real = Doc.insertMany; Doc.insertMany = async () => { throw new Error('disk'); }; const bad = await call(url, { title: 'Broken' }); Doc.insertMany = real; assert.equal(bad.status, 400); assert.deepEqual(await Promise.all([Form, Field, Criteria, Doc].map(m => m.countDocuments({ formid: 'broken' }))), [0, 0, 0, 0]);
  } finally { srv.close(); await M.connection.dropDatabase(); await M.disconnect(); }
});
