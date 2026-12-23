const test = require('node:test'), assert = require('node:assert/strict');
const R = require('../services/feesReports'), api = require('../controllers/feesReports'), host = require('../controllers/feestructuredashctlrds');
const Menu = require('../Models/menuaccessds'), Excl = require('../Models/userPageExclusion'), extra = require('../services/additionalAccess'), Ledger = require('../Models/ledgerstud');
const saved = [], stub = (o, k, f) => { saved.push([o, k, o[k]]); o[k] = f; };
test.afterEach(() => { while (saved.length) { const [o, k, f] = saved.pop(); o[k] = f; } });
const ok = { academicyear: '2026-27', student: 'Asha', regno: 'R1', feegroup: 'Tuition', feeitem: 'Tuition fee', amount: '1000' };
async function call(method, path, body = {}, { role = 'Accounts', pages = [] } = {}) {
  stub(Menu, 'exists', async q => pages.includes(q.path)); stub(Excl, 'findOne', () => ({ lean: async () => null })); stub(extra, 'hasPage', async () => false);
  const res = { code: 200, status(c) { this.code = c; return this; }, json(d) { this.data = d; return this; } };
  const layer = api.stack.find(l => l.route?.path === path && l.route.methods[method]);
  await layer.route.stack[0].handle({ body, query: {}, params: {}, colid: 30, actor: { _id: 'u1', colid: 30, role, email: 'a@x', name: 'A' } }, res);
  return res;
}

test('reports sit behind the Fees dashboard admin guard', () => {
  const names = host.stack.map(l => l.handle);
  assert.ok(names.indexOf(api) > 0, 'mounted after the guard');
  assert.equal(host.stack[0].route, undefined);
});
test('every query is limited to the institution and to listed fields', () => {
  assert.equal(R.buildMatch('analytics', 30, { filters: { academicyear: ['2026-27'] } }).colid, 30);
  assert.throws(() => R.buildMatch('analytics', 30, { filters: { colid: [1] } }), /not valid/);
  assert.throws(() => R.buildMatch('analytics', 30, { filters: { regno: [{ $ne: '' }] } }), /not valid/);
  assert.throws(() => R.buildMatch('nope', 30), /Unknown report/);
  assert.deepEqual(R.buildMatch('analytics', 30, { filters: { feegroup: ['Not specified', 'Exam'] } }).feegroup, { $in: ['Exam', '', null] });
});
test('dates are whole days in India, and the order is checked', () => {
  const r = R.range({ from: '2026-04-01', to: '2026-04-01' });
  assert.equal(r.$gte.toISOString(), '2026-03-31T18:30:00.000Z'); assert.equal(r.$lt.toISOString(), '2026-04-01T18:30:00.000Z');
  assert.throws(() => R.range({ from: '2026-05-01', to: '2026-04-01' }), /after/);
  assert.throws(() => R.range({ from: '2026-02-30' }), /valid from date/);
  assert.throws(() => R.range({}, true), /Choose the from and to/);
  assert.deepEqual(R.buildMatch('paid', 30).paiddate, { $ne: null });
  assert.equal(R.buildMatch('partial', 30).paiddate, undefined);
});
test('partial, pending and programwise keep the rules of the original reports', () => {
  const p = R.buildMatch('partial', 30); assert.deepEqual([p.paid, p.balance, p.feetransferretired], [{ $gt: 0 }, { $gt: 0 }, { $ne: true }]);
  assert.throws(() => R.buildMatch('pending', 30, { filters: { academicyear: ['2026-27'] } }), /program, semester, fee item/);
  const d = R.buildMatch('pending', 30, { filters: { academicyear: ['2026-27'], programcode: ['BBA'], semester: ['1'], feeitem: ['Tuition fee'] } });
  assert.deepEqual(d.balance, { $gt: 0 }); assert.equal(+d.duedate.$lt, +R.indiaStart(R.indiaToday()));
  assert.deepEqual(R.buildMatch('programwise', 30, { filters: { programcode: ['OTHER'] } }, ['BBA']).$and, [{ programcode: { $in: ['BBA'] } }], 'a filter cannot widen access');
});
test('ledger entry validation', () => {
  const good = R.cleanEntry(ok); assert.deepEqual(good.errors, {}); assert.equal(good.set.balance, 1000); assert.equal(good.set.status, 'Active');
  const e = v => R.cleanEntry({ ...ok, ...v }).errors;
  for (const f of ['academicyear', 'student', 'regno', 'feegroup', 'feeitem']) assert.ok(e({ [f]: ' ' })[f], f);
  assert.ok(e({ amount: 0 }).amount); assert.ok(e({ amount: -5 }).amount); assert.ok(e({ amount: 1.234 }).amount); assert.ok(e({ amount: 'x' }).amount);
  assert.ok(e({ paid: 600, concession: 500, paiddate: '2026-04-01' }).paid); assert.ok(e({ paid: 100 }).paiddate); assert.ok(e({ academicyear: 'abc' }).academicyear);
  assert.ok(e({ duedate: '31/02/2026' }).duedate); assert.ok(e({ doclink: 'javascript:alert(1)' }).doclink); assert.ok(e({ refundable: 'maybe' }).refundable);
  assert.equal(R.cleanEntry({ ...ok, duedate: '05/04/2026' }).set.duedate.toISOString().slice(0, 10), '2026-04-05');
  assert.equal(R.cleanEntry({ ...ok, duedate: 46117 }).set.duedate.toISOString().slice(0, 10), '2026-04-05', 'Excel date number');
  assert.equal(R.cleanEntry({ ...ok, approvalhistory: [], feetransferretired: true, colid: 1 }).set.approvalhistory, undefined);
  const edit = R.cleanEntry({ concession: 200 }, { ...ok, amount: 1000, paid: 300, concession: 0, balance: 700, paiddate: new Date() });
  assert.deepEqual(edit, { set: { concession: 200, balance: 500 }, errors: {} });
  assert.ok(R.cleanEntry({ concession: 800 }, { ...ok, amount: 1000, paid: 300, paiddate: new Date() }).errors.concession);
  assert.deepEqual(R.cleanEntry({ comments: 'x' }, { regno: 'R1', amount: 5, paid: 9 }).errors, {}, 'an old wrong entry can still have its comment edited');
});
test('changing the ledger needs the original page in Menu access; All and Sysadmin always can', async () => {
  let r = await call('post', '/ledger/save', { screen: 'master', values: ok });
  assert.equal(r.code, 403); assert.match(r.data.message, /studentledgermaster/);
  r = await call('post', '/ledger/concession', { items: [], remarks: '' }, { pages: ['/studentledgermaster'] }); assert.equal(r.code, 403);
  r = await call('post', '/ledger/save', { screen: 'crud', values: {} }, { role: 'Sysadmin' }); assert.equal(r.code, 400); assert.ok(r.data.errors.regno);
  r = await call('post', '/ledger/delete', { screen: 'master', ids: ['x'], remarks: 'no' }, { role: 'All' }); assert.match(r.data.message, /reason/);
});
test('an entry with a payment is never deleted', async () => {
  stub(Ledger, 'find', () => ({ lean: async () => [{ _id: '65a1b2c3d4e5f60718293a4b', paid: 10 }] })); stub(Ledger, 'deleteOne', () => assert.fail('must not delete'));
  const r = await call('post', '/ledger/delete', { screen: 'master', ids: ['65a1b2c3d4e5f60718293a4b'], remarks: 'wrong entry' }, { role: 'All' });
  assert.equal(r.code, 409); assert.match(r.data.message, /payment/);
});
