// Scholarships, concessions, ledger from the fee structure and the student payment pages. The database part runs only with
// AWARDS_TEST_DB set to a throwaway replica set, for example mongodb://127.0.0.1:27999/awardstest?replicaSet=rs0 (it is emptied first).
const test = require('node:test'), assert = require('node:assert/strict'), mongoose = require('mongoose'), DB = process.env.AWARDS_TEST_DB;
const A = require('../services/feeAwards'), Make = require('../services/ledgerFromStructure'), Umd = require('../services/userManagementDashboard');
const fee = (feeeitem, amount, x = {}) => ({ feegroup: 'Academic', feeeitem, amount, ...x });

test('fees are chosen by gender and quota only when asked, and never doubled', () => {
  const s = { category: 'General', quota: 'Management', gender: 'Female' }, all = [fee('Tuition', 100, { quota: 'Management' }), fee('Tuition', 60, { quota: 'Merit' }), fee('Tuition', 80), fee('Lab', 10, { gender: 'Male' }), fee('Lab', 10, { gender: 'Female' }), fee('Hostel', 5, { gender: 'Male' })];
  const names = r => r.fees.map(f => `${f.feeeitem}:${f.amount}`);
  assert.deepEqual(names(Make.choose(all, s, { quota: true, gender: true })), ['Tuition:100', 'Lab:10']);
  assert.deepEqual(names(Make.choose(all, s, {})), ['Tuition:80', 'Lab:10', 'Hostel:5'], 'without quota the row for everyone is used');
  assert.deepEqual(names(Make.choose(all, { ...s, quota: '' }, { quota: true, gender: true })), ['Tuition:80', 'Lab:10'], 'a student without a quota gets the row for everyone');
  const clash = Make.choose(all.slice(0, 2), s, {}); assert.equal(clash.fees.length, 0); assert.match(Make.conflictText(clash.conflicts, s), /different amounts by quota.*Match on quota as well/);
  assert.match(Make.conflictText(Make.choose(all.slice(0, 2), {}, { quota: true }).conflicts, {}), /no quota/);
});
test('a rule needs every written field to be the same', () => {
  const r = { academicyear: '2026-27', programcode: 'BSC', category: 'SC', gender: 'Female' }, s = { academicyear: '2026-27', programcode: 'bsc', category: 'sc', gender: 'F' };
  assert.ok(A.fits(r, s)); assert.ok(!A.fits(r, { ...s, gender: '' })); assert.ok(!A.fits(r, { ...s, category: '' })); assert.ok(!A.fits(r, { ...s, academicyear: '2025-26' })); assert.ok(A.fits({ academicyear: '2026-27' }, s));
  const row = (amount, balance) => [{ feeitem: 'Tuition', amount, balance, feeid: 'x' }], w = (valuetype, value) => ({ feeitem: 'tuition', valuetype, value });
  assert.equal(A.worth(w('Percent', 12.5), row(999.99, 999.99)).amountP, 12500); assert.equal(A.worth(w('Amount', 500), row(1000, 200)).amountP, 20000); assert.match(A.worth(w('Amount', 5), row(10, 0)).problem, /fully paid/); assert.match(A.worth(w('Amount', 5), []).problem, /not in this/);
});
test('student upload: quota from the list, repeats and bad rows', () => {
  const ok = { name: 'Asha', email: 'a@x.in', phone: '9000000001', password: 'secret1', regno: 'R1', program: 'BSc', programcode: 'BSC', admissionyear: '2026-27', semester: '1', section: 'A', quota: 'merit' }, taken = { email: new Set(), regno: new Set(['r9']) }, run = rows => Umd.checkStudents(rows, ['Merit'], taken, { colid: 1, email: 'x@x.in' });
  const [a, b, c, d] = run([ok, { ...ok, email: 'b@x.in' }, { ...ok, email: 'c@x.in', regno: 'R9' }, { ...ok, email: 'd@x.in', regno: 'R2', quota: 'Sports' }]);
  assert.equal(a.data.quota, 'Merit'); assert.equal(a.data.role, 'Student'); assert.equal(a.password, undefined); assert.match(b.error, /repeated/); assert.match(c.error, /already exists/); assert.equal(d.newquota, 'Sports'); assert.throws(() => run([]), /no rows/);
});
test('student payment routes need a student login', async t => {
  const app = require('express')(); app.use('/s', require('../controllers/studentFeeCredit')); const srv = app.listen(0); t.after(() => srv.close());
  assert.equal((await fetch(`http://127.0.0.1:${srv.address().port}/s/home`)).status, 401);
});
test('awards and student payments on a real replica set', { skip: !DB }, async t => {
  assert.match(DB, /127\.0\.0\.1|localhost/); process.env.JWT_SECRET ||= 'test-only';
  const jwt = require('jsonwebtoken'), F = require('../services/feesCollection'), User = require('../Models/user'), Ledger = require('../Models/ledgerstud'), Credit = require('../Models/creditledgerds'), Fees = require('../Models/fees'), Program = require('../Models/mprograms'), Dates = require('../Models/feesdatesetupds'), Receipt = require('../Models/counterfee2transactionds'), Qr = require('../Models/counterqrpaymentds'), { Award, AwardRule, LedgerLock } = require('../Models/feeawardds'), CreditS = require('../services/creditLedger'), Report = require('../services/feesDeskReport');
  await mongoose.connect(DB); await mongoose.connection.dropDatabase(); t.after(() => mongoose.disconnect());
  await Promise.all(Object.values(mongoose.models).map(m => m.createCollection().catch(() => {}))); await Promise.all([Award, AwardRule, LedgerLock, Credit, Receipt, Qr].map(m => m.syncIndexes()));
  const act = { colid: 1, email: 'clerk@x.in', name: 'Clerk' }, day = n => new Date(+F.toDate(F.todayIndia()) + n * 86400000);
  const stu = async (regno, x = {}) => String((await User.collection.insertOne({ colid: 1, role: 'Student', name: `Student ${regno}`, regno, email: `${regno.toLowerCase()}@x.in`, phone: '9000000001', academicyear: '2026-27', admissionyear: '2026-27', program: 'BSc', programcode: 'BSC', semester: '1', category: 'SC', gender: 'Female', quota: 'Merit', status: 1, ...x })).insertedId);
  await Program.collection.insertMany([{ colid: 1, year: '2026-27', program: 'BSc', programcode: 'BSC' }, { colid: 1, year: '2026-27', program: 'BA', programcode: 'BA' }]);
  const put = (x) => Fees.collection.insertOne({ colid: 1, academicyear: '2026-27', programcode: 'BSC', semester: '1', feegroup: 'Academic', classdate: new Date(), ...x });
  await put({ feeeitem: 'Tuition', amount: 1000, quota: 'Merit' }); await put({ feeeitem: 'Tuition', amount: 5000, quota: 'Management' }); await put({ feeeitem: 'Lab', amount: 200 });
  const a = await stu('A1'), b = await stu('B1'), male = await stu('M1', { gender: 'Male' }), gone = await stu('G1', { status1: 'Admission Cancelled' }), sch = { kind: 'Scholarship', name: 'Girls merit', academicyear: '2026-27', programcode: 'bsc', category: 'SC', gender: 'Female', value: 300, autoexisting: true, autonew: true }, con = { kind: 'Concession', name: 'SC concession', academicyear: '2026-27', category: 'SC', feeitem: 'Tuition', valuetype: 'Percent', value: 25, autonew: true };
  let S, K;
  await t.test('rules: checks, same rule, overlap', async () => {
    await assert.rejects(A.saveRule(act, { ...sch, value: 0 }), e => /more than 0/.test(e.extra.errors.value)); await assert.rejects(A.saveRule(act, { ...sch, programcode: 'NOPE' }), /not in Program master/); await assert.rejects(A.saveRule(act, { ...con, value: 101 }), /100 percent/); await assert.rejects(A.saveRule(act, { ...con, feeitem: '' }), /fee item/);
    S = await A.saveRule(act, sch); assert.equal(S.programcode, 'BSC'); await assert.rejects(A.saveRule(act, sch), /already there/); await assert.rejects(A.saveRule(act, { ...sch, name: 'Everyone', gender: '', category: '' }), e => e.extra.overlap.length === 1); K = await A.saveRule(act, con);
    assert.deepEqual((await A.rules(1, 'scholarship')).map(r => [r.matching, r.waiting]), [[2, 2]]); assert.deepEqual((await A.preview(1, String(S._id))).rows.map(r => r.regno), ['A1', 'B1']);
  });
  await t.test('scholarship goes to the credit ledger once', async () => {
    const two = await Promise.allSettled([A.give(act, String(S._id), a), A.give(act, String(S._id), a)]); assert.equal(two.filter(x => x.status === 'fulfilled').length, 1); assert.equal(await Credit.countDocuments(), 1);
    const c = await Credit.findOne().lean(); assert.equal(c.source, 'Scholarship'); assert.equal(c.balance, 300); assert.equal(c.regno, 'A1'); await assert.rejects(A.give(act, String(S._id), male), /does not match/); await assert.rejects(A.give(act, String(S._id), gone), /cancelled/); await assert.rejects(A.saveRule(act, { ...sch, id: String(S._id), value: 400 }), /Already given/); await assert.rejects(A.deleteRule(act, String(S._id)), /kept/);
    assert.deepEqual((await A.letters(1, [String((await Award.findOne().lean())._id)])).letters.Scholarship.title, 'Scholarship grant letter');
  });
  await t.test('concession creates the missing ledger and lowers one fee', async () => {
    const [x, y] = await Promise.allSettled([A.give(act, String(K._id), a), A.give(act, String(K._id), a)]); assert.equal([x, y].filter(r => r.status === 'fulfilled').length, 1);
    const rows = await Ledger.find({ regno: 'A1' }).sort({ feeitem: 1 }).lean(); assert.deepEqual(rows.map(r => [r.feeitem, r.amount, r.concession, r.balance, r.duedate]), [['Lab', 200, 0, 200, undefined], ['Tuition', 1000, 250, 750, undefined]]); assert.equal(rows[1].approvalhistory.at(-1).action, 'Concession given');
    const w = await Award.findOne({ kind: 'Concession' }).lean(); await A.cancel(act, String(w._id), 'Given by mistake'); assert.equal((await Ledger.findOne({ regno: 'A1', feeitem: 'Tuition' }).lean()).balance, 1000); await assert.rejects(A.cancel(act, String(w._id), 'Given by mistake'), /already cancelled/); await A.give(act, String(K._id), a);
  });
  await t.test('new admission: matching awards, chosen ones only', async () => {
    const n = await stu('N1'), list = await A.forNew(1, { category: 'SC', gender: 'Female' }, { academicyear: '2026-27', programcode: 'BSC', semester: '1' }); assert.deepEqual(list.map(r => r.kind), ['Scholarship', 'Concession']); assert.deepEqual(await A.giveNew(act, 1, { userid: n }, []), []); const out = await A.giveNew(act, 1, { userid: n }, 'all'); assert.ok(out.every(o => o.ok), JSON.stringify(out)); assert.equal(await Award.countDocuments({ studentid: n, source: 'New admission' }), 2);
    const s = await Award.findOne({ studentid: n, kind: 'Scholarship' }).lean(); await CreditS.cancel(act, s.creditid, 'Wrong student'); assert.equal((await Award.findById(s._id).lean()).status, 'Cancelled', 'cancelling the credit closes the scholarship too');
  });
  await t.test('Excel and reports', async () => {
    const up = await A.uploadRules(act, 'Concession', [{ name: 'Lab help', academicyear: '2026-27', programcode: 'BSC', feeitem: 'Lab', valuetype: 'Amount', value: '50', existing: 'Yes' }, { name: 'X', academicyear: '2026-27', feeitem: 'Lab', value: '1' }, { name: 'Bad flag', academicyear: '2026-27', feeitem: 'Lab', value: '1', existing: 'maybe' }]); assert.deepEqual(up.map(r => r.status), ['Saved', 'Not saved', 'Not saved']);
    const g = await A.uploadAwards(act, 'Concession', [{ regno: 'b1', name: 'lab help' }, { regno: 'b1', name: 'lab help' }, { regno: 'zz', name: 'lab help' }]); assert.deepEqual(g.map(r => r.status), ['Saved', 'Not saved', 'Not saved']);
    const r = await Report.report(1, 'concessions', {}); assert.equal(r.rows.length, 4); assert.equal((await Report.report(1, 'scholarships', { status: 'Active' })).rows.length, 1); assert.equal((await A.summary(1)).concession.students, 3);
  });
  await t.test('student pages: past due only, credit used once, no other student', async () => {
    const p = await stu('P1'), app = require('express')(); app.use(require('express').json()); app.use('/s', require('../controllers/studentFeeCredit')); const srv = app.listen(0); t.after(() => srv.close());
    const call = async (who, path, body) => { const r = await fetch(`http://127.0.0.1:${srv.address().port}/s${path}`, { method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${jwt.sign({ user: who, colid: 1 }, process.env.JWT_SECRET)}`, 'content-type': 'application/json' }, body: body && JSON.stringify(body) }); return { status: r.status, ...(await r.json()) }; };
    let h = await call('p1@x.in', '/home'); assert.equal(h.created, 0); assert.equal(h.upcoming.total, 1200); assert.equal(await Ledger.countDocuments({ regno: 'P1' }), 0, 'no demand without a due date');
    const d = (await Dates.collection.insertOne({ colid: 1, academicyear: '2026-27', programcode: 'BSC', semester: '1', startdate: day(-40), enddate: day(5), fines: [] })).insertedId; assert.equal((await call('p1@x.in', '/home')).created, 0, 'not due yet'); await Dates.collection.updateOne({ _id: d }, { $set: { enddate: day(-3) } });
    const [h1, h2] = await Promise.all([call('p1@x.in', '/home'), call('p1@x.in', '/home')]); assert.equal(h1.created + h2.created, 2); assert.equal(await Ledger.countDocuments({ regno: 'P1' }), 2); assert.deepEqual(h1.due.map(x => x.balance).sort(), [1000, 200]);
    await A.give(act, String(S._id), p); h = await call('p1@x.in', '/home'); assert.equal(h.credit, 300); const lab = h.due.find(x => x.feeitem === 'Lab'), other = await Ledger.findOne({ regno: 'A1' }).lean(), pay = { page: 'online', ids: [lab._id], total: 200, credit: 200 };
    assert.equal((await call('p1@x.in', '/pay', { ...pay, ids: [String(other._id)] })).status, 409); assert.equal((await call('p1@x.in', '/pay', { ...pay, total: 1 })).status, 409); assert.equal((await call('p1@x.in', '/pay', { ...pay, credit: 201 })).status, 400);
    const both = await Promise.all([call('p1@x.in', '/pay', pay), call('p1@x.in', '/pay', pay)]); assert.equal(both.filter(x => x.paid).length, 1, JSON.stringify(both)); assert.equal((await Ledger.findById(lab._id).lean()).balance, 0); assert.equal((await call('p1@x.in', '/home')).credit, 100);
    const rec = both.find(x => x.paid).transactionid; assert.equal((await call('p1@x.in', `/receipt/${rec}`)).status, 200); assert.equal((await call('a1@x.in', `/receipt/${rec}`)).status, 404); assert.equal((await call('clerk@x.in', '/home')).status, 403);
    await assert.rejects(A.cancel(act, String((await Award.findOne({ studentid: p }).lean())._id), 'No longer valid'), /already used/); assert.match((await call('p1@x.in', '/pay', { page: 'cashfree', ids: [(await Ledger.findOne({ regno: 'P1', feeitem: 'Tuition' }).lean())._id], total: 1000, credit: 100, gateway: 'easebuzz', origin: 'http://localhost:3055' })).message, /Cashfree only/);
  });
});
