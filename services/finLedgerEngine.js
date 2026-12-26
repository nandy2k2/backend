// Pure report engine for the standalone finance modules. Every function takes plain records
// (already limited to one colid by the controller) and returns {columns, rows, totals, chart, notes}.
const contract = require('./finLedgerContract');

const r2 = value => Math.round((Number(value) || 0) * 100) / 100;
const sum = (rows, pickFn) => r2(rows.reduce((total, row) => total + (Number(pickFn(row)) || 0), 0));
const pct = (part, whole) => (whole ? r2(part / whole * 100) : 0);
const debitNatural = nature => nature === 'Asset' || nature === 'Expenditure';
const isIE = nature => nature === 'Income' || nature === 'Expenditure';
const isCash = account => account && (account.subtype === 'Cash' || account.subtype === 'Bank');

function fyOf(day) {
  const [y, m] = String(day).split('-').map(Number);
  const start = m >= 4 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}
function fyRange(fy) {
  const match = /^(\d{4})-(\d{2})$/.exec(String(fy || ''));
  if (!match) throw Error('Financial year must look like 2026-27');
  const start = Number(match[1]);
  if ((start + 1) % 100 !== Number(match[2])) throw Error('Financial year must cover two consecutive years, e.g. 2026-27');
  return { from: `${start}-04-01`, to: `${start + 1}-03-31` };
}
const previousFY = fy => { const start = Number(String(fy).slice(0, 4)) - 1; return `${start}-${String((start + 1) % 100).padStart(2, '0')}`; };
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const validDay = value => /^\d{4}-\d{2}-\d{2}$/.test(String(value || '')) && !Number.isNaN(Date.parse(value));
const dayBefore = day => new Date(Date.parse(day) - 86400000).toISOString().slice(0, 10);

function period(input = {}) {
  const financialyear = input.financialyear || fyOf(input.to || input.from || today());
  const range = fyRange(financialyear);
  const from = input.from || range.from, to = input.to || range.to;
  if (!validDay(from) || !validDay(to)) throw Error('Dates must be valid YYYY-MM-DD dates');
  if (from > to) throw Error('From date is after To date');
  return { financialyear, from, to, fyStart: fyRange(fyOf(from)).from };
}

function context(data) {
  const accounts = new Map((data.accounts || []).map(a => [a.code, a]));
  const costcentres = new Map((data.costcentres || []).map(c => [c.code, c]));
  const parties = new Map((data.parties || []).map(p => [p.code, p]));
  const lines = [];
  for (const v of data.vouchers || []) (v.lines || []).forEach((line, index) => {
    const account = accounts.get(line.account) || {};
    const centre = costcentres.get(line.costcentre) || {};
    lines.push({
      ...line, lineno: index + 1, debit: r2(line.debit), credit: r2(line.credit), date: v.date, voucherid: String(v._id || ''), voucherno: v.voucherno,
      vouchertype: v.vouchertype, narration: line.narration || v.narration || '', reference: v.reference || '', reversalof: v.reversalof || '',
      accountname: account.name || line.account, nature: account.nature || '', subtype: account.subtype || '', cashflow: account.cashflow || 'Operating',
      department: line.department || centre.department || '', campus: line.campus || centre.campus || '', unit: line.unit || centre.unit || '', activity: line.activity || centre.activity || ''
    });
  });
  lines.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : String(a.voucherno).localeCompare(String(b.voucherno), undefined, { numeric: true }) || a.lineno - b.lineno));
  return { ...data, accounts, costcentres, parties, lines, vouchers: data.vouchers || [] };
}

function dimensionFilter(input) {
  const keys = ['department', 'costcentre', 'project', 'campus', 'program'].filter(key => input[key]);
  return line => keys.every(key => String(line[key] || '') === String(input[key]));
}
const opening = account => r2((account.openingtype === 'Cr' ? -1 : 1) * Number(account.opening || 0));
// Signed balance (Dr positive) of an account from its opening up to and including `upto`.
function balance(ctx, code, upto, filter = () => true) {
  const account = ctx.accounts.get(code) || {};
  return r2(opening(account) + sum(ctx.lines.filter(l => l.account === code && l.date <= upto && filter(l)), l => l.debit - l.credit));
}
const movement = (ctx, code, from, to, filter = () => true) => sum(ctx.lines.filter(l => l.account === code && l.date >= from && l.date <= to && filter(l)), l => l.debit - l.credit);
const natural = (account, signed) => (debitNatural(account.nature) ? signed : -signed);
const money = (field, headerName) => ({ field, headerName, type: 'number', money: true });
const col = (field, headerName) => ({ field, headerName });
const result = (columns, rows, totals = [], extra = {}) => ({ columns, rows: rows.map((row, index) => ({ id: row.id || String(index + 1), ...row })), totals, ...extra });

