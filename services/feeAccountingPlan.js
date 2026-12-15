const clean = value => String(value ?? '').trim();
function paise(value) {
  if (value === undefined || value === null || value === '') return 0;
  const n = Number(value);
  if (!Number.isFinite(n) || !Number.isSafeInteger(Math.round(n * 100))) throw Error('Invalid financial amount');
  return Math.round(n * 100);
}
function selectMapping(row, mappings) {
  const matches = mappings.filter(m => (!m.feecategory || clean(m.feecategory) === clean(row.feecategory)) && (!m.feeitem || clean(m.feeitem) === clean(row.feeitem)));
  matches.sort((a, b) => (Number(Boolean(b.feecategory)) * 2 + Number(Boolean(b.feeitem))) - (Number(Boolean(a.feecategory)) * 2 + Number(Boolean(a.feeitem))));
  return matches[0];
}
function amounts(row) {
  let amount = paise(row.amount), paid = paise(row.paid), concession = paise(row.concession);
  const refunded = paise(row.refundedamount);
  if (paid < 0 || refunded < 0 || concession < 0) throw Error('Paid, refunded and concession amounts cannot be negative');
  const legacyPayment = amount < 0 && /^Payment for ledger entry [a-f\d]{24}$/i.test(clean(row.comments)) && /^paid$/i.test(clean(row.status)) && (row.balance == null || row.feetransferretired) && !paid;
  if (legacyPayment) { paid = -amount; amount = 0; }
  if (row.feetransferretired) { amount = paid; concession = 0; }
  if (/^credit$/i.test(clean(row.type)) && row.feetransferid) amount = -Math.abs(amount);
  const balance = amount - concession - paid;
  if (!legacyPayment && paise(row.balance) !== balance) throw Error('Ledger amount minus concession and paid does not equal balance; review the source ledger');
  return { amount, paid, concession, refunded, balance, legacyPayment };
}
function targets(row, mapping, accounts) {
  if (!row) return [];
  const { amount, paid, concession, refunded } = amounts(row);
  const dimensions = { year: clean(row.academicyear), institution: clean(row.institution), costcenter: clean(mapping.costcenter), regno: clean(row.regno), student: clean(row.student), subledger: String(row._id) };
  const result = [];
  const pair = (kind, debitName, creditName, value, date) => {
    if (!value) return;
    for (const [accountName, sign] of [[debitName, 1], [creditName, -1]]) {
      const matches = accounts.filter(a => a.account === accountName);
      if (matches.length !== 1) throw Error(`Accounting account not found or ambiguous in this institution: ${accountName || kind}`);
      const account = matches[0];
      result.push({ ...dimensions, kind, account: account.account, accgroup: account.accountgroup, acctype: account.acctype, paise: value * sign, activitydate: date || row.classdate || new Date() });
    }
  };
  pair('Receivable', mapping.receivableAccount, mapping.incomeAccount, amount, row.classdate);
  pair('Concession', mapping.concessionAccount, mapping.receivableAccount, concession, row.classdate);
  pair('Payment', mapping.collectionAccount, mapping.receivableAccount, paid, row.paiddate);
  pair('Refund', mapping.refundAccount, mapping.collectionAccount, refunded, row.refunddate);
  return result;
}
function key(line) {
  return JSON.stringify(['kind', 'account', 'accgroup', 'acctype', 'year', 'institution', 'costcenter', 'regno', 'student', 'subledger'].map(k => line[k] || ''));
}
function delta(previous = [], next = []) {
  const lines = new Map();
  for (const [list, direction] of [[previous, -1], [next, 1]]) for (const line of list) {
    const id = key(line), existing = lines.get(id);
    lines.set(id, { ...line, paise: (existing?.paise || 0) + direction * line.paise });
  }
  const result = [...lines.values()].filter(line => line.paise);
  if (result.reduce((sum, line) => sum + line.paise, 0) !== 0) throw Error('Unbalanced accounting posting');
  return result;
}
module.exports = { paise, amounts, selectMapping, targets, delta };
