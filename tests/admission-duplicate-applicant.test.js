const test = require('node:test'), assert = require('node:assert/strict');
const Application = require('../Models/admissionapplicationdynamic'), C = require('../controllers/admissiondynamiccontroller');
const call = async (fn, body) => { let code = 200, data; const res = { status: c => { code = c; return res; }, json: d => { data = d; return res; } }; await fn({ body, query: {}, params: {} }, res); return { code, data }; };
const saved = [{ _id: 'a1', colid: 30, email: 'asha@x.in', phone: '+91 98765-43210' }, { _id: 'a2', colid: 31, email: 'other@x.in', phone: '9000000001' }];
const hit = (row, q) => row.colid === q.colid && (!q._id || row._id !== q._id.$ne) && (!q.email || row.email === q.email) && (!q.phone || (q.phone.$regex ? new RegExp(q.phone.$regex).test(row.phone) : row.phone === q.phone));

test('a repeated email or mobile is refused on create, draft save and submit, and names the field', async t => {
  let writes = 0; const write = async () => { writes += 1; throw new Error('written'); };
  t.mock.method(Application, 'exists', async q => saved.find(r => hit(r, q)) || null); t.mock.method(Application, 'create', write); t.mock.method(Application, 'findOne', write); t.mock.method(Application, 'findOneAndUpdate', write);
  for (const [fn, id] of [[C.createApplication], [C.saveDraftApplication], [C.saveDraftApplication, 'b1'], [C.submitDraftApplication, 'b1']]) {
    const send = (email, phone, colid = 30) => call(fn, { colid, id, name: 'New', email, phone });
    for (const [email, phone, fields] of [['ASHA@x.in', '9111111111', ['email']], ['new@x.in', '9876543210', ['phone']], ['new@x.in', '098765 43210', ['phone']], ['asha@x.in', '9876543210', ['email', 'phone']]]) {
      const { code, data } = await send(email, phone); assert.equal(code, 400); assert.equal(data.code, 'DUPLICATE_APPLICANT'); assert.deepEqual(data.fields, fields); assert.match(data.msg, /already used/);
    }
    assert.equal(writes, 0);
    assert.equal((await send('new@x.in', '9111111111')).data.msg, 'written'); assert.equal((await send('asha@x.in', '9876543210', 31)).data.msg, 'written'); writes = 0; // free, or another institution
  }
  assert.equal((await call(C.saveDraftApplication, { colid: 30, id: 'a1', email: 'asha@x.in', phone: '9876543210' })).data.msg, 'written'); // own application
});
test('two people saving at the same moment get the same message from the unique index', async t => {
  t.mock.method(Application, 'exists', async () => null); t.mock.method(Application, 'create', async () => { throw Object.assign(new Error('E11000'), { code: 11000, keyPattern: { colid: 1, phone: 1 } }); });
  const { code, data } = await call(C.saveDraftApplication, { colid: 30, email: 'n@x.in', phone: '9111111111' }); assert.equal(code, 400); assert.deepEqual(data.fields, ['phone']);
});
test('the Smart admission form refuses a missing date of birth or an applicant under 16 on submit; other forms are not affected', async t => {
  const { birthDateProblem: problem } = require('../utils/admissionMinimumAge'), now = new Date('2026-12-21T20:00:00Z'), smart = { smartform: true }; // already 22 Dec in India
  assert.equal(problem(smart, '2010-12-22', now), ''); assert.match(problem(smart, '2010-12-23', now), /at least 16/); for (const bad of ['', undefined, 'abc', '2010-13-45']) assert.match(problem(smart, bad, now), /required/); assert.equal(problem({}, '', now), '');
  t.mock.method(Application, 'exists', async () => null); t.mock.method(Application, 'findOne', async () => null);
  const send = extra => call(C.submitDraftApplication, { colid: 30, id: 'b1', email: 'n@x.in', phone: '9111111111', dateofbirth: '2020-01-01', ...extra });
  const young = await send(smart); assert.equal(young.code, 400); assert.match(young.data.msg, /at least 16/); assert.match((await send({ smartform: true, dateofbirth: '' })).data.msg, /required/); assert.equal((await send({})).code, 404);
});
