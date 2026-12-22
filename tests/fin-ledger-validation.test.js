const test = require('node:test');
const assert = require('node:assert/strict');
const contract = require('../services/finLedgerContract');
const { fieldError, checkRecord, checkVoucher, checkReportInput } = require('../services/finLedgerValidation');

const field = (kind, key) => contract.kinds[kind].fields.find(f => f.key === key);
const accounts = [{ code: 'SAL', name: 'Salaries', nature: 'Expenditure' }, { code: 'FEE', name: 'Fees', nature: 'Income' }, { code: 'BANK', name: 'Bank', nature: 'Asset', subtype: 'Bank' }, { code: 'LAB', name: 'Lab equipment', nature: 'Asset', subtype: 'Fixed Asset' }, { code: 'OLD', name: 'Old', nature: 'Expenditure', active: 'No' }];
const costcentres = [{ code: 'CC1', name: 'Science', department: 'Science' }, { code: 'CC2', name: 'Arts', department: 'Arts' }, { code: 'CC3', name: 'Admin' }];
const rejects = (fn, pattern) => assert.throws(fn, err => pattern.test(err.message), `expected ${pattern}`);

test('field rules: formats, ranges, whole numbers and financial year', () => {
  assert.match(fieldError(field('party', 'gstin'), '29ABCDE1234F1Z'), /valid 15-character GSTIN/);
  assert.equal(fieldError(field('party', 'gstin'), '29abcde1234f1z5'), '');
  assert.match(fieldError(field('party', 'phone'), '12345'), /10-digit/);
  assert.equal(fieldError(field('party', 'phone'), '+91 9876543210'), '');
  assert.match(fieldError(field('party', 'email'), 'a@b'), /valid email/);
  assert.match(fieldError(field('account', 'code'), 'CASH IN HAND'), /no spaces/);
  assert.match(fieldError(field('account', 'name'), 'A'), /at least 2/);
  assert.match(fieldError(field('budget', 'financialyear'), '2026-28'), /consecutive/);
  assert.match(fieldError(field('budget', 'financialyear'), '26-27'), /2026-27/);
  assert.match(fieldError(field('budget', 'amount'), '0'), /at least 0.01/);
  assert.match(fieldError(field('budget', 'amount'), '-5'), /negative/);
  assert.match(fieldError(field('strength', 'students'), '10.5'), /whole number/);
  assert.match(fieldError(field('revision', 'change'), '0'), /cannot be zero/);
  assert.match(fieldError(field('revision', 'reason'), 'ok'), /at least 5/);
  assert.match(fieldError(field('voucher', 'date'), ''), /required/);
});

test('masters reject duplicate codes, names, GSTINs and wrong nature', () => {
  rejects(() => checkRecord('account', { code: 'NEW', name: 'salaries', nature: 'Expenditure' }, { peers: accounts }), /named salaries already exists \(code SAL\)/);
  rejects(() => checkRecord('account', { code: 'sal', name: 'X', nature: 'Expenditure' }, { peers: accounts }), /code sal already exists/);
  rejects(() => checkRecord('account', { code: 'C', name: 'Cash', nature: 'Income', subtype: 'Cash' }, { peers: [] }), /needs nature Asset/);
  rejects(() => checkRecord('account', { code: 'E', name: 'Electricity', nature: 'Expenditure', opening: 500 }, { peers: [] }), /cannot have an opening balance/);
  rejects(() => checkRecord('party', { code: 'P2', name: 'Acme', partytype: 'Vendor', gstin: '29ABCDE1234F1Z5' }, { peers: [{ code: 'P1', name: 'Other', partytype: 'Vendor', gstin: '29ABCDE1234F1Z5' }] }), /already used by Other/);
  rejects(() => checkRecord('costcentre', { code: 'CC9', name: 'science' }, { peers: costcentres }), /named science already exists/);
});

test('budget overlap: blank dimensions cover all values, so overlapping lines are blocked', () => {
  const base = { financialyear: '2026-27', account: 'SAL', budgettype: 'Revenue', department: '', costcentre: '', project: '', amount: 100 };
  const ctx = peers => ({ peers, accounts, costcentres });
  rejects(() => checkRecord('budget', { ...base, department: 'Science' }, ctx([{ ...base, status: 'Approved' }])), /overlaps an existing approved budget.*counted twice/);
  rejects(() => checkRecord('budget', base, ctx([{ ...base, status: 'Submitted' }])), /already exists for this department/);
  assert.doesNotThrow(() => checkRecord('budget', { ...base, department: 'Arts' }, ctx([{ ...base, department: 'Science', status: 'Approved' }])));
  assert.doesNotThrow(() => checkRecord('budget', { ...base, financialyear: '2027-28' }, ctx([{ ...base, status: 'Approved' }])));
  rejects(() => checkRecord('budget', { ...base, account: 'FEE', budgettype: 'Capital' }, ctx([])), /capital budget needs an asset account/);
  rejects(() => checkRecord('budget', { ...base, account: 'OLD' }, ctx([])), /inactive/);
  rejects(() => checkRecord('budget', { ...base, department: 'Arts', costcentre: 'CC1' }, ctx([])), /belongs to department Science, not Arts/);
});

