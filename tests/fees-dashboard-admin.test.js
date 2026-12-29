const test = require('node:test'), assert = require('node:assert/strict');
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
const jwt = require('jsonwebtoken');
const session = require('../services/linkedInstitutionSession');
const router = require('../controllers/feestructuredashctlrds');
const S = require('../services/feesDashboard');
const Program = require('../Models/mprograms'), Fees = require('../Models/fees'), Ledger = require('../Models/ledgerstud');
const Menu = require('../Models/menuaccessds'), Excl = require('../Models/userPageExclusion'), extra = require('../services/additionalAccess');
const { Master } = require('../Models/feeconfigurationnewds');
const { FeeStructure, FeeStructureAssignment: Assign } = require('../Models/feestructureds');
const chain = v => ({ sort() { return this; }, select() { return this; }, limit() { return this; }, lean: async () => v });
const saved = []; const stub = (o, k, f) => { saved.push([o, k, o[k]]); o[k] = f; };
test.afterEach(() => { while (saved.length) { const [o, k, f] = saved.pop(); o[k] = f; } });
const SID = '65a1b2c3d4e5f60718293a4b', P1 = '65a1b2c3d4e5f60718293a01', P2 = '65a1b2c3d4e5f60718293a02';
const structure = { _id: SID, colid: 30, name: 'UG regular', active: 'Yes', items: [{ feecategory: 'Tuition', feeitem: 'Tuition fee', amount: 50000 }, { feecategory: 'Exam', feeitem: 'Exam fee', amount: 2500 }] };
// Runs the auth middleware, then the route handler.
async function call(method, path, { body = {}, query = {}, role = 'Admin', allowed = true } = {}) {
  stub(session, 'actor', async () => ({ _id: 'u1', colid: 30, role, email: 'fees@x', name: 'Fee Admin' }));
  stub(Menu, 'exists', async q => allowed && q.path === '/fees-dashboard-admin'); stub(Excl, 'findOne', () => chain(null)); stub(extra, 'hasPage', async () => false);
  const token = jwt.sign({ colid: 30, user: 'fees@x' }, process.env.JWT_SECRET);
  const res = { code: 200, set() { return this; }, status(c) { this.code = c; return this; }, json(d) { this.data = d; return this; } };
  const req = { query, body, get: k => (k === 'authorization' ? `Bearer ${token}` : '') };
  let passed = false;
  await router.stack[0].handle(req, res, () => { passed = true; });
  if (!passed) return res;
  const layer = router.stack.find(l => l.route?.path === path && l.route.methods[method]);
  await layer.route.stack[0].handle(req, res);
  return res;
}

test('structure validation: names, fee items, amounts and duplicates', () => {
  assert.throws(() => S.cleanStructure({ name: '', items: [] }), /structure name/);
  assert.throws(() => S.cleanStructure({ name: 'A', items: [] }), /at least one fee item/);
  assert.throws(() => S.cleanStructure({ name: 'A', items: [{ feecategory: 'Tuition', feeitem: '', amount: 1 }] }), /Row 1: choose a fee item/);
  assert.throws(() => S.cleanStructure({ name: 'A', items: [{ feecategory: 'Tuition', feeitem: 'Fee', amount: -1 }] }), /between 0/);
  assert.throws(() => S.cleanStructure({ name: 'A', items: [{ feecategory: 'Tuition', feeitem: 'Fee', amount: 1.234 }] }), /2 decimals/);
  assert.throws(() => S.cleanStructure({ name: 'A', items: [{ feecategory: 'Tuition', feeitem: 'Fee', amount: 1 }, { feecategory: 'tuition ', feeitem: 'FEE', amount: 2 }] }), /Row 2: FEE under tuition is already/);
  const ok = S.cleanStructure({ name: ' UG  Regular ', items: [{ feecategory: 'Tuition', feeitem: 'Fee', amount: '1200.5' }] });
  assert.deepEqual(ok, { name: 'UG  Regular', key: 'ug regular', description: '', active: 'Yes', items: [{ feecategory: 'Tuition', feeitem: 'Fee', amount: 1200.5 }] });
  assert.equal(S.total(structure.items), 52500);
});