// ---------- Financial Accounting & Statements ----------
function ieAmounts(ctx, from, to, filter) {
  return [...ctx.accounts.values()].filter(a => isIE(a.nature)).map(a => ({ account: a, amount: r2(natural(a, movement(ctx, a.code, from, to, filter))) }));
}
function surplus(ctx, from, to, filter) {
  return r2(ieAmounts(ctx, from, to, filter).reduce((t, r) => t + (r.account.nature === 'Income' ? r.amount : -r.amount), 0));
}
function balanceSheet(ctx, p, input) {
  const rows = [];
  for (const a of ctx.accounts.values()) {
    if (isIE(a.nature)) continue;
    const amount = r2(natural(a, balance(ctx, a.code, p.to)));
    if (!amount && a.active === 'No') continue;
    rows.push({ side: a.nature === 'Asset' ? 'Assets' : 'Liabilities and Capital Fund', schedule: a.schedule || '', group: a.group || a.nature, code: a.code, account: a.name, amount });
  }
  const priorIE = r2([...ctx.accounts.values()].filter(a => isIE(a.nature)).reduce((t, a) => t - (opening(a) + sum(ctx.lines.filter(l => l.account === a.code && l.date < p.fyStart), l => l.debit - l.credit)), 0));
  const current = surplus(ctx, p.fyStart, p.to);
  rows.push({ side: 'Liabilities and Capital Fund', schedule: '', group: 'Capital Fund', code: '', account: 'Accumulated surplus / (deficit) of earlier years', amount: priorIE });
  rows.push({ side: 'Liabilities and Capital Fund', schedule: '', group: 'Capital Fund', code: '', account: 'Surplus / (deficit) for the year to date', amount: current });
  const assets = sum(rows.filter(r => r.side === 'Assets'), r => r.amount), liabilities = sum(rows.filter(r => r.side !== 'Assets'), r => r.amount);
  const notes = Math.abs(assets - liabilities) >= 0.01 ? [`Assets and liabilities differ by ${r2(assets - liabilities)}. Check that account opening balances agree (Dr = Cr).`] : [];
  return result([col('side', 'Side'), col('schedule', 'Schedule'), col('group', 'Group'), col('code', 'Code'), col('account', 'Account'), money('amount', `As at ${p.to}`)], rows, [{ label: 'Total assets', value: assets, currency: true }, { label: 'Total liabilities and capital fund', value: liabilities, currency: true }, { label: 'Difference', value: r2(assets - liabilities), currency: true }], { notes, chart: { field: 'group', value: 'amount' } });
}
function incomeExpenditure(ctx, p, input) {
  const filter = dimensionFilter(input);
  const rows = ieAmounts(ctx, p.from, p.to, filter).filter(r => r.amount || r.account.active !== 'No').map(r => ({ side: r.account.nature, schedule: r.account.schedule || '', group: r.account.group || r.account.nature, code: r.account.code, account: r.account.name, amount: r.amount }));
  const income = sum(rows.filter(r => r.side === 'Income'), r => r.amount), expenditure = sum(rows.filter(r => r.side === 'Expenditure'), r => r.amount);
  rows.push({ side: income >= expenditure ? 'Expenditure' : 'Income', schedule: '', group: 'Balance', code: '', account: income >= expenditure ? 'Excess of income over expenditure (surplus)' : 'Excess of expenditure over income (deficit)', amount: r2(Math.abs(income - expenditure)) });
  return result([col('side', 'Side'), col('schedule', 'Schedule'), col('group', 'Group'), col('code', 'Code'), col('account', 'Account'), money('amount', `${p.from} to ${p.to}`)], rows, [{ label: 'Income', value: income, currency: true }, { label: 'Expenditure', value: expenditure, currency: true }, { label: 'Surplus / (deficit)', value: r2(income - expenditure), currency: true }], { chart: { field: 'group', value: 'amount' } });
}
// Trading account. Stock bought or issued directly through a stock account shows as its own line, so that the gross
// profit always agrees with the books whichever way stock is recorded.
function tradingParts(ctx, p) {
  const of = head => [...ctx.accounts.values()].filter(a => a.trading === head), before = dayBefore(p.from);
  const row = (side, group, a, amount) => ({ side, group, schedule: a.schedule || '', code: a.code || '', account: a.name, amount: r2(amount) });
  const moves = (head, side, group, sign) => of(head).map(a => row(side, group, a, sign * movement(ctx, a.code, p.from, p.to)));
  const opening$ = of('Stock').map(a => row('Debit', 'Opening stock', a, balance(ctx, a.code, before))), closing = of('Stock').map(a => row('Credit', 'Closing stock', a, balance(ctx, a.code, p.to)));
  const purchases = moves('Purchases', 'Debit', 'Purchases', 1), direct = moves('Direct expense', 'Debit', 'Direct expenses', 1), sales = moves('Sales / direct income', 'Credit', 'Sales and direct income', -1);
  const adjusted = r2(-of('Stock adjustment').reduce((t, a) => t + movement(ctx, a.code, p.from, p.to), 0));
  const through = r2(sum(closing, r => r.amount) - sum(opening$, r => r.amount) - adjusted);
  const rows = [...opening$, ...purchases, ...direct, ...sales, ...closing].filter(r => r.amount);
  if (through) rows.push(row(through > 0 ? 'Debit' : 'Credit', through > 0 ? 'Purchases' : 'Stock used', { name: through > 0 ? 'Stock bought directly into stock accounts' : 'Stock issued directly from stock accounts' }, Math.abs(through)));
  const total = side => sum(rows.filter(r => r.side === side), r => r.amount);
  return { rows, gross: r2(total('Credit') - total('Debit')), sales: sum(sales, r => r.amount), marked: [...ctx.accounts.values()].some(a => a.trading) };
}
const twoSided = p => [col('side', 'Side'), col('group', 'Head'), col('schedule', 'Schedule'), col('code', 'Code'), col('account', 'Account'), money('amount', `${p.from} to ${p.to}`)];
const balancing = (rows, amount, profit, loss) => { if (amount) rows.push({ side: amount > 0 ? 'Debit' : 'Credit', group: 'Balance', schedule: '', code: '', account: amount > 0 ? profit : loss, amount: r2(Math.abs(amount)), balancing: true }); };
function tradingAccount(ctx, p) {
  const t = tradingParts(ctx, p), rows = [...t.rows];
  balancing(rows, t.gross, 'Gross profit carried to Profit and Loss', 'Gross loss carried to Profit and Loss');
  return result(twoSided(p), rows, [{ label: 'Sales and direct income', value: t.sales, currency: true }, { label: t.gross < 0 ? 'Gross loss' : 'Gross profit', value: t.gross, currency: true }, { label: 'Gross margin %', value: pct(t.gross, t.sales) }],
    { notes: t.marked ? [] : ['No account is marked for the trading account yet. Edit the account in the Chart of accounts and choose its Trading account head.'], chart: { field: 'group', value: 'amount' } });
}
function profitLoss(ctx, p) {
  const t = tradingParts(ctx, p), rows = [];
  balancing(rows, -t.gross, 'Gross loss from Trading account', 'Gross profit from Trading account'); rows.forEach(r => { r.group = 'Trading result'; r.balancing = false; });
  for (const r of ieAmounts(ctx, p.from, p.to)) if (r.amount && !r.account.trading) rows.push({ side: r.account.nature === 'Income' ? 'Credit' : 'Debit', group: r.account.group || (r.account.nature === 'Income' ? 'Other income' : 'Expenses'), schedule: r.account.schedule || '', code: r.account.code, account: r.account.name, amount: r.amount });
  const total = side => sum(rows.filter(r => r.side === side), r => r.amount), net = r2(total('Credit') - total('Debit')), books = surplus(ctx, p.from, p.to);
  balancing(rows, net, 'Net profit (surplus)', 'Net loss (deficit)');
  return result(twoSided(p), rows, [{ label: t.gross < 0 ? 'Gross loss' : 'Gross profit', value: t.gross, currency: true }, { label: net < 0 ? 'Net loss' : 'Net profit', value: net, currency: true }, { label: 'Net margin %', value: pct(net, t.sales + sum(ieAmounts(ctx, p.from, p.to).filter(r => r.account.nature === 'Income' && !r.account.trading), r => r.amount)) }],
    { notes: Math.abs(net - books) >= 0.01 ? [`Net profit differs from the Income and Expenditure surplus by ${r2(net - books)}. Check the Trading account heads.`] : [], chart: { field: 'group', value: 'amount' } });
}
// Every account with its opening, movement and closing, for the chart of accounts drill-down.
function chartAccounts(ctx, p, input) {
  const filter = dimensionFilter(input), before = dayBefore(p.from), byAccount = new Map();
  for (const l of ctx.lines) if (l.date <= p.to && filter(l)) { const x = byAccount.get(l.account) || { open: 0, debit: 0, credit: 0, entries: 0 }; if (l.date <= before) x.open += l.debit - l.credit; else { x.debit += l.debit; x.credit += l.credit; x.entries++; } byAccount.set(l.account, x); }
  // Income and expenditure start at zero every financial year.
  const yearOpen = new Map(); for (const l of ctx.lines) if (l.date >= p.fyStart && l.date <= before && isIE(l.nature) && filter(l)) yearOpen.set(l.account, (yearOpen.get(l.account) || 0) + l.debit - l.credit);
  const rows = [...ctx.accounts.values()].map(a => {
    const x = byAccount.get(a.code) || { open: 0, debit: 0, credit: 0, entries: 0 }, open = r2(isIE(a.nature) ? yearOpen.get(a.code) || 0 : opening(a) + x.open), close = r2(open + x.debit - x.credit);
    return { nature: a.nature, group: a.group || a.nature, schedule: a.schedule || '', code: a.code, account: a.name, active: a.active || 'Yes', opening: Math.abs(open), openingdrcr: open < 0 ? 'Cr' : 'Dr', debit: r2(x.debit), credit: r2(x.credit), closing: Math.abs(close), drcr: close < 0 ? 'Cr' : 'Dr', balance: r2(natural(a, close)), entries: x.entries };
  }).sort((a, b) => contract.natures.indexOf(a.nature) - contract.natures.indexOf(b.nature) || a.group.localeCompare(b.group) || a.code.localeCompare(b.code, undefined, { numeric: true }));
  return result([col('nature', 'Nature'), col('group', 'Group'), col('schedule', 'Schedule'), col('code', 'Code'), col('account', 'Account'), money('opening', 'Opening'), col('openingdrcr', 'Dr / Cr'), money('debit', 'Debit'), money('credit', 'Credit'), money('closing', 'Closing'), col('drcr', 'Dr / Cr'), { field: 'entries', headerName: 'Entries', type: 'number' }], rows,
    [{ label: 'Accounts', value: rows.length }, { label: 'Used in this period', value: rows.filter(r => r.entries).length }, { label: 'Debit', value: sum(rows, r => r.debit), currency: true }, { label: 'Credit', value: sum(rows, r => r.credit), currency: true }], { chart: { field: 'nature', value: 'debit' } });
}
function trialBalance(ctx, p, input) {
  const filter = dimensionFilter(input), before = dayBefore(p.from);
  const rows = [...ctx.accounts.values()].map(a => {
    const open = balance(ctx, a.code, before, filter), lines = ctx.lines.filter(l => l.account === a.code && l.date >= p.from && l.date <= p.to && filter(l));
    const debit = sum(lines, l => l.debit), credit = sum(lines, l => l.credit), close = r2(open + debit - credit);
    return { code: a.code, account: a.name, nature: a.nature, openingdr: open > 0 ? open : 0, openingcr: open < 0 ? -open : 0, debit, credit, closingdr: close > 0 ? close : 0, closingcr: close < 0 ? -close : 0 };
  }).filter(r => r.openingdr || r.openingcr || r.debit || r.credit);
  const t = key => sum(rows, r => r[key]);
  return result([col('code', 'Code'), col('account', 'Account'), col('nature', 'Nature'), money('openingdr', 'Opening Dr'), money('openingcr', 'Opening Cr'), money('debit', 'Debit'), money('credit', 'Credit'), money('closingdr', 'Closing Dr'), money('closingcr', 'Closing Cr')], rows,
    [{ label: 'Opening Dr / Cr', value: `${t('openingdr')} / ${t('openingcr')}` }, { label: 'Period debit', value: t('debit'), currency: true }, { label: 'Period credit', value: t('credit'), currency: true }, { label: 'Closing Dr / Cr', value: `${t('closingdr')} / ${t('closingcr')}` }],
    { notes: Math.abs(t('closingdr') - t('closingcr')) >= 0.01 ? ['Closing debit and credit totals differ: account opening balances do not agree.'] : [] });
}
// Non-cash lines of vouchers that move cash, signed as cash received (+) or paid (-).
function cashCounterparts(ctx, p) {
  const byVoucher = new Map();
  for (const l of ctx.lines) if (l.date >= p.from && l.date <= p.to) { const list = byVoucher.get(l.voucherid) || []; list.push(l); byVoucher.set(l.voucherid, list); }
  const out = [];
  for (const lines of byVoucher.values()) {
    const cash = lines.filter(l => isCash(ctx.accounts.get(l.account)));
    if (!cash.length || cash.length === lines.length) continue;
    for (const l of lines) if (!isCash(ctx.accounts.get(l.account))) out.push({ ...l, cash: r2(l.credit - l.debit) });
  }
  return out;
}
const cashBalance = (ctx, upto) => r2([...ctx.accounts.values()].filter(isCash).reduce((t, a) => t + balance(ctx, a.code, upto), 0));
function receiptsPayments(ctx, p) {
  const openingCash = cashBalance(ctx, dayBefore(p.from)), closingCash = cashBalance(ctx, p.to), map = new Map();
  for (const l of cashCounterparts(ctx, p)) {
    const side = l.cash >= 0 ? 'Receipts' : 'Payments', key = side + l.account, row = map.get(key) || { side, code: l.account, account: l.accountname, amount: 0 };
    row.amount = r2(row.amount + Math.abs(l.cash)); map.set(key, row);
  }
  const rows = [{ side: 'Receipts', code: '', account: 'Opening cash and bank balance', amount: openingCash }, ...[...map.values()].sort((a, b) => a.side.localeCompare(b.side) || a.code.localeCompare(b.code)), { side: 'Payments', code: '', account: 'Closing cash and bank balance', amount: closingCash }];
  const receipts = sum(rows.filter(r => r.side === 'Receipts'), r => r.amount), payments = sum(rows.filter(r => r.side === 'Payments'), r => r.amount);
  return result([col('side', 'Side'), col('code', 'Code'), col('account', 'Head of account'), money('amount', 'Amount')], rows, [{ label: 'Opening cash and bank', value: openingCash, currency: true }, { label: 'Total receipts (incl. opening)', value: receipts, currency: true }, { label: 'Total payments (incl. closing)', value: payments, currency: true }, { label: 'Closing cash and bank', value: closingCash, currency: true }], { chart: { field: 'side', value: 'amount' } });
}
function cashFlow(ctx, p, input) {
  const method = input.method === 'Indirect' ? 'Indirect' : 'Direct', openingCash = cashBalance(ctx, dayBefore(p.from)), closingCash = cashBalance(ctx, p.to), rows = [];
  if (method === 'Direct') {
    const map = new Map();
    for (const l of cashCounterparts(ctx, p)) {
      const section = (ctx.accounts.get(l.account) || {}).cashflow || 'Operating', key = section + l.account, row = map.get(key) || { section, item: `${l.accountname} (${l.account})`, inflow: 0, outflow: 0, amount: 0 };
      if (l.cash >= 0) row.inflow = r2(row.inflow + l.cash); else row.outflow = r2(row.outflow - l.cash);
      row.amount = r2(row.inflow - row.outflow); map.set(key, row);
    }
    rows.push(...[...map.values()].sort((a, b) => ['Operating', 'Investing', 'Financing'].indexOf(a.section) - ['Operating', 'Investing', 'Financing'].indexOf(b.section)));
  } else {
    const inPeriod = l => l.date >= p.from && l.date <= p.to, byVoucher = new Map();
    for (const l of ctx.lines.filter(inPeriod)) byVoucher.set(l.voucherid, [...(byVoucher.get(l.voucherid) || []), l]);
    const nonCash = new Set([...byVoucher.entries()].filter(([, lines]) => !lines.some(l => isCash(ctx.accounts.get(l.account))) && lines.some(l => l.subtype === 'Depreciation')).map(([id]) => id));
    rows.push({ section: 'Operating', item: 'Surplus / (deficit) for the period', amount: surplus(ctx, p.from, p.to) });
    rows.push({ section: 'Operating', item: 'Add: depreciation and other non-cash items', amount: sum(ctx.lines.filter(l => inPeriod(l) && nonCash.has(l.voucherid) && isIE(l.nature)), l => l.debit - l.credit) });
    for (const a of ctx.accounts.values()) {
      if (isIE(a.nature) || isCash(a)) continue;
      const change = -sum(ctx.lines.filter(l => l.account === a.code && inPeriod(l) && !nonCash.has(l.voucherid)), l => l.debit - l.credit);
      if (!change) continue;
      const section = a.subtype === 'Fixed Asset' || a.subtype === 'Investment' ? 'Investing' : a.subtype === 'Loan' || a.nature === 'Capital Fund' ? 'Financing' : a.cashflow || 'Operating';
      rows.push({ section, item: `${change > 0 ? 'Decrease in asset / increase in liability' : 'Increase in asset / decrease in liability'}: ${a.name}`, amount: r2(change) });
    }
  }
  const net = sum(rows, r => r.amount);
  ['Operating', 'Investing', 'Financing'].forEach(section => rows.push({ section, item: `Net cash from ${section.toLowerCase()} activities`, amount: sum(rows.filter(r => r.section === section && !/^Net cash/.test(r.item)), r => r.amount), subtotal: true }));
  const notes = Math.abs(r2(openingCash + net) - closingCash) >= 0.01 ? [`Opening cash plus net flow (${r2(openingCash + net)}) does not equal closing cash (${closingCash}).`] : [];
  return result([col('section', 'Activity'), col('item', 'Item'), ...(method === 'Direct' ? [money('inflow', 'Inflow'), money('outflow', 'Outflow')] : []), money('amount', 'Net amount')], rows,
    [{ label: 'Method', value: method }, { label: 'Opening cash and bank', value: openingCash, currency: true }, { label: 'Net increase / (decrease)', value: net, currency: true }, { label: 'Closing cash and bank', value: closingCash, currency: true }], { notes });
}
function runningLedger(ctx, p, input, codes) {
  const filter = dimensionFilter(input), rows = [];
  for (const code of codes) {
    const account = ctx.accounts.get(code); if (!account) continue;
    let running = balance(ctx, code, dayBefore(p.from), filter);
    const lines = ctx.lines.filter(l => l.account === code && l.date >= p.from && l.date <= p.to && filter(l));
    if (!lines.length && !running) continue;
    rows.push({ account: `${account.name} (${code})`, date: p.from, voucherno: '', vouchertype: '', narration: 'Opening balance', party: '', debit: 0, credit: 0, balance: running, drcr: running >= 0 ? 'Dr' : 'Cr' });
    for (const l of lines) { running = r2(running + l.debit - l.credit); rows.push({ account: `${account.name} (${code})`, date: l.date, voucherno: l.voucherno, vouchertype: l.vouchertype, narration: l.narration, party: l.party || '', debit: l.debit, credit: l.credit, balance: Math.abs(running), drcr: running >= 0 ? 'Dr' : 'Cr' }); }
  }
  return result([col('account', 'Account'), col('date', 'Date'), col('voucherno', 'Voucher'), col('vouchertype', 'Type'), col('narration', 'Narration'), col('party', 'Party'), money('debit', 'Debit'), money('credit', 'Credit'), money('balance', 'Balance'), col('drcr', 'Dr / Cr')], rows,
    [{ label: 'Accounts', value: new Set(rows.map(r => r.account)).size }, { label: 'Debit', value: sum(rows, r => r.debit), currency: true }, { label: 'Credit', value: sum(rows, r => r.credit), currency: true }]);
}
function partyLedger(ctx, p, input) {
  const filter = dimensionFilter(input), rows = [], parties = input.party ? [input.party] : [...new Set(ctx.lines.filter(l => l.party).map(l => l.party))].sort();
  for (const code of parties) {
    const name = (ctx.parties.get(code) || {}).name || code, all = ctx.lines.filter(l => l.party === code && filter(l));
    let running = sum(all.filter(l => l.date < p.from), l => l.debit - l.credit);
    const lines = all.filter(l => l.date >= p.from && l.date <= p.to);
    if (!lines.length && !running) continue;
    rows.push({ party: `${name} (${code})`, date: p.from, voucherno: '', account: '', narration: 'Opening balance', debit: 0, credit: 0, balance: Math.abs(running), drcr: running >= 0 ? 'Dr' : 'Cr' });
    for (const l of lines) { running = r2(running + l.debit - l.credit); rows.push({ party: `${name} (${code})`, date: l.date, voucherno: l.voucherno, account: l.accountname, narration: l.narration, debit: l.debit, credit: l.credit, balance: Math.abs(running), drcr: running >= 0 ? 'Dr' : 'Cr' }); }
  }
  return result([col('party', 'Party'), col('date', 'Date'), col('voucherno', 'Voucher'), col('account', 'Account'), col('narration', 'Narration'), money('debit', 'Debit'), money('credit', 'Credit'), money('balance', 'Balance'), col('drcr', 'Dr / Cr')], rows, [{ label: 'Parties', value: new Set(rows.map(r => r.party)).size }, { label: 'Debit', value: sum(rows, r => r.debit), currency: true }, { label: 'Credit', value: sum(rows, r => r.credit), currency: true }]);
}
function dayBook(ctx, p, input) {
  const filter = dimensionFilter(input), rows = ctx.lines.filter(l => l.date >= p.from && l.date <= p.to && filter(l)).map(l => ({ date: l.date, voucherno: l.voucherno, vouchertype: l.vouchertype, code: l.account, account: l.accountname, party: l.party || '', narration: l.narration, debit: l.debit, credit: l.credit }));
  return result([col('date', 'Date'), col('voucherno', 'Voucher'), col('vouchertype', 'Type'), col('code', 'Code'), col('account', 'Account'), col('party', 'Party'), col('narration', 'Narration'), money('debit', 'Debit'), money('credit', 'Credit')], rows, [{ label: 'Vouchers', value: new Set(rows.map(r => r.vouchertype + r.voucherno)).size }, { label: 'Debit', value: sum(rows, r => r.debit), currency: true }, { label: 'Credit', value: sum(rows, r => r.credit), currency: true }], { chart: { field: 'vouchertype', value: 'debit' } });
}
function monthBook(ctx, p, input) {
  const filter = dimensionFilter(input), map = new Map();
  for (const l of ctx.lines.filter(l => l.date >= p.from && l.date <= p.to && filter(l))) {
    const key = l.date.slice(0, 7) + l.vouchertype, row = map.get(key) || { month: l.date.slice(0, 7), vouchertype: l.vouchertype, vouchers: new Set(), debit: 0, credit: 0 };
    row.vouchers.add(l.voucherid); row.debit = r2(row.debit + l.debit); row.credit = r2(row.credit + l.credit); map.set(key, row);
  }
  const rows = [...map.values()].map(r => ({ ...r, vouchers: r.vouchers.size })).sort((a, b) => a.month.localeCompare(b.month) || a.vouchertype.localeCompare(b.vouchertype));
  return result([col('month', 'Month'), col('vouchertype', 'Voucher type'), { field: 'vouchers', headerName: 'Vouchers', type: 'number' }, money('debit', 'Debit'), money('credit', 'Credit')], rows, [{ label: 'Months', value: new Set(rows.map(r => r.month)).size }, { label: 'Debit', value: sum(rows, r => r.debit), currency: true }], { chart: { field: 'month', value: 'debit' } });
}
function register(ctx, p, input, test) {
  const filter = dimensionFilter(input), rows = ctx.vouchers.filter(v => v.date >= p.from && v.date <= p.to && test(v)).map(v => {
    const lines = (v.lines || []).filter(filter);
    return { date: v.date, voucherno: v.voucherno, vouchertype: v.vouchertype, reference: v.reference || '', narration: v.narration || '', debitaccounts: [...new Set(lines.filter(l => Number(l.debit) > 0).map(l => l.account))].join(', '), creditaccounts: [...new Set(lines.filter(l => Number(l.credit) > 0).map(l => l.account))].join(', '), reversalof: v.reversalof || '', reversedby: v.reversedby || '', amount: sum(lines, l => l.debit) };
  }).filter(r => r.amount).sort((a, b) => a.date.localeCompare(b.date) || String(a.voucherno).localeCompare(String(b.voucherno), undefined, { numeric: true }));
  return result([col('date', 'Date'), col('voucherno', 'Voucher'), col('vouchertype', 'Type'), col('reference', 'Reference'), col('narration', 'Narration'), col('debitaccounts', 'Debit accounts'), col('creditaccounts', 'Credit accounts'), col('reversalof', 'Reverses'), col('reversedby', 'Reversed by'), money('amount', 'Amount')], rows, [{ label: 'Vouchers', value: rows.length }, { label: 'Amount', value: sum(rows, r => r.amount), currency: true }], { chart: { field: 'vouchertype', value: 'amount' } });
}
function scheduleStatements(ctx, p) {
  const rows = [...ctx.accounts.values()].map(a => ({ schedule: a.schedule || 'Unscheduled', statement: isIE(a.nature) ? 'Income & Expenditure' : 'Balance Sheet', nature: a.nature, group: a.group || a.nature, code: a.code, account: a.name, amount: r2(natural(a, isIE(a.nature) ? movement(ctx, a.code, p.fyStart, p.to) : balance(ctx, a.code, p.to))) })).filter(r => r.amount)
    .sort((a, b) => a.schedule.localeCompare(b.schedule, undefined, { numeric: true }) || a.code.localeCompare(b.code));
  return result([col('schedule', 'Schedule'), col('statement', 'Statement'), col('nature', 'Nature'), col('group', 'Group'), col('code', 'Code'), col('account', 'Account'), money('amount', 'Amount')], rows, [{ label: 'Schedules', value: new Set(rows.map(r => r.schedule)).size }], { chart: { field: 'schedule', value: 'amount' } });
}
function yearAmounts(ctx, fy) {
  const range = fyRange(fy);
  return new Map([...ctx.accounts.values()].map(a => [a.code, r2(natural(a, isIE(a.nature) ? movement(ctx, a.code, range.from, range.to) : balance(ctx, a.code, range.to)))]));
}
function comparative(ctx, p) {
  const prior = previousFY(p.financialyear), now = yearAmounts(ctx, p.financialyear), before = yearAmounts(ctx, prior);
  const rows = [...ctx.accounts.values()].map(a => { const current = now.get(a.code), previous = before.get(a.code); return { statement: isIE(a.nature) ? 'Income & Expenditure' : 'Balance Sheet', nature: a.nature, code: a.code, account: a.name, current, previous, change: r2(current - previous), changepct: previous ? pct(current - previous, Math.abs(previous)) : 0 }; }).filter(r => r.current || r.previous);
  return result([col('statement', 'Statement'), col('nature', 'Nature'), col('code', 'Code'), col('account', 'Account'), money('current', `${p.financialyear}`), money('previous', prior), money('change', 'Change'), { field: 'changepct', headerName: 'Change %', type: 'number' }], rows,
    [{ label: `Surplus ${p.financialyear}`, value: surplus(ctx, fyRange(p.financialyear).from, fyRange(p.financialyear).to), currency: true }, { label: `Surplus ${prior}`, value: surplus(ctx, fyRange(prior).from, fyRange(prior).to), currency: true }], { chart: { field: 'nature', value: 'change' } });
}
function periods(p, kind) {
  const out = [], start = new Date(p.from + 'T00:00:00Z'), end = p.to;
  if (kind === 'Annual') return [{ name: p.financialyear, from: p.from, to: p.to }];
  const step = kind === 'Quarterly' ? 3 : 1;
  let cursor = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 1));
  while (cursor.toISOString().slice(0, 10) <= end) {
    const next = new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + step, 1)), last = new Date(next.getTime() - 86400000).toISOString().slice(0, 10), first = cursor.toISOString().slice(0, 10);
    out.push({ name: step === 1 ? first.slice(0, 7) : `Q${Math.floor(((cursor.getUTCMonth() + 9) % 12) / 3) + 1} ${fyOf(first)}`, from: first < p.from ? p.from : first, to: last > end ? end : last });
    cursor = next;
  }
  return out;
}
function periodic(ctx, p, input) {
  const kind = ['Monthly', 'Quarterly', 'Annual'].includes(input.period) ? input.period : 'Monthly', filter = dimensionFilter(input), rows = [];
  for (const span of periods(p, kind)) {
    for (const r of ieAmounts(ctx, span.from, span.to, filter)) if (r.amount) rows.push({ period: span.name, nature: r.account.nature, code: r.account.code, account: r.account.name, amount: r.amount });
    rows.push({ period: span.name, nature: 'Surplus', code: '', account: 'Surplus / (deficit)', amount: surplus(ctx, span.from, span.to, filter) });
  }
  return result([col('period', 'Period'), col('nature', 'Nature'), col('code', 'Code'), col('account', 'Account'), money('amount', 'Amount')], rows, [{ label: 'Frequency', value: kind }, { label: 'Surplus for range', value: surplus(ctx, p.from, p.to, filter), currency: true }], { chart: { field: 'period', value: 'amount', filter: { nature: 'Surplus' } } });
}
function ratios(ctx, p) {
  const bal = test => r2([...ctx.accounts.values()].filter(test).reduce((t, a) => t + natural(a, balance(ctx, a.code, p.to)), 0));
  const flow = (test, from, to) => r2([...ctx.accounts.values()].filter(test).reduce((t, a) => t + natural(a, movement(ctx, a.code, from, to)), 0));
  const cash = bal(isCash), currentAssets = r2(cash + bal(a => a.nature === 'Asset' && a.subtype === 'Current Asset')), currentLiabilities = bal(a => a.nature === 'Liability' && a.subtype === 'Current Liability');
  const loans = bal(a => a.subtype === 'Loan'), fund = r2(bal(a => a.nature === 'Capital Fund') + surplus(ctx, '0000-01-01', p.to)), assets = bal(a => a.nature === 'Asset'), fixed = bal(a => a.subtype === 'Fixed Asset');
  const income = flow(a => a.nature === 'Income', p.from, p.to), expenditure = flow(a => a.nature === 'Expenditure', p.from, p.to), salary = flow(a => a.nature === 'Expenditure' && a.subtype === 'Salary', p.from, p.to);
  const prior = fyRange(previousFY(p.financialyear)), priorIncome = flow(a => a.nature === 'Income', prior.from, prior.to), priorExp = flow(a => a.nature === 'Expenditure', prior.from, prior.to);
  const ratio = (a, b) => (b ? r2(a / b) : 0);
  const rows = [
    { group: 'Liquidity', kpi: 'Current ratio', value: ratio(currentAssets, currentLiabilities), formula: 'Current assets incl. cash and bank / current liabilities' },
    { group: 'Liquidity', kpi: 'Cash ratio', value: ratio(cash, currentLiabilities), formula: 'Cash and bank / current liabilities' },
    { group: 'Solvency', kpi: 'Debt to capital fund', value: ratio(loans, fund), formula: 'Loan accounts / (capital fund + accumulated surplus)' },
    { group: 'Solvency', kpi: 'Fixed assets to total assets %', value: pct(fixed, assets), formula: 'Fixed asset accounts / all asset accounts' },
    { group: 'Performance', kpi: 'Surplus margin %', value: pct(income - expenditure, income), formula: '(Income - expenditure) / income' },
    { group: 'Performance', kpi: 'Expenditure to income %', value: pct(expenditure, income), formula: 'Expenditure / income' },
    { group: 'Performance', kpi: 'Salary cost to income %', value: pct(salary, income), formula: 'Salary sub type expenditure / income' },
    { group: 'Growth', kpi: 'Income growth % vs previous year', value: priorIncome ? pct(income - priorIncome, priorIncome) : 0, formula: 'Income this range vs previous financial year' },
    { group: 'Growth', kpi: 'Expenditure growth % vs previous year', value: priorExp ? pct(expenditure - priorExp, priorExp) : 0, formula: 'Expenditure this range vs previous financial year' }
  ];
  return result([col('group', 'Group'), col('kpi', 'Ratio / KPI'), { field: 'value', headerName: 'Value', type: 'number' }, col('formula', 'How it is calculated')], rows, [{ label: 'Income', value: income, currency: true }, { label: 'Expenditure', value: expenditure, currency: true }, { label: 'Cash and bank', value: cash, currency: true }], { chart: { field: 'kpi', value: 'value' } });
}
function auditRows(ctx, p, test) {
  return (ctx.audit || []).filter(a => { const day = new Date(a.date).toISOString().slice(0, 10); return day >= p.from && day <= p.to && test(a); }).map(a => ({ date: new Date(a.date).toISOString().replace('T', ' ').slice(0, 19), actor: a.actor, module: a.module || '', kind: a.kind, action: a.action, record: a.label || String(a.recordid || ''), reason: a.reason || '', beforeamount: a.beforeamount ?? '', afteramount: a.afteramount ?? '' }));
}
function auditTrail(ctx, p) {
  const rows = auditRows(ctx, p, () => true);
  return result([col('date', 'Date and time'), col('actor', 'User'), col('module', 'Module'), col('kind', 'Record type'), col('action', 'Action'), col('record', 'Record'), col('reason', 'Reason')], rows, [{ label: 'Activities', value: rows.length }, { label: 'Users', value: new Set(rows.map(r => r.actor)).size }], { chart: { field: 'action', value: 'count' } });
}
function voucherModifications(ctx, p) {
  const rows = auditRows(ctx, p, a => a.kind === 'voucher' && ['Modify', 'Delete', 'Reverse'].includes(a.action));
  return result([col('date', 'Date and time'), col('actor', 'User'), col('action', 'Action'), col('record', 'Voucher'), money('beforeamount', 'Amount before'), money('afteramount', 'Amount after'), col('reason', 'Reason')], rows, [{ label: 'Modified', value: rows.filter(r => r.action === 'Modify').length }, { label: 'Deleted', value: rows.filter(r => r.action === 'Delete').length }, { label: 'Reversed', value: rows.filter(r => r.action === 'Reverse').length }], { chart: { field: 'action', value: 'count' } });
}

