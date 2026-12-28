// The figures of the GST data generator. Pure: no database. Books come from sample figures or from the vouchers of Financial
// Accounting; statements, returns, payments and journals are worked out from the books with the GST module's own calculations.
const math = require('./indirectTaxMath'), { report } = require('./indirectTaxReports'), { months, day } = require('./financeDummyContent');
const { heads } = math, r2 = n => Math.round((Number(n) || 0) * 100) / 100, text = v => String(v ?? '').trim();
const ACCOUNTS = [['igst', 'IGST payable'], ['cgst', 'CGST payable'], ['sgst', 'SGST payable'], ['cess', 'Cess payable'], ['control', 'GST control']];
const GSTIN = /^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z0-9]Z[A-Z0-9]$/;
const STATES = { '01': 'Jammu and Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab', '04': 'Chandigarh', '05': 'Uttarakhand', '06': 'Haryana', '07': 'Delhi', '08': 'Rajasthan', '09': 'Uttar Pradesh', 10: 'Bihar', 11: 'Sikkim', 12: 'Arunachal Pradesh', 13: 'Nagaland', 14: 'Manipur', 15: 'Mizoram', 16: 'Tripura', 17: 'Meghalaya', 18: 'Assam', 19: 'West Bengal', 20: 'Jharkhand', 21: 'Odisha', 22: 'Chhattisgarh', 23: 'Madhya Pradesh', 24: 'Gujarat', 26: 'Dadra and Nagar Haveli and Daman and Diu', 27: 'Maharashtra', 29: 'Karnataka', 30: 'Goa', 31: 'Lakshadweep', 32: 'Kerala', 33: 'Tamil Nadu', 34: 'Puducherry', 35: 'Andaman and Nicobar Islands', 36: 'Telangana', 37: 'Andhra Pradesh', 38: 'Ladakh' };
const ownGstin = (tag, state) => `${state}DUMMY${tag.slice(-4)}T1Z5`, partyGstin = (state, n) => `${state}DUMMY${String(n % 10000).padStart(4, '0')}P1Z5`, away = state => (state === '27' ? '29' : '27');

// ---------- Dates ----------
const dueDate = (period, d) => { const [y, m] = period.split('-').map(Number); return `${m === 12 ? y + 1 : y}-${String(m === 12 ? 1 : m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`; };
function calendar(fy, today) {
  const all = months(fy), end = day(all[11], 31), until = today < end ? today : end, periods = all.filter(p => `${p}-01` <= until);
  const due = periods.filter(p => dueDate(p, 20) <= today), late = due.length > 2 ? due[due.length - 1] : ''; // the latest return is left for practice
  return { until, periods, all, late, gstr1: periods.filter(p => dueDate(p, 14) <= today), paid: due.filter(p => p !== late) };
}

