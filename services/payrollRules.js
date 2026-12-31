// Payroll dashboard 2: all salary, ledger and bank file rules. No database access here.
const text = v => (v === null || v === undefined || typeof v === 'object' ? '' : String(v).trim());
const key = v => text(v).toLowerCase();
const round = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100 || 0;
const num = v => { const t = typeof v === 'number' ? v : text(v).replace(/,/g, ''); return t === '' ? NaN : Number(t); };
const sum = (list, f) => round(list.reduce((t, r) => t + (Number(f(r)) || 0), 0));
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MAX = 99999999;
const today = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);

function dayOf(v) {
  if (v instanceof Date && !Number.isNaN(+v)) return v.toISOString().slice(0, 10);
  let t = text(v), m = t.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (m) t = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  else if (/^\d{5}$/.test(t)) t = new Date(Math.round((Number(t) - 25569) * 86400000)).toISOString().slice(0, 10);
  else t = t.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(t)) return '';
  const d = new Date(`${t}T00:00:00Z`); return !Number.isNaN(+d) && d.toISOString().slice(0, 10) === t && t >= '2000-01-01' && t <= '2100-12-31' ? t : '';
}
function periodOf(v) {
  const m = text(v).match(/^(20\d{2})-(0[1-9]|1[0-2])$/); if (!m) return null;
  const year = m[1], n = Number(m[2]), days = new Date(Date.UTC(Number(year), n, 0)).getUTCDate(), start = n >= 4 ? Number(year) : Number(year) - 1;
  return { period: text(v), year, n, month: MONTHS[n - 1], label: `${MONTHS[n - 1]} ${year}`, days, start: `${text(v)}-01`, end: `${text(v)}-${days}`, months: [String(n), m[2], MONTHS[n - 1], MONTHS[n - 1].slice(0, 3)], years: [year, `${start}-${String(start + 1).slice(2)}`, `${start}-${start + 1}`] };
}