test('fee rows map structure and assignment onto the existing fee fields', () => {
  const a = { colid: 30, academicyear: '2026-27', program: 'BBA', programcode: 'BBA', semester: '1', category: 'SC', quota: 'Management', institution: 'Main' };
  const rows = S.feeRows(a, structure, { email: 'fees@x', name: 'Fee Admin' });
  assert.equal(rows.length, 2);
  assert.deepEqual({ ...rows[0], classdate: undefined, feeconfignewkey: undefined }, { colid: 30, academicyear: '2026-27', institution: 'Main', program: 'BBA', programcode: 'BBA', semester: '1', feecategory: 'SC', category: 'SC', quota: 'Management', feegroup: 'Tuition', feeeitem: 'Tuition fee', amount: 50000, gender: 'All', feestructure: 'UG regular', feestructureid: SID, name: 'Fee Admin', user: 'fees@x', classdate: undefined, status: 'Added', feeconfignewkey: undefined });
  assert.match(rows[0].feeconfignewkey, /^fs:[0-9a-f]{64}$/);
  assert.equal(rows[0].feeconfignewkey, S.feeRows({ ...a, programcode: 'bba' }, structure, {})[0].feeconfignewkey, 'same key regardless of case');
  assert.notEqual(rows[0].feeconfignewkey, S.feeRows({ ...a, category: 'OBC' }, structure, {})[0].feeconfignewkey);
});

test('API needs menu access to /fees-dashboard-admin; All and Sysadmin always pass', async () => {
  stub(FeeStructure, 'find', () => chain([])); stub(Assign, 'find', () => chain([]));
  let r = await call('get', '/structures', { allowed: false });
  assert.equal(r.code, 403); assert.match(r.data.message, /fees-dashboard-admin/);
  saved.length = 0; stub(FeeStructure, 'find', () => chain([])); stub(Assign, 'find', () => chain([]));
  r = await call('get', '/structures', { allowed: false, role: 'Sysadmin' });
  assert.equal(r.code, 200);
});

test('assign writes fee rows per program x semester x category, and needs Replace for conflicts', async () => {
  const writes = [], upserts = [];
  const mock = conflict => {
    stub(FeeStructure, 'findOne', () => chain(structure));
    stub(Master, 'exists', async q => q.kind === 'quotas' && q.name.test('management'));
    stub(Program, 'find', () => chain([{ _id: P1, program: 'BBA', programcode: 'BBA' }, { _id: P2, program: 'BCA', programcode: 'BCA' }]));
    stub(Assign, 'find', () => chain(conflict ? [{ _id: 'old1', programcode: 'BBA', semester: '1', category: 'SC', structureid: 'other', structurename: 'Old UG' }] : []));
    stub(Fees, 'bulkWrite', async ops => { writes.push(...ops); });
    stub(Fees, 'find', q => chain(q.feeconfignewkey.$in.map((k, i) => ({ _id: `f${i}` }))));
    stub(Assign, 'updateOne', async (f, u) => { upserts.push(u.$set); });
    stub(Assign, 'findOne', () => chain({ _id: 'old1', feeids: ['oldfee'] }));
    stub(Assign, 'deleteOne', async () => ({}));
    stub(Ledger, 'distinct', async () => ['oldfee']);
    stub(Fees, 'deleteMany', async () => ({}));
  };
  const body = { structureid: SID, academicyear: '2026-27', programids: [P1, P2], semesters: ['2', '1'], categories: ['SC'], quota: 'Management' };
  mock(false);
  let r = await call('post', '/assign/preview', { body });
  assert.deepEqual(r.data.counts, { total: 4, add: 4, same: 0, replace: 0 });
  r = await call('post', '/assign', { body });
  assert.equal(r.code, 200, JSON.stringify(r.data));
  assert.equal(writes.length, 8, '2 programs x 2 semesters x 2 items');
  assert.deepEqual(writes.map(w => w.updateOne.update.$set).slice(0, 2).map(f => [f.programcode, f.semester, f.feecategory, f.quota, f.feegroup, f.feeeitem, f.amount]), [['BBA', '1', 'SC', 'Management', 'Tuition', 'Tuition fee', 50000], ['BBA', '1', 'SC', 'Management', 'Exam', 'Exam fee', 2500]]);
  assert.ok(writes.every(w => w.updateOne.upsert && /^fs:/.test(w.updateOne.filter.feeconfignewkey)));
  // Re-assigning or editing must not reset a row Fee configuration regulation already approved.
  assert.ok(writes.every(w => !('status' in w.updateOne.update.$set) && w.updateOne.update.$setOnInsert.status === 'Added'));
  assert.equal(writes[0].updateOne.update.$set.feestructureid, SID);
  assert.equal(upserts.length, 4); assert.equal(upserts[0].feeids.length, 2);

  saved.length = 0; writes.length = 0; mock(true);
  r = await call('post', '/assign', { body });
  assert.equal(r.code, 409); assert.match(r.data.message, /Replace/);
  r = await call('post', '/assign', { body: { ...body, replace: true } });
  assert.equal(r.code, 200); assert.equal(r.data.counts.replace, 1); assert.equal(r.data.keptfees, 1, 'old fee row used by a ledger is kept');
});