// ---------- Financial accounting ----------
const TREATMENTS = { 'Leave out': null, Exempt: { supply: 'Exempt', rate: 0 }, 'Nil rated': { supply: 'Nil rated', rate: 0 }, 'Non-GST': { supply: 'Non-GST', rate: 0 }, 'GST 5%': { rate: 5 }, 'GST 18%': { rate: 18 }, 'GST 40%': { rate: 40 }, 'Reverse charge 5%': { rate: 5, rcm: true }, 'Reverse charge 18%': { rate: 18, rcm: true } };
const ITC = ['Eligible', 'Ineligible', 'Blocked', 'Pending'], REASON = { Ineligible: 'Used for exempt supplies', Blocked: 'Blocked credit', Pending: '' };
const side = a => (a.nature === 'Income' ? 'Sales' : a.nature === 'Expenditure' || a.subtype === 'Fixed Asset' ? 'Purchase' : '');
// A first suggestion from the account name. The user can change every one before generating.
const RULES = {
  Sales: [[/interest|dividend/, 'Exempt', '9971'], [/grant|donation|subsid|discount|concession|written back|stock/, 'Leave out', ''], [/canteen|mess|food|cafeteria/, 'GST 5%', '9963'], [/book|prospectus/, 'Nil rated', '4901'], [/fee|tuition|program|course|academic|hostel|admission|exam/, 'Exempt', '9992'], [/rent|lease/, 'GST 18%', '9972'], [/./, 'GST 18%', '9983']],
  Purchase: [[/salar|wage|depreciat|concession|scholarship|provision|stock|bad debt|written off|gratuity|provident|municipal|property tax|licen|building|land\b/, 'Leave out', ''], [/interest/, 'Exempt', '9971'], [/bank charge/, 'GST 18%', '9971'], [/electric|power/, 'Exempt', '2716'], [/water/, 'Exempt', '2201'], [/book|journal|library|newspaper/, 'Nil rated', '4901'], [/legal|advocate/, 'Reverse charge 18%', '9982'], [/freight|goods transport|cartage/, 'Reverse charge 5%', '9965'], [/canteen|food|hospitality|refreshment/, 'GST 5%', '9963', 'Blocked'], [/car\b|vehicle/, 'GST 18%', '8703', 'Blocked'], [/fuel|petrol|diesel/, 'Non-GST', '2710'], [/lab|chemical|consumable/, 'GST 18%', '3822', 'Ineligible'], [/internet|software|telephone/, 'GST 18%', '9984'], [/repair|maintenance/, 'GST 18%', '9987'], [/print|station/, 'GST 18%', '4821'], [/equipment|computer|furniture/, 'GST 18%', '8471'], [/./, 'GST 18%', '9985']]
};
function suggest(a) {
  if (['Salary', 'Depreciation'].includes(a.subtype) || ['Stock', 'Stock adjustment'].includes(a.trading)) return { treatment: 'Leave out', hsn: '', itc: 'Eligible' };
  const [, treatment, hsn, itc = 'Eligible'] = RULES[side(a)].find(r => r[0].test(`${a.name}`.toLowerCase())); return { treatment, hsn, itc };
}
// Income lines are sales; expense lines and additions to fixed assets are purchases. A line on the other side is a credit note.
function* linesOf(vouchers, accounts) {
  const by = new Map(accounts.map(a => [a.code, a]));
  for (const v of vouchers) for (const [i, l] of v.lines.entries()) {
    const a = by.get(l.account), direction = a && side(a); if (!direction) continue;
    const amount = r2((Number(l.debit) || 0) - (Number(l.credit) || 0)) * (direction === 'Sales' ? -1 : 1);
    if (amount && !(a.nature === 'Asset' && amount < 0)) yield { v, l, a, i, direction, amount };
  }
}
function accountList(vouchers, accounts) {
  const map = new Map();
  for (const { a, amount, direction } of linesOf(vouchers, accounts)) { const x = map.get(a.code) || { code: a.code, name: a.name, group: a.group || '', direction, amount: 0, lines: 0, ...suggest(a) }; x.amount = r2(x.amount + amount); x.lines++; map.set(a.code, x); }
  return [...map.values()].sort((a, b) => b.direction.localeCompare(a.direction) || Math.abs(b.amount) - Math.abs(a.amount));
}
const tidy = b => ({ lineid: '1', partygstin: '', reference: '', institution: '', department: '', exporttax: '', placeofsupply: '', description: '', quantity: 1, unit: 'NOS', cess: 0, rcm: 'No', rcmpaid: 'No', itc: 'Eligible', reason: '', documentlink: '', doctype: 'Invoice', taxmode: 'None', rate: 0, ...b });
function finish(c, b) { // the tax split, credit status and tax paid follow from the parties and the calendar
  const taxed = b.rate > 0, state = b.partygstin ? b.partygstin.slice(0, 2) : c.state, outside = b.supply === 'Export' || state !== c.state;
  return math.normalize('books', tidy({ gstin: c.gstin, institution: c.institution, ...b, placeofsupply: b.supply === 'Export' ? '96' : state, taxmode: !taxed ? 'None' : outside ? 'IGST' : 'CGST+SGST', ...(b.direction === 'Sales' ? { itc: 'Pending' } : taxed ? {} : { itc: 'Ineligible', reason: 'No GST on this purchase' }), rcmpaid: b.rcm === 'Yes' && c.cal.paid.includes(b.period) ? 'Yes' : 'No' }));
}
function fromVouchers(c, { vouchers, accounts, parties, choices, inclusive }) {
  const pick = new Map(choices.map(x => [x.code, x])), names = new Map(parties.map(p => [p.code, p])), supplier = new Map(), numbers = new Map(), rows = [];
  for (const v of vouchers) numbers.set(v.voucherno, (numbers.get(v.voucherno) || new Set()).add(v.vouchertype));
  let amount = 0;
  for (const x of linesOf(vouchers, accounts)) {
    const choice = pick.get(x.a.code), t = choice && TREATMENTS[choice.treatment]; if (!t) continue;
    const { v, l, a, direction } = x, code = l.party || v.lines.find(y => y.party)?.party || '', p = names.get(code), sales = direction === 'Sales', value = Math.abs(x.amount), taxable = inclusive && t.rate && !t.rcm ? r2(value * 100 / (100 + t.rate)) : value;
    let partygstin = GSTIN.test(text(p?.gstin).toUpperCase()) ? text(p.gstin).toUpperCase() : '';
    if (!sales && t.rate && !partygstin) { const k = code || a.code; if (!supplier.has(k)) supplier.set(k, supplier.size + 1); partygstin = partyGstin(c.state, supplier.get(k)); }
    const credit = x.amount < 0, docno = numbers.get(v.voucherno).size > 1 ? `${v.voucherno} ${v.vouchertype}` : v.voucherno; amount += x.amount;
    rows.push(finish(c, { period: v.date.slice(0, 7), docno, docdate: v.date, doctype: credit ? 'Credit note' : 'Invoice', reference: credit ? text(v.reversalof || v.reference || v.voucherno) : '', lineid: String(x.i + 1), party: p?.name || (sales ? 'Walk-in customers' : `${c.tag} supplier of ${a.name}`), partygstin, direction, supply: t.supply || (partygstin ? 'B2B' : 'B2C'), department: text(l.department), hsn: choice.hsn, description: `${a.name}. ${text(v.narration)}`.slice(0, 500), taxable, rate: t.rate, rcm: t.rcm ? 'Yes' : 'No', ...(sales ? {} : { itc: choice.itc, reason: REASON[choice.itc] || '' }) }));
  }
  return { rows, amount: r2(amount) };
}

