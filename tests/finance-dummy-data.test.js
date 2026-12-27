const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const C = require('../services/financeDummyContent'), E = require('../services/finLedgerEngine'), V = require('../services/finLedgerValidation');
const tag = 'DUMMY1234', fy = '2026-27', programs = n => C.PROGRAMS.slice(0, n).map((program, i) => ({ program, programcode: `P${i}` })), staff = [{ name: 'A' }, { name: 'B' }];
const build = (n, until = '2027-03-31') => { const accounts = C.accounts(tag), p = programs(n), list = [...C.vouchers({ tag, fy: '2025-26', until: '2026-03-31', programs: p, staff, previous: true }), ...C.vouchers({ tag, fy, until, programs: p, staff })]; return { accounts, costcentres: C.centres(tag, p), allocations: C.allocations(tag, fy, p), strengths: C.strengths(tag, fy, p), vouchers: list.map((v, i) => ({ ...E.validateVoucher(v, accounts), voucherno: `V${i}`, _id: String(i) })) }; };

test('every dummy voucher is valid and the statements agree, for 1 to 5 programs', () => {
  for (const n of [1, 3, 5]) {
    const d = build(n); assert.ok(d.vouchers.length > 100); d.vouchers.forEach((v, i) => V.checkVoucher(v, d.vouchers.filter((_, j) => j !== i), d.accounts));
    assert.deepEqual(new Set(d.vouchers.map(v => v.vouchertype)).size, 5);
    for (const financialyear of ['2025-26', fy]) { assert.equal(E.report('fa', 'balance-sheet', d, { financialyear }).totals.find(t => t.label === 'Difference').value, 0); assert.deepEqual(E.report('fa', 'profit-loss', d, { financialyear }).notes, []); }
    for (const a of d.accounts.filter(x => ['Cash', 'Bank'].includes(x.subtype))) { let b = a.opening; for (const v of d.vouchers) for (const l of v.lines) if (l.account === a.code) { b += l.debit - l.credit; assert.ok(b >= 0, `${a.name} below zero on ${v.date}`); } }
  }
});
test('every cost report has figures', () => {
  const d = build(3); for (const name of Object.keys(require('../services/finLedgerContract').modules.cost.reports)) assert.ok(E.report('cost', name, d, { financialyear: fy }).rows.length, name);
  assert.ok(E.report('cost', 'programme-surplus', d, { financialyear: fy }).rows.every(r => r.students && r.income && r.totalcost));
});
test('nothing is dated after today, also on the first day of the year', () => {
  for (const until of ['2026-04-01', '2026-06-17', '2026-12-26']) {
    assert.ok(C.vouchers({ tag, fy, until, programs: programs(2), staff }).every(v => v.date <= until && v.date >= '2026-04-01'));
    for (const f of C.fees({ tag, fy, until, students: Array.from({ length: 5 }, (_, i) => ({ regno: `R${i}`, name: 'S' })), programs: programs(2) })) for (const k of ['classdate', 'paiddate', 'refunddate']) assert.ok(!f[k] || (f[k] <= until && f[k] >= '2026-04-01'));
    assert.ok(C.commitments(tag, fy, programs(1), until).every(c => c.podate <= until));
  }
});
test('allocation rules add to 100 and budgets do not overlap', () => {
  for (const n of [1, 2, 3, 4, 5]) { const ctx = { costcentres: C.centres(tag, programs(n)), accounts: C.accounts(tag) }, peers = []; for (const a of C.allocations(tag, fy, programs(n))) { V.checkRecord('allocation', a, { ...ctx, peers }); peers.push(a); } const b = []; for (const x of C.budgets(tag, fy, programs(n))) { V.checkRecord('budget', x, { ...ctx, peers: b.map(y => ({ status: 'Approved', ...y })) }); b.push(x); } }
});
test('fees balance, and existing students are never left with a balance', () => {
  const students = Array.from({ length: 10 }, (_, i) => ({ regno: `R${i}`, name: 'S', programcode: 'P1' })), plan = require('../services/feeAccountingPlan'), make = settled => C.fees({ tag, fy, until: '2026-12-26', students, programs: programs(3), settled });
  for (const s of [true, false]) make(s).forEach(f => plan.amounts(f)); assert.ok(make(true).every(f => !f.balance && f.status === 'Paid')); assert.ok(make(false).some(f => f.balance)); assert.ok(make(true).every(f => f.programcode === 'P1'));
});
test('dummy, own and mixed records are told apart before deleting', () => {
  const l = (...codes) => ({ lines: codes.map(account => ({ account })) });
  assert.equal(C.owner('voucher', l('DUMMY1234-1001', 'DUMMY1234-5010'), tag), 'dummy'); assert.equal(C.owner('voucher', l('DUMMY1234-1001', 'BANK'), tag), 'mixed'); assert.equal(C.owner('voucher', l('CASH', 'BANK'), tag), 'own');
  assert.equal(C.owner('voucher', { lines: [{ account: 'CASH', costcentre: 'DUMMY1234-CC-ADMIN' }, { account: 'BANK' }] }, tag), 'mixed'); assert.equal(C.owner('feemap', { feecategory: 'UG', income: 'DUMMY1234-4001' }, tag), 'mixed'); assert.equal(C.owner('allocation', { source: 'CC1', targets: 'CC2:50, DUMMY1234-CC-LIB:50' }, tag), 'mixed'); assert.equal(C.owner('voucher', { lines: [] }, tag), 'own');
});
test('page is mounted, limited to All and Sysadmin, in the Settings menu and in help', () => {
  const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8'), route = '/settings-finance-dummy-data', c = read('controllers/financeDummyData.js');
  assert.match(read('app.js'), /finance-dummy-data/); assert.match(c, /\^\(All\|Sysadmin\)\$/); assert.doesNotMatch(c + read('services/financeDummyData.js'), /body\??\.colid|User\.(update|findOneAndUpdate)/);
  for (const f of ['../ep3-main/src/App.js', '../ep3-main/src/pages/menuall.js', '../ep3-main/src/pages/HelpDocumentationPages.jsx', 'services/aiHelpKnowledge.js', 'services/aiHelpPages.json']) assert.ok(read(f).includes(route), f);
});