test('assign refuses a quota that is not in Quota master and categories that are not in Category master', async () => {
  stub(FeeStructure, 'findOne', () => chain(structure)); stub(Master, 'exists', async () => null);
  const body = { structureid: SID, academicyear: '2026-27', programids: [P1], semesters: ['1'], categories: ['SC'], quota: 'Made up' };
  stub(require('../Models/studentcategoryds'), 'find', () => chain([{ category: 'SEBC' }]));
  let r = await call('post', '/assign/preview', { body });
  assert.equal(r.code, 400); assert.match(r.data.message, /Quota master/);
  r = await call('post', '/assign/preview', { body: { ...body, categories: ['EWS'] } });
  assert.match(r.data.message, /EWS is not in Category master/);
  r = await call('post', '/assign/preview', { body: { ...body, categories: ['SEBC'] } });
  assert.match(r.data.message, /Quota master/); // SEBC is a known category, so only the quota is wrong
});

test('unassign deletes generated fee rows except those used in student ledgers; delete needs no assignments', async () => {
  let deleted;
  stub(Assign, 'find', () => chain([{ _id: 'a1', feeids: ['f1', 'f2'] }]));
  stub(Ledger, 'distinct', async () => ['f2']);
  stub(Fees, 'deleteMany', async q => { deleted = q; return {}; });
  stub(Assign, 'deleteMany', async () => ({}));
  let r = await call('post', '/unassign', { body: { ids: [SID] } });
  assert.deepEqual(r.data, { success: true, removed: 1, feesremoved: 1, feeskept: 1 });
  assert.deepEqual(deleted._id.$in, ['f1']); assert.deepEqual(deleted.feeconfignewkey, /^fs:/);
  stub(Assign, 'countDocuments', async () => 3);
  r = await call('post', '/structures/delete', { body: { id: SID } });
  assert.equal(r.code, 409); assert.match(r.data.message, /Remove the assignments first/);
});

/* ---------- Fees date setup and Fees from ledger ---------- */
const C = require('../services/feesCollection');
const DateSetup = require('../Models/feesdatesetupds');
const User = require('../Models/user');
const setup = { startdate: C.toDate('2026-07-01'), enddate: C.toDate('2026-07-31'), fines: [
  { from: C.toDate('2026-08-01'), to: C.toDate('2026-08-15'), amount: 500, type: 'Flat' },
  { from: C.toDate('2026-08-16'), to: C.toDate('2026-09-30'), amount: 50, type: 'Per day' }] };

