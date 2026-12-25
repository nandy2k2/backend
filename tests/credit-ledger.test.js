// Credit ledger: money rules. Run with a replica set to also test the payments:
//   CREDIT_TEST_DB='mongodb://127.0.0.1:27999/credittest?replicaSet=rs0' node --test tests/credit-ledger.test.js   (this database is emptied)
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), path = require('path');
const S = require('../services/creditLedger'), read = f => fs.readFileSync(path.resolve(__dirname, '..', f), 'utf8');
test('the credit can never be more than the fees, to the paisa', () => {
  const items = [{ paise: 60010 }, { paise: 40020 }]; assert.deepEqual(S.splitCredit(items, 700.15), { total: 100030, creditP: 70015 });
  for (const x of [1000.31, -1, 'x', 0.001, [5]]) assert.throws(() => S.splitCredit(items, x));
});
test('routes need a login and the pieces are connected', async t => {
  const app = require('express')(); app.use('/p', require('../controllers/feestructuredashctlrds')); const srv = app.listen(0); t.after(() => srv.close());
  for (const u of ['summary', 'values?field=student']) assert.equal((await fetch(`http://127.0.0.1:${srv.address().port}/p/credit/${u}`)).status, 401);
  for (const f of ['easebuzzpaymentprocessctlrds', 'icicipaymentprocessctlrds']) assert(read(`controllers/${f}.js`).includes('fromProvisional'), f);
  assert(read('controllers/counterfeecancellationctlrds.js').includes('giveBack')); assert(read('services/aiHelpKnowledge.js').includes('view=credit'));
});
test('collect, use once only, give back and cancel', { skip: !/127\.0\.0\.1.*credittest/.test(process.env.CREDIT_TEST_DB || '') }, async t => {
  const m = require('mongoose'); await m.connect(process.env.CREDIT_TEST_DB); await m.connection.dropDatabase(); t.after(() => m.disconnect());
  const C = require('../Models/creditledgerds'), L = require('../Models/ledgerstud'), R = require('../Models/counterfee2transactionds'), U = require('../Models/user'); await C.init(); await R.init();
  const actor = { colid: 1, email: 'admin@x.in', name: 'Admin' }, u = (await U.collection.insertOne({ colid: 1, role: 'Student', name: 'Asha', regno: 'R1', email: 's1@x.in', academicyear: '2026-27', programcode: 'BBA', semester: '1' })).insertedId, s = await U.findById(u).lean(), who = S.ofStudent(s);
  const base = { studentid: String(u), feecategory: 'General', feeitem: 'Advance', amount: 500, paymode: 'Cash', requestid: 'request-id-0000001' };
  const [a, b] = await Promise.all([S.collect(actor, base), S.collect(actor, base)]); assert.equal(String(a._id), String(b._id)); assert.equal(await C.countDocuments(), 1); assert.equal(await L.countDocuments(), 0, 'the fees ledger is not touched');
  const l = String((await L.collection.insertOne({ colid: 1, user: s.email, student: 'Asha', regno: 'R1', feeitem: 'Tuition', amount: 800, paid: 0, balance: 800, academicyear: '2026-27', programcode: 'BBA', semester: '1', status: 'Active' })).insertedId);
  const pay = () => S.payFees(actor, { studentid: String(u), items: [{ id: l, amount: 800 }], credit: 500, paymode: 'Cash' }), done = await Promise.allSettled([pay(), pay()]);
  assert.equal(done.filter(x => x.status === 'fulfilled').length, 1); const row = await L.findById(l).lean(); assert.deepEqual([row.paid, row.balance, row.cash], [800, 0, 300]);
  const spent = await C.findOne().lean(); assert.equal(spent.status, 'Utilized'); assert.equal(spent.uses[0].items[0].feeitem, 'Tuition'); assert.equal(await S.available(1, who), 0); await assert.rejects(S.cancel(actor, a._id, 'refunded'), /already used/);
  const c = await S.collect(actor, { ...base, amount: 200, paymode: 'Cheque', chequenumber: '9', requestid: 'request-id-0000002' }); assert.equal(c.status, 'On hold'); assert.equal(await S.available(1, who), 0); await S.confirm(actor, c._id); assert.equal(await S.available(1, who), 200);
  await S.cancel(actor, c._id, 'Refunded in cash'); assert.equal(await S.available(1, who), 0);
});
