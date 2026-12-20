const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), vm = require('node:vm'), path = require('node:path');
const { createRequire } = require('node:module');
const file = path.join(__dirname, '../controllers/crm2leadportalctlrds.js'), actual = createRequire(file);
function fixture({ payments = [], currentOk = true } = {}) {
  const module = { exports: {} }, state = { leadUpdates: [], sessionsDeleted: [], sessionsCreated: [], paymentQueries: [] };
  const crm2 = actual('../Models/crm2ds');
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), { module, Date, require(name) {
    if (name === '../services/crm2LeadPortalAuth') return { login: async () => ({}), authenticate: (_, __, next) => next(), verify: async () => currentOk, digest: v => `d(${v})` };
    if (name === './crm2applicationsctlrds') return { router: actual('express').Router() };
    if (name === './crm2leadadminctlrds') return { expire: async p => (p.expiresAt && p.expiresAt < new Date() && p.status === 'Pending' ? { ...p, status: 'Expired' } : p) };
    if (name === '../Models/crm2leadpaymentds') return { find: query => { state.paymentQueries.push(query); return { sort: () => ({ limit: () => ({ lean: async () => payments }) }) }; } };
    if (name === '../Models/crm2leadportalsessionds') return { deleteMany: async q => state.sessionsDeleted.push(q), create: async row => state.sessionsCreated.push(row) };
    if (name === '../Models/crm2ds') return { ...crm2, Lead: { updateOne: async (q, u) => state.leadUpdates.push({ q, u }) } };
    if (name === '../services/crm2PasswordVault') return { seal: v => `vault(${v})` };
    return actual(name);
  } });
  return { ...module.exports, state };
}
const handler = (router, p, method) => router.stack.find(l => l.route?.path === p && l.route.methods[method]).route.stack[0].handle;
const call = async (fn, req) => { let out, code = 200; await fn(req, { json(v) { out = v; }, status(c) { code = c; return this; } }); return { out, code }; };
const lead = { _id: 'lead1', colid: 42, email: 'ann@example.com', password: 'scrypt:old' };

test('lead sees only own payments; pending online ones carry a pay token and receipts show only when paid', async () => {
  const f = fixture({ payments: [
    { _id: 'p1', amount: 500, mode: 'Online', status: 'Pending', token: 'tok1', receiptno: 'LP-X', expiresAt: new Date(Date.now() + 86400000) },
    { _id: 'p2', amount: 900, mode: 'Online', status: 'Pending', token: 'tok2', expiresAt: new Date(Date.now() - 1000) },
    { _id: 'p3', amount: 100, mode: 'Manual', status: 'Paid', receiptno: 'LP-PAID' }
  ] });
  const { out } = await call(handler(f.router, '/payments', 'get'), { portalLead: lead });
  assert.deepEqual(JSON.parse(JSON.stringify(f.state.paymentQueries[0])), { colid: 42, leadid: 'lead1', status: { $ne: 'Cancelled' } });
  assert.equal(out.data[0].paytoken, 'tok1'); assert.equal(out.data[0].receiptno, '');
  assert.equal(out.data[1].status, 'Expired'); assert.equal(out.data[1].paytoken, '');
  assert.equal(out.data[2].receiptno, 'LP-PAID'); assert.equal(out.data[2].token, undefined);
});

test('change password checks the current one, stores hash and vault, ends other sessions and issues a new token', async () => {
  const f = fixture();
  const { out } = await call(handler(f.router, '/password', 'post'), { portalLead: lead, body: { current: 'oldpass12', password: 'NewPass#2026' } });
  assert.equal(out.success, true); assert.match(out.token, /^[a-f0-9]{64}$/);
  const set = f.state.leadUpdates[0].u.$set;
  assert.match(set.password, /^scrypt:[a-f0-9]{32}:[a-f0-9]{128}$/); assert.equal(set.passwordvault, 'vault(NewPass#2026)');
  assert.equal(JSON.stringify(f.state.leadUpdates[0].q), JSON.stringify({ _id: 'lead1', colid: 42 }));
  assert.equal(JSON.stringify(f.state.sessionsDeleted[0]), JSON.stringify({ leadid: 'lead1', colid: 42 }));
  assert.equal(f.state.sessionsCreated[0].tokenhash, `d(${out.token})`); assert.equal(f.state.sessionsCreated[0].credentialhash, `d(${set.password})`);
});

test('change password refuses a wrong current password, short or unchanged passwords without logging out', async () => {
  const wrong = fixture({ currentOk: false });
  let r = await call(handler(wrong.router, '/password', 'post'), { portalLead: lead, body: { current: 'x', password: 'NewPass#2026' } });
  assert.equal(r.code, 400); assert.match(r.out.message, /current password is not correct/);
  const f = fixture();
  r = await call(handler(f.router, '/password', 'post'), { portalLead: lead, body: { current: 'oldpass12', password: 'short' } });
  assert.match(r.out.message, /8 to 128/);
  r = await call(handler(f.router, '/password', 'post'), { portalLead: lead, body: { current: 'SamePass#1', password: 'SamePass#1' } });
  assert.match(r.out.message, /different/);
  assert.equal(f.state.leadUpdates.length, 0); assert.equal(f.state.sessionsDeleted.length, 0);
});