test('date setup validation: window order, fines after the last date, no overlaps', () => {
  assert.throws(() => C.cleanDates({ startdate: '2026-07-10', enddate: '2026-07-01' }), /on or after the start date/);
  assert.throws(() => C.cleanDates({ startdate: '2026-07-01', enddate: '2026-07-31', fines: [{ from: '2026-07-31', to: '2026-08-05', amount: 10 }] }), /fines start after the last date/);
  assert.throws(() => C.cleanDates({ startdate: '2026-07-01', enddate: '2026-07-31', fines: [{ from: '2026-08-01', to: '2026-08-10', amount: 10 }, { from: '2026-08-10', to: '2026-08-20', amount: 10 }] }), /overlap/);
  assert.throws(() => C.cleanDates({ startdate: '2026-07-01', enddate: '2026-07-31', fines: [{ from: '2026-08-01', to: '2026-08-10', amount: 0 }] }), /above 0/);
  const ok = C.cleanDates({ startdate: '2026-07-01', enddate: '2026-07-31', fines: [{ from: '2026-08-16', to: '2026-09-30', amount: 50, type: 'Per day' }, { from: '2026-08-01', to: '2026-08-15', amount: 500 }] });
  assert.deepEqual(ok.fines.map(f => [C.dayKey(f.from), f.type]), [['2026-08-01', 'Flat'], ['2026-08-16', 'Per day']]);
});

test('fine: each range charges its own days, ranges add up, gap and after-last rules', () => {
  assert.equal(C.computeFine(null, '2026-09-01').amount, 0);
  assert.equal(C.computeFine(setup, '2026-06-20').status, 'early');
  assert.equal(C.computeFine(setup, '2026-07-31').amount, 0);
  assert.equal(C.computeFine(setup, '2026-08-01').amount, 500);
  assert.equal(C.computeFine(setup, '2026-08-15').amount, 500);
  const perDay = C.computeFine(setup, '2026-08-20');
  assert.equal(perDay.daysLate, 20); assert.equal(perDay.amount, 500 + 50 * 5); assert.match(perDay.message, /flat ₹500; 2026-08-16 to 2026-08-20: ₹50\/day × 5 day\(s\) = ₹250\. Total ₹750/);
  const after = C.computeFine(setup, '2026-10-10');
  assert.equal(after.amount, 500 + 50 * 56, 'the last range continues until the payment date');
  assert.equal(after.daysLate, 71); assert.match(after.message, /50\/day × 56 day/);
  assert.equal(C.computeFine(setup, '2027-03-01').amount, 500 + 50 * 198, 'keeps counting later on');
  assert.equal(C.computeFine(setup, '2026-09-30').amount, 500 + 50 * 46);
  const flatLast = { ...setup, fines: [setup.fines[0]] };
  assert.equal(C.computeFine(flatLast, '2026-12-01').amount, 500, 'a flat last range stays flat');
  const gap = { ...setup, fines: [setup.fines[0], { from: C.toDate('2026-09-01'), to: C.toDate('2026-09-30'), amount: 2000, type: 'Flat' }] };
  assert.equal(C.computeFine(gap, '2026-08-25').amount, 500, 'a gap continues the range before it');
  assert.equal(C.computeFine(gap, '2026-09-01').amount, 2500);
  const day = (from, to, amount) => ({ from: C.toDate(from), to: C.toDate(to), amount, type: 'Per day' });
  const three = { ...setup, fines: [day('2026-08-21', '2026-08-31', 100), day('2026-08-01', '2026-08-10', 20), day('2026-08-11', '2026-08-20', 50)] };
  assert.equal(C.computeFine(three, '2026-08-10').amount, 200);
  assert.equal(C.computeFine(three, '2026-08-11').amount, 250, 'the earlier slab keeps its own rate');
  assert.equal(C.computeFine(three, '2026-08-25').amount, 200 + 500 + 500);
  assert.equal(C.computeFine(three, '2026-09-05').amount, 200 + 500 + 1600);
  assert.equal(C.computeFine(three, '2026-09-05').parts.reduce((t, p) => t + p.days, 0), 36, 'every late day is counted once');
  const lateStart = { ...setup, fines: [day('2026-08-06', '2026-08-10', 10), day('2026-08-16', '2026-08-20', 20)] };
  assert.equal(C.computeFine(lateStart, '2026-08-05').amount, 0);
  assert.equal(C.computeFine(lateStart, '2026-08-06').amount, 60, 'counts from the last date to pay');
  assert.equal(C.computeFine(lateStart, '2026-08-16').amount, 150 + 20);
});

