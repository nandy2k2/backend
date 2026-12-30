// Miscellaneous fees, refunds, receipt cancellation and PDC. The database part runs only with FEES_DESK_TEST_DB set to a
// throwaway replica set, for example mongodb://127.0.0.1:27999/feesdesk?replicaSet=rs0 (it is emptied first).
const test = require('node:test'), assert = require('node:assert/strict'), mongoose = require('mongoose');
const Misc = require('../services/miscFees'), Report = require('../services/feesDeskReport'), DB = process.env.FEES_DESK_TEST_DB;

test('miscellaneous items are checked: amount, quantity, repeated item', () => {
  assert.equal(Misc.cleanItems([{ feeitem: 'ID card', amount: 50.5, quantity: 2 }])[0].paise, 10100);
  assert.throws(() => Misc.cleanItems([{ feeitem: 'A', amount: 0 }]), /more than 0/); assert.throws(() => Misc.cleanItems([{ feeitem: 'A', amount: 1.234 }]), /2 decimals/);
  assert.throws(() => Misc.cleanItems([{ feeitem: 'A', amount: 1, quantity: 1.5 }]), /quantity/); assert.throws(() => Misc.cleanItems([{ feeitem: 'A', amount: 1 }, { feeitem: 'a', amount: 2 }]), /twice/);
});
test('the reports refuse unknown fields, statuses and reports', () => {
  assert.throws(() => Report.match(1, 'misc', { filters: [{ field: 'password', value: 'x' }] }), /valid search field/); assert.throws(() => Report.match(1, 'pdc', { status: 'toString' }), /valid status/);
  assert.throws(() => Report.match(1, 'constructor', {}), /not found/); assert.throws(() => Report.match(1, 'misc', { search: { $gt: '' } }), /not valid/); assert.equal(Report.match(7, 'pdc', {}).colid, 7);
});
test('money rules on a real replica set', { skip: !DB }, async t => {
  const Refunds = require('../services/feesRefundDesk'), Pdc = require('../services/pdcDesk'), Ledger = require('../Models/ledgerstud'), Receipt = require('../Models/counterfee2transactionds'), User = require('../Models/user'), Program = require('../Models/mprograms'), Fees = require('../Models/fees'), { Refund, Pdc: Cheque } = require('../Models/feesdeskds');
  assert.match(DB, /127\.0\.0\.1|localhost/); await mongoose.connect(DB); await mongoose.connection.dropDatabase();
  t.after(async () => { await mongoose.disconnect(); });
  await Promise.all(Object.values(mongoose.models).map(m => m.createCollection().catch(() => {}))); await Promise.all([Refund, Cheque, Receipt, require('../Models/feesdeskds').RefundFlow].map(m => m.syncIndexes())); // Dropping the database also drops the unique indexes.
  const act = { colid: 1, email: 'clerk@x.in', name: 'Clerk', role: 'Sysadmin' }, boss = { colid: 1, email: 'boss@x.in', name: 'Boss', role: 'Principal' }, day = n => new Date(Date.now() + 330 * 60000 + n * 86400000).toISOString().slice(0, 10), rid = () => new mongoose.Types.ObjectId().toString() + 'abcd';
  await User.collection.insertMany([{ colid: 1, role: 'Sysadmin', name: 'Clerk', email: 'clerk@x.in' }, { colid: 1, role: 'Principal', name: 'Boss', email: 'boss@x.in' }]);
  const sid = String((await User.collection.insertOne({ colid: 1, role: 'Student', name: 'Asha Rao', regno: 'R1', email: 'a@x.in', phone: '9000000001', academicyear: '2026-27', regulation: 'R26', program: 'BSc', programcode: 'BSC', semester: '1', category: 'General' })).insertedId);
  await Program.collection.insertOne({ colid: 1, year: '2026-27', program: 'BSc', programcode: 'BSC' });
  const led = async (feeitem, amount, x = {}) => String((await Ledger.collection.insertOne({ colid: 1, name: 'x', user: 'a@x.in', student: 'Asha Rao', regno: 'R1', feegroup: 'Academic', feeitem, amount, paid: 0, balance: amount, academicyear: '2026-27', programcode: 'BSC', semester: '1', status: 'Active', classdate: new Date(), ...x })).insertedId), L = id => Ledger.findById(id).lean();

  await t.test('miscellaneous: student, non student, no double posting', async () => {
    const body = { studentid: sid, items: [{ feeitem: 'ID card', amount: 100, quantity: 2 }, { feeitem: 'Fine', amount: 50 }], paymode: 'Cash', requestid: rid() }, [a, b] = await Promise.all([Misc.collect(act, body), Misc.collect(act, body)]);
    assert.equal(a.transactionid, b.transactionid); assert.equal(a.totalpaid, 250); assert.equal(await Ledger.countDocuments({ type: 'Miscellaneous' }), 2); assert.equal((await Ledger.findOne({ feeitem: 'ID card' }).lean()).balance, 0);
    const r = await Misc.collect(act, { person: { name: 'Ravi Kumar', phone: '9811111111', academicyear: '2026-27' }, items: [{ feeitem: 'Hall rent', amount: 500 }], paymode: 'UPI', reference: 'U1', requestid: rid() });
    assert.equal(r.misctype, 'Non student'); assert.equal((await User.findOne({ regno: r.regno }).lean()).role, 'Student');
    await assert.rejects(Misc.collect(act, { person: { name: 'Ravi Kumar', phone: '9811111111', academicyear: '2026-27' }, items: [{ feeitem: 'Hall rent', amount: 500 }], paymode: 'Cash', requestid: rid() }), /Already in user master/);
    await assert.rejects(Misc.collect(act, { ...body, paymode: 'Cheque', chequenumber: '123456', bankname: 'SBI', chequedate: day(3), requestid: rid() }), /PDC/);
    const rep = await Report.report(1, 'misc', { filters: [{ field: 'misctype', value: 'Non student', match: 'is' }] }); assert.equal(rep.rows.length, 1); assert.equal((await Report.report(1, 'misc', {})).states.Active.amount, 750);
    const up = [{ name: 'Lata', phone: '9822222222', academicyear: '2026-27', feeitem: 'Form fee', amount: '20', datepaid: day(0), paymode: 'cash' }, { name: '', phone: '1', academicyear: '', feeitem: 'Form fee', amount: '20', datepaid: day(0), paymode: 'Cash' }], out = await Misc.upload(act, up, true); assert.deepEqual(out.map(x => x.status), ['Saved', 'Not saved']); assert.equal((await Misc.checkUpload(1, up, true))[0].error !== undefined, true);
  });
  await t.test('refund: workflow, limits, no self approval, paid once, denominations', async () => {
    const id = await led('Tuition', 1000, { paid: 800, balance: 200, cash: 800 }), req = amount => ({ studentid: sid, reason: 'Left the course', requestid: rid(), items: [{ ledgerid: id, amount }] });
    await assert.rejects(Refunds.create(act, req(100)), /No refund workflow/); await assert.rejects(Refunds.saveFlow(boss, {}), /Only the All/);
    await Refunds.saveFlow(act, { name: 'Main', levels: [{ title: 'Principal', kind: 'Role', role: 'Principal' }] }); await assert.rejects(Refunds.saveFlow(act, { name: 'Again', levels: [{ title: 'P', kind: 'Role', role: 'Principal' }] }), /already has/);
    await assert.rejects(Refunds.create(act, req(801)), /only ₹800/); let r = await Refunds.create(act, req(500)); await assert.rejects(Refunds.create(act, req(301)), /only ₹300/);
    await assert.rejects(Refunds.review(act, String(r._id), { action: 'Approve', rev: 0 }), /not the approver/); await assert.rejects(Refunds.review(boss, String(r._id), { action: 'Approve', rev: 0, items: [{ ledgerid: id, amount: 600 }] }), /at most/);
    r = await Refunds.review(boss, String(r._id), { action: 'Approve', rev: 0, items: [{ ledgerid: id, amount: 450 }] }); assert.equal(r.state, 'Approved'); assert.equal((await L(id)).refundedamount || 0, 0);
    const cash = { rev: 1, confirmed: true, paymode: 'Cash', denominations: [{ note: 200, count: 2 }] }; await assert.rejects(Refunds.pay(act, String(r._id), cash), /add up to ₹400/); cash.denominations.push({ note: 50, count: 1 });
    const two = await Promise.allSettled([Refunds.pay(act, String(r._id), cash), Refunds.pay(act, String(r._id), cash)]); assert.equal(two.filter(x => x.status === 'fulfilled').length, 1);
    const l = await L(id); assert.equal(l.refundedamount, 450); assert.equal(l.paid, 800); assert.equal(l.balance, 200); assert.equal((await Refunds.forStudent(1, sid)).rows.find(x => x._id === id).available, 350);
    const up = await Refunds.upload(act, [{ regno: 'r1', feeitem: 'tuition', amount: '50', reason: 'Extra paid' }]); assert.equal(up[0].status, 'Saved');
  });
  await t.test('cancelling receipts puts the balance back once, and never a refunded amount', async () => {
    const id = await led('Lab', 600, { paid: 600, balance: 0, cash: 600, status: 'paid' }), mk = (n, amount) => Receipt.create({ colid: 1, transactionid: n, paymode: 'Cash', totalpaid: amount, student: 'Asha Rao', regno: 'R1', paiddate: new Date(), items: [{ ledgerid: id, feeitem: 'Lab', paidamount: amount }] }), a = await mk('T1', 400), b = await mk('T2', 200);
    await assert.rejects(Refunds.cancelReceipts(act, { ids: [String(a._id)], reason: 'x' }), /Write why/);
    const out = await Refunds.cancelReceipts(act, { ids: [String(a._id), String(b._id)], reason: 'Wrong entry' }); assert.equal(out.cancelled, 2); let l = await L(id); assert.equal(l.paid, 0); assert.equal(l.balance, 600); assert.equal(l.cash, 0); assert.equal((await Refunds.cancelReceipts(act, { ids: [String(a._id)], reason: 'Wrong entry' })).results[0].error, 'Already cancelled');
    const id2 = await led('Bus', 300, { paid: 300, balance: 0, cash: 300 }), c = await Receipt.create({ colid: 1, transactionid: 'T3', paymode: 'Cash', totalpaid: 300, regno: 'R1', items: [{ ledgerid: id2, paidamount: 300 }] }); await Refunds.create(act, { studentid: sid, reason: 'Bus stopped', requestid: rid(), items: [{ ledgerid: id2, amount: 100 }] });
    assert.match((await Refunds.cancelReceipts(act, { ids: [String(c._id)], reason: 'Wrong entry' })).results[0].error, /refund/); assert.equal((await L(id2)).paid, 300);
  });
  await t.test('PDC: ledger untouched until realised, one cheque for many fees, alerts, fee structure items', async () => {
    const id = await led('Hostel', 5000), fee = String((await Fees.collection.insertOne({ colid: 1, academicyear: '2026-27', programcode: 'BSC', semester: '2', feegroup: 'Academic', feeeitem: 'Exam fee', feecategory: 'General', amount: 900, classdate: new Date() })).insertedId), scope = { academicyear: '2026-27', programcode: 'BSC', semesters: ['2'] };
    const loaded = await Pdc.load(1, sid, scope); assert.ok(loaded.rows.find(r => r.key === `fee:${fee}`), 'fee structure item is offered'); const one = (n, date, items, amount) => ({ chequenumber: n, bankname: 'SBI', chequedate: date, amount, items });
    const body = { studentid: sid, scope, submitteddate: day(-1), requestid: rid(), cheques: [one('111111', day(0), [{ key: id, amount: 2000 }, { key: `fee:${fee}`, amount: 900 }], 2900), one('111112', day(2), [{ key: id, amount: 3000 }], 3000)] };
    await assert.rejects(Pdc.accept(act, { ...body, cheques: [{ ...body.cheques[0], amount: 3000 }] }), /add up to/); await assert.rejects(Pdc.accept(act, { ...body, cheques: [body.cheques[1], one('111113', day(2), [{ key: id, amount: 2500 }], 2500)] }), /only ₹2000 left/);
    const [p, q] = await Pdc.accept(act, body); assert.equal(p.receiptno, q.receiptno); assert.equal((await L(id)).paid, 0); assert.equal(await Ledger.countDocuments({ feeid: fee }), 0); assert.equal((await Pdc.accept(act, body)).length, 2); await assert.rejects(Pdc.accept(act, { ...body, requestid: rid() }), /already recorded/);
    const al = (await Pdc.alerts(1)).buckets; assert.deepEqual(al.map(x => x.count), [0, 1, 0, 1, 0]); await assert.rejects(Pdc.realise(act, String(q._id), { realiseddate: day(0) }), /before the cheque date/);
    const two = await Promise.allSettled([Pdc.realise(act, String(p._id), { realiseddate: day(0) }), Pdc.realise(act, String(p._id), { realiseddate: day(0) })]); assert.equal(two.filter(x => x.status === 'fulfilled').length, 1, String(two.map(x => x.reason)));
    let l = await L(id); assert.equal(l.paid, 2000); assert.equal(l.balance, 3000); assert.equal(l.cheque, 2000); assert.equal((await Ledger.findOne({ feeid: fee }).lean()).paid, 900); const rec = await Receipt.findOne({ pdcid: String(p._id) }).lean(); assert.equal(rec.totalpaid, 2900); assert.equal(rec.items.length, 2);
    assert.equal((await Refunds.cancelReceipts(act, { ids: [String(rec._id)], reason: 'Cheque failed' })).cancelled, 1); assert.equal((await Cheque.findById(p._id).lean()).status, 'Pending'); assert.equal((await L(id)).paid, 0);
    assert.equal((await Pdc.close(act, String(p._id), { status: 'Bounced', reason: 'No funds', date: day(0) })).status, 'Bounced'); const e = await Pdc.edit(act, String(q._id), { ...one('111112', day(5), [{ key: id, amount: 3500 }], 3500), rev: 0 }); assert.equal(e.amount, 3500);
    const rows = [{ regno: 'R1', chequenumber: '222222', bankname: 'HDFC', chequedate: day(9), submitteddate: day(0), feeitem: 'Hostel', amount: '1000' }, { regno: 'R1', chequenumber: '222222', bankname: 'HDFC', chequedate: day(9), submitteddate: day(0), semester: '2', feeitem: 'Exam fee', amount: '900' }], up = await Pdc.upload(act, rows); assert.deepEqual(up.map(x => x.status), ['Saved', 'Saved'], JSON.stringify(up)); assert.equal((await Cheque.findOne({ chequenumber: '222222' }).lean()).amount, 1900);
    assert.match((await Pdc.checkUpload(1, rows)).rows[0].error, /already|left/); assert.equal((await Report.report(1, 'pdc', { status: 'Pending', datefield: 'chequedate' })).rows.length, 2);
  });
});
