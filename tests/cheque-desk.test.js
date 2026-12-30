// Cheque reconciliation. The database part runs only with CHEQUE_DESK_TEST_DB set to a throwaway replica set (it is emptied first).
const test = require('node:test'), assert = require('node:assert/strict'), mongoose = require('mongoose');
const D = require('../services/chequeDesk'), DB = process.env.CHEQUE_DESK_TEST_DB, day = n => new Date(Date.now() + 330 * 60000 + n * 86400000).toISOString().slice(0, 10);

test('banks match by name or short name, and similar banks stay apart', () => {
  for (const [a, b] of [['SBI', 'State Bank of India'], ['State Bank of India', 'sbi'], ['HDFC', 'HDFC Bank Ltd'], ['PNB', 'Punjab National Bank'], ['BOI', 'Bank of India'], ['ICICI Bank', 'icici']]) assert.ok(D.sameBank(a, b), `${a} = ${b}`);
  for (const [a, b] of [['Bank of India', 'State Bank of India'], ['HDFC', 'ICICI'], ['Bank of Baroda', 'Bank of India'], ['', 'SBI'], ['Bank', 'SBI']]) assert.ok(!D.sameBank(a, b), `${a} is not ${b}`);
  assert.ok(D.bankIn('BY CLG 654321 ICICI BANK LTD', 'ICICI')); assert.ok(D.bankIn('CLG SBI 123456', 'State Bank of India')); assert.ok(!D.bankIn('CLG STATE BANK OF INDIA 1', 'Bank of India')); assert.ok(D.bankIn('CLG Bank of India 1', 'Bank of India')); assert.ok(!D.bankIn('CLG 123456', 'SBI'));
});
const row = (id, no, bank, amount, more = {}) => ({ _id: id, transactionid: id, chequenumber: no, paydetails: `Bank name: ${bank}; Cheque date: ${day(-3)}`, chequeamount: amount, status: 'Pending', student: 'Asha', regno: 'R1', feeitem: 'Tuition', ...more });
test('statement rows get the right result', () => {
  const cheques = D.group([row('a', '000123', 'SBI', 600), { ...row('a', '000123', 'SBI', 400), _id: 'a2', feeitem: 'Lab' }, row('b', '222222', 'HDFC', 500), row('c', '333333', 'Axis', 70, { status: 'Paid', chequerealizeddate: new Date(day(-1)) }), row('d', '444444', 'SBI', 10), row('e', '444444', 'State Bank of India', 20), row('f', '555555', 'SBI', 9), { ...row('g', '555555', 'SBI', 9) }]);
  assert.equal(cheques.find(c => c._id === 'a').amount, 1000); assert.equal(cheques.find(c => c._id === 'a').feeitems, 'Tuition, Lab');
  const s = (chequenumber, bankname, amount, more = {}) => ({ date: day(-1), chequenumber, bankname, amount, ...more });
  const out = D.matchStatement([s('123', 'State Bank of India', '1,000.00'), s('123', 'SBI', 1000), s('222222', 'ICICI', 500), s('222222', 'HDFC', 501), s('333333', 'Axis', 70), s('444444', 'SBI', 30), s('555555', 'SBI', 9), s('', '', 500, { description: 'CLG 222222' }), s('999999', 'SBI', 5), s('777777', 'SBI', 5), s('', '', '', { description: 'charges' }), s('222222', 'HDFC', 500, { date: day(-9) }), s('222222', 'HDFC', 'abc')], cheques, new Set(['777777']));
  assert.deepEqual(out.map(r => r.status), ['Matched', 'Repeated', 'Check bank', 'Amount differs', 'Already realised', 'Matched', 'Several match', 'Repeated', 'Not found', 'PDC cheque', 'Not a deposit', 'Check the row', 'Check the row']);
  assert.deepEqual(D.matchStatement([s('222222', 'ICICI', 500), s('222222', 'HDFC', 500)], cheques).map(r => r.status), ['Repeated', 'Matched']); // The sure row wins.
  assert.deepEqual(out[5].keys.sort(), ['d', 'e']); assert.throws(() => D.matchStatement([], cheques), /no rows/); assert.throws(() => D.matchStatement([null], cheques), /no rows/);
});
test('reminders and filters', () => {
  const c = (id, d, more = {}) => ({ ...row(id, `10000${id}`, 'SBI', 100, more), chequedate: new Date(day(d)) }), list = D.group([c('1', -2), c('2', 0), c('3', 1), c('4', 2), c('5', 3), c('6', 9), c('7', -20, { depositdate: new Date(day(-8)) }), c('8', -20, { depositdate: new Date(day(-1)) })]);
  assert.deepEqual(D.reminders(list).map(b => b.count), [1, 1, 1, 1, 1, 1, 1]);
  assert.equal(D.filterList(list, { status: 'Deposited' }).rows.length, 2); assert.equal(D.filterList(list, { search: '100002' }).rows.length, 1); assert.equal(D.filterList(list, { filters: [{ field: 'bankname', match: 'is', value: 'sbi' }], from: day(0), to: day(1) }).rows.length, 2);
  assert.throws(() => D.filterList(list, { status: 'toString' }), /valid status/); assert.throws(() => D.filterList(list, { search: { $gt: '' } }), /not valid/); assert.throws(() => D.filterList(list, { filters: [{ field: 'constructor', value: 'x' }] }), /valid search/); assert.throws(() => D.filterList(list, { datefield: 'constructor' }), /valid date/);
});
test('cheques on a real replica set', { skip: !DB }, async t => {
  const M = m => require(`../Models/${m}`), Cheque = M('chequefeespaymentds'), Ledger = M('ledgerstud'), Receipt = M('counterfee2transactionds'), User = M('user'), Credit = require('../services/creditLedger'), Misc = require('../services/miscFees'), Refunds = require('../services/feesRefundDesk'), { receiptOf } = require('../controllers/counterQrPayment'), Counter = require('../controllers/counterfee2ctlrds');
  assert.match(DB, /127\.0\.0\.1|localhost/); await mongoose.connect(DB); await mongoose.connection.dropDatabase(); t.after(() => mongoose.disconnect());
  await Promise.all(Object.values(mongoose.models).map(m => m.createCollection().catch(() => {}))); await Promise.all([Cheque, Receipt].map(m => m.syncIndexes()));
  const act = { colid: 1, email: 'clerk@x.in', name: 'Clerk', role: 'Sysadmin' }, rid = () => `${new mongoose.Types.ObjectId()}abcd`, L = id => Ledger.findById(id).lean();
  await User.collection.insertOne({ colid: 1, role: 'Sysadmin', name: 'Clerk', email: 'clerk@x.in' });
  const sid = String((await User.collection.insertOne({ colid: 1, role: 'Student', name: 'Asha Rao', regno: 'R1', email: 'a@x.in', phone: '9000000001', academicyear: '2026-27', program: 'BSc', programcode: 'BSC', semester: '1' })).insertedId);
  const led = async (feeitem, amount) => String((await Ledger.collection.insertOne({ colid: 1, name: 'x', user: 'a@x.in', student: 'Asha Rao', regno: 'R1', feegroup: 'Academic', feeitem, amount, paid: 0, balance: amount, academicyear: '2026-27', programcode: 'BSC', semester: '1', status: 'Active', classdate: new Date() })).insertedId);
  const counter = async body => { let out; const res = { status(c) { this.code = c; return this; }, json(d) { out = { code: this.code || 200, ...d }; return this; } }; await Counter.postPayment({ body: { colid: 1, user: act.email, name: act.name, paiddate: day(0), paymode: 'Cheque', ...body }, query: {} }, res); return out; };
  const cheque = async (id, amount, no, more = {}) => counter({ checkcheque: true, chequenumber: no, bankname: 'SBI', chequedate: day(-2), paydetails: `Bank name: SBI; Cheque date: ${day(-2)}`, items: [{ id, amountreceived: amount }], ...more });

  await t.test('counter fee: checked, receipt at once, ledger waits, accepted by hand', async () => {
    const id = await led('Tuition', 5000); assert.match((await cheque(id, 3000, '12')).message, /cheque number/); assert.match((await cheque(id, 3000, '123456', { bankname: '' })).message, /bank/); assert.equal(await Cheque.countDocuments({}), 0);
    const p = await cheque(id, 3000, '123456'); assert.ok(p.success, p.message); assert.equal((await L(id)).paid, 0); const first = await receiptOf(1, p.transactionid); assert.equal(first.receipt.pendingcheque, true); assert.equal(first.receipt.totalpaid, 3000);
    await assert.rejects(D.get(2, p.transactionid), /not found/); // Another institution.
    const dep = await D.deposit(act, { keys: [p.transactionid], depositdate: day(0), depositbank: 'Main account', depositref: 'S1' }); assert.equal(dep.saved, 1); assert.equal((await D.get(1, p.transactionid)).status, 'Deposited');
    await assert.rejects(D.realise(act, p.transactionid, { date: day(-5) }), /dated/); await assert.rejects(D.realise(act, p.transactionid, { date: day(1) }), /future/);
    const [x, y] = await Promise.allSettled([D.realise(act, p.transactionid, { date: day(0) }), D.realise(act, p.transactionid, { date: day(0) })]); assert.equal([x, y].filter(r => r.status === 'fulfilled').length, 1);
    const l = await L(id); assert.deepEqual([l.paid, l.balance, l.cheque], [3000, 2000, 3000]); const c = await D.get(1, p.transactionid); assert.equal(c.status, 'Realised'); assert.ok(c.history.length >= 2); const final = await receiptOf(1, p.transactionid); assert.ok(!final.receipt.pendingcheque); assert.equal(final.receipt.transactionid, c.feereceiptid); assert.equal(await Receipt.countDocuments({}), 1);
    // Cancelling the receipt puts the cheque back in the list.
    const r = await Receipt.findOne({ transactionid: c.feereceiptid }).lean(); assert.equal((await Refunds.cancelReceipts(act, { ids: [String(r._id)], reason: 'Wrong student' })).cancelled, 1); assert.equal((await L(id)).paid, 0); assert.equal((await D.get(1, p.transactionid)).waiting, 3000);
    const closed = await D.close(act, p.transactionid, { status: 'Bounced', reason: 'Not enough money', date: day(0) }); assert.equal(closed.status, 'Bounced'); await assert.rejects(D.realise(act, p.transactionid, { date: day(0) }), /already bounced/); await assert.rejects(receiptOf(1, p.transactionid), /bounced/);
  });
  await t.test('miscellaneous: no ledger until realised, no double entry', async () => {
    const before = await Ledger.countDocuments({}), body = { studentid: sid, items: [{ feeitem: 'ID card', amount: 100, quantity: 2 }], paymode: 'Cheque', chequenumber: '654321', chequedate: day(-1), bankname: 'ICICI Bank', requestid: rid() };
    await assert.rejects(Misc.collect(act, { ...body, bankname: '' }), /bank/); const [a, b] = await Promise.all([Misc.collect(act, body), Misc.collect(act, body)]); assert.equal(a.transactionid, b.transactionid); assert.equal(a.pendingcheque, true); assert.equal(a.totalpaid, 200); assert.equal(await Cheque.countDocuments({ transactionid: a.transactionid }), 1); assert.equal(await Ledger.countDocuments({}), before);
    await assert.rejects(Misc.collect(act, { ...body, requestid: rid() }), /already used/);
    const done = await D.realise(act, a.transactionid, { date: day(0) }), l = await Ledger.findOne({ feeitem: 'ID card' }).lean(); assert.deepEqual([l.type, l.amount, l.paid, l.balance], ['Miscellaneous', 200, 200, 0]); const r = await Receipt.findOne({ transactionid: done.feereceiptid }).lean(); assert.equal(r.misctype, 'Student'); assert.equal(r.items[0].noofitems, 2); assert.equal((await Misc.collect(act, body)).transactionid, a.transactionid);
    const out = await Misc.collect(act, { person: { name: 'Ravi Kumar', phone: '9811111111', academicyear: '2026-27' }, items: [{ feeitem: 'Hall rent', amount: 500 }], paymode: 'Cheque', chequenumber: '777777', chequedate: day(0), bankname: 'SBI', requestid: rid() }); assert.equal(out.misctype, 'Non student'); assert.ok(await User.exists({ regno: out.regno }));
    const rows = await Misc.checkUpload(1, [{ regno: 'R1', feeitem: 'Fine', amount: '10', datepaid: day(0), paymode: 'Cheque', reference: '888888', chequedate: day(0) }, { regno: 'R1', feeitem: 'Fine', amount: '10', datepaid: day(0), paymode: 'UPI', reference: 'U9', sourcebank: 'HDFC', receiverbank: 'SBI' }], false); assert.match(rows[0].error, /bank/); assert.match(rows[1].data.paydetails, /Source bank: HDFC; Receiver bank: SBI/);
  });
  await t.test('bank statement: checks again, posts matched rows, extra money becomes credit', async () => {
    const one = await led('Hostel', 1000), two = await led('Bus', 700), a = await cheque(one, 1000, '000456'), b = await cheque(two, 700, '555111'), s = (chequenumber, bankname, amount) => ({ date: day(0), chequenumber, bankname, amount, reference: 'CLG9' });
    await Ledger.updateOne({ _id: one }, { $set: { paid: 400, balance: 600 } }); // Part of it was paid in cash meanwhile.
    const out = await D.reconcile(act, { rows: [s('456', 'State Bank of India', 1000), s('555111', 'HDFC', 700), s('999999', 'SBI', 5)] }); assert.deepEqual(out.results.map(r => r.status), ['Posted', 'Check bank', 'Not found']);
    const l = await L(one); assert.deepEqual([l.paid, l.balance], [1000, 0]); assert.equal((await D.get(1, a.transactionid)).credit, 400); assert.equal(await Credit.available(1, { studentid: sid, regno: 'R1' }).catch(() => 400), 400);
    assert.equal((await D.reconcile(act, { rows: [{ ...s('555111', 'HDFC', 700), confirmed: true }] })).saved, 1); assert.equal((await L(two)).balance, 0); assert.equal((await D.get(1, b.transactionid)).realisedvia, 'Bank statement'); assert.equal((await D.reconcile(act, { rows: [s('555111', 'SBI', 700)] })).results[0].status, 'Already realised');
    const sum = await D.summary(1); assert.equal(sum.held.count, 1); assert.equal(sum.realised.count, 3); assert.equal((await D.report(1, { status: 'All' })).rows.length, 5); assert.deepEqual(await D.values(1, 'bankname', 'ici'), ['ICICI Bank']); assert.equal((await D.report(2, {})).rows.length, 0);
  });
});