test('student fee matching: category, quota, gender, inactive rows', () => {
  const s = { category: 'SC', quota: 'Management', gender: 'Female' };
  assert.ok(C.feeFits({ feecategory: 'SC', quota: 'Management', gender: 'All', amount: 10, status: 'Added' }, s));
  assert.ok(!C.feeFits({ feecategory: 'General', amount: 10 }, s));
  assert.ok(!C.feeFits({ feecategory: 'SC', quota: 'Government', amount: 10 }, s));
  assert.ok(!C.feeFits({ feecategory: 'SC', amount: 10, status: 'Rejected' }, s));
  assert.ok(C.feeFits({ feecategory: 'sc', amount: 10 }, { ...s, feecategory: 'SC', category: 'OBC' }), 'staff fee category wins over category');
});

function ledgerStore(initial = []) {
  const rows = initial.map(r => ({ ...r })), inserted = [];
  const match = (r, q) => Object.entries(q).every(([k, v]) => {
    if (k === 'colid') return true;
    if (v instanceof RegExp) return v.test(String(r[k] ?? ''));
    if (v && v.$not) return !v.$not.test(String(r[k] ?? ''));
    if (v && v.$gt !== undefined) return Number(r[k]) > v.$gt;
    return String(r[k]) === String(v);
  });
  const doc = r => Object.assign(r, { save: async () => r });
  stub(Ledger, 'find', q => chain(rows.filter(r => match(r, q))));
  stub(Ledger, 'findOne', async q => { const r = rows.find(x => match(x, q)); return r ? doc(r) : null; });
  stub(Ledger, 'insertMany', async list => { list.forEach((r, i) => rows.push({ _id: `n${i}`, ...r })); inserted.push(...list); return list; });
  stub(Ledger, 'create', async r => { rows.push({ _id: 'fine1', ...r }); inserted.push(r); return r; });
  stub(Ledger, 'deleteOne', async q => { const i = rows.findIndex(r => r._id === q._id); if (i >= 0) rows.splice(i, 1); });
  return { rows, inserted };
}
const STU = '65a1b2c3d4e5f60718293a99';
const student = { _id: STU, colid: 30, role: 'Student', name: 'Asha Rao', regno: 'R001', email: 'asha@x', category: 'SC', quota: 'Management', gender: 'Female' };
const prepBody = { studentid: STU, academicyear: '2026-27', programcode: 'BBA', semester: '1', payday: '2026-08-20' };
const fakeToday = () => stub(C, 'todayIndia', () => '2026-12-31');