// ---------- Budgeting & Budgetary Control ----------
function budgetRows(ctx, p, input, { approvedOnly = true } = {}) {
  const range = fyRange(p.financialyear), filter = dimensionFilter(input);
  return (ctx.budgets || []).filter(b => b.financialyear === p.financialyear && (!approvedOnly || b.status === 'Approved') && filter(b)).map(b => {
    const account = ctx.accounts.get(b.account) || {}, income = account.nature === 'Income';
    const revisions = (ctx.revisions || []).filter(r => r.budget === String(b._id));
    const approved = sum(revisions.filter(r => r.status === 'Approved'), r => r.change), pending = sum(revisions.filter(r => r.status === 'Pending' || r.status === 'Submitted'), r => r.change);
    const match = x => x.account === b.account && (!b.department || x.department === b.department) && (!b.costcentre || x.costcentre === b.costcentre) && (!b.project || x.project === b.project);
    const actual = sum(ctx.lines.filter(l => match(l) && l.date >= range.from && l.date <= range.to && l.date <= p.to), l => (income ? l.credit - l.debit : l.debit - l.credit));
    const committed = income ? 0 : sum((ctx.commitments || []).filter(c => c.financialyear === b.financialyear && c.status !== 'Closed' && match(c)), c => Math.max(Number(c.amount || 0) - Number(c.settled || 0), 0));
    const original = r2(b.amount), revised = r2(original + approved), variance = r2(income ? actual - revised : revised - actual);
    return { budgetid: String(b._id), financialyear: b.financialyear, department: b.department || '', costcentre: b.costcentre || '', project: b.project || '', code: b.account, account: account.name || b.account, headtype: income ? 'Income' : 'Expenditure', budgettype: b.budgettype || 'Revenue', status: b.status || 'Draft', phasing: b.phasing || 'Even', original, approvedrevisions: approved, pendingrevisions: pending, revised, actual, committed, available: r2(revised - actual), uncommitted: r2(revised - actual - committed), utilisation: pct(actual, revised), variance, variancepct: pct(variance, revised) };
  });
}
const budgetCols = { department: col('department', 'Department'), costcentre: col('costcentre', 'Cost centre'), project: col('project', 'Project'), code: col('code', 'Code'), account: col('account', 'Account'), headtype: col('headtype', 'Head'), budgettype: col('budgettype', 'Budget type'), status: col('status', 'Status'), original: money('original', 'Original budget'), approvedrevisions: money('approvedrevisions', 'Approved revisions'), pendingrevisions: money('pendingrevisions', 'Pending revisions'), revised: money('revised', 'Revised budget'), actual: money('actual', 'Actual'), committed: money('committed', 'Committed (open POs)'), available: money('available', 'Available (revised - actual)'), uncommitted: money('uncommitted', 'Uncommitted'), utilisation: { field: 'utilisation', headerName: 'Utilisation %', type: 'number' }, variance: money('variance', 'Variance (+ favourable)'), variancepct: { field: 'variancepct', headerName: 'Variance %', type: 'number' }, flag: col('flag', 'Flag') };
const pickCols = keys => keys.map(k => budgetCols[k]);
const dims = ['department', 'costcentre', 'project', 'code', 'account'];
function groupBudget(rows, key) {
  const map = new Map();
  for (const r of rows) { const name = r[key] || 'Not specified', g = map.get(name) || { [key]: name, revised: 0, actual: 0, committed: 0 }; g.revised = r2(g.revised + r.revised); g.actual = r2(g.actual + r.actual); g.committed = r2(g.committed + r.committed); map.set(name, g); }
  return [...map.values()].map(g => ({ ...g, available: r2(g.revised - g.actual), uncommitted: r2(g.revised - g.actual - g.committed), utilisation: pct(g.actual, g.revised) }));
}
const budgetTotals = rows => [{ label: 'Revised budget', value: sum(rows, r => r.revised), currency: true }, { label: 'Actual', value: sum(rows, r => r.actual), currency: true }, { label: 'Committed', value: sum(rows, r => r.committed), currency: true }, { label: 'Utilisation %', value: pct(sum(rows, r => r.actual), sum(rows, r => r.revised)) }];
function phase(row, span, range) {
  const months = [];
  for (let d = new Date(span.from + 'T00:00:00Z'); d.toISOString().slice(0, 10) <= span.to; d = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1))) months.push((d.getUTCMonth() + 9) % 12);
  const parts = String(row.phasing || '').split(',').map(Number);
  const weights = parts.length === 12 && parts.every(n => n >= 0) && Math.abs(parts.reduce((a, b) => a + b, 0) - 100) < 0.01 ? parts : Array(12).fill(100 / 12);
  return r2(row.revised * [...new Set(months)].reduce((t, m) => t + weights[m], 0) / 100);
}
function budgetReport(ctx, p, input, view) {
  if (view === 'annual-budget') {
    const rows = budgetRows(ctx, p, input, { approvedOnly: false });
    return result(pickCols([...dims, 'budgettype', 'headtype', 'status', 'original']), rows, [{ label: 'Budget lines', value: rows.length }, { label: 'Approved budget', value: sum(rows.filter(r => r.status === 'Approved'), r => r.original), currency: true }, { label: 'Awaiting approval', value: sum(rows.filter(r => r.status !== 'Approved' && r.status !== 'Rejected'), r => r.original), currency: true }], { chart: { field: 'department', value: 'original' } });
  }
  if (view === 'committed-expenditure') {
    const budgets = budgetRows(ctx, p, input), rows = (ctx.commitments || []).filter(c => c.financialyear === p.financialyear && dimensionFilter(input)(c)).map(c => {
      const open = c.status === 'Closed' ? 0 : r2(Math.max(Number(c.amount || 0) - Number(c.settled || 0), 0));
      const budget = budgets.find(b => b.code === c.account && (!b.department || b.department === c.department) && (!b.costcentre || b.costcentre === c.costcentre) && (!b.project || b.project === c.project));
      return { pono: c.pono, podate: c.podate, vendor: c.vendor || '', department: c.department || '', costcentre: c.costcentre || '', project: c.project || '', code: c.account, account: (ctx.accounts.get(c.account) || {}).name || c.account, amount: r2(c.amount), settled: r2(c.settled), open, status: c.status || 'Open', uncommitted: budget ? budget.uncommitted : 0 };
    });
    return result([col('pono', 'PO number'), col('podate', 'PO date'), col('vendor', 'Vendor'), ...dims.map(k => budgetCols[k]), money('amount', 'PO amount'), money('settled', 'Settled'), money('open', 'Open commitment'), col('status', 'Status'), money('uncommitted', 'Budget uncommitted after POs')], rows, [{ label: 'POs', value: rows.length }, { label: 'Open commitment', value: sum(rows, r => r.open), currency: true }, { label: 'Settled', value: sum(rows, r => r.settled), currency: true }], { chart: { field: 'department', value: 'open' } });
  }
  if (view === 'approval-history') {
    const rows = auditRows(ctx, { from: '0000-01-01', to: '9999-12-31' }, a => (a.kind === 'budget' || a.kind === 'revision') && (!a.financialyear || a.financialyear === p.financialyear));
    return result([col('date', 'Date and time'), col('actor', 'User'), col('kind', 'Record type'), col('action', 'Action'), col('record', 'Budget line'), money('beforeamount', 'Amount before'), money('afteramount', 'Amount after'), col('reason', 'Reason / remarks')], rows, [{ label: 'Events', value: rows.length }, { label: 'Approvals', value: rows.filter(r => r.action === 'Approve').length }, { label: 'Rejections', value: rows.filter(r => r.action === 'Reject').length }], { chart: { field: 'action', value: 'count' } });
  }
  if (view === 'performance') {
    const kind = input.period === 'Quarterly' ? 'Quarterly' : 'Monthly', range = fyRange(p.financialyear), spans = periods({ ...p, from: range.from, to: range.to }, kind), budgets = budgetRows(ctx, { ...p, to: range.to }, input), rows = [];
    let cumBudget = 0, cumActual = 0;
    for (const span of spans) {
      const budget = sum(budgets.filter(b => b.headtype === 'Expenditure'), b => phase(b, span, range));
      const actual = sum(budgets.filter(b => b.headtype === 'Expenditure'), b => sum(ctx.lines.filter(l => l.account === b.code && (!b.department || l.department === b.department) && (!b.costcentre || l.costcentre === b.costcentre) && (!b.project || l.project === b.project) && l.date >= span.from && l.date <= span.to), l => l.debit - l.credit));
      cumBudget = r2(cumBudget + budget); cumActual = r2(cumActual + actual);
      rows.push({ period: span.name, budget, actual, variance: r2(budget - actual), utilisation: pct(actual, budget), cumulativebudget: cumBudget, cumulativeactual: cumActual });
    }
    return result([col('period', 'Period'), money('budget', 'Phased budget'), money('actual', 'Actual'), money('variance', 'Variance'), { field: 'utilisation', headerName: 'Utilisation %', type: 'number' }, money('cumulativebudget', 'Cumulative budget'), money('cumulativeactual', 'Cumulative actual')], rows, [{ label: 'Frequency', value: kind }, { label: 'Expenditure budget', value: cumBudget, currency: true }, { label: 'Actual', value: cumActual, currency: true }], { chart: { field: 'period', value: 'actual' }, notes: ['Expenditure budgets are phased evenly unless a budget line has 12 phasing percentages (April to March).'] });
  }
  const rows = budgetRows(ctx, p, input);
  if (view === 'revised-budget') return result(pickCols([...dims, 'budgettype', 'original', 'approvedrevisions', 'pendingrevisions', 'revised']), rows, [{ label: 'Original', value: sum(rows, r => r.original), currency: true }, { label: 'Approved revisions', value: sum(rows, r => r.approvedrevisions), currency: true }, { label: 'Revised', value: sum(rows, r => r.revised), currency: true }], { chart: { field: 'department', value: 'revised' } });
  if (view === 'budget-vs-actual') return result(pickCols([...dims, 'headtype', 'revised', 'actual', 'variance', 'variancepct']), rows, budgetTotals(rows), { chart: { field: 'headtype', value: 'actual' } });
  if (view === 'utilisation') return result(pickCols([...dims, 'revised', 'actual', 'utilisation']), rows.filter(r => r.headtype === 'Expenditure'), budgetTotals(rows.filter(r => r.headtype === 'Expenditure')), { chart: { field: 'account', value: 'utilisation' } });
  if (view === 'available-budget') return result(pickCols([...dims, 'revised', 'actual', 'available']), rows.filter(r => r.headtype === 'Expenditure'), [{ label: 'Available', value: sum(rows.filter(r => r.headtype === 'Expenditure'), r => r.available), currency: true }, { label: 'Overspent lines', value: rows.filter(r => r.headtype === 'Expenditure' && r.available < 0).length }], { chart: { field: 'department', value: 'available' } });
  if (view === 'uncommitted-budget') return result(pickCols([...dims, 'revised', 'actual', 'committed', 'uncommitted']), rows.filter(r => r.headtype === 'Expenditure'), [{ label: 'Uncommitted', value: sum(rows.filter(r => r.headtype === 'Expenditure'), r => r.uncommitted), currency: true }, { label: 'Over-committed lines', value: rows.filter(r => r.headtype === 'Expenditure' && r.uncommitted < 0).length }], { chart: { field: 'department', value: 'uncommitted' } });
  if (view === 'variance-analysis') {
    const threshold = Number(input.threshold) > 0 ? Number(input.threshold) : 10;
    const flagged = rows.map(r => ({ ...r, flag: Math.abs(r.variancepct) <= threshold ? 'Within threshold' : r.variance >= 0 ? 'Favourable' : 'Unfavourable' }));
    return result(pickCols([...dims, 'headtype', 'revised', 'actual', 'variance', 'variancepct', 'flag']), flagged, [{ label: 'Threshold %', value: threshold }, { label: 'Unfavourable lines', value: flagged.filter(r => r.flag === 'Unfavourable').length }, { label: 'Favourable lines', value: flagged.filter(r => r.flag === 'Favourable').length }], { chart: { field: 'flag', value: 'count' } });
  }
  if (view === 'capital-revenue') {
    const map = new Map();
    for (const r of rows) { const key = r.budgettype + r.headtype, g = map.get(key) || { budgettype: r.budgettype, headtype: r.headtype, revised: 0, actual: 0, committed: 0 }; g.revised = r2(g.revised + r.revised); g.actual = r2(g.actual + r.actual); g.committed = r2(g.committed + r.committed); map.set(key, g); }
    const grouped = [...map.values()].map(g => ({ ...g, available: r2(g.revised - g.actual), utilisation: pct(g.actual, g.revised) }));
    return result(pickCols(['budgettype', 'headtype', 'revised', 'actual', 'committed', 'available', 'utilisation']), grouped, budgetTotals(rows), { chart: { field: 'budgettype', value: 'actual' } });
  }
  if (view === 'department-utilisation' || view === 'project-utilisation') {
    const key = view === 'department-utilisation' ? 'department' : 'project', grouped = groupBudget(rows.filter(r => r.headtype === 'Expenditure' && (key === 'department' || r.project)), key);
    return result(pickCols([key, 'revised', 'actual', 'committed', 'available', 'uncommitted', 'utilisation']), grouped, budgetTotals(grouped), { chart: { field: key, value: 'utilisation' } });
  }
  throw Error('Unknown budget report');
}

