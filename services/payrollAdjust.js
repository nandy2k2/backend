// Freeze password, and the arithmetic of salary adjustments and reversals for Payroll dashboard 2.
const crypto = require('crypto'), R = require('./payrollRules'), T = require('./payrollTax');
const { text, key, round, sum } = R;
// Only the hash is kept. PAYROLL_FREEZE_PASSWORD in the server settings replaces it.
const HASH = 'd1e1e00b69da6eb5dd3f1c95a402776c:ccf79ac5fe3f5d87c200848f31b5a85f34e5b2716fb2244f62739285978b42cb';
const digest = v => crypto.createHash('sha256').update(v).digest();
function passwordOk(v) {
  const p = typeof v === 'string' ? v.slice(0, 200) : '', own = process.env.PAYROLL_FREEZE_PASSWORD; if (!p) return false;
  if (own) return crypto.timingSafeEqual(digest(p), digest(own));
  const [salt, hash] = HASH.split(':'); return crypto.timingSafeEqual(crypto.scryptSync(p, salt, 32), Buffer.from(hash, 'hex'));
}
const WAGE = 'Adjustments', OTHER = 'Deduction adjustments', REVERSAL = 'Salary reversal', PLAIN = 'Reimbursement reversal';
const at = (item, type) => `${type}|${key(item)}`, locked = c => c.kind === 'Statutory' || !!T.kindOf(c.item);
const LOCKED = 'TDS, PF, ESI and professional tax have their own ledgers. To change them, reverse the salary and process it again.';
// Every item of a processed salary with the amount in force: the original amount and all adjustments.
function componentsOf(s) {
  const m = new Map(); for (const l of s.lines || []) if (l.kind !== 'Adjustment') { const k = at(l.item, l.type), c = m.get(k); if (c) { c.amount = round(c.amount + l.amount); c.original = c.amount; } else m.set(k, { item: l.item, type: l.type, group: l.group, kind: l.kind, original: l.amount, amount: l.amount }); }
  for (const x of s.adjustments || []) { const k = at(x.source, x.sourcetype), c = m.get(k); if (c) c.amount = round(c.amount + x.change); else m.set(k, { item: x.source, type: x.sourcetype, group: x.group, kind: 'Adjustment', original: 0, amount: x.change }); }
  return [...m.values()].map(c => ({ ...c, locked: locked(c) }));
}
const isWage = c => (c.type === 'Earning' && c.group !== 'Reimbursements') || c.kind === 'Loss of pay';
function linesOf(s, adjustments) {
  const base = (s.lines || []).filter(l => l.kind !== 'Adjustment'), had = new Set(base.map(l => at(l.item, l.type))), m = new Map();
  for (const x of adjustments) { const k = at(x.source, x.sourcetype), g = m.get(k) || { x, net: 0 }; g.net = round(g.net + x.net); g.reason = x.reason; m.set(k, g); }
  return [...base, ...[...m].filter(([, g]) => g.net).map(([k, g]) => ({ item: had.has(k) ? `${g.x.source} adjustment` : g.x.source, group: g.x.group, kind: 'Adjustment', type: g.net > 0 ? 'Earning' : 'Deduction', amount: Math.abs(g.net), remarks: text(g.reason).slice(0, 200) }))];
}
// changes: the new amount of each item. An item that is not in the salary is added. Returns errors by the index of the change.
function planAdjust(s, changes, { reason, user, withpassword = false }) {
  const now = componentsOf(s), find = new Map(now.map(c => [at(c.item, c.type), c])), errors = {}, seen = new Set(), fresh = [];
  (Array.isArray(changes) ? changes : []).slice(0, 60).forEach((r, i) => {
    const item = text(r?.item).slice(0, 70), type = R.typeOf(r?.type), amount = text(r?.amount) === '' ? NaN : R.num(r?.amount), k = at(item, type), c = find.get(k), bad = (f, m) => { errors[`${i}.${f}`] = m; };
    if (!item) return bad('item', 'Enter the item'); if (!type) return bad('type', 'Choose Earning or Deduction'); if (seen.has(k)) return bad('item', 'This item is already in the list'); seen.add(k);
    if (locked(c || { item })) return bad('item', LOCKED); if (/ adjustment$/i.test(item)) return bad('item', 'Use the name of the item itself, without the word adjustment');
    if (!(amount >= 0 && amount <= 99999999)) return bad('amount', 'Enter an amount of 0 or more'); if (!c && !(amount > 0)) return bad('amount', 'Enter an amount above 0');
    if (r.was !== undefined && round(r.was) !== (c?.amount || 0)) return bad('amount', 'This amount was changed by someone else. Refresh and try again.');
    const change = round(amount - (c?.amount || 0)); if (!change) return undefined;
    const own = c || { item, type, group: type === 'Earning' ? '' : 'Deductions', kind: 'Adjustment' }, group = c?.kind === 'Adjustment' ? c.group : isWage(own) ? WAGE : OTHER;
    fresh.push({ source: own.item, sourcetype: type, change, net: type === 'Earning' ? change : -change, group, reason, user, at: new Date(), withpassword }); return undefined;
  });
  const adjustments = [...(s.adjustments || []), ...fresh], lines = linesOf(s, adjustments), t = R.totals(lines), wage = sum(fresh.filter(x => x.group === WAGE), x => x.net);
  let error = ''; if (!Object.keys(errors).length) { if (!fresh.length) error = 'Nothing is changed'; else if (!(t.net > 0)) error = 'The net salary must be more than zero'; else if (t.net < round(s.paid)) error = `${s.paid.toFixed(2)} is already paid, so the salary cannot be less than that. Use Reverse paid salary to recover it in a later month.`; }
  return { errors, error, fresh, adjustments, lines, gross: t.gross, deductions: t.deductions, net: t.net, before: s.net, ...(typeof s.ctc === 'number' ? { ctc: round(s.ctc + wage) } : {}) };
}
const reversalName = (item, p) => `${text(item).slice(0, 55)} reversal ${p.month.slice(0, 3)} ${p.period.slice(0, 4)}`;
const reversalGroup = c => (isWage(c) ? REVERSAL : PLAIN);
module.exports = { passwordOk, componentsOf, linesOf, planAdjust, reversalName, reversalGroup, LOCKED };
