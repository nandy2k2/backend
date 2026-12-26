const test = require('node:test'), assert = require('node:assert/strict');
const engine = require('../services/finLedgerEngine'), v = require('../services/finLedgerValidation'), Fees = require('../services/finFeePosting'), Bank = require('../services/finBankRecon');
const acc = (code, nature, x = {}) => ({ code, name: code, nature, opening: 0, openingtype: 'Dr', ...x });
const accounts = [acc('BANK', 'Asset', { subtype: 'Bank', opening: 900 }), acc('STOCK', 'Asset', { trading: 'Stock', opening: 100 }), acc('FUND', 'Capital Fund', { opening: 1000, openingtype: 'Cr' }), acc('SALE', 'Income', { trading: 'Sales / direct income' }), acc('PUR', 'Expenditure', { trading: 'Purchases' }), acc('ADJ', 'Income', { trading: 'Stock adjustment' }), acc('RENT', 'Expenditure'), acc('INT', 'Income')];
const vo = (date, dr, cr, amount, i) => ({ _id: String(i), financialyear: '2026-27', date, vouchertype: 'Journal', voucherno: `J${i}`, amount, lines: [{ account: dr, debit: amount, credit: 0 }, { account: cr, debit: 0, credit: amount }] });
const data = x => ({ accounts, parties: [], costcentres: [], vouchers: x, budgets: [], revisions: [], commitments: [], allocations: [], strengths: [], audit: [] });
const run = (view, x) => engine.report('fa', view, data(x), { financialyear: '2026-27' });
const total = (r, side) => engine.r2(r.rows.filter(x => x.side === side).reduce((t, x) => t + x.amount, 0));

test('trading and profit and loss accounts balance and agree with the books', () => {
  const base = [vo('2026-05-01', 'BANK', 'SALE', 1000, 1), vo('2026-05-02', 'PUR', 'BANK', 400, 2), vo('2026-05-03', 'RENT', 'BANK', 150, 3), vo('2026-05-04', 'BANK', 'INT', 20, 4)];
  for (const [extra, gross] of [[[vo('2027-03-31', 'STOCK', 'ADJ', 60, 5)], 660], [[vo('2026-06-01', 'STOCK', 'BANK', 60, 5)], 600], [[], 600]]) {
    const t = run('trading-account', [...base, ...extra]), p = run('profit-loss', [...base, ...extra]), ie = run('income-expenditure', [...base, ...extra]);
    assert.equal(t.totals[1].value, gross); assert.equal(total(t, 'Debit'), total(t, 'Credit')); assert.equal(total(p, 'Debit'), total(p, 'Credit'));
    assert.equal(p.totals[1].value, gross - 130); assert.equal(total(ie, 'Income'), total(ie, 'Expenditure')); assert.deepEqual(p.notes, []);
  }
  const loss = run('trading-account', [vo('2026-05-02', 'PUR', 'BANK', 400, 2)]); assert.equal(loss.totals[1].label, 'Gross loss'); assert.equal(total(loss, 'Debit'), total(loss, 'Credit'));
  const chart = run('chart-accounts', base).rows.find(r => r.code === 'BANK'); assert.deepEqual([chart.opening, chart.debit, chart.credit, chart.closing, chart.drcr], [900, 1020, 550, 1370, 'Dr']);
});
test('trading head and fee account rules', () => {
  assert.throws(() => v.checkRecord('account', { ...acc('X1', 'Asset'), trading: 'Purchases', active: 'Yes' }, { all: [], accounts: [] }), /needs nature Expenditure/);
});
test('the most exact fee accounts are used', () => {
  const maps = [{ feecategory: '', feeitem: '', income: 'ALL' }, { feecategory: '', feeitem: 'Lab', income: 'ITEM' }, { feecategory: 'UG', feeitem: '', income: 'CAT' }, { feecategory: 'UG', feeitem: 'Lab', income: 'BOTH' }, { feecategory: 'PG', feeitem: '', income: 'OFF', active: 'No' }];
  const of = (feecategory, feeitem) => Fees.selectMap({ feecategory, feeitem }, maps).income; assert.deepEqual([of('ug ', 'LAB'), of('UG', 'x'), of('PG', 'lab'), of('PG', 'x')], ['BOTH', 'CAT', 'ITEM', 'ALL']);
});
test('only the difference is posted, corrections are dated in the period, and lines balance', () => {
  const map = { receivable: 'REC', income: 'INC', concession: 'CON', collection: 'BNK', refundaccount: '' }, range = { from: '2026-04-01', to: '2026-12-31', correct: '2026-12-31' }, modes = new Map([['cash', 'CASH']]);
  const row = { amount: 1000, paid: 600, concession: 100, balance: 300, refundedamount: 0, classdate: new Date('2026-04-30T20:00:00Z'), paiddate: new Date('2026-05-02'), paymode: 'Cash', program: 'BSc' };
  const a = Fees.movesOf(row, null, map, modes, range); assert.deepEqual(a.moves.map(m => [m.field, m.amount, m.date, m.debit, m.credit]), [['charged', 100000, '2026-05-01', 'REC', 'INC'], ['concession', 10000, '2026-05-01', 'CON', 'REC'], ['paid', 60000, '2026-05-02', 'CASH', 'REC']]);
  const state = { charged: 100000, concession: 10000, paid: 60000, refunded: 0, bank: 'CASH', acc: a.moves[0].acc };
  assert.equal(Fees.movesOf(row, state, map, modes, range).moves.length, 0);
  const less = Fees.movesOf({ ...row, paid: 200, balance: 700 }, state, map, modes, range).moves[0]; assert.deepEqual([less.amount, less.date, less.debit], [-40000, '2026-12-31', 'CASH']);
  const lines = Fees.linesOf(a.moves); assert.equal(lines.reduce((t, l) => t + l.debit - l.credit, 0), 0);
  assert.equal(Fees.movesOf(null, state, null, modes, range).moves.length, 3); // deleted fee is taken back
  assert.equal(Fees.movesOf({ ...row, paiddate: new Date('2025-05-02') }, null, map, modes, range).outside, 1);
  assert(Fees.movesOf(row, null, undefined, modes, range).unmapped); assert(Fees.movesOf({ ...row, balance: 5 }, null, map, modes, range).problem);
});
test('match suggestions are only made when they are clear; the statement balance formula holds', () => {
  const e = (id, date, amount, reference = '') => ({ _id: id, date, amount, reference, matchid: '' });
  assert.equal(Bank.suggest([e('a', '2026-05-01', 50), e('b', '2026-05-02', 50)], [e('x', '2026-05-02', 50)], 5).length, 0);
  assert.equal(Bank.suggest([e('a', '2026-05-01', 50, 'CHQ-0012'), e('b', '2026-05-02', 50)], [e('x', '2026-06-02', 50, 'chq0012')], 5)[0].vouchers[0]._id, 'a');
  assert.equal(Bank.suggest([e('a', '2026-05-01', 80)], [e('x', '2026-05-01', 50), e('y', '2026-05-01', 30)], 5)[0].lines.length, 2);
  const m = (x, matchid) => ({ ...x, matchid });
  const r = Bank.reconcile({ opening: 100, openingtype: 'Dr' }, { entries: [m(e('a', '2026-05-01', 50), 'm'), e('b', '2026-05-03', -30)], statement: [m(e('x', '2026-05-09', 50), 'm'), e('y', '2026-05-02', -5)] }, '2026-05-05');
  assert.deepEqual([r.book, r.notcredited.amount, r.notpresented.amount, r.bankdebits.amount, r.expected], [120, 50, 30, 5, 95]); // cleared after the date counts as open
});
