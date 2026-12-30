const test = require('node:test'), assert = require('node:assert/strict');
const A = require('../utils/admissionAddressBlock'), setup = require('../services/crm2FormSetup');
const Application = require('../Models/admissionapplicationdynamic'), Field = require('../Models/admissionformfield'), C = require('../controllers/admissiondynamiccontroller');
const perm = { permanent_address: '12 MG Road', permanent_country: 'India', permanent_state: 'Maharashtra', permanent_district: 'Pune', permanent_pin: '411001' };
const call = async (fn, body) => { let code = 200, data; const res = { status: c => { code = c; return res; }, json: d => { data = d; return res; } }; await fn({ body, query: {}, params: {} }, res); return { code, data }; };

test('both addresses have their own columns; "same" copies on the server, and pages without the block clear nothing', () => {
  for (const k of [...A.COLUMNS, A.SAME]) { assert(Application.schema.path(k), k); assert(A.LABELS[k], k); }
  assert.deepEqual(A.addressFields({ name: 'x' }), {});
  const out = A.addressFields({ ...perm, correspondence_same: 'Yes', correspondence_address: 'old', other: 1 });
  assert.equal(out.correspondence_address, '12 MG Road'); assert.equal(out.correspondence_pin, '411001'); assert.equal(out.other, undefined);
  assert.equal(A.addressFields({ ...perm, correspondence_same: 'No', correspondence_address: 'Hostel' }).correspondence_address, 'Hostel');
});
test('required, half-filled and wrong PIN addresses are refused', () => {
  const both = A.addressFields({ ...perm, correspondence_same: 'Yes' });
  assert.equal(A.addressProblem(both, true), ''); assert.equal(A.addressProblem({}, false), ''); assert.match(A.addressProblem({}, true), /Permanent address: address is missing/);
  assert.match(A.addressProblem(perm, true), /Correspondence address/); assert.equal(A.addressProblem(perm, false), '');
  assert.match(A.addressProblem({ ...both, correspondence_district: '' }, false), /Correspondence address: district/); assert.match(A.addressProblem({ ...both, permanent_pin: '4110' }, true), /valid PIN/);
  assert.equal(A.addressProblem({ ...both, permanent_country: 'Nepal', permanent_pin: '44600' }, true), '');
});
test('block 3: a place typed for Other is accepted, the word Other is not', () => {
  const send = o => A.addressProblem(A.addressFields({ ...perm, permanent_city: 'Pokhara', correspondence_same: 'Yes', ...o }), true, 'addresspanel3');
  assert.equal(send({ permanent_country: 'Nepal', permanent_state: 'Gandaki', permanent_district: 'Kaski', permanent_pin: '33700' }), ''); assert.equal(send({ permanent_state: 'नया राज्य' }), '');
  assert.match(send({ permanent_country: 'Other' }), /type the country name/); assert.match(send({ permanent_district: 'others' }), /type the district name/); assert.match(send({ permanent_state: '123' }), /type the state name/);
  assert.equal(A.addressProblem({ ...perm, permanent_country: 'Other' }, false, 'addresspanel2'), '', 'block 2 is as before');
});
test('draft save stores both addresses and submit checks the form that has the block', async t => {
  let created, blockType = 'addresspanel2'; t.mock.method(Application, 'exists', async () => null); t.mock.method(Application, 'create', async d => { created = d; return d; }); t.mock.method(Application, 'findOne', async () => null);
  t.mock.method(Field, 'findOne', q => { assert.equal(q.colid, 30); if (q.type === 'diplomapanel') return { select: () => ({ lean: async () => null }) }; assert.deepEqual(q.type.$in, A.TYPES); return { select: () => ({ lean: async () => ({ isrequired: 'Yes', type: blockType }) }) }; });
  t.mock.method(require('../Models/admissionformdocument'), 'find', () => ({ sort: () => ({ lean: async () => [] }) }));
  const base = { colid: 30, formid: 'ug', email: 'n@x.in', phone: '9111111111', dateofbirth: '2000-01-01' };
  await call(C.saveDraftApplication, { ...base, ...perm, correspondence_same: 'Yes' }); assert.equal(created.permanent_state, 'Maharashtra'); assert.equal(created.correspondence_state, 'Maharashtra'); assert.equal(created.correspondence_same, 'Yes');
  const bad = await call(C.submitDraftApplication, { ...base, id: 'b1', smartform: true, ...perm }); assert.equal(bad.code, 400); assert.match(bad.data.msg, /Correspondence address/);
  assert.equal((await call(C.submitDraftApplication, { ...base, id: 'b1', smartform: true, ...perm, correspondence_same: 'Yes' })).code, 404); // passed the address check
  blockType = 'addresspanel3'; const send = more => call(C.submitDraftApplication, { ...base, id: 'b1', smartform: true, ...perm, correspondence_same: 'Yes', ...more });
  assert.match((await send()).data.msg, /Permanent address: city is missing/); assert.equal((await send({ permanent_city: 'Baramati' })).code, 404);
  await call(C.saveDraftApplication, { ...base, ...perm, permanent_city: 'Baramati', correspondence_same: 'Yes' }); assert.deepEqual([created.permanent_city, created.correspondence_city], ['Baramati', 'Baramati']);
});
test('a form can have the block once, and it can be required', async t => {
  t.mock.method(Field, 'exists', async q => (q.$or?.[1].type.$in.includes('addresspanel2') && q.$or[1].isactive.$ne === 'No' && q.colid === 30 ? { _id: 'f1' } : null)); t.mock.method(Field, 'create', async d => d);
  const add = (type, colid = 30) => call(C.createField, { colid, formid: 'ug', label: 'Address block 2', fieldname: 'again', type });
  assert.match((await add('addresspanel2')).data.msg, /already has Address block/); assert.equal((await add('addresspanel3')).code, 400); assert.equal((await add('addresspanel2', 31)).data.type, 'addresspanel2'); assert.equal((await add('text')).code, 200);
  const [f] = setup.normaliseFields([{ label: 'Address 2', type: 'addresspanel2', isrequired: true }]); assert.equal(f.fieldname, 'address_panel_2'); assert.equal(f.isrequired, 'Yes');
  assert.throws(() => setup.normaliseFields([{ label: 'A', type: 'addresspanel2' }, { label: 'B', type: 'addresspanel2', fieldname: 'b' }]), /only once/);
  const pair = hidden => setup.normaliseFields([{ label: 'Old', type: 'addresspanel2', isactive: hidden }, { label: 'New', type: 'addresspanel3', isrequired: true }]);
  assert.throws(() => pair('Yes'), /not both/); assert.deepEqual(pair('No').map(x => [x.fieldname, x.isrequired]), [['address_panel_2', 'No'], ['address_panel_3', 'Yes']]);
});