/* ---------- components ---------- */
const isDeduction = r => /deduct|debit/i.test(text(r.type)) || Number(r.amount) < 0;
const isBasic = name => /^basic\b/i.test(text(name));
function groupOf(name, deduction) {
  const t = key(name);
  if (deduction) return /\b(pf|epf|esi|esic|tds|pt|p\.?tax|gratuity|nps)\b|provident|professional tax|income tax/.test(t) ? 'Statutory deductions' : /loan|advance|recovery/.test(t) ? 'Recoveries' : 'Other deductions';
  return isBasic(t) ? 'Basic pay' : /arrear/.test(t) ? 'Arrears' : /bonus|incentive|overtime|award/.test(t) ? 'Bonus and incentives' : 'Allowances';
}
const GROUPS = ['Basic pay', 'Allowances', 'Arrears', 'Bonus and incentives', 'Reimbursements', 'Statutory deductions', 'Recoveries', 'Loss of pay', 'Other deductions', 'Employer contributions'];
// One shape for a component, whichever screen wrote it.
const component = r => { const d = isDeduction(r); return { item: text(r.component), type: d ? 'Deduction' : 'Earning', amount: round(Math.abs(Number(r.amount) || 0)), group: text(r.paygroup) || groupOf(r.component, d), percent: Number(r.percent) > 0 ? Number(r.percent) : 0 }; };
const totals = list => { const gross = sum(list.filter(c => c.type === 'Earning'), c => c.amount), deductions = sum(list.filter(c => c.type === 'Deduction'), c => c.amount); return { gross, deductions, net: round(gross - deductions) }; };
// An employer contribution (employer PF, gratuity, insurance) is part of CTC, but it is neither paid in hand nor deducted.
const isShare = c => c.type === 'Employer', shareSum = list => sum(list, c => c.amount);
const ctcOf = list => { const employer = shareSum(list.filter(isShare)); return { employer, ctc: round(totals(list).gross + employer) }; };
// Works out every "% of Basic" amount again; basic is optional and replaces the structure's own Basic.
function withBasic(list, basic) {
  const own = list.find(c => isBasic(c.item)), base = basic === undefined || basic === null || basic === '' ? own?.amount || 0 : Number(basic);
  return list.map(c => ({ ...c, amount: c === own ? round(base) : c.percent ? round(base * c.percent / 100) : c.amount }));
}
const typeOf = v => (/^(credit|earning|earnings|allowance|\+)$/i.test(text(v)) ? 'Earning' : /^(deduction|deductions|debit|-)$/i.test(text(v)) ? 'Deduction' : '');
const partOf = v => typeOf(v) || (/^(employer|employer contribution|employer contributions|ctc only|part of ctc only)$/i.test(text(v)) ? 'Employer' : '');
// Checks each row on its own. cleanComponents below also checks the whole salary.
function cleanItems(input) {
  const rows = Array.isArray(input) ? input : [], errors = {}, seen = new Set(), out = [];
  if (!rows.length) errors.components = 'Add at least one salary component';
  if (rows.length > 60) errors.components = 'A structure can have at most 60 components';
  rows.slice(0, 60).forEach((r, i) => {
    const item = text(r?.item).slice(0, 80), type = partOf(r?.type), percent = text(r?.percent) === '' || Number(r.percent) === 0 ? 0 : num(r.percent), amount = percent ? 0 : num(r?.amount), at = (f, m) => { errors[`${i}.${f}`] = m; };
    if (!item) at('item', 'Enter the component'); else if (seen.has(key(item))) at('item', 'This component is already in the list');
    seen.add(key(item));
    if (!type) at('type', 'Choose Earning, Deduction or Employer contribution');
    if (percent) { if (!(percent > 0 && percent <= 200)) at('percent', 'Enter 0.01 to 200'); if (isBasic(item)) at('percent', 'Basic needs an amount'); } else if (!(amount >= 0 && amount <= MAX)) at('amount', 'Enter the amount');
    if (isBasic(item) && type && type !== 'Earning') at('type', 'Basic must be an earning');
    out.push({ item, type: type || 'Earning', percent: percent || 0, amount: round(amount || 0), group: text(r?.group).slice(0, 60) || (type === 'Employer' ? 'Employer contributions' : groupOf(item, type === 'Deduction')) });
  });
  return { out, errors };
}
function cleanComponents(input) {
  const { out, errors } = cleanItems(input);
  if (out.some(c => c.percent) && !out.some(c => isBasic(c.item) && c.amount > 0)) errors.components = errors.components || 'Add a Basic component with an amount, because other components are a % of Basic';
  if (out.filter(c => isBasic(c.item)).length > 1) errors.components = errors.components || 'Only one Basic component is allowed';
  const components = withBasic(out), t = totals(components);
  if (!Object.keys(errors).length) { if (!(t.gross > 0)) errors.components = 'The earnings must be more than zero'; else if (t.net < 0) errors.components = 'The deductions are more than the earnings'; }
  return { components, errors, totals: t };
}
function cleanStructure(b, others = []) {
  const value = { name: text(b?.name).slice(0, 120), designation: text(b?.designation).slice(0, 100), description: text(b?.description).slice(0, 300) }, r = cleanComponents(b?.components), errors = { ...r.errors };
  if (!value.name) errors.name = 'Enter the structure name'; else if (/^sample/i.test(value.name)) errors.name = 'This is the sample name. Enter the real one'; else if (others.some(o => key(o) === key(value.name))) errors.name = 'Another salary structure has this name';
  return { value: { ...value, components: r.components }, errors, totals: r.totals };
}

