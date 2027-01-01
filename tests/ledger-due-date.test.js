const test = require('node:test'), assert = require('node:assert/strict'), mongoose = require('mongoose');
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
const jwt = require('jsonwebtoken'), D = require('../services/ledgerDueDate'), session = require('../services/linkedInstitutionSession');

test('apply due date to existing students', { skip: !process.env.DESK_DB }, async t => {
  await mongoose.connect(process.env.DESK_DB, { dbName: 'ledger_due_date_test' }); await mongoose.connection.dropDatabase(); t.after(async () => { await mongoose.connection.dropDatabase(); await mongoose.disconnect(); });
  const Ledger = require('../Models/ledgerstud'), Setup = require('../Models/feesdatesetupds'), end = new Date('2027-01-31T00:00:00Z'), old = new Date('2026-08-10T00:00:00Z');
  const setup = await Setup.create({ colid: 7, academicyear: '2026-27', program: 'BCA', programcode: 'BCA', semester: '1', startdate: new Date('2027-01-01'), enddate: end }), id = String(setup._id);
  const row = (regno, feeitem, balance, more = {}) => ({ colid: 7, name: 'x', user: `${regno}@example.com`, student: `Student ${regno}`, regno, feegroup: 'Tuition', feeitem, amount: 1000, paid: 1000 - balance, concession: 0, balance, academicyear: '2026-27', programcode: 'BCA', semester: '1', status: 'Active', classdate: old, duedate: old, ...more });
  await Ledger.collection.insertMany([row('R1', 'Tuition fee', 1000), row('R1', 'Library fee', 400, { semester: 'Semester 1', programcode: 'bca ' }), row('R1', 'Exam fee', 0), row('R1', 'Credit', -50), row('R2', 'Tuition fee', 1000, { duedate: undefined }), row('R3', 'Tuition fee', 1000, { duedate: end }), row('R4', 'Tuition fee', 1000),
    row('S2', 'Tuition fee', 1000, { semester: '2' }), row('S11', 'Tuition fee', 1000, { semester: '11' }), row('Y1', 'Tuition fee', 1000, { academicyear: '2025-26' }), row('P1', 'Tuition fee', 1000, { programcode: 'BCA2' }), row('C8', 'Tuition fee', 1000, { colid: 8 })]);
  const before = await Ledger.find().sort({ _id: 1 }).lean(), at = async (regno, feeitem) => { const r = await Ledger.findOne({ regno, feeitem }).lean(); return r.duedate ? r.duedate.toISOString().slice(0, 10) : ''; };

  const app = require('express')(); app.use(require('express').json()); app.use('/p', require('../controllers/feestructuredashctlrds')); const srv = app.listen(0); t.after(() => srv.close());
  const real = session.actor; t.after(() => { session.actor = real; }); session.actor = async i => ({ _id: 'u1', colid: i.colid, role: 'All', email: 'fees@example.com', name: 'Fee Admin' });
  const call = async (body, colid = 7, query = `?id=${id}`) => { const r = await fetch(`http://127.0.0.1:${srv.address().port}/p/dates/apply${body ? '' : query}`, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', authorization: `Bearer ${jwt.sign({ colid, user: 'fees@example.com' }, process.env.JWT_SECRET)}` }, body: body && JSON.stringify(body) }); return { status: r.status, ...(await r.json()) }; };

  const p = await call(); assert.equal(p.duedate, '2027-01-31'); assert.deepEqual(p.rows.map(r => [r.regno, r.feeitem, r.balance, r.duedate]), [['R1', 'Library fee', 400, '2026-08-10'], ['R1', 'Tuition fee', 1000, '2026-08-10'], ['R2', 'Tuition fee', 1000, ''], ['R3', 'Tuition fee', 1000, '2027-01-31'], ['R4', 'Tuition fee', 1000, '2026-08-10']]);
  assert.equal((await call(null, 8)).status, 404); assert.equal((await call(null, 7, '?id=zz')).status, 400); assert.equal((await call({ id, duedate: '2027-01-31' }, 8)).status, 404);
  assert.equal((await call({ id, duedate: '2027-02-28' })).status, 409); assert.equal((await call({ id, duedate: '2027-01-31', skipstudents: 'x' })).status, 400); assert.equal((await call({ id, duedate: '2027-01-31', skipitems: ['tuition fee', 'library fee'] })).status, 400);
  assert.deepEqual(await Ledger.find().sort({ _id: 1 }).lean(), before, 'nothing changed by a refused request');

  const r = await call({ id, duedate: '2027-01-31', skipstudents: ['r:r4'], skipitems: ['library fee'] }); assert.deepEqual([r.status, r.updated, r.students, r.same], [200, 2, 2, 1]);
  assert.deepEqual(await Promise.all([['R1', 'Tuition fee'], ['R1', 'Library fee'], ['R2', 'Tuition fee'], ['R4', 'Tuition fee']].map(x => at(...x))), ['2027-01-31', '2026-08-10', '2027-01-31', '2026-08-10']);
  const all = await call({ id, duedate: '2027-01-31' }); assert.deepEqual([all.updated, all.students], [2, 2]); assert.equal((await call({ id, duedate: '2027-01-31' })).status, 409);
  const after = await Ledger.find().sort({ _id: 1 }).lean(), strip = ({ duedate, ...x }) => x; assert.deepEqual(after.map(strip), before.map(strip), 'only the due date changes');
  for (const [a, b] of [['R1', 'Exam fee'], ['R1', 'Credit'], ['S2', 'Tuition fee'], ['S11', 'Tuition fee'], ['Y1', 'Tuition fee'], ['P1', 'Tuition fee'], ['C8', 'Tuition fee']]) assert.equal(await at(a, b), '2026-08-10', `${a} ${b} stays`);
  const s = await Setup.findById(id).lean(); assert.deepEqual([s.applied.entries, s.applied.students, s.applied.duedate, s.applied.user], [2, 2, '2027-01-31', 'fees@example.com']); assert.equal((await call()).applied.entries, 2);
  // A row without a registration number is told apart by its email.
  assert.notEqual(D.studentKey({ regno: 'NA', user: 'a@x' }), D.studentKey({ regno: 'NA', user: 'b@x' }));
});
