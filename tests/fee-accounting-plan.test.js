const test = require('node:test');
const assert = require('node:assert/strict');
const { paise, selectMapping, targets, delta } = require('../services/feeAccountingPlan');

const mapping = { receivableAccount: 'AR', incomeAccount: 'Income', concessionAccount: 'Concession', collectionAccount: 'Bank', refundAccount: 'Refund', costcenter: 'Fees' };
const accounts = ['AR', 'Income', 'Concession', 'Bank', 'Refund', 'Other'].map(account => ({ account, accountgroup: `${account} group`, acctype: `${account} type` }));
const date = new Date('2026-01-02T00:00:00Z');
const row = overrides => ({ _id: 'ledger1', amount: 100, paid: 0, concession: 0, balance: 100, refundedamount: 0, academicyear: '2026', institution: 'College', regno: 'R1', student: 'Student', classdate: date, ...overrides });
const plan = (overrides, m = mapping, a = accounts) => targets(row(overrides), m, a);
const pairs = lines => lines.map(({ kind, account, paise }) => [kind, account, paise]);
const balanced = lines => assert.equal(lines.reduce((sum, line) => sum + line.paise, 0), 0);

test('mapping precedence is exact, category, item, wildcard; ties retain input order', () => {
  const wildcard = {}, item = { feeitem: 'Tuition' }, category = { feecategory: 'Academic' }, exact = { ...item, ...category };
  const source = { feecategory: ' Academic ', feeitem: ' Tuition ' };
  const mappings = [wildcard, item, category, exact];
  assert.equal(selectMapping(source, mappings), exact);
  assert.equal(selectMapping(source, mappings.slice(0, 3)), category);
  assert.equal(selectMapping(source, [wildcard, item]), item);
  assert.equal(selectMapping(source, [wildcard]), wildcard);
  assert.equal(selectMapping(source, [{ feeitem: 'Other' }]), undefined);
  assert.equal(selectMapping(source, [exact, { ...exact }]), exact);
  assert.deepEqual(mappings, [wildcard, item, category, exact]);
});

test('paise rounds at cent precision and rejects nonfinite or unsafe values', () => {
  for (const [input, expected] of [[undefined, 0], [null, 0], ['', 0], ['12.345', 1235], [12.344, 1234], [-12.346, -1235], [0.1 + 0.2, 30]]) assert.equal(paise(input), expected);
  for (const input of [NaN, Infinity, -Infinity, 'invalid', Number.MAX_SAFE_INTEGER]) assert.throws(() => paise(input), /Invalid financial amount/);
  assert.deepEqual(pairs(plan({ amount: 12.345, balance: 12.345 })), [['Receivable', 'AR', 1235], ['Receivable', 'Income', -1235]]);
});

test('targets carry account metadata, dimensions, dates, and balanced signed amounts', () => {
  assert.deepEqual(targets(null, mapping, accounts), []);
  const lines = plan();
  assert.deepEqual(pairs(lines), [['Receivable', 'AR', 10000], ['Receivable', 'Income', -10000]]);
  assert.deepEqual(lines[0], { year: '2026', institution: 'College', costcenter: 'Fees', regno: 'R1', student: 'Student', subledger: 'ledger1', kind: 'Receivable', account: 'AR', accgroup: 'AR group', acctype: 'AR type', paise: 10000, activitydate: date });
  balanced(lines);
});

test('partial payments, repeat reconciliation, and payment reversal emit only delta', () => {
  const before = plan(), paiddate = new Date('2026-02-01T00:00:00Z');
  const partial = plan({ paid: 30, balance: 70, paiddate });
  const expected = [['Payment', 'Bank', 3000], ['Payment', 'AR', -3000]];
  assert.deepEqual(pairs(delta(before, partial)), expected);
  assert.deepEqual(delta(partial, partial), []);
  assert.deepEqual(pairs(delta(partial, before)), expected.map(([kind, account, amount]) => [kind, account, -amount]));
  assert.equal(partial.find(line => line.kind === 'Payment').activitydate, paiddate);
  assert.deepEqual(pairs(delta(partial, plan({ paid: 50, balance: 50 }))), [['Payment', 'Bank', 2000], ['Payment', 'AR', -2000]]);
  assert.deepEqual(pairs(delta(partial, [])), pairs(partial).map(([kind, account, amount]) => [kind, account, -amount]));
});