test('fees from ledger: no ledger yet -> creates it from matching fees, adds the late fine, returns dues', async () => {
  fakeToday();
  stub(User, 'findOne', () => chain(student)); stub(Program, 'findOne', () => chain({ program: 'BBA' }));
  stub(DateSetup, 'findOne', () => chain(setup));
  stub(Fees, 'find', () => chain([
    { _id: 'f1', feecategory: 'SC', quota: 'Management', gender: 'All', feegroup: 'Tuition', feeeitem: 'Tuition fee', amount: 12000, status: 'Added' },
    { _id: 'f2', feecategory: 'General', quota: 'Management', feegroup: 'Tuition', feeeitem: 'Tuition fee', amount: 52000 }]));
  const store = ledgerStore();
  const ask = await call('post', '/collect/prepare', { body: { ...prepBody, match: { quota: true, gender: true } } });
  assert.equal(ask.data.choose, true); assert.equal(store.inserted.length, 0, 'nothing is saved before the user confirms'); assert.equal(ask.data.total, 12000); assert.equal(ask.data.duedate, '2026-07-31');
  const { LedgerLock } = require('../Models/feeawardds'); stub(LedgerLock, 'updateOne', async () => ({})); stub(LedgerLock, 'deleteOne', async () => ({}));
  const r = await call('post', '/collect/prepare', { body: { ...prepBody, match: { quota: true, gender: true }, create: true } });
  assert.equal(r.code, 200, JSON.stringify(r.data));
  assert.equal(r.data.created, 1, 'only the SC + Management fee');
  const row = store.inserted[0];
  assert.deepEqual([row.regno, row.user, row.academicyear, row.programcode, row.semester, row.feeid, row.amount, row.balance, C.dayKey(row.duedate)], ['R001', 'asha@x', '2026-27', 'BBA', '1', 'f1', 12000, 12000, '2026-07-31']);
  assert.equal(r.data.fine.amount, 750);
  assert.deepEqual(r.data.rows.map(x => [x.feeitem, x.balance, x.isfine]), [['Tuition fee', 12000, false], ['Late payment fine', 750, true]]);
  assert.equal(store.inserted[1].feeid, 'fine:2026-27|bba|1|R001');
});

test('fees from ledger: existing ledger -> nothing created, only its balance; fine row updated, removed when nothing is due', async () => {
  fakeToday();
  stub(User, 'findOne', () => chain(student)); stub(Program, 'findOne', () => chain(null)); stub(DateSetup, 'findOne', () => chain(setup));
  let feesAsked = false; stub(Fees, 'find', () => { feesAsked = true; return chain([]); });
  const store = ledgerStore([
    { _id: 'l1', regno: 'R001', academicyear: '2026-27', programcode: 'bba', semester: '1', feeid: 'x', feeitem: 'Tuition fee', amount: 12000, paid: 12000, balance: 0 },
    { _id: 'l2', regno: 'R001', academicyear: '2026-27', programcode: 'BBA', semester: '1', feeid: 'y', feeitem: 'Exam fee', amount: 2500, paid: 0, balance: 2500 },
    { _id: 'l3', regno: 'R001', academicyear: '2026-27', programcode: 'BBA', semester: '1', feeid: 'fine:2026-27|bba|1|R001', feeitem: 'Late payment fine', amount: 500, paid: 0, balance: 500 }]);
  let r = await call('post', '/collect/prepare', { body: { ...prepBody, payday: '2026-08-21' } });
  assert.equal(r.code, 200, JSON.stringify(r.data));
  assert.equal(feesAsked, false); assert.equal(r.data.created, 0); assert.equal(r.data.existing, 2);
  assert.deepEqual(r.data.rows.map(x => [x.feeitem, x.balance]), [['Exam fee', 2500], ['Late payment fine', 800]]);
  store.rows[1].balance = 0; store.rows[1].paid = 2500;
  saved.length = 0; fakeToday(); stub(User, 'findOne', () => chain(student)); stub(Program, 'findOne', () => chain(null)); stub(DateSetup, 'findOne', () => chain(setup)); stub(Fees, 'find', () => chain([]));
  ledgerStore(store.rows);
  r = await call('post', '/collect/prepare', { body: { ...prepBody, payday: '2026-08-21' } });
  assert.equal(r.data.fine.amount, 0); assert.deepEqual(r.data.rows, [], 'unpaid fine row is removed once nothing else is due');
});

test('fees from ledger refuses future receipt dates and non-students', async () => {
  fakeToday(); stub(User, 'findOne', () => chain(student));
  let r = await call('post', '/collect/prepare', { body: { ...prepBody, payday: '2027-01-02' } });
  assert.equal(r.code, 400); assert.match(r.data.message, /Future receipt date/);
  saved.length = 0; stub(User, 'findOne', () => chain(null));
  r = await call('post', '/collect/prepare', { body: prepBody });
  assert.equal(r.code, 404);
});