/* ---------- which structure applies in a month ---------- */
// Changes some components of a person's salary and keeps the others.
function mergeComponents(now, items) { const add = new Map(items.map(c => [key(c.item), c])), out = now.map(c => { const n = add.get(key(c.item)); add.delete(key(c.item)); return n || c; }); return [...out, ...add.values()]; }
const live = r => !/^(archived|scheduled|inactive)$/i.test(text(r.level));
const stamp = r => String(r._id || '');
function structureFor(rows, end) {
  const sets = new Map(), put = (k, r) => { if (!sets.has(k)) sets.set(k, []); sets.get(k).push(r); }, active = rows.filter(r => /^active$/i.test(text(r.level))), now = active.length ? active : rows.filter(live);
  // Older screens could leave two structures live; the newest one is used.
  const newest = now.reduce((a, r) => (!a || stamp(r) > stamp(a) ? r : a), null);
  if (newest) { const list = now.filter(r => text(r.structureid) === text(newest.structureid) && text(r.assignmentid) === text(newest.assignmentid)); list.forEach(r => put('now', r)); }
  const dayFrom = list => list.map(r => dayOf(r.effectivedate)).filter(Boolean).sort().pop() || '', current = sets.get('now') || [], from = dayFrom(current);
  if (current.length && (!from || from <= end)) return { rows: current, from };
  // The live structure starts later: use the one that was in force in that month.
  const old = new Map(); rows.filter(r => /^archived$/i.test(text(r.level)) && text(r.assignmentid)).forEach(r => { const k = text(r.assignmentid); if (!old.has(k)) old.set(k, []); old.get(k).push(r); });
  const best = [...old.values()].map(list => ({ rows: list, from: dayFrom(list) })).filter(s => s.from <= end).sort((a, b) => (a.from === b.from ? (stamp(a.rows[0]) < stamp(b.rows[0]) ? 1 : -1) : a.from < b.from ? 1 : -1))[0];
  return best || { rows: [], from, later: current.length ? from : '' };
}

/* ---------- monthly salary ---------- */
function cleanVariable(input, fixed = []) {
  const errors = {}, used = new Set(fixed.filter(c => c.amount > 0 && !isShare(c)).map(c => key(c.item))), seen = new Set(), out = [];
  if (input !== undefined && !Array.isArray(input)) errors.variable = 'Invalid variable salary';
  (Array.isArray(input) ? input : []).slice(0, 40).forEach((r, i) => {
    const item = text(r?.item).slice(0, 80), type = typeOf(r?.type), amount = num(r?.amount), at = (f, m) => { errors[`${i}.${f}`] = m; };
    if (!item) at('item', 'Enter the item'); else if (used.has(key(item))) at('item', 'Already in the fixed salary'); else if (seen.has(key(item))) at('item', 'This item is already added'); else if (/^loss of pay$/i.test(item)) at('item', 'Use Unpaid days for loss of pay');
    seen.add(key(item));
    if (!type) at('type', 'Choose Earning or Deduction');
    if (!(amount > 0 && amount <= MAX)) at('amount', 'Enter an amount above 0');
    out.push({ item, type: type || 'Earning', amount: round(amount || 0), group: text(r?.group).slice(0, 60) || groupOf(item, type === 'Deduction'), kind: 'Variable', remarks: text(r?.remarks).slice(0, 200) });
  });
  if ((input || []).length > 40) errors.variable = 'Add at most 40 variable items';
  return { list: out, errors };
}
const unpaidOf = (v, days) => { const n = text(v) === '' ? 0 : num(v); return n >= 0 && n <= days && Number.isInteger(n * 2) ? n : null; };
const monthCtc = (gross, lossofpay, employer) => round(gross - (lossofpay || 0) + shareSum(employer));
function compute(fixed, { variable = [], unpaiddays = 0, days, statutory = [] }) {
  const lines = fixed.filter(c => c.amount > 0 && !isShare(c)).map(c => ({ item: c.item, group: c.group, kind: 'Fixed', type: c.type, amount: c.amount, remarks: '' })), earn = sum(lines.filter(l => l.type === 'Earning'), l => l.amount);
  if (unpaiddays > 0) lines.push({ item: 'Loss of pay', group: 'Loss of pay', kind: 'Loss of pay', type: 'Deduction', amount: round(earn * unpaiddays / days), remarks: `${unpaiddays} of ${days} days` });
  lines.push(...variable.map(v => ({ item: v.item, group: v.group, kind: 'Variable', type: v.type, amount: round(v.amount), remarks: v.remarks || '' })), ...statutory);
  // A contribution that is a % of Basic becomes less with loss of pay. A fixed amount, such as insurance, does not.
  const employer = fixed.filter(c => isShare(c) && c.amount > 0).map(c => ({ item: c.item, group: c.group, amount: c.percent && unpaiddays > 0 ? round(c.amount * (days - unpaiddays) / days) : c.amount, remarks: '' }));
  const t = totals(lines), amount = k => sum(lines.filter(k), l => l.amount);
  return { lines, ...t, employer, ctc: monthCtc(t.gross, amount(l => l.kind === 'Loss of pay'), employer), fixedearnings: earn, fixeddeductions: amount(l => l.kind === 'Fixed' && l.type === 'Deduction'), variableearnings: amount(l => l.kind === 'Variable' && l.type === 'Earning'), variabledeductions: amount(l => l.kind === 'Variable' && l.type === 'Deduction'), lossofpay: amount(l => l.kind === 'Loss of pay'), statutorydeductions: amount(l => l.kind === 'Statutory') };
}