test('concessions reduce receivable separately from cash', () => {
  const lines = plan({ concession: 15, paid: 30, balance: 55 });
  assert.deepEqual(pairs(lines).filter(([kind]) => kind === 'Concession'), [['Concession', 'Concession', 1500], ['Concession', 'AR', -1500]]);
  balanced(lines);
});

test('negative scholarship is negative charge, not payment or concession', () => {
  assert.deepEqual(pairs(plan({ amount: -25, balance: -25, type: 'negative' })), [['Receivable', 'AR', -2500], ['Receivable', 'Income', 2500]]);
});

test('retirement retains amount equal to paid; transfer credit reverses carried charge', () => {
  const retired = plan({ amount: 100, paid: 40, concession: 10, balance: 0, feetransferretired: true });
  assert.deepEqual(pairs(retired), [['Receivable', 'AR', 4000], ['Receivable', 'Income', -4000], ['Payment', 'Bank', 4000], ['Payment', 'AR', -4000]]);
  assert.deepEqual(pairs(plan({ amount: 40, balance: -40, type: ' Credit ', feetransferid: 'transfer1' })), [['Receivable', 'AR', -4000], ['Receivable', 'Income', 4000]]);
  assert.throws(() => plan({ amount: 40, balance: -40, type: 'Credit' }), /does not equal balance/);
  balanced(retired);
});

test('refund uses refund and collection mapping, with independent reversal and date', () => {
  const refunddate = new Date('2026-03-01T00:00:00Z');
  const before = plan({ paid: 100, balance: 0 });
  const after = plan({ paid: 100, balance: 0, refundedamount: 12.34, refunddate });
  assert.deepEqual(pairs(delta(before, after)), [['Refund', 'Refund', 1234], ['Refund', 'Bank', -1234]]);
  assert.deepEqual(pairs(delta(after, before)), [['Refund', 'Refund', -1234], ['Refund', 'Bank', 1234]]);
  assert.equal(after.find(line => line.kind === 'Refund').activitydate, refunddate);
});

test('missing mapping/accounts, invalid balance and unbalanced deltas reject posting', () => {
  assert.throws(() => targets(row(), undefined, accounts), TypeError);
  for (const field of ['receivableAccount', 'incomeAccount', 'concessionAccount', 'collectionAccount', 'refundAccount']) {
    assert.throws(() => plan({ concession: 10, paid: 30, balance: 60, refundedamount: 5 }, { ...mapping, [field]: 'Missing' }), /Accounting account not found/);
  }
  assert.throws(() => plan({}, mapping, []), /Accounting account not found/);
  assert.throws(() => plan({ balance: 99 }), /does not equal balance/);
  assert.throws(() => plan({ balance: 'invalid' }), /Invalid financial amount/);
  assert.throws(() => delta([], [{ ...plan()[0], paise: 1 }]), /Unbalanced/);
});

test('account and dimension changes reverse old journal identities and post new ones', () => {
  const before = plan();
  const next = plan({ academicyear: '2027', institution: 'New College', regno: 'R2', student: 'Renamed' }, { ...mapping, incomeAccount: 'Other', costcenter: 'New center' });
  const changes = delta(before, next);
  assert.equal(changes.length, 4);
  assert.deepEqual(changes.slice(0, 2), before.map(line => ({ ...line, paise: -line.paise })));
  assert.deepEqual(changes.slice(2), next);
  balanced(changes);
  const remapped = delta(before, plan({}, { ...mapping, incomeAccount: 'Other' }));
  assert.deepEqual(pairs(remapped), [['Receivable', 'Income', 10000], ['Receivable', 'Other', -10000]]);
  for (const dimension of ['year', 'institution', 'costcenter', 'regno', 'student', 'subledger', 'accgroup', 'acctype']) {
    const changed = before.map(line => ({ ...line, [dimension]: `${line[dimension]} changed` }));
    assert.equal(delta(before, changed).length, 4, dimension);
  }
});