// ---------- Cost Accounting & Cost Centres ----------
function costLines(ctx, p, input) {
  const filter = dimensionFilter(input);
  return ctx.lines.filter(l => isIE(l.nature) && l.date >= p.from && l.date <= p.to && filter(l)).map(l => ({ ...l, amount: r2(l.nature === 'Income' ? l.credit - l.debit : l.debit - l.credit) }));
}
function grouped(lines, keys) {
  const map = new Map();
  for (const l of lines) {
    const id = keys.map(k => l[k] || 'Not specified').join('|'), g = map.get(id) || { ...Object.fromEntries(keys.map(k => [k, l[k] || 'Not specified'])), income: 0, expenditure: 0 };
    if (l.nature === 'Income') g.income = r2(g.income + l.amount); else g.expenditure = r2(g.expenditure + l.amount);
    map.set(id, g);
  }
  return [...map.values()].map(g => ({ ...g, surplus: r2(g.income - g.expenditure) }));
}
const strengthOf = (ctx, fy, test) => sum((ctx.strengths || []).filter(s => s.financialyear === fy && test(s)), s => s.students);
function programmeCosts(ctx, p, input) {
  const lines = costLines(ctx, p, input), programmes = [...new Set([...(ctx.strengths || []).filter(s => s.financialyear === p.financialyear).map(s => s.program), ...lines.filter(l => l.program).map(l => l.program)])].filter(Boolean).sort();
  const total = strengthOf(ctx, p.financialyear, () => true), pool = sum(lines.filter(l => l.nature === 'Expenditure' && !l.program), l => l.amount);
  return programmes.map(program => {
    const own = lines.filter(l => l.program === program), students = strengthOf(ctx, p.financialyear, s => s.program === program);
    const income = sum(own.filter(l => l.nature === 'Income'), l => l.amount), direct = sum(own.filter(l => l.nature === 'Expenditure'), l => l.amount), apportioned = total ? r2(pool * students / total) : 0, cost = r2(direct + apportioned);
    return { program, students, income, directcost: direct, apportionedcost: apportioned, totalcost: cost, surplus: r2(income - cost), margin: pct(income - cost, income), costperstudent: students ? r2(cost / students) : 0, revenueperstudent: students ? r2(income / students) : 0 };
  });
}
function costReport(ctx, p, input, view) {
  const lines = costLines(ctx, p, input), exp = lines.filter(l => l.nature === 'Expenditure');
  const ieCols = [money('income', 'Income'), money('expenditure', 'Expenditure'), money('surplus', 'Surplus / (deficit)')];
  const ieTotals = rows => [{ label: 'Income', value: sum(rows, r => r.income), currency: true }, { label: 'Expenditure', value: sum(rows, r => r.expenditure), currency: true }, { label: 'Surplus', value: sum(rows, r => r.surplus), currency: true }];
  const expenseBy = (key, labelText) => { const rows = grouped(exp, [key]).map(r => ({ [key]: r[key], expenditure: r.expenditure, share: pct(r.expenditure, sum(exp, l => l.amount)) })); return result([col(key, labelText), money('expenditure', 'Expenditure'), { field: 'share', headerName: 'Share %', type: 'number' }], rows, [{ label: 'Expenditure', value: sum(rows, r => r.expenditure), currency: true }, { label: labelText + ' groups', value: rows.length }], { chart: { field: key, value: 'expenditure' } }); };
  if (view === 'costcentre-ie') {
    const rows = grouped(lines, ['costcentre']).map(r => ({ ...r, name: (ctx.costcentres.get(r.costcentre) || {}).name || '' }));
    return result([col('costcentre', 'Cost centre'), col('name', 'Name'), ...ieCols], rows, ieTotals(rows), { chart: { field: 'costcentre', value: 'expenditure' } });
  }
  if (view === 'department-cost') {
    const rows = grouped(lines, ['department']).map(r => { const d = exp.filter(l => (l.department || 'Not specified') === r.department); return { ...r, direct: sum(d.filter(l => l.costnature === 'Direct'), l => l.amount), indirect: sum(d.filter(l => l.costnature === 'Indirect'), l => l.amount) }; });
    return result([col('department', 'Department'), money('direct', 'Direct cost'), money('indirect', 'Indirect cost'), ...ieCols], rows, ieTotals(rows), { chart: { field: 'department', value: 'expenditure' } });
  }
  if (view === 'course-cost') {
    const rows = grouped(lines.filter(l => l.course), ['program', 'course']).map(r => { const students = strengthOf(ctx, p.financialyear, s => s.program === r.program && s.course === r.course); return { ...r, students, costperstudent: students ? r2(r.expenditure / students) : 0 }; });
    return result([col('program', 'Programme'), col('course', 'Course'), { field: 'students', headerName: 'Students', type: 'number' }, ...ieCols, money('costperstudent', 'Cost per student')], rows, ieTotals(rows), { chart: { field: 'course', value: 'expenditure' }, notes: ['Only voucher lines tagged with a course are included. Students come from Student strength for the financial year.'] });
  }
  if (view === 'programme-surplus' || view === 'cost-per-student' || view === 'revenue-per-student') {
    const rows = programmeCosts(ctx, p, input), notes = ['Expenditure lines without a programme are apportioned to programmes in proportion to student strength.'];
    if (view === 'programme-surplus') return result([col('program', 'Programme'), { field: 'students', headerName: 'Students', type: 'number' }, money('income', 'Income'), money('directcost', 'Direct cost'), money('apportionedcost', 'Apportioned cost'), money('totalcost', 'Total cost'), money('surplus', 'Surplus / (deficit)'), { field: 'margin', headerName: 'Margin %', type: 'number' }], rows, [{ label: 'Income', value: sum(rows, r => r.income), currency: true }, { label: 'Total cost', value: sum(rows, r => r.totalcost), currency: true }, { label: 'Surplus', value: sum(rows, r => r.surplus), currency: true }], { chart: { field: 'program', value: 'surplus' }, notes });
    const key = view === 'cost-per-student' ? 'costperstudent' : 'revenueperstudent', students = sum(rows, r => r.students);
    return result([col('program', 'Programme'), { field: 'students', headerName: 'Students', type: 'number' }, view === 'cost-per-student' ? money('totalcost', 'Total cost') : money('income', 'Income'), money(key, view === 'cost-per-student' ? 'Cost per student' : 'Revenue per student')], rows, [{ label: 'Students', value: students }, { label: 'Institution average', value: students ? r2(sum(rows, r => (view === 'cost-per-student' ? r.totalcost : r.income)) / students) : 0, currency: true }], { chart: { field: 'program', value: key }, notes });
  }
  if (view === 'category-expenditure') return expenseBy('costcategory', 'Cost category');
  if (view === 'direct-indirect') return expenseBy('costnature', 'Direct / indirect');
  if (view === 'fixed-variable') return expenseBy('behaviour', 'Fixed / variable');
  if (view === 'employee-cost') {
    const salary = exp.filter(l => l.subtype === 'Salary'), rows = grouped(salary, ['department']).map(r => ({ department: r.department, salary: r.expenditure, totalcost: sum(exp.filter(l => (l.department || 'Not specified') === r.department), l => l.amount) })).map(r => ({ ...r, share: pct(r.salary, r.totalcost) }));
    return result([col('department', 'Department'), money('salary', 'Employee / salary cost'), money('totalcost', 'Total department cost'), { field: 'share', headerName: 'Salary share %', type: 'number' }], rows, [{ label: 'Salary cost', value: sum(rows, r => r.salary), currency: true }, { label: 'Share of all cost %', value: pct(sum(rows, r => r.salary), sum(exp, l => l.amount)) }], { chart: { field: 'department', value: 'salary' }, notes: ['Employee cost uses expenditure accounts whose sub type is Salary.'] });
  }
  if (view === 'allocation-apportionment') {
    const rows = [];
    for (const rule of (ctx.allocations || []).filter(a => a.financialyear === p.financialyear)) {
      const pool = sum(exp.filter(l => l.costcentre === rule.source && (!rule.costcategory || l.costcategory === rule.costcategory)), l => l.amount);
      for (const target of parseTargets(rule.targets)) rows.push({ rule: rule.name, basis: rule.basis, source: rule.source, target: target.code, targetname: (ctx.costcentres.get(target.code) || {}).name || '', percent: target.percent, pool, amount: r2(pool * target.percent / 100) });
    }
    return result([col('rule', 'Rule'), col('basis', 'Basis'), col('source', 'Source cost centre'), col('target', 'Target cost centre'), col('targetname', 'Target name'), { field: 'percent', headerName: 'Percent', type: 'number' }, money('pool', 'Source cost pool'), money('amount', 'Apportioned amount')], rows, [{ label: 'Rules', value: new Set(rows.map(r => r.rule)).size }, { label: 'Apportioned', value: sum(rows, r => r.amount), currency: true }], { chart: { field: 'target', value: 'amount' } });
  }
  if (view === 'campus-activity') {
    const rows = grouped(lines, ['campus', 'activity']);
    return result([col('campus', 'Campus'), col('activity', 'Activity'), ...ieCols], rows, ieTotals(rows), { chart: { field: 'campus', value: 'expenditure' } });
  }
  if (view === 'unit-contribution') {
    const rows = grouped(lines, ['unit']).map(r => { const own = exp.filter(l => (l.unit || 'Not specified') === r.unit), variable = sum(own.filter(l => l.behaviour === 'Variable'), l => l.amount), fixed = r2(r.expenditure - variable), contribution = r2(r.income - variable); return { unit: r.unit, revenue: r.income, variablecost: variable, contribution, contributionmargin: pct(contribution, r.income), fixedcost: fixed, profit: r2(contribution - fixed) }; });
    return result([col('unit', 'Unit'), money('revenue', 'Revenue'), money('variablecost', 'Variable cost'), money('contribution', 'Contribution'), { field: 'contributionmargin', headerName: 'Contribution margin %', type: 'number' }, money('fixedcost', 'Fixed and unclassified cost'), money('profit', 'Surplus / (deficit)')], rows, [{ label: 'Revenue', value: sum(rows, r => r.revenue), currency: true }, { label: 'Contribution', value: sum(rows, r => r.contribution), currency: true }, { label: 'Surplus', value: sum(rows, r => r.profit), currency: true }], { chart: { field: 'unit', value: 'contribution' } });
  }
  throw Error('Unknown cost report');
}
function parseTargets(value) {
  const targets = String(value || '').split(',').map(part => part.trim()).filter(Boolean).map(part => { const [code, percent] = part.split(':').map(x => x.trim()); return { code, percent: Number(percent) }; });
  if (!targets.length || targets.some(t => !t.code || !(t.percent > 0))) throw Error('Targets must look like CC01:40, CC02:60');
  if (Math.abs(targets.reduce((t, x) => t + x.percent, 0) - 100) > 0.01) throw Error('Target percentages must add up to 100');
  return targets;
}