/* ---------- ledger ---------- */
const signed = l => round(l.type === 'Deduction' ? -Math.abs(l.amount) : Math.abs(l.amount));
// Splits one payment over the open entries: deductions are settled first, then earnings from the oldest due date.
function allocate(entries, amount) {
  const open = entries.filter(e => round(e.balance) !== 0), due = sum(open, e => e.balance), pay = amount === undefined || amount === null || amount === '' ? due : round(num(amount));
  if (!(due > 0)) return { error: 'There is nothing left to pay' };
  if (!(pay > 0)) return { error: 'Enter an amount above 0' };
  if (pay > due) return { error: `The amount is more than the balance of ${due.toFixed(2)}` };
  let pool = pay; const parts = [];
  for (const e of open.filter(x => x.balance < 0)) { parts.push({ entry: e, amount: round(e.balance) }); pool = round(pool - e.balance); }
  for (const e of open.filter(x => x.balance > 0).sort((a, b) => `${a.duedate}${a.date}`.localeCompare(`${b.duedate}${b.date}`))) { if (pool <= 0) break; const a = Math.min(pool, round(e.balance)); parts.push({ entry: e, amount: round(a) }); pool = round(pool - a); }
  return { pay, due, parts };
}
function cleanEntry(b) {
  const type = typeOf(b?.type), amount = num(b?.amount), date = dayOf(b?.date), duedate = text(b?.duedate) ? dayOf(b.duedate) : date, e = {}, item = text(b?.item).slice(0, 80);
  if (!item) e.item = 'Enter the item'; if (!type) e.type = 'Choose Earning or Deduction'; if (!(amount > 0 && amount <= MAX)) e.amount = 'Enter an amount above 0';
  if (!date) e.date = 'Enter a valid date'; if (!duedate) e.duedate = 'Enter a valid due date'; else if (date && duedate < date) e.duedate = 'The due date is before the entry date';
  return { value: { item, type: type || 'Earning', group: text(b?.group).slice(0, 60) || groupOf(item, type === 'Deduction'), amount: round(amount || 0), date, duedate, remarks: text(b?.remarks).slice(0, 200) }, errors: e };
}

