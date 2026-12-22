const { test } = require('node:test'), assert = require('node:assert/strict'), jwt = require('jsonwebtoken');
const router = require('../controllers/finLedger'), Record = require('../Models/finledgerds'), Audit = require('../Models/finledgerauditds'), User = require('../Models/user'), sessions = require('../services/linkedInstitutionSession');
const contract = require('../services/finLedgerContract');
const response = () => ({ status(code) { this.code = code; return this; }, json(value) { this.data = value; }, sendStatus(code) { this.code = code; }, set() {} });
const chain = value => ({ select() { return this; }, sort() { return this; }, limit() { return this; }, lean: async () => value, catch() { return this; }, then(resolve, reject) { return Promise.resolve(value).then(resolve, reject); } });
const handler = path => router.stack.find(layer => layer.route?.path === path).route.stack[0].handle;
const def = (module, view) => contract.view(module, view);
function stub(object, values) { const old = {}; for (const [k, v] of Object.entries(values)) { old[k] = object[k]; object[k] = v; } return () => Object.assign(object, old); }

test('guard blocks students and unknown pages, and takes colid from the login token', async () => {
  const restore = [stub(jwt, { verify: () => ({ user: 'staff@test', colid: 30 }) }), stub(sessions, { actor: async () => ({ _id: 'u1', colid: 30, authenticationcolid: 30 }) }), stub(User, { findOne: () => chain({ email: 'staff@test', role: 'Student' }) })];
  try {
    const req = { params: { module: 'fa', view: 'balance-sheet' }, get: () => 'Bearer x', body: { colid: 999 } }; let res = response(), allowed = false;
    await router.guard(req, res, () => { allowed = true; }); assert.equal(res.code, 403); assert(!allowed);
    User.findOne = () => chain({ email: 'staff@test', role: 'Sysadmin' }); res = response();
    await router.guard(req, res, () => { allowed = true; }); assert(allowed); assert.equal(req.actor.colid, 30); assert.equal(req.definition.path, '/fa-statements/balance-sheet');
    req.params.view = 'not-a-page'; res = response(); await router.guard(req, res, () => {}); assert.equal(res.code, 404);
  } finally { restore.forEach(r => r()); }
});

test('reports load only the signed-in institution records', async () => {
  const restore = stub(Record, { find: query => { assert.equal(query.colid, 30); return chain([{ _id: 'a1', kind: 'account', data: { code: 'CASH', name: 'Cash', nature: 'Asset', subtype: 'Cash', opening: 10, openingtype: 'Dr' }, revision: 0 }]); } });
  try {
    const req = { actor: { colid: 30 }, definition: def('fa', 'trial-balance'), body: { colid: 999, financialyear: '2026-27' } }, res = response();
    await handler('/:module/:view/report')(req, res);
    assert.equal(res.code, undefined); assert.equal(res.data.rows[0].openingdr, 10);
  } finally { restore(); }
});

test('an unbalanced voucher is rejected and nothing is saved', async () => {
  let created = 0;
  const restore = [stub(Record, { find: query => chain(query.kind === 'account' ? [{ data: { code: 'BANK', nature: 'Asset', subtype: 'Bank' } }, { data: { code: 'SAL', nature: 'Expenditure' } }] : []), create: async () => { created++; } })];
  try {
    const req = { actor: { colid: 30, email: 'a@test' }, definition: def('fa', 'vouchers'), body: { data: { vouchertype: 'Payment', date: '2026-05-01', lines: [{ account: 'SAL', debit: 100 }, { account: 'BANK', credit: 90 }] } } }, res = response();
    await handler('/:module/:view/save')(req, res);
    assert.equal(res.code, 400); assert.match(res.data.message, /must be equal/); assert.equal(created, 0);
  } finally { restore.forEach(r => r()); }
});

test('voucher deletion needs a reason; approvals follow maker-checker and are audited', async () => {
  const audits = [];
  const restore = [stub(Record, { findOne: () => chain({ _id: 'b1', colid: 30, kind: 'budget', revision: 2, createdBy: 'maker@test', data: { status: 'Submitted', amount: 500, financialyear: '2026-27' } }), findOneAndUpdate: (query, update) => chain({ _id: 'b1', revision: 3, data: update.$set.data }) }), stub(Audit, { create: async row => { audits.push(row); } })];
  try {
    let res = response();
    await handler('/:module/:view/delete')({ actor: { colid: 30 }, definition: def('fa', 'vouchers'), body: { id: 'v1', revision: 0 } }, res);
    assert.equal(res.code, 400);
    res = response();
    await handler('/:module/:view/decide')({ actor: { colid: 30, email: 'maker@test', role: 'Accounts' }, definition: def('budget', 'budgets'), body: { id: 'b1', decision: 'Approve' } }, res);
    assert.equal(res.code, 403); assert.match(res.data.message, /maker-checker/);
    res = response();
    await handler('/:module/:view/decide')({ actor: { colid: 30, email: 'checker@test', role: 'Accounts' }, definition: def('budget', 'budgets'), body: { id: 'b1', decision: 'Approve' } }, res);
    assert.equal(res.data.row.status, 'Approved'); assert.equal(res.data.row.decidedby, 'checker@test');
    assert.equal(audits.length, 1); assert.equal(audits[0].action, 'Approve'); assert.equal(audits[0].colid, 30);
    res = response();
    await handler('/:module/:view/decide')({ actor: { colid: 30, email: 'checker@test', role: 'Accounts' }, definition: def('budget', 'budgets'), body: { id: 'b1', decision: 'Reject' } }, res);
    assert.equal(res.code, 400); assert.match(res.data.message, /remarks/);
  } finally { restore.forEach(r => r()); }
});
