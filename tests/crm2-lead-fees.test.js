const test = require('node:test'), assert = require('node:assert/strict');
const Module = require('node:module');
const state = {};
const chain = rows => ({ select: () => chain(rows), lean: async () => rows, then: (ok, ko) => Promise.resolve(rows).then(ok, ko) });
const stubs = {
  '../Models/fees': { find: q => { state.feeQuery = q; return chain(state.fees); }, distinct: async () => ['General', 'OBC'] },
  '../Models/feespaymentdateds': { find: () => chain(state.dates) },
  '../Models/ledgerstud': { find: () => chain(state.ledger), insertMany: async rows => { state.inserted = rows; return rows; } },
  '../Models/crm2leadpaymentds': {
    find: q => chain(q.status === 'Paid' ? state.paidPayments : state.pending),
    updateOne: async (q, u) => { (state.updates = state.updates || []).push(u); },
    create: async row => { state.created = row; return { toObject: () => ({ ...row, _id: 'newpay' }) }; },
    findOne: q => chain(state.pendingOne || null)
  },
  '../Models/crm2leadfeeadjustds': {
    find: () => chain(state.adjustments || []),
    updateOne: async (q, u, o) => { state.adjustUpdate = { q, u, o }; },
    deleteOne: async q => { state.adjustDeleted = q; }
  }
};
const load = Module._load;
Module._load = function (request, parent, ...rest) { if (parent?.filename?.endsWith('crm2LeadFees.js') && stubs[request]) return stubs[request]; return load.call(this, request, parent, ...rest); };
const fees = require('../services/crm2LeadFees');
Module._load = load;

const now = new Date('2026-12-20T10:00:00+05:30');
const lead = { _id: 'lead1', colid: 7, name: 'Asha', email: 'asha@example.com', phone: '9876543210', gender: 'Female', category: 'OBC', programsinterested: [{ academicyear: '2026-27', programcode: 'MBA', program: 'MBA' }] };
const fee = (id, extra) => ({ _id: id, semester: '1', feegroup: 'Tuition', feeeitem: `Item ${id}`, feecategory: 'OBC', amount: 1000, classdate: new Date('2026-12-01'), status: 'Added', ...extra });
const reset = () => Object.assign(state, {
  fees: [fee('f1'), fee('f2', { semester: '2', classdate: new Date('2027-06-01') }), fee('f3', { status: 'Rejected' }), fee('f4', { gender: 'Male' }), fee('f5', { amount: 250.5 }), fee('f6', { semester: '3', classdate: new Date('2027-01-01') })],
  dates: [{ semester: '3', duedate: new Date('2026-12-15') }], ledger: [{ feeid: 'f5' }], paidPayments: [], pending: [], created: null, inserted: null, updates: [], adjustments: [], pendingOne: null, adjustUpdate: null, adjustDeleted: null
});

test('fee structure uses the lead category, skips rejected and other-gender fees, and marks due, upcoming and paid items', async () => {
  reset();
  const data = await fees.feeStructure(lead, { academicyear: '2026-27', programcode: 'mba' }, now);
  assert.equal(state.feeQuery.feecategory.source, '^OBC$'); assert.equal(state.feeQuery.colid, 7);
  const byId = Object.fromEntries(data.items.map(item => [item.feeid, item.status]));
  assert.deepEqual(byId, { f1: 'Due', f2: 'Upcoming', f5: 'Paid', f6: 'Due' }); // f6 is due through the Fees payment date
  assert.equal(data.payable, 2000); assert.equal(data.paid, 250.5); assert.equal(data.upcoming, 1000);
});

test('staff fee category wins over the declared category; no category asks the lead to choose one', async () => {
  reset();
  await fees.feeStructure({ ...lead, feecategory: 'General' }, { academicyear: '2026-27', programcode: 'MBA' }, now);
  assert.equal(state.feeQuery.feecategory.source, '^General$');
  const none = await fees.feeStructure({ ...lead, category: '' }, { academicyear: '2026-27', programcode: 'MBA' }, now);
  assert.equal(none.needsCategory, true); assert.deepEqual(none.categories, ['General', 'OBC']);
  await assert.rejects(fees.feeStructure(lead, { academicyear: '2026-27', programcode: 'BBA' }, now), /programs interested/);
});

test('payment covers only due unpaid items, needs the gateway, reuses the same pending payment and blocks overlaps', async () => {
  reset();
  await assert.rejects(fees.createFeePayment(lead, { academicyear: '2026-27', programcode: 'MBA' }, { now }), /not set up/);
  const config = { _id: 'cfg', environment: 'sandbox' };
  const made = await fees.createFeePayment(lead, { academicyear: '2026-27', programcode: 'MBA', feeids: ['f1', 'f2', 'f5'] }, { config, now });
  assert.equal(made.amount, 1000); assert.deepEqual(state.created.items.map(item => item.feeid), ['f1']);
  assert.equal(state.created.purpose, 'Program fees'); assert.match(state.created.token, /^[a-f0-9]{64}$/);
  reset(); state.pending = [{ _id: 'p1', items: [{ feeid: 'f1' }, { feeid: 'f6' }], expiresAt: new Date('2026-12-21') }];
  assert.equal((await fees.createFeePayment(lead, { academicyear: '2026-27', programcode: 'MBA' }, { config, now }))._id, 'p1');
  reset(); state.pending = [{ _id: 'p2', items: [{ feeid: 'f1' }], expiresAt: new Date('2026-12-21') }];
  await assert.rejects(fees.createFeePayment(lead, { academicyear: '2026-27', programcode: 'MBA' }, { config, now }), /already in progress/);
});