test('revisions: one pending at a time, and never below zero', () => {
  const budgets = [{ _id: 'b1', amount: 1000 }];
  rejects(() => checkRecord('revision', { budget: 'b1', change: -100 }, { budgets, peers: [{ budget: 'b1', status: 'Pending', change: 50 }] }), /already has a pending revision/);
  rejects(() => checkRecord('revision', { budget: 'b1', change: -900 }, { budgets, peers: [{ budget: 'b1', status: 'Approved', change: -200 }] }), /would be -100/);
  assert.doesNotThrow(() => checkRecord('revision', { budget: 'b1', change: -800 }, { budgets, peers: [{ budget: 'b1', status: 'Approved', change: -200 }] }));
});

test('commitments: PO date in year, one vendor per PO, expenditure or asset account', () => {
  const po = { financialyear: '2026-27', pono: 'PO-1', podate: '2026-06-01', vendor: 'Acme', account: 'SAL', amount: 100, settled: 0 };
  const ctx = peers => ({ peers, accounts, costcentres });
  rejects(() => checkRecord('commitment', { ...po, podate: '2027-04-02' }, ctx([])), /inside financial year 2026-27/);
  rejects(() => checkRecord('commitment', { ...po, account: 'LAB' }, ctx([{ ...po, vendor: 'Other' }])), /already recorded for vendor Other/);
  rejects(() => checkRecord('commitment', po, ctx([po])), /already committed/);
  rejects(() => checkRecord('commitment', { ...po, account: 'FEE' }, ctx([])), /expenditure or asset account/);
});

test('allocations: no duplicate targets, no overlapping rules, no circular apportionment', () => {
  const rule = { financialyear: '2026-27', name: 'Admin share', source: 'CC3', costcategory: '', basis: 'students', targets: 'CC1:60, CC2:40' };
  const ctx = peers => ({ peers, costcentres });
  rejects(() => checkRecord('allocation', { ...rule, targets: 'CC1:50, cc1:50' }, ctx([])), /listed more than once/);
  rejects(() => checkRecord('allocation', { ...rule, name: 'Utilities', costcategory: 'Power' }, ctx([rule])), /already apportions cost centre CC3 \(all categories\)/);
  rejects(() => checkRecord('allocation', { ...rule, name: 'Back', source: 'CC1', targets: 'CC3:100' }, ctx([rule])), /in a circle \(CC1 → CC3 → CC1\)/);
  assert.doesNotThrow(() => checkRecord('allocation', { ...rule, name: 'Science share', source: 'CC1', targets: 'CC2:100' }, ctx([rule])));
});

test('student strength: programme totals and course rows cannot overlap', () => {
  const row = { financialyear: '2026-27', program: 'BSc', course: '', costcentre: '', unit: '', students: 120 };
  rejects(() => checkRecord('strength', { ...row, course: 'Physics' }, { peers: [row], costcentres }), /overlaps existing strength for BSc/);
  assert.doesNotThrow(() => checkRecord('strength', { ...row, course: 'Physics' }, { peers: [{ ...row, course: 'Chemistry' }], costcentres }));
});

test('vouchers: unique number, unique cheque per bank, no self-cancelling lines; report dates inside the year', () => {
  const v = { financialyear: '2026-27', vouchertype: 'Payment', voucherno: 'PAY/1', reference: 'CHQ 100', lines: [{ account: 'SAL', debit: 100, credit: 0 }, { account: 'BANK', debit: 0, credit: 100 }] };
  rejects(() => checkVoucher(v, [{ ...v, reference: '' }], accounts), /PAY\/1 already exists/);
  rejects(() => checkVoucher({ ...v, voucherno: 'PAY/2' }, [v], accounts), /CHQ 100 is already used on payment PAY\/1/);
  rejects(() => checkVoucher({ ...v, lines: [{ account: 'SAL', debit: 100, credit: 0 }, { account: 'SAL', debit: 0, credit: 50 }, { account: 'BANK', debit: 0, credit: 50 }] }, [], accounts), /debited and credited in the same voucher/);
  rejects(() => checkReportInput({ financialyear: '2026-27', from: '2026-03-01' }), /inside financial year 2026-27/);
  rejects(() => checkReportInput({ threshold: 'abc' }), /between 0 and 1000/);
  assert.doesNotThrow(() => checkReportInput({ financialyear: '2026-27', from: '2026-04-01', to: '2026-06-30', threshold: '10' }));
});
