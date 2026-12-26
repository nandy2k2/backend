// Validation for the standalone finance modules. Pure functions: the controller loads the
// colid-scoped records and passes them in, so every rule can be unit tested without a database.
const engine = require('./finLedgerEngine');

const fail = (message, status = 400, extra = {}) => Object.assign(new Error(message), { status, ...extra });
const same = (a, b) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();
const blank = v => String(v ?? '').trim() === '';

// Field-level rule check; mirrors fieldError() in the page so users see the same message inline.
function fieldError(field, value) {
  const empty = value === '' || value === undefined || value === null;
  if (empty) return field.required ? `${field.label} is required` : '';
  if (field.type === 'number') {
    const n = Number(value);
    if (!Number.isFinite(n)) return `${field.label} must be a number`;
    if (!field.signed && n < 0) return `${field.label} cannot be negative`;
    if (field.integer && !Number.isInteger(n)) return `${field.label} must be a whole number`;
    if (field.min !== undefined && n < field.min && !(n === 0 && !field.required)) return `${field.label} must be at least ${field.min}`;
    if (field.max !== undefined && n > field.max) return `${field.label} must be at most ${field.max}`;
    if (field.signed && field.required && n === 0) return `${field.label} cannot be zero`;
    return '';
  }
  const text = String(value).trim();
  if (field.minLength && text.length < field.minLength) return `${field.label} must have at least ${field.minLength} characters`;
  if (field.maxLength && text.length > field.maxLength) return `${field.label} must have at most ${field.maxLength} characters`;
  if (field.pattern && !new RegExp(field.pattern).test(field.upper ? text.toUpperCase() : text)) return `${field.label}: ${field.message}`;
  if (field.fy) { try { engine.fyRange(text); } catch (err) { return err.message; } }
  if (field.type === 'date' && (!/^\d{4}-\d{2}-\d{2}$/.test(text) || Number.isNaN(Date.parse(text + 'T00:00:00Z')))) return `${field.label} must be a valid date`;
  return '';
}

const subtypeNature = { Cash: 'Asset', Bank: 'Asset', 'Fixed Asset': 'Asset', Investment: 'Asset', 'Current Asset': 'Asset', 'Current Liability': 'Liability', Loan: 'Liability', Salary: 'Expenditure', Depreciation: 'Expenditure' };
// Two dimension sets overlap when every dimension is equal or blank on either side
// (a blank dimension means "all"), so the same money would be counted twice.
const overlaps = (a, b, keys) => keys.every(k => blank(a[k]) || blank(b[k]) || same(a[k], b[k]));
const describe = (r, keys) => keys.map(k => `${k} ${blank(r[k]) ? '(all)' : r[k]}`).join(', ');

