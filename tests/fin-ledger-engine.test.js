const { test } = require('node:test'), assert = require('node:assert/strict');
const engine = require('../services/finLedgerEngine'), contract = require('../services/finLedgerContract');

const accounts = [
  { code: 'CASH', name: 'Cash in hand', nature: 'Asset', subtype: 'Cash', cashflow: 'Operating', opening: 50000, openingtype: 'Dr', schedule: 'S7' },
  { code: 'BANK', name: 'Bank account', nature: 'Asset', subtype: 'Bank', cashflow: 'Operating', opening: 0, openingtype: 'Dr', schedule: 'S7' },
  { code: 'FA', name: 'Buildings and equipment', nature: 'Asset', subtype: 'Fixed Asset', cashflow: 'Investing', opening: 50000, openingtype: 'Dr', schedule: 'S4' },
  { code: 'CF', name: 'Capital fund', nature: 'Capital Fund', subtype: 'General', cashflow: 'Financing', opening: 100000, openingtype: 'Cr', schedule: 'S1' },
  { code: 'FEES', name: 'Tuition fees', nature: 'Income', subtype: 'General', cashflow: 'Operating', schedule: 'S11' },
  { code: 'SAL', name: 'Salaries', nature: 'Expenditure', subtype: 'Salary', cashflow: 'Operating', schedule: 'S15' },
  { code: 'ELEC', name: 'Electricity', nature: 'Expenditure', subtype: 'General', cashflow: 'Operating', schedule: 'S16' },
  { code: 'DEP', name: 'Depreciation', nature: 'Expenditure', subtype: 'Depreciation', cashflow: 'Operating', schedule: 'S17' }
];
const v = (id, vouchertype, date, lines, extra = {}) => ({ _id: id, vouchertype, voucherno: id, date, financialyear: engine.fyOf(date), narration: id, lines, ...extra });
const vouchers = [
  v('R1', 'Receipt', '2026-04-10', [{ account: 'BANK', debit: 200000 }, { account: 'FEES', credit: 200000, program: 'BSc', costcentre: 'CC1', party: 'P1' }]),
  v('P1', 'Payment', '2026-05-05', [{ account: 'SAL', debit: 80000, department: 'Science', costcentre: 'CC1', program: 'BSc', course: 'Physics', costnature: 'Direct', behaviour: 'Fixed' }, { account: 'BANK', credit: 80000 }]),
  v('P2', 'Payment', '2026-06-01', [{ account: 'FA', debit: 30000 }, { account: 'BANK', credit: 30000 }]),
  v('J1', 'Journal', '2027-03-31', [{ account: 'DEP', debit: 8000, costcentre: 'CC2' }, { account: 'FA', credit: 8000 }]),
  v('C1', 'Contra', '2026-07-01', [{ account: 'CASH', debit: 10000 }, { account: 'BANK', credit: 10000 }]),
  v('P3', 'Payment', '2026-08-01', [{ account: 'ELEC', debit: 12000, costcentre: 'CC2', costnature: 'Indirect', behaviour: 'Variable', costcategory: 'Utilities' }, { account: 'CASH', credit: 12000 }])
];
const data = {
  accounts, vouchers, parties: [{ code: 'P1', name: 'Student fees' }],
  costcentres: [{ code: 'CC1', name: 'Science block', department: 'Science', campus: 'Main', unit: 'College', activity: 'Teaching' }, { code: 'CC2', name: 'Estate', department: 'Admin', campus: 'Main', unit: 'College', activity: 'Support' }, { code: 'CC3', name: 'Library', department: 'Library', campus: 'City' }],
  budgets: [{ _id: 'B1', financialyear: '2026-27', account: 'SAL', department: 'Science', amount: 100000, budgettype: 'Revenue', status: 'Approved', phasing: 'Even' }, { _id: 'B2', financialyear: '2026-27', account: 'ELEC', amount: 5000, budgettype: 'Revenue', status: 'Submitted' }],
  revisions: [{ budget: 'B1', change: 20000, status: 'Approved' }, { budget: 'B1', change: 5000, status: 'Pending' }],
  commitments: [{ financialyear: '2026-27', pono: 'PO-1', podate: '2026-09-01', account: 'SAL', department: 'Science', amount: 20000, settled: 5000, status: 'Open' }],
  allocations: [{ financialyear: '2026-27', name: 'Estate cost', source: 'CC2', basis: 'Floor area', targets: 'CC1:70, CC3:30' }],
  strengths: [{ financialyear: '2026-27', program: 'BSc', course: 'Physics', students: 60 }, { financialyear: '2026-27', program: 'BA', students: 40 }]
};
const fy = { financialyear: '2026-27' };
const total = (res, labelText) => res.totals.find(t => t.label === labelText)?.value;