/* ---------- bank accounts and files ---------- */
function cleanAccount(b) {
  const value = { accountnumber: text(b?.accountnumber).replace(/[\s-]/g, '').toUpperCase(), ifsccode: text(b?.ifsccode).replace(/\s/g, '').toUpperCase(), accountholdername: text(b?.accountholdername).slice(0, 100), bankname: text(b?.bankname).slice(0, 100), branchname: text(b?.branchname).slice(0, 100) }, e = {};
  if (!value.accountholdername) e.accountholdername = 'Enter the name on the account'; else if (/^sample/i.test(value.accountholdername)) e.accountholdername = 'This is the sample row. Enter the real name';
  if (!value.bankname) e.bankname = 'Enter the bank name';
  if (!/^[A-Z0-9]{6,20}$/.test(value.accountnumber) || !/\d{4}/.test(value.accountnumber) || /^0+$/.test(value.accountnumber)) e.accountnumber = 'Enter 6 to 20 digits';
  if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(value.ifsccode)) e.ifsccode = 'IFSC has 11 characters, like HDFC0001234';
  return { value, errors: e };
}
const FIELDS = { fixed: 'Fixed text', blank: 'Leave blank', serial: 'Serial number', mode: 'Payment mode', debitaccount: 'Debit account number', debitifsc: 'Debit account IFSC', debitholder: 'Debit account name', accountnumber: 'Employee account number', ifsc: 'Employee IFSC', beneficiaryname: 'Employee name', bankname: 'Employee bank', branch: 'Employee branch', amount: 'Amount', valuedate: 'Payment date', reference: 'Reference number', narration: 'Narration', email: 'Employee email', mobile: 'Employee mobile' };
const DATEFORMATS = ['DD/MM/YYYY', 'DD-MM-YYYY', 'YYYY-MM-DD', 'DDMMYYYY', 'DD-MMM-YYYY'];
const c = (header, field, value = '', max = 0) => ({ header, field, value, max }), blanks = (...h) => h.map(x => c(x, 'blank'));
// Starting layouts. Banks change these per product and do not publish them, so every layout can be copied and edited.
const PRESETS = [
  { key: 'hdfc', name: 'HDFC Bank', bank: 'HDFC', filetype: 'txt', delimiter: ',', header: false, dateformat: 'DD/MM/YYYY', modeneft: 'N', modesame: 'I', columns: [c('Transaction type', 'mode'), c('Beneficiary code', 'blank'), c('Beneficiary account number', 'accountnumber'), c('Instrument amount', 'amount'), c('Beneficiary name', 'beneficiaryname', '', 40), ...blanks('Drawee location', 'Print location', 'Address 1', 'Address 2', 'Address 3', 'Address 4', 'Address 5'), c('Instruction reference number', 'reference', '', 20), c('Customer reference number', 'reference', '', 20), c('Payment details 1', 'narration', '', 30), ...blanks('Payment details 2', 'Payment details 3', 'Payment details 4', 'Payment details 5', 'Payment details 6', 'Payment details 7', 'Cheque number'), c('Transaction date', 'valuedate'), c('MICR number', 'blank'), c('IFSC code', 'ifsc'), c('Beneficiary bank name', 'bankname', '', 40), c('Beneficiary bank branch', 'branch', '', 40), c('Beneficiary email', 'email')] },
  { key: 'icici', name: 'ICICI Bank', bank: 'ICIC', filetype: 'xlsx', delimiter: ',', header: true, dateformat: 'DD-MM-YYYY', modeneft: 'NEFT', modesame: 'FT', columns: [c('PYMT_PROD_TYPE_CODE', 'fixed', 'PAB_VENDOR'), c('PYMT_MODE', 'mode'), c('DEBIT_ACC_NO', 'debitaccount'), c('BNF_NAME', 'beneficiaryname', '', 32), c('BENE_ACC_NO', 'accountnumber'), c('BENE_IFSC', 'ifsc'), c('AMOUNT', 'amount'), c('DEBIT_NARR', 'narration', '', 30), c('CREDIT_NARR', 'narration', '', 30), c('MOBILE_NUM', 'mobile'), c('EMAIL_ID', 'email'), c('REMARK', 'narration', '', 30), c('PYMT_DATE', 'valuedate'), c('REF_NO', 'reference'), ...blanks('ADDL_INFO1', 'ADDL_INFO2', 'ADDL_INFO3', 'ADDL_INFO4', 'ADDL_INFO5')] },
  { key: 'sbi', name: 'State Bank of India', bank: 'SBIN', filetype: 'txt', delimiter: '#', header: false, dateformat: 'DD/MM/YYYY', modeneft: 'NEFT', modesame: 'SBI', columns: [c('Beneficiary account number', 'accountnumber'), c('IFSC', 'ifsc'), c('Date', 'valuedate'), c('Debit', 'blank'), c('Credit', 'amount'), c('Reference', 'reference'), c('Beneficiary name', 'beneficiaryname', '', 35), c('Narration', 'narration', '', 30)] },
  { key: 'axis', name: 'Axis Bank', bank: 'UTIB', filetype: 'xlsx', delimiter: ',', header: true, dateformat: 'DD-MM-YYYY', modeneft: 'NEFT', modesame: 'FT', columns: [c('Debit Account Number', 'debitaccount'), c('Transaction Amount', 'amount'), c('Transaction Currency', 'fixed', 'INR'), c('Beneficiary Name', 'beneficiaryname', '', 40), c('Beneficiary Account Number', 'accountnumber'), c('Beneficiary IFSC Code', 'ifsc'), c('Transaction Date', 'valuedate'), c('Payment Mode', 'mode'), c('Customer Reference Number', 'reference'), c('Beneficiary Email ID', 'email'), c('Beneficiary Mobile Number', 'mobile'), c('Remarks', 'narration', '', 30)] },
  { key: 'kotak', name: 'Kotak Mahindra Bank', bank: 'KKBK', filetype: 'xlsx', delimiter: ',', header: true, dateformat: 'DD/MM/YYYY', modeneft: 'NEFT', modesame: 'IFT', columns: [c('Product Code', 'fixed', 'SALPAY'), c('Payment Type', 'mode'), c('Payment Ref No', 'reference'), c('Payment Date', 'valuedate'), c('Dr Ac No', 'debitaccount'), c('Amount', 'amount'), c('Beneficiary Name', 'beneficiaryname', '', 40), c('Beneficiary Bank', 'bankname', '', 40), c('IFSC Code', 'ifsc'), c('Beneficiary Acc No', 'accountnumber'), c('Beneficiary Email', 'email'), c('Beneficiary Mobile', 'mobile'), c('Debit Narration', 'narration', '', 30), c('Credit Narration', 'narration', '', 30)] },
  { key: 'union', name: 'Union Bank of India', bank: 'UBIN', filetype: 'csv', delimiter: ',', header: true, dateformat: 'DD/MM/YYYY', modeneft: 'NEFT', modesame: 'FT', columns: [c('Debit Account Number', 'debitaccount'), c('Beneficiary Account Number', 'accountnumber'), c('Beneficiary Name', 'beneficiaryname', '', 35), c('IFSC', 'ifsc'), c('Amount', 'amount'), c('Payment Mode', 'mode'), c('Remarks', 'narration', '', 30)] },
  { key: 'general', name: 'Other bank (general NEFT list)', bank: '', filetype: 'xlsx', delimiter: ',', header: true, dateformat: 'DD/MM/YYYY', modeneft: 'NEFT', modesame: 'Transfer', columns: [c('Sl No', 'serial'), c('Beneficiary Name', 'beneficiaryname'), c('Account Number', 'accountnumber'), c('IFSC', 'ifsc'), c('Bank', 'bankname'), c('Branch', 'branch'), c('Amount', 'amount'), c('Mode', 'mode'), c('Payment Date', 'valuedate'), c('Debit Account', 'debitaccount'), c('Reference', 'reference'), c('Narration', 'narration')] }
];
function cleanFormat(b, others = []) {
  const v = { name: text(b?.name).slice(0, 80), bank: text(b?.bank).toUpperCase().slice(0, 4), filetype: text(b?.filetype), delimiter: b?.delimiter === '\t' ? '\t' : text(b?.delimiter), header: b?.header === true, dateformat: text(b?.dateformat), modeneft: text(b?.modeneft).slice(0, 20), modesame: text(b?.modesame).slice(0, 20) }, e = {};
  if (!v.name) e.name = 'Enter the layout name'; else if ([...PRESETS.map(p => p.name), ...others].some(n => key(n) === key(v.name))) e.name = 'Another layout has this name';
  if (v.bank && !/^[A-Z]{4}$/.test(v.bank)) e.bank = 'Use the first 4 letters of the bank IFSC';
  if (!['xlsx', 'csv', 'txt'].includes(v.filetype)) e.filetype = 'Choose the file type';
  if (v.filetype !== 'xlsx' && ![',', '|', '#', ';', '~', '\t'].includes(v.delimiter)) e.delimiter = 'Choose the separator';
  if (!DATEFORMATS.includes(v.dateformat)) e.dateformat = 'Choose the date format';
  if (!v.modeneft) e.modeneft = 'Enter the NEFT code'; if (!v.modesame) e.modesame = 'Enter the same bank code';
  const cols = Array.isArray(b?.columns) ? b.columns.slice(0, 80) : []; if (!cols.length) e.columns = 'Add the columns of the file';
  v.columns = cols.map((r, i) => { const o = { header: text(r?.header).slice(0, 60), field: text(r?.field), value: text(r?.value).slice(0, 80), max: Math.max(0, Math.min(200, parseInt(r?.max, 10) || 0)) }; if (!o.header) e[`${i}.header`] = 'Enter the column name'; if (!Object.hasOwn(FIELDS, o.field)) e[`${i}.field`] = 'Choose what goes here'; else if (o.field === 'fixed' && !o.value) e[`${i}.value`] = 'Enter the text'; return o; });
  if (!e.columns) for (const [f, l] of [['accountnumber', 'employee account number'], ['amount', 'amount']]) if (!v.columns.some(x => x.field === f)) { e.columns = `The file needs a column for the ${l}`; break; }
  return { value: v, errors: e };
}
function bankDate(day, f) { const [y, m, d] = day.split('-'); return { 'DD/MM/YYYY': `${d}/${m}/${y}`, 'DD-MM-YYYY': `${d}-${m}-${y}`, 'YYYY-MM-DD': day, DDMMYYYY: `${d}${m}${y}`, 'DD-MMM-YYYY': `${d}-${MONTHS[Number(m) - 1].slice(0, 3)}-${y}` }[f]; }
// Bank portals refuse most punctuation in names and narration.
const plain = v => text(v).normalize('NFKD').replace(/[^A-Za-z0-9 .@_/-]/g, ' ').replace(/\s+/g, ' ').trim();
function bankRows(batch) {
  const { format: f, debit, valuedate, narration } = batch;
  return batch.rows.map((r, i) => f.columns.map(col => {
    const raw = { fixed: col.value, blank: '', serial: String(i + 1), mode: r.same ? f.modesame : f.modeneft, debitaccount: debit.accountnumber, debitifsc: debit.ifsccode, debitholder: plain(debit.accountholdername), accountnumber: r.accountnumber, ifsc: r.ifsc, beneficiaryname: plain(r.holder), bankname: plain(r.bankname), branch: plain(r.branch), amount: Number(r.amount).toFixed(2), valuedate: bankDate(valuedate, f.dateformat), reference: r.reference, narration: plain(narration), email: r.email, mobile: r.mobile }[col.field] ?? '';
    return col.max && !['accountnumber', 'debitaccount', 'ifsc', 'debitifsc', 'amount', 'valuedate'].includes(col.field) ? text(raw).slice(0, col.max).trim() : text(raw);
  }));
}
function bankFile(batch) {
  const f = batch.format, head = f.columns.map(x => x.header), rows = bankRows(batch), filename = `${batch.batchno}-${key(f.name).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}.${f.filetype}`;
  const aoa = f.header ? [head, ...rows] : rows; if (f.filetype === 'xlsx') return { filename, filetype: 'xlsx', aoa };
  const d = f.delimiter, out = v => (f.filetype === 'csv' ? (/[",\r\n]/.test(v) || v.includes(d) ? `"${v.replace(/"/g, '""')}"` : v) : v.split(d).join(' '));
  return { filename, filetype: f.filetype, text: `${aoa.map(r => r.map(out).join(d)).join('\r\n')}\r\n` };
}
module.exports = { text, key, round, num, sum, MONTHS, GROUPS, FIELDS, DATEFORMATS, PRESETS, today, dayOf, periodOf, isDeduction, isBasic, groupOf, component, totals, ctcOf, monthCtc, withBasic, typeOf, cleanItems, cleanComponents, mergeComponents, cleanStructure, live, structureFor, cleanVariable, unpaidOf, compute, signed, allocate, cleanEntry, cleanAccount, cleanFormat, bankDate, bankRows, bankFile };