// Cross-record rules. ctx: { peers: same-kind records except the one being edited, accounts, costcentres, budgets, revisions }
function checkRecord(kind, data, ctx) {
  const peers = ctx.peers || [];
  const dup = (keys, label) => { const hit = peers.find(p => keys.every(k => same(p[k], data[k]))); if (hit) throw fail(label(hit), 409, { duplicate: true }); };
  const account = code => (ctx.accounts || []).find(a => same(a.code, code));
  const centre = code => (ctx.costcentres || []).find(c => same(c.code, code));
  const activeAccount = (code, label = 'Account') => { const a = account(code); if (!a) throw fail(`${label} ${code} is not in the chart of accounts`); if (a.active === 'No') throw fail(`${label} ${code} is inactive`); return a; };
  const activeCentre = (code, label = 'Cost centre') => { const c = centre(code); if (!c) throw fail(`${label} ${code} is not in the cost centre master`); if (c.active === 'No') throw fail(`${label} ${code} is inactive`); return c; };
  const centreDepartment = () => { if (!data.costcentre) return; const c = activeCentre(data.costcentre); if (data.department && c.department && !same(c.department, data.department)) throw fail(`Cost centre ${c.code} belongs to department ${c.department}, not ${data.department}`); };
  const inYear = (day, label) => { const r = engine.fyRange(data.financialyear); if (day < r.from || day > r.to) throw fail(`${label} must fall inside financial year ${data.financialyear} (${r.from} to ${r.to})`); };

  if (kind === 'account') {
    dup(['code'], () => `Account code ${data.code} already exists`);
    dup(['name'], h => `An account named ${data.name} already exists (code ${h.code})`);
    const expected = subtypeNature[data.subtype];
    if (expected && expected !== data.nature) throw fail(`Sub type ${data.subtype} needs nature ${expected}`);
    const head = { 'Sales / direct income': ['Income'], Purchases: ['Expenditure'], 'Direct expense': ['Expenditure'], Stock: ['Asset'], 'Stock adjustment': ['Income', 'Expenditure'] }[data.trading];
    if (head && !head.includes(data.nature)) throw fail(`Trading account head ${data.trading} needs nature ${head.join(' or ')}`);
    if (data.trading === 'Stock' && ['Cash', 'Bank'].includes(data.subtype)) throw fail('A cash or bank account cannot be a stock account');
    if ((data.nature === 'Income' || data.nature === 'Expenditure') && data.opening) throw fail('Income and expenditure accounts start each year at zero, so they cannot have an opening balance');
  }
  if (kind === 'party') {
    dup(['code'], () => `Party code ${data.code} already exists`);
    dup(['name', 'partytype'], h => `A ${data.partytype.toLowerCase()} named ${data.name} already exists (code ${h.code})`);
    if (data.gstin) dup(['gstin'], h => `GSTIN ${data.gstin} is already used by ${h.name} (${h.code})`);
  }
  if (kind === 'costcentre') {
    dup(['code'], () => `Cost centre code ${data.code} already exists`);
    dup(['name'], h => `A cost centre named ${data.name} already exists (code ${h.code})`);
  }
  if (kind === 'budget') {
    const a = activeAccount(data.account);
    if (data.budgettype === 'Revenue' && !['Income', 'Expenditure'].includes(a.nature)) throw fail(`A revenue budget needs an income or expenditure account; ${a.code} is ${a.nature}`);
    if (data.budgettype === 'Capital' && a.nature !== 'Asset') throw fail(`A capital budget needs an asset account; ${a.code} is ${a.nature}`);
    centreDepartment();
    const keys = ['department', 'costcentre', 'project'];
    const clash = peers.find(p => same(p.financialyear, data.financialyear) && same(p.account, data.account) && same(p.budgettype, data.budgettype) && overlaps(p, data, keys));
    if (clash) throw fail(keys.every(k => same(clash[k], data[k])) ? `A ${data.budgettype.toLowerCase()} budget for ${data.account} in ${data.financialyear} already exists for this department, cost centre and project` : `This budget overlaps an existing ${clash.status.toLowerCase()} budget for ${data.account} in ${data.financialyear} (${describe(clash, keys)}). A blank dimension covers all values, so the amount would be counted twice.`, 409);
  }
  if (kind === 'revision') {
    const budget = (ctx.budgets || []).find(b => String(b._id) === String(data.budget));
    if (!budget) throw fail('Choose an existing budget line');
    if (peers.some(r => String(r.budget) === String(data.budget) && r.status === 'Pending')) throw fail('This budget already has a pending revision. Approve or reject it first.', 409);
    const approved = peers.filter(r => String(r.budget) === String(data.budget) && r.status === 'Approved').reduce((t, r) => t + Number(r.change || 0), 0);
    const revised = engine.r2(Number(budget.amount) + approved + Number(data.change));
    if (revised < 0) throw fail(`The revised budget would be ${revised}. A budget cannot go below zero (current revised budget ${engine.r2(Number(budget.amount) + approved)}).`);
  }
  if (kind === 'commitment') {
    const a = activeAccount(data.account);
    if (!['Expenditure', 'Asset'].includes(a.nature)) throw fail(`A purchase order commitment needs an expenditure or asset account; ${a.code} is ${a.nature}`);
    centreDepartment();
    inYear(data.podate, 'PO date');
    dup(['financialyear', 'pono', 'account'], () => `PO ${data.pono} is already committed against account ${data.account} in ${data.financialyear}`);
    const other = peers.find(p => same(p.financialyear, data.financialyear) && same(p.pono, data.pono) && !blank(p.vendor) && !blank(data.vendor) && !same(p.vendor, data.vendor));
    if (other) throw fail(`PO ${data.pono} is already recorded for vendor ${other.vendor}. One PO number cannot belong to two vendors.`, 409);
    if (data.settled > data.amount) throw fail('Settled amount cannot exceed the PO amount');
  }
  if (kind === 'allocation') {
    activeCentre(data.source, 'Source cost centre');
    const targets = engine.parseTargets(data.targets), seen = new Set();
    for (const t of targets) {
      if (seen.has(t.code.toLowerCase())) throw fail(`Target cost centre ${t.code} is listed more than once`);
      seen.add(t.code.toLowerCase());
      if (same(t.code, data.source)) throw fail('A target cannot be the source cost centre');
      activeCentre(t.code, 'Target cost centre');
    }
    dup(['financialyear', 'name'], () => `A rule named ${data.name} already exists for ${data.financialyear}`);
    const clash = peers.find(p => same(p.financialyear, data.financialyear) && same(p.source, data.source) && (blank(p.costcategory) || blank(data.costcategory) || same(p.costcategory, data.costcategory)));
    if (clash) throw fail(`Rule ${clash.name} already apportions cost centre ${data.source}${clash.costcategory ? ` (${clash.costcategory})` : ' (all categories)'} in ${data.financialyear}. Overlapping rules would apportion the same cost twice.`, 409);
    const edges = new Map();
    for (const r of [...peers.filter(p => same(p.financialyear, data.financialyear)), data]) { let list; try { list = engine.parseTargets(r.targets); } catch { list = []; } edges.set(r.source.toLowerCase(), [...(edges.get(r.source.toLowerCase()) || []), ...list.map(t => t.code.toLowerCase())]); }
    const visit = (node, path) => { if (path.includes(node)) return [...path, node]; for (const next of edges.get(node) || []) { const loop = visit(next, [...path, node]); if (loop) return loop; } return null; };
    const loop = visit(data.source.toLowerCase(), []);
    if (loop) throw fail(`These rules would apportion in a circle (${loop.join(' → ').toUpperCase()}). Remove one of the links.`, 409);
  }
  if (kind === 'feemap') {
    dup(['feecategory', 'feeitem'], () => `Accounts are already set for ${data.feecategory || 'all categories'} / ${data.feeitem || 'all items'}`);
    const cash = a => ['Cash', 'Bank'].includes(a.subtype), use = (key, label, natures, wantCash) => { if (!data[key]) return; const a = activeAccount(data[key], label); if (cash(a) !== wantCash) throw fail(`${label} ${a.code} ${wantCash ? 'must be' : 'cannot be'} a cash or bank account`); if (!natures.includes(a.nature)) throw fail(`${label} ${a.code} must have nature ${natures.join(' or ')}`); };
    use('receivable', 'Fees receivable account', ['Asset'], false); use('income', 'Fee income account', ['Income', 'Liability'], false); use('collection', 'Collection account', ['Asset'], true);
    use('concession', 'Concession account', ['Expenditure', 'Income'], false); use('refundaccount', 'Refund account', ['Income', 'Expenditure', 'Liability'], false);
    const used = ['receivable', 'income', 'collection', 'concession'].map(k => data[k].toLowerCase()); if (new Set(used).size < used.length) throw fail('Receivable, income, collection and concession must be four different accounts');
    if (data.costcentre) activeCentre(data.costcentre);
  }
  if (kind === 'feemode') {
    dup(['paymode'], h => `${data.paymode} already goes to ${h.account}`);
    if (!['Cash', 'Bank'].includes(activeAccount(data.account).subtype)) throw fail(`Account ${data.account} must be a cash or bank account`);
  }
  if (kind === 'bankline') {
    const a = activeAccount(data.account); if (a.subtype !== 'Bank') throw fail(`Account ${a.code} is not a bank account (sub type Bank)`);
    if ((data.deposit > 0) === (data.withdrawal > 0)) throw fail('Enter either a deposit or a withdrawal, not both');
    if (data.date > ctx.today) throw fail('The statement date cannot be after today');
    if (ctx.finished && data.date <= ctx.finished) throw fail(`This bank account is reconciled up to ${ctx.finished}. Reopen that reconciliation before changing the statement for those dates.`, 409);
  }
  if (kind === 'strength') {
    if (data.costcentre) activeCentre(data.costcentre);
    const keys = ['course', 'costcentre', 'unit'];
    const clash = peers.find(p => same(p.financialyear, data.financialyear) && same(p.program, data.program) && overlaps(p, data, keys));
    if (clash) throw fail(keys.every(k => same(clash[k], data[k])) ? `Student strength for ${data.program} in ${data.financialyear} is already entered for this course, cost centre and unit` : `This entry overlaps existing strength for ${data.program} in ${data.financialyear} (${describe(clash, keys)}). A blank value covers all, so students would be counted twice.`, 409);
  }
  return data;
}