test('every menu report has an engine implementation', () => {
  for (const [module, m] of Object.entries(contract.modules)) for (const view of Object.keys(m.reports)) {
    const res = engine.report(module, view, { ...data, audit: [] }, fy);
    assert(Array.isArray(res.rows) && Array.isArray(res.columns), `${module}/${view}`);
  }
});
test('trial balance balances and balance sheet agrees with surplus', () => {
  const tb = engine.report('fa', 'trial-balance', data, fy);
  assert.equal(tb.notes.length, 0);
  assert.equal(total(tb, 'Period debit'), total(tb, 'Period credit'));
  const ie = engine.report('fa', 'income-expenditure', data, fy);
  assert.equal(total(ie, 'Income'), 200000); assert.equal(total(ie, 'Expenditure'), 100000); assert.equal(total(ie, 'Surplus / (deficit)'), 100000);
  const bs = engine.report('fa', 'balance-sheet', data, fy);
  assert.equal(total(bs, 'Difference'), 0); assert.equal(total(bs, 'Total assets'), 200000);
});
test('direct and indirect cash flow both explain the change in cash; receipts and payments reconcile', () => {
  const direct = engine.report('fa', 'cash-flow', data, { ...fy, method: 'Direct' }), indirect = engine.report('fa', 'cash-flow', data, { ...fy, method: 'Indirect' });
  for (const res of [direct, indirect]) { assert.equal(res.notes.length, 0); assert.equal(total(res, 'Net increase / (decrease)'), 78000); assert.equal(total(res, 'Closing cash and bank'), 128000); }
  assert.equal(indirect.rows.find(r => r.item === 'Net cash from investing activities').amount, -30000);
  assert.equal(direct.rows.find(r => r.item === 'Net cash from operating activities').amount, 108000);
  const rp = engine.report('fa', 'receipts-payments', data, fy);
  assert.equal(total(rp, 'Total receipts (incl. opening)'), total(rp, 'Total payments (incl. closing)'));
});
test('ledgers, books and registers', () => {
  const gl = engine.report('fa', 'general-ledger', data, { ...fy, account: 'BANK' });
  assert.equal(gl.rows.at(-1).balance, 80000);
  assert.equal(engine.report('fa', 'cash-book', data, fy).rows.at(-1).balance, 48000);
  assert.equal(engine.report('fa', 'payment-register', data, fy).rows.length, 3);
  assert.equal(engine.report('fa', 'contra-adjustment-register', data, fy).rows.length, 1);
  assert.equal(engine.report('fa', 'party-ledger', data, fy).rows.at(-1).balance, 200000);
  const periodic = engine.report('fa', 'periodic-statements', data, { ...fy, period: 'Quarterly' });
  assert.equal(periodic.rows.filter(r => r.nature === 'Surplus').length, 4);
  assert.equal(engine.report('fa', 'ratios-kpi', data, fy).rows.find(r => r.kpi === 'Salary cost to income %').value, 40);
});
test('budget control: revisions, actuals, commitments and approval status', () => {
  const line = engine.report('budget', 'uncommitted-budget', data, fy).rows[0];
  assert.deepEqual([line.revised, line.actual, line.committed, line.available, line.uncommitted], [120000, 80000, 15000, 40000, 25000]);
  assert.equal(engine.report('budget', 'utilisation', data, fy).rows[0].utilisation, 66.67);
  assert.equal(engine.report('budget', 'annual-budget', data, fy).rows.length, 2);
  assert.equal(engine.report('budget', 'budget-vs-actual', data, fy).rows.length, 1, 'unapproved budgets are excluded from control reports');
  assert.equal(engine.report('budget', 'revised-budget', data, fy).rows[0].pendingrevisions, 5000);
  const perf = engine.report('budget', 'performance', data, { ...fy, period: 'Monthly' });
  assert.equal(perf.rows.length, 12); assert.equal(perf.rows.find(r => r.period === '2026-05').actual, 80000); assert.equal(total(perf, 'Expenditure budget'), 120000);
});
test('cost accounting: programme apportionment, allocations and contribution', () => {
  const prog = engine.report('cost', 'programme-surplus', data, fy).rows;
  const bsc = prog.find(r => r.program === 'BSc');
  assert.deepEqual([bsc.income, bsc.directcost, bsc.apportionedcost, bsc.surplus], [200000, 80000, 12000, 108000]);
  assert.equal(prog.find(r => r.program === 'BA').apportionedcost, 8000);
  assert.equal(engine.report('cost', 'cost-per-student', data, fy).rows.find(r => r.program === 'BSc').costperstudent, 1533.33);
  const alloc = engine.report('cost', 'allocation-apportionment', data, fy).rows;
  assert.deepEqual(alloc.map(r => r.amount), [14000, 6000]);
  const unit = engine.report('cost', 'unit-contribution', data, fy).rows[0];
  assert.deepEqual([unit.revenue, unit.variablecost, unit.contribution, unit.fixedcost], [200000, 12000, 188000, 88000]);
  assert.equal(engine.report('cost', 'employee-cost', data, fy).rows[0].salary, 80000);
  assert.equal(engine.report('cost', 'course-cost', data, fy).rows[0].costperstudent, 1333.33);
});
test('voucher validation enforces balance, account existence and cash rules', () => {
  assert.throws(() => engine.validateVoucher(v('X', 'Journal', '2026-05-01', [{ account: 'SAL', debit: 10 }, { account: 'BANK', credit: 9 }]), accounts), /must be equal/);
  assert.throws(() => engine.validateVoucher(v('X', 'Receipt', '2026-05-01', [{ account: 'SAL', debit: 10 }, { account: 'FEES', credit: 10 }]), accounts), /cash or bank/);
  assert.throws(() => engine.validateVoucher(v('X', 'Contra', '2026-05-01', [{ account: 'SAL', debit: 10 }, { account: 'BANK', credit: 10 }]), accounts), /Contra/);
  assert.throws(() => engine.validateVoucher(v('X', 'Journal', '2026-05-01', [{ account: 'NOPE', debit: 10 }, { account: 'BANK', credit: 10 }]), accounts), /not in the chart/);
  assert.equal(engine.validateVoucher(v('X', 'Journal', '2027-01-05', [{ account: 'SAL', debit: 10 }, { account: 'BANK', credit: 10 }]), accounts).financialyear, '2026-27');
  assert.throws(() => engine.parseTargets('CC1:50, CC2:40'), /add up to 100/);
  assert.throws(() => engine.report('fa', 'balance-sheet', data, { financialyear: '2026-28' }), /consecutive/);
});