test('paid fee items are posted to the student ledger against the lead email, name, phone, program and year', async () => {
  reset();
  await fees.postToLedger({ colid: 7, leadid: 'lead1', lead: 'Asha', leademail: 'asha@example.com', leadphone: '9876543210', academicyear: '2026-27', program: 'MBA', programcode: 'MBA', mode: 'Online', gatewayref: 'CF123', receiptno: 'LP-1', paiddate: now,
    items: [{ feeid: 'f1', semester: '1', feegroup: 'Tuition', feeitem: 'Item f1', feecategory: 'OBC', amount: 1000, duedate: new Date('2026-12-01') }] });
  const row = state.inserted[0];
  assert.equal(row.user, 'asha@example.com'); assert.equal(row.regno, 'asha@example.com'); assert.equal(row.student, 'Asha'); assert.equal(row.phone, '9876543210');
  assert.equal(row.programcode, 'MBA'); assert.equal(row.academicyear, '2026-27'); assert.equal(row.feeid, 'f1');
  assert.equal(row.paid, 1000); assert.equal(row.balance, 0); assert.equal(row.pg, 1000); assert.equal(row.paydetails, 'CF123'); assert.equal(row.crmleadid, 'lead1');
  assert.deepEqual(await fees.postToLedger({ items: [] }), []);
});

test('adjusted fees use the adjusted amount, 0 waives the item, and the ledger records the reduction as concession', async () => {
  reset();
  state.adjustments = [{ feeid: 'f1', amount: 600, reason: 'Merit scholarship', adjustedbyname: 'Counsellor' }, { feeid: 'f6', amount: 0, reason: 'Sibling waiver' }];
  const data = await fees.feeStructure(lead, { academicyear: '2026-27', programcode: 'MBA' }, now);
  const f1 = data.items.find(item => item.feeid === 'f1'), f6 = data.items.find(item => item.feeid === 'f6');
  assert.equal(f1.amount, 600); assert.equal(f1.originalamount, 1000); assert.equal(f1.adjusted, true); assert.equal(f1.adjustreason, 'Merit scholarship');
  assert.equal(f6.status, 'Waived'); assert.equal(data.payable, 600); assert.equal(data.adjustment, -1400);
  const [row] = await fees.postToLedger({ _id: 'p', colid: 7, leadid: 'lead1', lead: 'Asha', leademail: 'asha@example.com', mode: 'Online', academicyear: '2026-27', items: [{ ...f1 }] });
  assert.equal(row.amount, 1000); assert.equal(row.paid, 600); assert.equal(row.concession, 400); assert.match(row.comments, /Merit scholarship/);
});

test('adjusting a fee saves the amount with a reason, resets when equal to the configured amount, and refuses paid or in-progress fees', async () => {
  reset();
  const actor = { email: 'c@x', name: 'Counsellor' };
  await assert.rejects(fees.adjustFee(lead, { academicyear: '2026-27', programcode: 'MBA', feeid: 'f1', amount: 500, reason: '' }, { actor, now }), /reason/);
  const done = await fees.adjustFee(lead, { academicyear: '2026-27', programcode: 'MBA', feeid: 'f1', amount: 500, reason: 'Merit' }, { actor, now });
  assert.equal(done.reset, false); assert.equal(state.adjustUpdate.u.$set.amount, 500); assert.equal(state.adjustUpdate.u.$set.originalamount, 1000); assert.equal(state.adjustUpdate.o.upsert, true);
  assert.equal(state.adjustUpdate.u.$push.history.$each[0].by, 'c@x');
  const back = await fees.adjustFee(lead, { academicyear: '2026-27', programcode: 'MBA', feeid: 'f1', amount: 1000, reason: '' }, { actor, now });
  assert.equal(back.reset, true); assert.equal(state.adjustDeleted.feeid, 'f1');
  await assert.rejects(fees.adjustFee(lead, { academicyear: '2026-27', programcode: 'MBA', feeid: 'f5', amount: 1, reason: 'x y z' }, { actor, now }), /already paid/);
  await assert.rejects(fees.adjustFee(lead, { academicyear: '2026-27', programcode: 'MBA', feeid: 'f1', amount: -5, reason: 'x y z' }, { actor, now }), /amount/);
  state.pendingOne = { _id: 'pp' };
  await assert.rejects(fees.adjustFee(lead, { academicyear: '2026-27', programcode: 'MBA', feeid: 'f1', amount: 5, reason: 'x y z' }, { actor, now }), /Cancel it in Payments/);
});