// Voucher rules that need other vouchers: a manual voucher number and a cheque/reference on a bank payment must be unique.
function checkVoucher(voucher, peers, accounts) {
  const clash = peers.find(p => same(p.financialyear, voucher.financialyear) && same(p.vouchertype, voucher.vouchertype) && same(p.voucherno, voucher.voucherno));
  if (voucher.voucherno && clash) throw fail(`${voucher.vouchertype} voucher ${voucher.voucherno} already exists in ${voucher.financialyear}`, 409, { duplicate: true });
  if (voucher.reference && voucher.vouchertype === 'Payment') {
    const banks = new Set(voucher.lines.filter(l => Number(l.credit) > 0 && accounts.find(a => a.code === l.account)?.subtype === 'Bank').map(l => l.account));
    const reused = peers.find(p => p.vouchertype === 'Payment' && same(p.reference, voucher.reference) && (p.lines || []).some(l => Number(l.credit) > 0 && banks.has(l.account)));
    if (reused) throw fail(`Cheque / reference ${voucher.reference} is already used on payment ${reused.voucherno} from the same bank account`, 409);
  }
  const accountsUsed = voucher.lines.map(l => l.account);
  voucher.lines.forEach((l, i) => { if (voucher.lines.some((m, j) => j !== i && m.account === l.account && ((Number(m.debit) > 0) !== (Number(l.debit) > 0)) && same(m.party, l.party) && same(m.costcentre, l.costcentre))) throw fail(`Account ${l.account} is debited and credited in the same voucher with the same party and cost centre. Net the lines into one.`); });
  return accountsUsed.length;
}

// Report filters: the dates must sit inside the chosen financial year, and a threshold must be a sensible percentage.
function checkReportInput(input) {
  if (input.financialyear) {
    const r = engine.fyRange(input.financialyear);
    if ((input.from && (input.from < r.from || input.from > r.to)) || (input.to && (input.to < r.from || input.to > r.to))) throw fail(`From and To dates must fall inside financial year ${input.financialyear} (${r.from} to ${r.to})`);
  }
  if (input.threshold !== undefined && input.threshold !== '') { const n = Number(input.threshold); if (!Number.isFinite(n) || n < 0 || n > 1000) throw fail('Variance threshold must be a percentage between 0 and 1000'); }
  return input;
}

module.exports = { fieldError, checkRecord, checkVoucher, checkReportInput, overlaps, fail };