test('menu groups list exactly the contract pages, and every page has AI help', () => {
  const fs = require('fs'), path = require('path');
  const menu = fs.readFileSync(path.join(__dirname, '../../ep3-main/src/pages/menuall.js'), 'utf8');
  const pages = require('../services/aiHelpPages.json');
  assert(menu.includes('to="/financial-accounting-dashboard"')); assert(pages.some(p => p.path === '/financial-accounting-dashboard'));
  for (const [module, m] of Object.entries(contract.modules).filter(([, x]) => !x.single)) {
    const expected = ['dashboard', ...Object.keys(m.setup), ...Object.keys(m.reports)].map(v => m.path + v).sort();
    const listed = [...menu.matchAll(new RegExp(`\\['(${m.path.replace(/\//g, '\\/')}[^']+)'`, 'g'))].map(x => x[1]).sort();
    assert.deepEqual(listed, expected, m.title);
    for (const route of expected) assert(pages.some(p => p.path === route && p.group === m.title), `AI help page for ${route}`);
  }
});

test('dashboards summarise each module and every area links to real pages', () => {
  const { dashboard } = require('../services/finLedgerEngine');
  const data = { accounts: [{ code: 'BANK', name: 'Bank', nature: 'Asset', subtype: 'Bank', opening: 100000, openingtype: 'Dr' }, { code: 'FUND', name: 'Fund', nature: 'Capital Fund', opening: 100000, openingtype: 'Cr' }, { code: 'SAL', name: 'Salaries', nature: 'Expenditure' }, { code: 'FEE', name: 'Fees', nature: 'Income' }], parties: [], costcentres: [{ code: 'CC1', name: 'Science', department: 'Science' }],
    vouchers: [{ _id: '1', financialyear: '2026-27', date: '2026-05-02', vouchertype: 'Receipt', voucherno: 'REC/1', amount: 200000, lines: [{ account: 'BANK', debit: 200000, credit: 0 }, { account: 'FEE', debit: 0, credit: 200000, program: 'BSc', costcentre: 'CC1' }] }, { _id: '2', financialyear: '2026-27', date: '2026-06-02', vouchertype: 'Payment', voucherno: 'PAY/1', amount: 80000, lines: [{ account: 'SAL', debit: 80000, credit: 0, department: 'Science', costcentre: 'CC1' }, { account: 'BANK', debit: 0, credit: 80000 }] }],
    budgets: [{ _id: 'b1', financialyear: '2026-27', account: 'SAL', department: 'Science', amount: 120000, status: 'Approved', budgettype: 'Revenue' }, { _id: 'b2', financialyear: '2026-27', account: 'FEE', amount: 50, status: 'Submitted' }], revisions: [], commitments: [{ financialyear: '2026-27', pono: 'PO1', account: 'SAL', department: 'Science', amount: 15000, settled: 0, status: 'Open' }], allocations: [], strengths: [{ financialyear: '2026-27', program: 'BSc', students: 100 }], audit: [] };
  const fa = dashboard('fa', data, { financialyear: '2026-27' }), budget = dashboard('budget', data, { financialyear: '2026-27' }), cost = dashboard('cost', data, { financialyear: '2026-27' });
  assert.deepEqual(fa.tiles.map(t => t.value), [2, 220000, 220000, 120000]);
  assert.deepEqual(budget.tiles.map(t => t.value), [120000, 80000, 15000, 25000]);
  assert.equal(budget.hero[1].value, 1);
  assert.deepEqual(cost.hero.map(h => h.value), [800, 2000, 100]);
  for (const [module, d] of [['fa', fa], ['budget', budget], ['cost', cost]]) {
    const m = contract.modules[module], views = new Set([...Object.keys(m.setup), ...Object.keys(m.reports)]);
    assert.equal(d.areas.length, 6);
    const linked = d.areas.flatMap(a => a.pages);
    for (const v of linked) assert(views.has(v), `${module} area page ${v}`);
    for (const v of views) assert(linked.includes(v), `${module} page ${v} is reachable from a dashboard card`);
    for (const a of d.areas) if (a.add) assert(m.setup[a.add], `${module} add ${a.add}`);
  }
});
