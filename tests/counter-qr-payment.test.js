const test = require('node:test'), assert = require('node:assert/strict');
const P = require('../services/counterQrPayment'), S = require('../services/feeReceiptSearch');
const Qr = require('../Models/counterqrpaymentds'), Ledger = require('../Models/ledgerstud'), User = require('../Models/user'), Receipt = require('../Models/counterfee2transactionds');
const Cash = require('../Models/cashfreeconfigds'), Ebz = require('../Models/easebuzzgatewayds'), Ic = require('../Models/icicigatewayds'), Master = require('../Models/mastergatewayds');
const EbzPay = require('../Models/easebuzzpaymentds');
const { publicRouter } = require('../controllers/counterQrPayment');
const saved = [], stub = (o, k, f) => { saved.push([o, k, o[k]]); o[k] = f; };
test.afterEach(() => { while (saved.length) { const [o, k, f] = saved.pop(); o[k] = f; } });
const chain = v => ({ sort() { return this; }, select() { return this; }, limit() { return this; }, session() { return this; }, lean: async () => v });
const L1 = '65a1b2c3d4e5f60718293a01', SID = '65a1b2c3d4e5f60718293a4b', actor = { colid: 30, email: 'c@x', name: 'Cashier' };
const body = x => ({ studentid: SID, items: [{ id: L1, amount: 400 }], gateway: 'cashfree', minutes: 30, origin: 'https://erp.example.edu/x?y=1', ...x });
function ready({ balance = 600, open = null } = {}) {
  stub(User, 'findOne', q => { assert.equal(q.colid, 30); return chain({ _id: SID, name: 'Asha', regno: 'R1' }); });
  stub(Ledger, 'find', q => { assert.equal(q.colid, 30); assert.equal(q.regno, 'R1'); return chain([{ _id: L1, feeitem: 'Tuition fee', balance }]); });
  stub(Cash, 'findOne', q => { assert.equal(q.configscope, 'Client'); return chain({ _id: 'c1', environment: 'sandbox' }); });
  stub(Ebz, 'findOne', () => chain(null)); stub(Ic, 'findOne', () => chain(null)); stub(Master, 'findOne', () => chain(null));
  stub(Qr, 'find', () => chain([])); stub(Qr, 'findOne', () => chain(open)); stub(Qr, 'create', async d => ({ toObject: () => ({ ...d, _id: 'q1', status: 'Waiting', attempts: [] }) }));
}
test('create: amount comes from checked ledger rows, with a secret link and a fixed receipt number', async () => {
  ready(); const r = await P.create(actor, body());
  assert.equal(r.amount, 400); assert.equal(r.origin, 'https://erp.example.edu'); assert.match(r.token, /^[a-f0-9]{64}$/); assert.match(r.transactionid, /^CFQR-30-/);
  assert.equal(P.view(r).url, `https://erp.example.edu/counter-fee-pay?token=${r.token}`); assert.equal(P.view(r).token, undefined);
});
test('create refuses bad input, amounts above the balance and a second open QR for the same fee', async () => {
  ready();
  for (const [x, m] of [[{ items: [] }, /at least one/], [{ items: [{ id: L1, amount: 0 }] }, /more than 0/], [{ items: [{ id: L1, amount: 1.234 }] }, /2 decimals/], [{ items: [{ id: L1, amount: 'x' }] }, /more than 0/], [{ items: [{ id: L1, amount: 1 }, { id: L1, amount: 1 }] }, /twice/], [{ items: [{ id: { $ne: 1 }, amount: 1 }] }, /valid fee/],
    [{ minutes: 7 }, /how long/], [{ origin: 'javascript:alert(1)' }, /site address/], [{ gateway: 'easebuzz' }, /active payment gateway/], [{ items: [{ id: L1, amount: 601 }] }, /more than the balance/], [{ remarks: 'x'.repeat(301) }, /300/]]) await assert.rejects(P.create(actor, body(x)), m);
  ready({ open: { _id: 'q0', status: 'Waiting', expiresAt: new Date(Date.now() + 1e6), items: [], origin: 'https://a.b', token: 't', gateway: 'cashfree' } });
  await assert.rejects(P.create(actor, body()), e => e.status === 409 && e.extra.existing._id === 'q0');
});
test('ICICI: only a clear transaction success for the same transaction counts', () => {
  assert.ok(P.iciciPaid({ txnStatus: 'SUC', merchantTxnNo: 'M1', amount: '400.00' }, 'M1'));
  assert.equal(P.iciciPaid({ responseCode: '000', respDescription: 'Request processed successfully' }, 'M1'), null);
  assert.equal(P.iciciPaid({ txnStatus: 'REJ', respDescription: 'SUCCESS' }, 'M1'), null);
  assert.equal(P.iciciPaid({ txnStatus: 'SUC', merchantTxnNo: 'M2' }, 'M1'), null);
});
test('a different paid amount is held for checking and never posted', async () => {
  const row = { _id: 'q1', colid: 30, status: 'Waiting', amount: 400, attempts: [{ gateway: 'easebuzz', ref: 'EBZ_1' }], items: [] }; let set;
  stub(EbzPay, 'findOne', () => chain({ status: 'SUCCESS', paidamount: 1 })); stub(Qr, 'updateOne', async () => ({}));
  stub(Qr, 'findOneAndUpdate', (q, u) => { set = u.$set; return chain({ ...row, ...u.$set }); }); stub(Receipt, 'create', async () => assert.fail('posted'));
  const r = await P.refresh(row, true); assert.equal(r.status, 'Review'); assert.match(set.problem, /₹1, not ₹400/);
  await assert.rejects(P.retry(r), /amounts differ/);
});
test('public link needs the full token', async () => {
  const h = publicRouter.stack.find(l => l.route.path === '/:token/verify').route.stack[0].handle, res = { code: 200, set() {}, status(c) { this.code = c; return this; }, json(d) { this.data = d; } };
  stub(Qr, 'findOne', () => assert.fail('looked up')); await h({ params: { token: 'abc' }, headers: {} }, res); assert.equal(res.code, 404);
});
test('receipt search: words, filters, dates and amounts; always inside the institution', () => {
  const m = S.match(30, S.clean({ search: 'asha r1', filters: [{ field: 'feeitem', match: 'is', value: 'Tuition (new)' }], min: '10', max: 20, status: 'Cancelled', from: '2026-12-01', to: '2026-12-02' }));
  assert.equal(m.colid, 30); assert.equal(m.$and.length, 6); assert.ok(m.$and[2]['items.feeitem'].test('tuition (NEW)')); assert.deepEqual(m.$and[3], { totalpaid: { $gte: 10, $lte: 20 } });
  assert.deepEqual(S.match(30, S.clean({})), { colid: 30 });
  for (const [x, e] of [[{ filters: [{ field: 'colid', value: '1' }] }, /valid search field/], [{ filters: [{ field: 'regno', value: { $ne: 1 } }] }, /enter a value/], [{ min: 5, max: 2 }, /more than amount to/], [{ from: '2026-12-05', to: '2026-12-01' }, /after the to date/], [{ search: { $gt: '' } }, /not valid/], [{ status: 'x' }, /status/]]) assert.throws(() => S.clean(x), e);
});