const faReports = {
  'trading-account': tradingAccount, 'profit-loss': profitLoss, 'chart-accounts': chartAccounts,
  'balance-sheet': balanceSheet, 'income-expenditure': incomeExpenditure, 'trial-balance': trialBalance, 'receipts-payments': receiptsPayments, 'cash-flow': cashFlow,
  'general-ledger': (ctx, p, input) => runningLedger(ctx, p, input, input.account ? [input.account] : [...ctx.accounts.keys()].sort()),
  'party-ledger': partyLedger, 'day-book': dayBook, 'month-book': monthBook,
  'journal-register': (ctx, p, i) => register(ctx, p, i, v => v.vouchertype === 'Journal' && !v.reversalof),
  'reverse-journal-register': (ctx, p, i) => register(ctx, p, i, v => Boolean(v.reversalof || v.reversedby)),
  'payment-register': (ctx, p, i) => register(ctx, p, i, v => v.vouchertype === 'Payment'), 'receipt-register': (ctx, p, i) => register(ctx, p, i, v => v.vouchertype === 'Receipt'),
  'contra-adjustment-register': (ctx, p, i) => register(ctx, p, i, v => v.vouchertype === 'Contra' || v.vouchertype === 'Adjustment'),
  'bank-book': (ctx, p, i) => runningLedger(ctx, p, i, i.account ? [i.account] : [...ctx.accounts.values()].filter(a => a.subtype === 'Bank').map(a => a.code)),
  'cash-book': (ctx, p, i) => runningLedger(ctx, p, i, i.account ? [i.account] : [...ctx.accounts.values()].filter(a => a.subtype === 'Cash').map(a => a.code)),
  'schedule-statements': scheduleStatements, 'comparative-statements': comparative, 'periodic-statements': periodic, 'ratios-kpi': ratios, 'audit-trail': auditTrail, 'voucher-modifications': voucherModifications
};