// ---------- Sample figures ----------
const SALES = [ // party, place (own, away or none), supply, HSN / SAC, description, value, rate
  ['Bright Minds Foundation', 'own', 'B2B', '999293', 'Corporate training', 60000, 18], ['Walk-in customers', '', 'B2C', '996333', 'Canteen sales', 45000, 5], ['Metro Analytics', 'away', 'B2B', '998311', 'Research consultancy', 85000, 18], ['Students', '', 'Exempt', '9992', 'Tuition fees', 350000, 0],
  ['Skyline Events', 'own', 'B2B', '997212', 'Auditorium rent', 28000, 18], ['Overseas Learners Group', '', 'Export', '9992', 'Online course, under LUT', 95000, 0, 'Without payment'], ['Global Study Partners', '', 'Export', '998311', 'Overseas consultancy', 70000, 18, 'With payment'], ['Walk-in customers', '', 'Nil rated', '4901', 'Sale of printed books', 12000, 0], ['Scrap buyer', '', 'Non-GST', '2710', 'Diesel left after generator change', 6000, 0]];
const PURCHASES = [ // party, place, supply, HSN / SAC, description, value, rate, ITC, reverse charge
  ['City Instruments', 'own', 'B2B', '9027', 'Laboratory instruments', 72000, 18, 'Eligible'], ['Cloud Tools India', 'away', 'B2B', '997331', 'Software subscription', 38000, 18, 'Eligible'], ['Green Caterers', 'own', 'B2B', '996333', 'Food for a staff event', 15000, 5, 'Blocked'], ['Lex Advocates', 'own', 'B2B', '998211', 'Legal services', 30000, 18, 'Eligible', 'Yes'],
  ['Pure Chemicals', 'own', 'B2B', '3822', 'Chemicals for teaching', 26000, 18, 'Ineligible'], ['Swift Goods Carriers', 'away', 'B2B', '996511', 'Goods transport', 14000, 5, 'Eligible', 'Yes'], ['Comfort Furniture', 'own', 'B2B', '9403', 'Classroom furniture', 54000, 18, 'Pending'], ['Readers Book House', '', 'Nil rated', '4901', 'Printed library books', 32000, 0], ['Power Supply Company', '', 'Exempt', '2716', 'Electricity', 41000, 0]];
