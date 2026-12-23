const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), path = require('path');
const R = require('../services/payrollRules');
const parts = [{ item: 'Basic', type: 'Earning', amount: 40000 }, { item: 'HRA', type: 'Earning', percent: 40 }, { item: 'PF', type: 'Deduction', percent: 12 }, { item: 'Professional tax', type: 'Deduction', amount: 200 }];
test('structures: % of Basic, groups, duplicates and totals', () => {
  const r = R.cleanStructure({ name: 'Lecturer', components: parts }); assert.deepEqual(r.errors, {}); assert.deepEqual(r.totals, { gross: 56000, deductions: 5000, net: 51000 }); assert.deepEqual(r.value.components.map(c => c.group), ['Basic pay', 'Allowances', 'Statutory deductions', 'Statutory deductions']);
  assert.deepEqual(R.withBasic(r.value.components, 50000).map(c => c.amount), [50000, 20000, 6000, 200]);
  const bad = R.cleanStructure({ name: 'lecturer', components: [...parts, { item: 'hra', type: 'x', amount: -1 }] }, ['Lecturer']).errors; assert.deepEqual(Object.keys(bad).sort(), ['4.amount', '4.item', '4.type', 'name']);
  assert.match(R.cleanStructure({ name: 'A', components: [{ item: 'HRA', type: 'Earning', percent: 10 }] }).errors.components, /Basic/); assert.match(R.cleanStructure({ name: 'A', components: [{ item: 'Basic', type: 'Earning', amount: 10 }, { item: 'TDS', type: 'Deduction', amount: 20 }] }).errors.components, /more than/); assert(R.cleanStructure({ name: 'Sample pay', components: parts }).errors.name);
  assert.deepEqual(R.component({ component: 'TDS', type: 'Credit', amount: -500 }).type, 'Deduction');
});
test('the structure in force in the month is used', () => {
  const row = (id, level, from, assignmentid, amount) => ({ _id: id, level, effectivedate: from && new Date(from), assignmentid, structureid: 's', component: 'Basic', amount, type: 'Credit' }), rows = [row('1', 'Archived', '2026-01-01', 'a', 1), row('2', 'Active', '2026-12-01', 'b', 2)];
  assert.equal(R.structureFor(rows, '2026-12-31').rows[0].amount, 2); assert.equal(R.structureFor(rows, '2026-11-30').rows[0].amount, 1); assert.equal(R.structureFor([rows[1]], '2026-11-30').later, '2026-12-01'); assert.equal(R.structureFor([row('1', undefined, '', undefined, 5)], '2026-11-30').rows.length, 1);
});
test('monthly salary: fixed, variable and unpaid days', () => {
  const fixed = R.cleanStructure({ name: 'L', components: parts }).value.components, v = R.cleanVariable([{ item: 'Bonus', type: 'Earning', amount: '2,000' }], fixed); assert.deepEqual(v.errors, {});
  const c = R.compute(fixed, { variable: v.list, unpaiddays: 1.5, days: 30 }); assert.equal(c.lossofpay, 2800); assert.deepEqual([c.gross, c.deductions, c.net], [58000, 7800, 50200]); assert.equal(c.lines.length, 6);
  assert.deepEqual(Object.keys(R.cleanVariable([{ item: 'hra', type: 'Earning', amount: 1 }, { item: 'Bonus', type: 'Earning', amount: 1 }, { item: 'bonus', type: '', amount: 0 }], fixed).errors).sort(), ['0.item', '2.amount', '2.item', '2.type']);
  assert.deepEqual([R.unpaidOf('', 30), R.unpaidOf(0.5, 30), R.unpaidOf(0.3, 30), R.unpaidOf(31, 30)], [0, 0.5, null, null]); assert.equal(R.periodOf('2028-02').days, 29); assert.equal(R.periodOf('2026-13'), null); assert(R.periodOf('2027-01').years.includes('2026-27'));
});
test('a payment is shared over the open entries and always adds up', () => {
  const e = [{ item: 'Basic', balance: 40000, duedate: '2026-12-31', date: '2026-12-01' }, { item: 'HRA', balance: 16000, duedate: '2026-12-31', date: '2026-12-01' }, { item: 'PF', balance: -5000, duedate: '2026-12-31', date: '2026-12-01' }];
  const part = R.allocate(e, 20000); assert.equal(R.sum(part.parts, p => p.amount), 20000); assert.equal(part.parts.length, 2); assert.equal(R.sum(R.allocate(e).parts, p => p.amount), 51000); assert.match(R.allocate(e, 51000.01).error, /more than/); assert(R.allocate(e, 0).error); assert(R.allocate([]).error);
});
test('ledger entries, bank accounts and dates are validated', () => {
  assert.deepEqual(R.cleanEntry({ item: 'Advance', type: 'Deduction', amount: 500, date: '05/12/2026' }).value.date, '2026-12-05'); assert.deepEqual(Object.keys(R.cleanEntry({ date: '2026-12-05', duedate: '2026-12-01' }).errors).sort(), ['amount', 'duedate', 'item', 'type']);
  const b = R.cleanAccount({ accountholdername: 'Asha', bankname: 'HDFC', accountnumber: '0012 3456 789', ifsccode: 'hdfc0001234' }); assert.deepEqual(b.errors, {}); assert.equal(b.value.accountnumber, '00123456789'); assert.deepEqual(Object.keys(R.cleanAccount({ accountnumber: '12', ifsccode: 'HDFC1' }).errors).sort(), ['accountholdername', 'accountnumber', 'bankname', 'ifsccode']); assert.equal(R.dayOf('2026-02-30'), '');
});
test('every bank layout makes a file with the right amount, account and separator', () => {
  const rows = [{ holder: "Asha, D'Souza", accountnumber: '00123456789', ifsc: 'HDFC0001234', bankname: 'HDFC', branch: 'Pune#1', amount: 51000.5, same: true, reference: 'SAL202612-01-001', email: 'a@x.in', mobile: '9876543210' }, { holder: 'Ravi', accountnumber: '123456789012', ifsc: 'SBIN0001234', amount: 10, same: false, reference: 'R2' }];
  for (const p of R.PRESETS) { const f = R.bankFile({ batchno: 'B1', format: p, debit: { accountnumber: '555566667777', ifsccode: 'HDFC0009999' }, valuedate: '2026-12-31', narration: 'Salary December 2026', rows }), table = f.aoa || f.text.trim().split('\r\n').map(l => l.split(p.delimiter)); assert.equal(table.length, p.header ? 3 : 2, p.name); assert(table.every(r => r.length === p.columns.length), p.name); const first = table[p.header ? 1 : 0]; assert(first.includes('51000.50') && first.includes('00123456789') && first.includes('HDFC0001234') && (first.includes(p.modesame) || !p.columns.some(x => x.field === 'mode')), p.name); assert(f.filename.endsWith(p.filetype)); }
  assert.deepEqual(R.cleanFormat({ ...R.PRESETS[0], name: 'My HDFC' }).errors, {}); assert(R.cleanFormat(R.PRESETS[0]).errors.name); assert.match(R.cleanFormat({ ...R.PRESETS[0], name: 'X', columns: [{ header: 'A', field: 'amount' }] }).errors.columns, /account number/);
});
test('the API needs a login, and the menu, route and help list the page', async t => {
  const express = require('express'), app = express(); app.use('/p', require('../controllers/payrollDashboard2')); const srv = app.listen(0); t.after(() => srv.close());
  for (const p of ['/summary', '/sheet', '/ledger', '/banks']) assert.equal((await fetch(`http://127.0.0.1:${srv.address().port}/p${p}`)).status, 401);
  const fe = f => fs.readFileSync(path.resolve(__dirname, '../../ep3-main/src', f), 'utf8'); for (const f of ['App.js', 'pages/menuall.js', 'pages/HrHelpPage.jsx']) assert(fe(f).includes('/payroll-dashboard-2'), f);
  assert(JSON.stringify(require('../services/aiHelpPages.json')).includes('/payroll-dashboard-2')); assert(fs.readFileSync(path.resolve(__dirname, '../services/aiHelpKnowledge.js'), 'utf8').includes('payroll_dashboard_2'));
});
