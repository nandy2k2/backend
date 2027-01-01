// Payroll processing: the accounting vouchers of paid salaries, made from Map ledgers (payrollLedgerMap.js).
// Salary journal: earnings and employer contributions are debited, deductions and net salary payable are credited.
// Payment: net salary payable is debited and the chosen bank or cash ledger is credited.
const R = require('./payrollRules'), { text, key } = R, NET = 'Net salary payable', p = v => Math.round((Number(v) || 0) * 100), rs = n => Math.round(n) / 100;
const MON = { jan: 1, feb: 1, mar: 1, apr: 1, may: 1, jun: 1, jul: 1, aug: 1, sep: 1, oct: 1, nov: 1, dec: 1 };
// An adjustment uses the ledger of the item it changes, a reversal the ledger of the earning that was paid.
function sourceOf(line, slip) {
  const item = text(line.item);
  if (line.kind === 'Adjustment') { const a = (slip.adjustments || []).find(x => key(item) === key(`${x.source} adjustment`) || key(item) === key(x.source)); if (a) return [a.sourcetype, a.source]; }
  const back = item.match(/^(.+) reversal ([a-z]{3}) \d{4}$/i); if (back && line.type === 'Deduction' && MON[back[2].toLowerCase()]) return ['Earning', back[1]];
  return [line.type, item];
}
const ledgerKey = (type, item) => `${type}|${key(item)}`, isCash = a => ['Cash', 'Bank'].includes(a?.subtype);
// map: rows of payrollLedgerMap.list. Returns the amounts by ledger and the items that have no ledger.
function collect(slips, rows, sharesOf = s => s.employer || []) {
  const by = new Map(rows.map(r => [r.key, r])), sums = new Map(), gaps = new Map(); let net = 0;
  const add = (code, n) => sums.set(code, (sums.get(code) || 0) + n), need = (type, item) => { const r = by.get(ledgerKey(type, item)); if (r?.mapped) return r; const k = ledgerKey(type, item); if (!gaps.has(k)) gaps.set(k, { type, item: text(item) }); return null; };
  for (const s of slips) {
    for (const l of s.lines || []) { if (!p(l.amount)) continue; const r = need(...sourceOf(l, s)); if (r) add(r.account, l.type === 'Deduction' ? -p(l.amount) : p(l.amount)); }
    for (const e of sharesOf(s) || []) { if (!p(e.amount)) continue; const r = need('Employer', e.item); if (r) { add(r.account, p(e.amount)); add(r.due, -p(e.amount)); } }
    net += p(s.net);
  }
  const payable = need('Net', NET); return { sums, gaps: [...gaps.values()], net, payable: payable?.account || '' };
}
const lineOf = (account, n, narration) => ({ account, debit: n > 0 ? rs(n) : 0, credit: n < 0 ? rs(-n) : 0, narration }), linesOf = (sums, narration) => [...sums].filter(([, n]) => n).sort((a, b) => b[1] - a[1]).map(([a, n]) => lineOf(a, n, narration));
// pays: [{ date, amount }] in rupees. They add up to the net salary of the slips.
function vouchers({ slips, rows, accounts, sharesOf, pays, ledger, label, end, reference = '', runno = '' }) {
  const c = collect(slips, rows, sharesOf); if (c.gaps.length) return { gaps: c.gaps, list: [] };
  const all = new Map(accounts.map(a => [a.code, a])), direct = isCash(all.get(c.payable)), who = `${slips.length} employee${slips.length === 1 ? '' : 's'}`, days = new Map(), list = []; for (const x of pays) if (p(x.amount)) days.set(x.date, (days.get(x.date) || 0) + p(x.amount));
  const dates = [...days.keys()].sort(), total = [...days.values()].reduce((t, n) => t + n, 0); if (total !== c.net) return { gaps: [], list: [], error: `The payments (${rs(total)}) and the net salary (${rs(c.net)}) are not equal` };
  // The cost belongs to the salary month, so the journal has the last day of that month, or the day of payment when that is earlier.
  const day = dates[0] && dates[0] < end ? dates[0] : end, said = `Salary of ${label}: ${who}${runno ? `. ${runno}` : ''}`, payable = direct ? 'payroll' : c.payable, book = new Map(c.sums);
  if (!direct) { book.set(payable, (book.get(payable) || 0) - c.net); list.push({ vouchertype: 'Journal', date: day, reference: runno, narration: said, lines: linesOf(book, `Salary ${label}`) }); }
  // Net salary mapped straight to a bank or cash ledger: cost and payment are one voucher. This needs one day of payment.
  if (direct) { if (dates.length > 1) return { gaps: [], list: [], error: 'These salaries were paid on different days. Map Net salary payable to a payable (liability) ledger in Map ledgers.' }; book.set(ledger, (book.get(ledger) || 0) - c.net); list.push({ vouchertype: 'Payment', date: dates[0], reference, narration: `${said}. Paid`, lines: linesOf(book, `Salary ${label}`) }); }
  else for (const d of dates) list.push({ vouchertype: 'Payment', date: d, reference, narration: `Payment of ${said.charAt(0).toLowerCase()}${said.slice(1)}`, lines: [lineOf(payable, days.get(d), `Salary ${label}`), lineOf(ledger, -days.get(d), `Salary ${label}`)] });
  return { gaps: [], list };
}
module.exports = { sourceOf, collect, vouchers, isCash, rs };