function report(module, view, data, input = {}) {
  const definition = contract.view(module, view);
  if (!definition || !definition.report) throw Error('Unknown report');
  const p = period(input), ctx = context(data);
  const out = module === 'fa' ? faReports[view](ctx, p, input) : module === 'budget' ? budgetReport(ctx, p, input, view) : costReport(ctx, p, input, view);
  return { title: definition.title, period: p, notes: [], ...out };
}

// Voucher validation shared by save, import and reversal.
function validateVoucher(voucher, accounts) {
  const lines = (voucher.lines || []).filter(l => l && (l.account || Number(l.debit) || Number(l.credit)));
  if (!contract.voucherTypes.includes(voucher.vouchertype)) throw Error('Choose a voucher type');
  if (!validDay(voucher.date)) throw Error('Enter a valid voucher date');
  if (lines.length < 2) throw Error('A voucher needs at least two lines');
  const map = new Map(accounts.map(a => [a.code, a]));
  lines.forEach((l, i) => {
    const debit = Number(l.debit || 0), credit = Number(l.credit || 0), account = map.get(l.account);
    if (!account) throw Error(`Line ${i + 1}: account ${l.account || '(blank)'} is not in the chart of accounts`);
    if (account.active === 'No') throw Error(`Line ${i + 1}: account ${l.account} is inactive`);
    if (debit < 0 || credit < 0 || (debit > 0) === (credit > 0)) throw Error(`Line ${i + 1}: enter either a debit or a credit, not both`);
  });
  const debit = sum(lines, l => l.debit), credit = sum(lines, l => l.credit);
  if (debit !== credit) throw Error(`Debits (${debit}) and credits (${credit}) must be equal`);
  const cashLines = lines.filter(l => isCash(map.get(l.account)));
  if ((voucher.vouchertype === 'Payment' || voucher.vouchertype === 'Receipt') && !cashLines.length) throw Error(`A ${voucher.vouchertype.toLowerCase()} voucher needs a cash or bank line`);
  if (voucher.vouchertype === 'Payment' && sum(cashLines, l => l.credit - l.debit) <= 0) throw Error('A payment voucher must credit cash or bank');
  if (voucher.vouchertype === 'Receipt' && sum(cashLines, l => l.debit - l.credit) <= 0) throw Error('A receipt voucher must debit cash or bank');
  if (voucher.vouchertype === 'Contra' && cashLines.length !== lines.length) throw Error('Contra vouchers may only use cash and bank accounts');
  return { ...voucher, financialyear: fyOf(voucher.date), lines: lines.map(l => ({ ...l, debit: r2(l.debit), credit: r2(l.credit) })), amount: debit };
}

