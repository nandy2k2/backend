const test = require('node:test'), assert = require('node:assert/strict'), vm = require('node:vm'), fs = require('node:fs');
const rules = require('../services/purchaseNewSampleData');
const uid = '507f1f77bcf86cd799439011';
function fixture({ role = 'All', fail = false } = {}) {
  let state = { batches: [], writes: 0 }, calls = 0, middleware;
  const routes = {}, q = value => ({ select() { return this; }, session() { return this; }, sort() { return this; }, lean: async () => value });
  const user = { _id: uid, name: 'Existing', email: 'existing@example.com', role, colid: 30, status: 1 };
  const User = { findOne: scope => { assert.equal(scope.colid, 30); return q(user); }, find: scope => { assert.equal(scope.colid, 30); return q([user]); } };
  const Batch = { createIndexes: async () => {}, findOne: scope => q(state.batches.find(b => b.requestkey === scope.requestkey && b.colid === scope.colid && b.createdby === scope.createdby)), create: async data => { const b = { ...data[0], _id: uid }; state.batches.push(b); return [b]; }, updateOne: async (_scope, update) => Object.assign(state.batches[0], update.$set) };
  const session = { async withTransaction(fn) { const before = structuredClone(state); try { await fn(); } catch (e) { state = before; throw e; } }, async endSession() {} };
  const L = { ...rules, seed: async () => { calls++; state.writes++; if (fail) throw Error('Simulated document failure'); return { records: [{ id: 'sample' }], scenarios: [] }; } };
  const mocks = { express: { Router: () => ({ use(fn) { middleware = fn; }, get(path, fn) { routes[`GET ${path}`] = fn; }, post(path, fn) { routes[`POST ${path}`] = fn; } }) }, mongoose: { startSession: async () => session }, jsonwebtoken: { verify: () => ({ user: user.email }) }, '../Models/user': User, '../Models/purchasenewsamplebatch': Batch, '../services/purchaseNewSampleData': L, '../services/linkedInstitutionSession': { actor: async () => user }, '../Models/userPageExclusion': { exists: async () => false }, '../services/allRoleLogin': { validPassword: p => p === 'confirm' } };
  vm.runInNewContext(fs.readFileSync(require.resolve('../controllers/purchaseNewSampleData'), 'utf8'), { require: name => mocks[name] || {}, process, module: { exports: {} } });
  const payload = { label: 'Training', academicyear: '2026-27', requestkey: '12345678-1234-1234-1234-123456789012', actors: Object.fromEntries(rules.ROLES.map(key => [key, uid])), confirm: true, password: 'confirm' };
  const create = async extra => { let status = 200, result, passed = false; const req = { body: { ...payload, ...extra }, query: {}, get: () => 'Bearer mock' }; const res = { set() {}, sendStatus(value) { status = value; }, status(value) { status = value; return this; }, json(value) { result = value; } }; await middleware(req, res, () => { passed = true; }); if (passed) await routes['POST /create'](req, res); return { status, result }; };
  return { create, state: () => state, calls: () => calls };
}
test('creation is idempotent; repeated request does not create a second batch', async () => { const f = fixture(); assert.equal((await f.create()).status, 200); assert.equal((await f.create()).status, 200); assert.equal(f.calls(), 1); assert.equal(f.state().batches.length, 1); });
test('failed seed rolls back batch and all staged writes', async () => { const f = fixture({ fail: true }); assert.equal((await f.create()).status, 400); assert.equal(f.state().batches.length, 0); assert.equal(f.state().writes, 0); });
test('creation requires privileged login, confirmation password and explicit acknowledgment', async () => {
  assert.equal((await fixture({ role: 'Faculty' }).create()).status, 403);
  const f = fixture(); assert.equal((await f.create({ password: 'wrong' })).status, 400); assert.equal((await f.create({ confirm: false })).status, 400); assert.equal(f.calls(), 0);
});
test('spoofed institution and reused creation key with changed data are blocked', async () => { const f = fixture(); assert.equal((await f.create({ colid: 99 })).status, 403); await f.create(); assert.equal((await f.create({ label: 'Other batch' })).status, 400); assert.equal(f.calls(), 1); });