const trait = b => `${b.direction}|${b.rcm === 'Yes' ? 'Reverse charge' : b.direction === 'Purchase' && b.rate ? b.itc : `${b.supply}${b.exporttax || ''}`}`;
function sampleRow(c, direction, i, period, n, factor) {
  const list = direction === 'Sales' ? SALES : PURCHASES, [party, place, supply, hsn, description, value, rate, extra, rcm = 'No'] = list[i % list.length], sales = direction === 'Sales', d = [4, 8, 11, 15, 18, 22, 25, 27][n % 8], date = day(period, d);
  return { period, docno: `${c.tag}/${sales ? 'S' : 'P'}/${period.slice(2).replace('-', '')}/${String(n + 1).padStart(3, '0')}`, docdate: date <= c.cal.until ? date : c.cal.until, party: `${c.tag} ${party}`, partygstin: place ? partyGstin(place === 'away' ? away(c.state) : c.state, 9000 + i % list.length + (sales ? 0 : 100)) : '', direction, supply, hsn, description, taxable: Math.round(value * factor / 100) * 100, rate, rcm, ...(sales ? { exporttax: extra || '' } : { itc: extra || 'Eligible', reason: REASON[extra] || '' }) };
}
function sampleBooks(c, permonth) {
  const rows = [], at = { Sales: 0, Purchase: 0 }; c.cal.periods.forEach((period, m) => { const sales = Math.ceil(permonth / 2); for (const [direction, count] of [['Sales', sales], ['Purchase', permonth - sales]]) for (let n = 0; n < count; n++) rows.push(finish(c, sampleRow(c, direction, at[direction]++, period, n, 1 + (m % 4) * 0.08 + (n % 3) * 0.05))); });
  return rows;
}
// What the books do not have yet, so that every report shows something: once in the first month of each quarter.
function missingKinds(c, rows) {
  const have = new Set(rows.map(trait)), out = [];
  c.cal.periods.filter((_, m) => m % 3 === 0).forEach(period => [['Sales', SALES], ['Purchase', PURCHASES]].forEach(([direction, list]) => list.forEach((_, i) => { const b = finish(c, sampleRow(c, direction, i, period, 500 + i, 1)); if (!have.has(trait(b))) out.push(b); })));
  return out;
}
function notes(c, rows) {
  const out = []; let n = 0;
  c.cal.periods.filter((_, m) => m % 3 === 0).forEach(period => { for (const direction of ['Sales', 'Purchase']) {
    const list = rows.filter(b => b.period === period && b.direction === direction && b.doctype === 'Invoice' && b.partygstin && b.tax > 0 && b.rcm === 'No' && b.itc !== 'Blocked').sort((x, y) => y.tax - x.tax);
    [['Credit note', 0.1], ['Debit note', 0.05]].forEach(([doctype, share], i) => { const s = list[i]; if (!s) return; const end = day(period, 31), docdate = end < c.cal.until ? end : c.cal.until; out.push(finish(c, { ...s, docno: `${c.tag}/${direction[0]}${doctype[0]}N/${String(++n).padStart(3, '0')}`, docdate, doctype, reference: s.docno, lineid: '1', description: `${doctype} for ${s.description}`.slice(0, 500), taxable: r2(s.taxable * share) })); });
  } });
  return out;
}