module.exports = { report, validateVoucher, parseTargets, fyOf, fyRange, previousFY, period, r2 };

// ---------- Module dashboards: summary tiles and drill-down area cards ----------
const months = p => { const out = []; let d = new Date(p.from.slice(0, 7) + '-01T00:00:00Z'); while (d.toISOString().slice(0, 10) <= p.to) { out.push(d.toISOString().slice(0, 7)); d = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)); } return out; };
const top = (rows, n = 5) => rows.slice(0, n);
function faDashboard(ctx, p, data) {
  const vouchers = ctx.vouchers.filter(v => v.financialyear === p.financialyear || (v.date >= p.from && v.date <= p.to));
  const ie = ieAmounts(ctx, p.from, p.to), income = sum(ie.filter(r => r.account.nature === 'Income'), r => r.amount), expenditure = sum(ie.filter(r => r.account.nature === 'Expenditure'), r => r.amount);
  const bal = test => r2([...ctx.accounts.values()].filter(test).reduce((t, a) => t + natural(a, balance(ctx, a.code, p.to)), 0));
  const assets = bal(a => a.nature === 'Asset'), cash = cashBalance(ctx, p.to), currentAssets = r2(cash + bal(a => a.nature === 'Asset' && a.subtype === 'Current Asset')), currentLiab = bal(a => a.nature === 'Liability' && a.subtype === 'Current Liability');
  const tb = r2([...ctx.accounts.values()].reduce((t, a) => t + balance(ctx, a.code, p.to), 0));
  const byType = Object.fromEntries(contract.voucherTypes.map(t => [t, vouchers.filter(v => v.vouchertype === t).length]));
  const audit = (data.audit || []).filter(a => a.module === 'fa'), recentFrom = new Date(Date.now() - 30 * 86400000);
  const trend = months(p).map(m => { const span = ieAmounts(ctx, `${m}-01`, `${m}-31`); return { month: m, income: sum(span.filter(r => r.account.nature === 'Income'), r => r.amount), expenditure: sum(span.filter(r => r.account.nature === 'Expenditure'), r => r.amount) }; });
  return {
    hero: [{ label: 'Income', value: income, currency: true }, { label: 'Expenditure', value: expenditure, currency: true }, { label: 'Surplus', value: r2(income - expenditure), currency: true }],
    tiles: [{ label: 'Vouchers this year', value: vouchers.length, icon: 'receipt', color: '#2563eb' }, { label: 'Cash and bank', value: cash, currency: true, icon: 'bank', color: '#059669' }, { label: 'Total assets', value: assets, currency: true, icon: 'assets', color: '#7c3aed' }, { label: 'Surplus for the year', value: r2(income - expenditure), currency: true, icon: 'trend', color: income - expenditure < 0 ? '#dc2626' : '#d97706' }],
    trend: { title: 'Income and expenditure by month', series: [['income', 'Income', '#059669'], ['expenditure', 'Expenditure', '#2563eb']], rows: trend },
    alerts: [...(Math.abs(tb) > 0.009 ? [`Trial balance is out by ${tb}: opening balances in the chart of accounts do not agree.`] : []), ...(ctx.accounts.size === 0 ? ['Start by adding your chart of accounts, then post vouchers.'] : [])],
    areas: [
      { key: 'entries', title: 'Masters and vouchers', subtitle: 'Chart of accounts, parties and voucher entry', icon: 'edit', color: '#2563eb', add: 'vouchers', addLabel: 'New voucher', pages: ['vouchers', 'accounts', 'parties'], stats: [{ label: 'vouchers', value: vouchers.length }, { label: 'accounts', value: ctx.accounts.size }, { label: 'parties', value: ctx.parties.size }], preview: top([...vouchers].sort((a, b) => (a.date < b.date ? 1 : -1))).map(v => ({ label: `${v.voucherno} · ${v.vouchertype}`, hint: v.date, value: v.amount, currency: true })) },
      { key: 'statements', title: 'Financial statements', subtitle: 'Balance sheet, I&E, trial balance, cash flow and more', icon: 'statements', color: '#7c3aed', pages: ['balance-sheet', 'profit-loss', 'trading-account', 'income-expenditure', 'trial-balance', 'receipts-payments', 'cash-flow', 'schedule-statements', 'comparative-statements', 'periodic-statements'], stats: [{ label: 'total assets', value: assets, currency: true }, { label: 'surplus', value: r2(income - expenditure), currency: true }], preview: [{ label: 'Income', value: income, currency: true }, { label: 'Expenditure', value: expenditure, currency: true }, { label: 'Trial balance difference', value: tb, currency: true, warn: Math.abs(tb) > 0.009 }] },
      { key: 'books', title: 'Books and ledgers', subtitle: 'General and party ledgers, day, month, bank and cash books', icon: 'book', color: '#059669', pages: ['chart-accounts', 'general-ledger', 'party-ledger', 'day-book', 'month-book', 'bank-book', 'cash-book'], stats: [{ label: 'cash and bank', value: cash, currency: true }, { label: 'posting lines', value: ctx.lines.filter(l => l.date >= p.from && l.date <= p.to).length }], preview: top([...ctx.accounts.values()].filter(isCash).map(a => ({ label: `${a.code} · ${a.name}`, value: balance(ctx, a.code, p.to), currency: true }))) },
      { key: 'registers', title: 'Voucher registers', subtitle: 'Journal, reversal, payment, receipt, contra and adjustment', icon: 'list', color: '#d97706', pages: ['journal-register', 'reverse-journal-register', 'payment-register', 'receipt-register', 'contra-adjustment-register'], stats: [{ label: 'payments', value: byType.Payment }, { label: 'receipts', value: byType.Receipt }, { label: 'journals', value: byType.Journal }], preview: contract.voucherTypes.map(t => ({ label: t, value: byType[t] })) },
      { key: 'analytics', title: 'Ratios and KPIs', subtitle: 'Liquidity, solvency and efficiency at a glance', icon: 'insights', color: '#0891b2', pages: ['ratios-kpi'], stats: [{ label: 'current ratio', value: currentLiab ? r2(currentAssets / currentLiab) : 0 }, { label: 'expense to income %', value: pct(expenditure, income) }], preview: [{ label: 'Current assets', value: currentAssets, currency: true }, { label: 'Current liabilities', value: currentLiab, currency: true }] },
      { key: 'audit', title: 'Audit and controls', subtitle: 'User activity log, voucher changes and deletions', icon: 'shield', color: '#db2777', pages: ['audit-trail', 'voucher-modifications'], stats: [{ label: 'changes in 30 days', value: audit.filter(a => new Date(a.date) >= recentFrom).length }, { label: 'deletions', value: audit.filter(a => a.action === 'Delete').length }, { label: 'reversals', value: audit.filter(a => a.action === 'Reverse').length }], preview: top([...audit].reverse()).map(a => ({ label: `${a.action} · ${a.label}`, hint: `${a.actor} · ${String(a.date).slice(0, 10)}`, chip: a.action })) }
    ]
  };
}
function budgetDashboard(ctx, p, data) {
  const all = budgetRows(ctx, p, {}, { approvedOnly: false }), rows = all.filter(r => r.status === 'Approved'), exp = rows.filter(r => r.headtype === 'Expenditure');
  const revised = sum(exp, r => r.revised), actual = sum(exp, r => r.actual), committed = sum(exp, r => r.committed), available = r2(revised - actual - committed);
  const pendingBudgets = all.filter(r => r.status === 'Submitted'), pendingRevisions = (ctx.revisions || []).filter(r => r.financialyear === p.financialyear && r.status === 'Pending');
  const over = exp.filter(r => r.actual + r.committed > r.revised), openPOs = (ctx.commitments || []).filter(c => c.financialyear === p.financialyear && c.status !== 'Closed');
  const depts = groupBudget(exp, 'department').map(d => ({ ...d, utilisation: pct(d.actual, d.revised) })).sort((a, b) => b.utilisation - a.utilisation);
  const history = (data.audit || []).filter(a => a.module === 'budget' && ['Approve', 'Reject'].includes(a.action));
  return {
    hero: [{ label: 'Utilisation', value: `${pct(actual, revised)}%` }, { label: 'Awaiting approval', value: pendingBudgets.length + pendingRevisions.length }, { label: 'Over budget lines', value: over.length }],
    tiles: [{ label: 'Revised expenditure budget', value: revised, currency: true, icon: 'wallet', color: '#2563eb' }, { label: 'Actual spent', value: actual, currency: true, icon: 'trend', color: '#059669' }, { label: 'Committed (open POs)', value: committed, currency: true, icon: 'lock', color: '#d97706' }, { label: 'Uncommitted balance', value: available, currency: true, icon: 'savings', color: available < 0 ? '#dc2626' : '#7c3aed' }],
    trend: { title: 'Department-wise budget vs actual', series: [['revised', 'Revised budget', '#2563eb'], ['actual', 'Actual', '#059669'], ['committed', 'Committed', '#d97706']], rows: top(depts, 10).map(d => ({ month: d.department, revised: d.revised, actual: d.actual, committed: d.committed })) },
    alerts: [...(over.length ? [`${over.length} budget line(s) have spent and committed more than the revised budget.`] : []), ...(pendingBudgets.length + pendingRevisions.length ? [`${pendingBudgets.length + pendingRevisions.length} budget item(s) are waiting for approval.`] : [])],
    areas: [
      { key: 'entries', title: 'Budgets and approvals', subtitle: 'Annual budget lines, revisions and maker-checker approval', icon: 'approval', color: '#2563eb', add: 'budgets', addLabel: 'New budget line', pages: ['budgets', 'revisions', 'annual-budget', 'revised-budget'], stats: [{ label: 'budget lines', value: all.length }, { label: 'awaiting approval', value: pendingBudgets.length }, { label: 'pending revisions', value: pendingRevisions.length }], preview: top([...pendingBudgets.map(b => ({ label: `${b.code} · ${[b.department, b.costcentre, b.project].filter(Boolean).join(' / ') || 'All'}`, hint: 'Budget submitted', value: b.original, currency: true, chip: 'Submitted' })), ...pendingRevisions.map(r => ({ label: r.reason, hint: 'Revision', value: r.change, currency: true, chip: 'Pending' }))]) },
      { key: 'control', title: 'Budget vs actual', subtitle: 'Utilisation, available balance and variance', icon: 'speed', color: '#059669', progress: pct(actual, revised), pages: ['budget-vs-actual', 'utilisation', 'available-budget', 'variance-analysis'], stats: [{ label: 'actual', value: actual, currency: true }, { label: 'available', value: r2(revised - actual), currency: true }], preview: top([...exp].sort((a, b) => b.utilisation - a.utilisation)).map(r => ({ label: `${r.code} · ${r.department || 'All departments'}`, value: `${r.utilisation}%`, warn: r.utilisation > 100 })) },
      { key: 'commitments', title: 'Commitments', subtitle: 'Open purchase orders and uncommitted budget', icon: 'cart', color: '#d97706', add: 'commitments', addLabel: 'New PO commitment', pages: ['commitments', 'committed-expenditure', 'uncommitted-budget'], stats: [{ label: 'open POs', value: openPOs.length }, { label: 'committed', value: committed, currency: true }], preview: top(openPOs).map(c => ({ label: `${c.pono} · ${c.vendor || c.account}`, value: r2(c.amount - (c.settled || 0)), currency: true })) },
      { key: 'breakdowns', title: 'Department and project', subtitle: 'Utilisation by department, project, capital and revenue', icon: 'apartment', color: '#7c3aed', pages: ['department-utilisation', 'project-utilisation', 'capital-revenue'], stats: [{ label: 'departments', value: depts.length }, { label: 'capital lines', value: rows.filter(r => r.budgettype === 'Capital').length }], preview: top(depts).map(d => ({ label: d.department, value: `${d.utilisation}%`, warn: d.utilisation > 100 })) },
      { key: 'performance', title: 'Performance', subtitle: 'Monthly and quarterly budget performance against phasing', icon: 'calendar', color: '#0891b2', pages: ['performance'], stats: [{ label: 'months elapsed', value: months({ from: p.from, to: p.to < today() ? p.to : today() }).length }], preview: [] },
      { key: 'history', title: 'Approval history', subtitle: 'Every approval, rejection and revision', icon: 'history', color: '#db2777', pages: ['approval-history'], stats: [{ label: 'approved', value: history.filter(h => h.action === 'Approve').length }, { label: 'rejected', value: history.filter(h => h.action === 'Reject').length }], preview: top([...history].reverse()).map(h => ({ label: h.label, hint: `${h.actor} · ${String(h.date).slice(0, 10)}`, chip: h.action === 'Approve' ? 'Approved' : 'Rejected' })) }
    ]
  };
}
function costDashboard(ctx, p) {
  const lines = costLines(ctx, p, {}), exp = lines.filter(l => l.nature === 'Expenditure'), income = sum(lines.filter(l => l.nature === 'Income'), l => l.amount), expenditure = sum(exp, l => l.amount);
  const students = strengthOf(ctx, p.financialyear, () => true), programmes = programmeCosts(ctx, p, {}).sort((a, b) => b.surplus - a.surplus);
  const centres = grouped(exp, ['costcentre']).sort((a, b) => b.expenditure - a.expenditure), untagged = sum(exp.filter(l => !l.costcentre), l => l.amount);
  const split = key => grouped(exp, [key]).map(g => ({ label: g[key], value: g.expenditure, currency: true }));
  return {
    hero: [{ label: 'Cost per student', value: students ? r2(expenditure / students) : 0, currency: true }, { label: 'Revenue per student', value: students ? r2(income / students) : 0, currency: true }, { label: 'Students', value: students }],
    tiles: [{ label: 'Income', value: income, currency: true, icon: 'trend', color: '#059669' }, { label: 'Expenditure', value: expenditure, currency: true, icon: 'wallet', color: '#2563eb' }, { label: 'Surplus', value: r2(income - expenditure), currency: true, icon: 'savings', color: income - expenditure < 0 ? '#dc2626' : '#7c3aed' }, { label: 'Cost centres', value: ctx.costcentres.size, icon: 'apartment', color: '#d97706' }],
    trend: { title: 'Top cost centres by expenditure', series: [['expenditure', 'Expenditure', '#2563eb'], ['income', 'Income', '#059669']], rows: top(centres, 10).map(c => ({ month: c.costcentre, expenditure: c.expenditure, income: c.income })) },
    alerts: [...(expenditure && untagged / expenditure > 0.1 ? [`${pct(untagged, expenditure)}% of expenditure has no cost centre tag, so cost centre reports are incomplete.`] : []), ...(!students ? ['Add student strength to see per-student cost and revenue.'] : [])],
    areas: [
      { key: 'entries', title: 'Cost setup', subtitle: 'Cost centres, allocation rules and student strength', icon: 'settings', color: '#2563eb', add: 'costcentres', addLabel: 'New cost centre', pages: ['costcentres', 'allocations', 'strengths'], stats: [{ label: 'cost centres', value: ctx.costcentres.size }, { label: 'allocation rules', value: (ctx.allocations || []).filter(a => a.financialyear === p.financialyear).length }, { label: 'students', value: students }], preview: top([...ctx.costcentres.values()]).map(c => ({ label: `${c.code} · ${c.name}`, hint: c.department || '' })) },
      { key: 'centres', title: 'Cost centres and departments', subtitle: 'Income and expenditure by cost centre, department, campus and activity', icon: 'apartment', color: '#059669', pages: ['costcentre-ie', 'department-cost', 'campus-activity'], stats: [{ label: 'expenditure', value: expenditure, currency: true }, { label: 'untagged', value: untagged, currency: true }], preview: top(centres).map(c => ({ label: c.costcentre, value: c.expenditure, currency: true })) },
      { key: 'programmes', title: 'Programme profitability', subtitle: 'Programme surplus, course cost and unit contribution', icon: 'school', color: '#7c3aed', pages: ['programme-surplus', 'course-cost', 'unit-contribution'], stats: [{ label: 'programmes', value: programmes.length }, { label: 'in deficit', value: programmes.filter(x => x.surplus < 0).length }], preview: top(programmes).map(x => ({ label: x.program, hint: `${x.students} students`, value: x.surplus, currency: true, warn: x.surplus < 0 })) },
      { key: 'behaviour', title: 'Cost behaviour', subtitle: 'Category, direct / indirect, fixed / variable and salary cost', icon: 'donut', color: '#d97706', pages: ['category-expenditure', 'direct-indirect', 'fixed-variable', 'employee-cost'], stats: [{ label: 'direct', value: sum(exp.filter(l => l.costnature === 'Direct'), l => l.amount), currency: true }, { label: 'variable', value: sum(exp.filter(l => l.behaviour === 'Variable'), l => l.amount), currency: true }], preview: top(split('costcategory').sort((a, b) => b.value - a.value)) },
      { key: 'perstudent', title: 'Per-student analysis', subtitle: 'Cost and revenue for every student', icon: 'person', color: '#0891b2', pages: ['cost-per-student', 'revenue-per-student'], stats: [{ label: 'cost per student', value: students ? r2(expenditure / students) : 0, currency: true }, { label: 'revenue per student', value: students ? r2(income / students) : 0, currency: true }], preview: top(programmes).map(x => ({ label: x.program, value: x.costperstudent, currency: true })) },
      { key: 'allocation', title: 'Allocation and apportionment', subtitle: 'How shared costs are spread across cost centres', icon: 'share', color: '#db2777', pages: ['allocation-apportionment'], stats: [{ label: 'rules this year', value: (ctx.allocations || []).filter(a => a.financialyear === p.financialyear).length }], preview: top((ctx.allocations || []).filter(a => a.financialyear === p.financialyear)).map(a => ({ label: `${a.name}: ${a.source}`, hint: a.targets })) }
    ]
  };
}
function dashboard(module, data, input = {}) {
  const p = period({ financialyear: input.financialyear }), ctx = context(data);
  const out = module === 'fa' ? faDashboard(ctx, p, data) : module === 'budget' ? budgetDashboard(ctx, p, data) : costDashboard(ctx, p, data);
  return { period: p, ...out };
}
module.exports.dashboard = dashboard;
Object.assign(module.exports, { today, opening });