// ---------- What follows from the books. Records are { _id, kind, data }. ----------
const money = d => Object.fromEntries(heads.map(h => [h, r2(d[h])])), half = v => Math.floor(math.paise(v) / 2) / 100;
function adjustments(c, records) {
  const { periods } = c.cal, ok = records.filter(r => r.kind === 'books' && r.data.direction === 'Purchase' && r.data.doctype === 'Invoice' && r.data.itc === 'Eligible' && r.data.rcm === 'No' && r.data.tax > 0 && periods.indexOf(r.data.period) >= 0).sort((a, b) => a.data.period.localeCompare(b.data.period)), out = [];
  const add = (r, step, action, amounts, reason) => { const period = periods[periods.indexOf(r.data.period) + step]; if (period) out.push(math.normalize('adjustment', { gstin: c.gstin, period, bookid: String(r._id), action, ...amounts, reason })); };
  const [a, b] = [ok[0], ok.find(r => r !== ok[0] && r.data.docno !== ok[0].data.docno)];
  if (a) { add(a, 1, 'Reversal', money(a.data), 'Supplier not paid within 180 days'); add(a, 2, 'Reclaim', money(a.data), 'Supplier paid, credit taken again'); }
  if (b) add(b, 0, 'Reversal', Object.fromEntries(heads.map(h => [h, half(b.data[h])])), 'Half of the item was used for exempt teaching');
  return out;
}
const bookPeriod = (rows, period, section) => rows.find(r => r.period === period && r.section === section);
const headsOf = row => Object.fromEntries(heads.map(h => [h, r2(row?.[`${h}difference`])]));
// GSTR-1 and GSTR-2B: the filed books, with three planned differences to find.
function statements(c, records) {
  const filed = records.filter(r => r.kind === 'books' && c.cal.gstr1.includes(r.data.period)).map(r => r.data), out = [];
  for (const [kind, direction] of [['gstr1', 'Sales'], ['gstr2b', 'Purchase']]) {
    const list = filed.filter(b => b.direction === direction && (direction === 'Sales' || b.partygstin)), taxed = list.filter(b => b.tax > 0 && b.doctype === 'Invoice'), missing = taxed[0], wrong = taxed.find(b => b.docno !== missing?.docno);
    for (const b of list) { if (b === missing) continue; out.push([kind, { ...b, ...(b === wrong ? { taxable: r2(b.taxable + 1000), ...(b.igst ? { igst: r2(b.igst + 180) } : { cgst: r2(b.cgst + 90), sgst: r2(b.sgst + 90) }) } : {}), portaleligibility: b.itc === 'Blocked' ? 'Not available' : 'Available' }]); }
    if (taxed.length) out.push([kind, { ...taxed[0], docno: `${c.tag}/ONLY/${kind.toUpperCase()}`, party: `${c.tag} ${direction === 'Sales' ? 'Customer' : 'Supplier'} not in books`, partygstin: partyGstin(c.state, 9900), doctype: 'Invoice', lineid: '1', taxable: 5000, igst: 0, cgst: 450, sgst: 450, cess: 0, portaleligibility: 'Available' }]);
  }
  return out.map(([kind, d]) => [kind, math.normalize(kind, d)]);
}
function gstr3b(c, records) {
  const rows = report('gstr3b-reconciliation', records.filter(r => r.kind !== 'gstr3b')).rows, wrong = c.cal.paid[1];
  return c.cal.paid.flatMap(period => ['Outward', 'RCM', 'ITC', 'Reversal', 'Reclaim'].map(section => { const b = bookPeriod(rows, period, section), v = headsOf(b); if (period === wrong && section === 'Outward') { v.cgst = r2(v.cgst + 250); v.sgst = r2(v.sgst + 250); } return math.normalize('gstr3b', { gstin: c.gstin, period, section, taxable: r2((b?.records || []).reduce((t, r) => t + (Number(r.taxable) || 0), 0)), ...v }); }));
}
// Credit is used first, in the order of the set-off rules; reverse charge is always paid in cash.
function payments(c, records) {
  const rows = report('gstr3b-reconciliation', records.filter(r => r.kind !== 'gstr3b')).rows, pool = { igst: 0, cgst: 0, sgst: 0, cess: 0 }, out = [];
  c.cal.paid.forEach((period, i) => {
    const get = s => headsOf(bookPeriod(rows, period, s)), [outward, rcm, itc, rev, rec] = ['Outward', 'RCM', 'ITC', 'Reversal', 'Reclaim'].map(get), owed = {}, used = { igst: 0, cgst: 0, sgst: 0, cess: 0 };
    for (const h of heads) { owed[h] = Math.max(0, outward[h]); pool[h] = r2(pool[h] + itc[h] - rev[h] + rec[h]); }
    for (const [from, to] of [['igst', 'igst'], ['igst', 'cgst'], ['igst', 'sgst'], ['cgst', 'cgst'], ['cgst', 'igst'], ['sgst', 'sgst'], ['sgst', 'igst'], ['cess', 'cess']]) { const x = r2(Math.max(0, Math.min(pool[from], owed[to]))); pool[from] = r2(pool[from] - x); owed[to] = r2(owed[to] - x); used[to] = r2(used[to] + x); }
    const cash = Object.fromEntries(heads.map(h => [h, r2(owed[h] + Math.max(0, rcm[h]))])), delayed = i === 1, date = dueDate(period, delayed ? 25 : 19), base = { gstin: c.gstin, period, date }, any = o => heads.some(h => o[h] > 0);
    if (any(cash)) { const total = heads.reduce((t, h) => t + cash[h], 0); out.push({ ...base, ...cash, challanno: `${c.tag}/CHALLAN/${period}`, purpose: 'Deposit', mode: 'Cash', interest: delayed ? r2(total * 0.18 * 5 / 365) : 0, latefee: delayed ? 250 : 0, penalty: 0, bankref: `${c.tag}/BANK/${period}` }, { ...base, ...cash, challanno: `${c.tag}/CASH/${period}`, purpose: 'Discharge', mode: 'Cash', bankref: `${c.tag}/OFFSET/${period}` }); }
    if (any(used)) out.push({ ...base, ...used, challanno: `${c.tag}/CREDIT/${period}`, purpose: 'Discharge', mode: 'Credit', bankref: `${c.tag}/OFFSET/${period}` });
  });
  return out.map(p => math.normalize('payment', p));
}
function filings(c, fy) {
  const { periods, paid, gstr1, late, all } = c.cal, arn = (p, n) => `${c.tag}ARN${p.replace('-', '')}${n}`, out = [];
  for (const period of periods) {
    const one = gstr1.includes(period), three = paid.includes(period), delayed = period === paid[1];
    out.push({ period, returntype: 'GSTR-1', status: one ? 'Filed' : 'Draft', duedate: dueDate(period, 11), fileddate: one ? dueDate(period, 10) : '', arn: one ? arn(period, 'R1') : '' });
    out.push({ period, returntype: 'GSTR-3B', status: three ? 'Filed' : period === late ? 'Draft' : 'Not filed', duedate: dueDate(period, 20), fileddate: three ? dueDate(period, delayed ? 25 : 19) : '', arn: three ? arn(period, 'R3B') : '' });
  }
  const duedate = `${Number(fy.slice(0, 4)) + 1}-12-31`; for (const returntype of ['GSTR-9', 'GSTR-9C']) out.push({ period: all[11], returntype, status: 'Not filed', duedate, fileddate: '', arn: '' });
  return out.map(f => math.normalize('filing', { gstin: c.gstin, ...f }));
}
const account = (tag, h) => `${tag} ${ACCOUNTS.find(a => a[0] === h)[1]}`;
// Liability and set-off of each month in the ledger. The set-off of the last paid month is left out for practice.
function journals(c, records) {
  const rows = report('gl', records.filter(r => r.kind !== 'payment')).rows, paid = records.filter(r => r.kind === 'payment' && r.data.purpose === 'Discharge').map(r => r.data), open = c.cal.paid[c.cal.paid.length - 1], out = [];
  const pair = (period, h, amount, ref, comments) => { if (!amount) return; const end = day(period, 31), activitydate = end < c.cal.until ? end : c.cal.until, credit = amount > 0 ? amount : 0, debit = amount < 0 ? -amount : 0, base = { period, activitydate, transactionref: `${c.tag}/${ref}/${period}`, comments }; out.push({ ...base, account: account(c.tag, h), acctype: 'Liability', credit, debit }, { ...base, account: account(c.tag, 'control'), acctype: 'Asset', credit: debit, debit: credit }); };
  for (const r of rows) { const h = r.head.toLowerCase(); pair(r.period, h, r.expected, 'TAX', 'GST liability of the month'); if (r.period !== open) pair(r.period, h, -r2(paid.filter(p => p.period === r.period).reduce((t, p) => t + p[h], 0)), 'SETOFF', 'GST paid and credit used'); }
  return out;
}
const TAXES = [['GST 5%', 'GST', 'GST5', 5, 'Sample rate for GST'], ['GST 18%', 'GST', 'GST18', 18, 'Sample rate for GST'], ['GST 40%', 'GST', 'GST40', 40, 'Sample rate for GST'], ['Contractors', 'TDS', 'CONTRACT', 2, 'Sample rate. Enter the section that applies.'], ['Professional fees', 'TDS', 'PROFESSIONAL', 10, 'Sample rate. Enter the section that applies.'], ['Rent of building', 'TDS', 'RENT', 10, 'Sample rate. Enter the section that applies.']];
const taxmaster = (tag, fy) => TAXES.map(([name, taxtype, code, rate, description]) => math.normalize('taxmaster', { name: `${tag} ${name}`, taxtype, code, rate, effectivefrom: `${fy.slice(0, 4)}-04-01`, effectiveto: '', description, active: 'Yes' }));
module.exports = { ACCOUNTS, STATES, TREATMENTS, ITC, GSTIN, r2, ownGstin, calendar, dueDate, suggest, accountList, fromVouchers, sampleBooks, missingKinds, notes, adjustments, statements, gstr3b, payments, filings, journals, taxmaster, account };
