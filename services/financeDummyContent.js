// The made-up figures of the finance dummy data generator. Pure: no database. Every code, category and name starts with
// the tag of the run, so that dummy records can always be told apart from the institution's own.
const engine = require('./finLedgerEngine');
const PROGRAMS = ['BSc Computer Science', 'BBA', 'BCom', 'BA Design', 'MBA'], STUDENTS = [60, 48, 40, 36, 30], COURSES = ['Theory courses', 'Practical and laboratory'];
const PEOPLE = ['Aarav Mehta', 'Diya Nair', 'Kabir Rao', 'Meera Das', 'Rohan Iyer', 'Sara Khan', 'Vivaan Joshi', 'Ananya Sen', 'Ishaan Gupta', 'Tara Pillai'];
const day = (ym, d) => { const [y, m] = ym.split('-').map(Number), last = new Date(Date.UTC(y, m, 0)).getUTCDate(); return `${ym}-${String(Math.min(d, last)).padStart(2, '0')}`; };
const months = fy => { const y = Number(fy.slice(0, 4)); return [4, 5, 6, 7, 8, 9, 10, 11, 12, 1, 2, 3].map(m => `${m > 3 ? y : y + 1}-${String(m).padStart(2, '0')}`); };
const nextDay = d => new Date(Date.parse(d) + 86400000).toISOString().slice(0, 10);

const ACCOUNTS = [ // code, name, nature, group, schedule, sub type, opening (Dr +, Cr -), trading head, cash flow
  ['1001', 'Cash in hand', 'Asset', 'Cash and bank', 'Schedule 5', 'Cash', 50000], ['1010', 'Main bank', 'Asset', 'Cash and bank', 'Schedule 5', 'Bank', 2500000], ['1011', 'Fee collection bank', 'Asset', 'Cash and bank', 'Schedule 5', 'Bank', 500000],
  ['1100', 'Student fees receivable', 'Asset', 'Current assets', 'Schedule 4', 'Current Asset', 0], ['1200', 'Canteen stock', 'Asset', 'Current assets', 'Schedule 4', 'Current Asset', 80000, 'Stock'],
  ['1300', 'Laboratory equipment', 'Asset', 'Fixed assets', 'Schedule 3', 'Fixed Asset', 4000000, '', 'Investing'], ['1310', 'Buildings', 'Asset', 'Fixed assets', 'Schedule 3', 'Fixed Asset', 15000000, '', 'Investing'], ['1400', 'Fixed deposits', 'Asset', 'Investments', 'Schedule 3', 'Investment', 1000000, '', 'Investing'],
  ['2001', 'Vendors payable', 'Liability', 'Current liabilities', 'Schedule 2', 'Current Liability', -60000], ['2010', 'Statutory dues payable', 'Liability', 'Current liabilities', 'Schedule 2', 'Current Liability', 0], ['2100', 'Term loan', 'Liability', 'Loans', 'Schedule 2', 'Loan', -3000000, '', 'Financing'],
  ['3001', 'Capital fund', 'Capital Fund', 'Capital fund', 'Schedule 1', 'General', null, '', 'Financing'],
  ['4001', 'Tuition fee income', 'Income', 'Fee income', 'Schedule 6', 'General', 0], ['4002', 'Examination fee income', 'Income', 'Fee income', 'Schedule 6', 'General', 0], ['4003', 'Other fee income', 'Income', 'Fee income', 'Schedule 6', 'General', 0], ['4010', 'Programme income', 'Income', 'Academic income', 'Schedule 6', 'General', 0],
  ['4020', 'Grants received', 'Income', 'Other income', 'Schedule 7', 'General', 0], ['4030', 'Interest income', 'Income', 'Other income', 'Schedule 7', 'General', 0], ['4100', 'Canteen sales', 'Income', 'Canteen', 'Schedule 7', 'General', 0, 'Sales / direct income'],
  ['5001', 'Teaching salaries', 'Expenditure', 'Employee cost', 'Schedule 8', 'Salary', 0], ['5002', 'Administration salaries', 'Expenditure', 'Employee cost', 'Schedule 8', 'Salary', 0], ['5010', 'Electricity', 'Expenditure', 'Running cost', 'Schedule 9', 'General', 0], ['5011', 'Internet and software', 'Expenditure', 'Running cost', 'Schedule 9', 'General', 0],
  ['5020', 'Laboratory consumables', 'Expenditure', 'Academic cost', 'Schedule 9', 'General', 0], ['5030', 'Library books and journals', 'Expenditure', 'Academic cost', 'Schedule 9', 'General', 0], ['5040', 'Repairs and maintenance', 'Expenditure', 'Running cost', 'Schedule 9', 'General', 0], ['5050', 'Fee concession', 'Expenditure', 'Academic cost', 'Schedule 9', 'General', 0],
  ['5060', 'Bank charges', 'Expenditure', 'Finance cost', 'Schedule 10', 'General', 0], ['5070', 'Interest on loan', 'Expenditure', 'Finance cost', 'Schedule 10', 'General', 0], ['5080', 'Depreciation', 'Expenditure', 'Depreciation', 'Schedule 10', 'Depreciation', 0],
  ['5100', 'Canteen purchases', 'Expenditure', 'Canteen', 'Schedule 9', 'General', 0, 'Purchases'], ['5101', 'Canteen wages', 'Expenditure', 'Canteen', 'Schedule 9', 'General', 0, 'Direct expense'], ['5110', 'Change in canteen stock', 'Expenditure', 'Canteen', 'Schedule 9', 'General', 0, 'Stock adjustment']
];
function accounts(tag) {
  const fund = -ACCOUNTS.reduce((t, a) => t + (a[6] || 0), 0);
  return ACCOUNTS.map(([code, name, nature, group, schedule, subtype, open, trading = '', cashflow = 'Operating']) => { const o = open === null ? fund : open; return { code: `${tag}-${code}`, name: `${tag} ${name}`, nature, group, schedule, subtype, cashflow, opening: Math.abs(o), openingtype: o < 0 ? 'Cr' : 'Dr', trading, active: 'Yes' }; });
}
const parties = (tag, staff) => [...[['V1', 'City Lab Supplies'], ['V2', 'Readers Book House'], ['V3', 'Fresh Foods Traders']].map(([c, n]) => ({ code: `${tag}-${c}`, name: `${tag} ${n}`, partytype: 'Vendor' })), { code: `${tag}-C1`, name: `${tag} Education Trust`, partytype: 'Customer' },
  ...staff.map((s, i) => ({ code: `${tag}-E${i + 1}`, name: `${s.name} (${tag})`.slice(-150), partytype: 'Employee' }))].map(p => ({ gstin: '', phone: '', email: '', active: 'Yes', ...p }));
const centres = (tag, programs) => [
  ...programs.map((p, i) => ({ code: `${tag}-CC-P${i + 1}`, name: `${tag} ${p.program}`.slice(0, 150), department: p.program, campus: i % 2 ? 'City campus' : 'Main campus', unit: 'Teaching', activity: 'Teaching' })),
  ...[['ADMIN', 'Administration', 'Support services', 'Administration'], ['LIB', 'Library', 'Support services', 'Library'], ['CANTEEN', 'Canteen', 'Canteen', 'Canteen']].map(([c, n, unit, activity]) => ({ code: `${tag}-CC-${c}`, name: `${tag} ${n}`, department: n, campus: 'Main campus', unit, activity }))
].map(c => ({ ...c, active: 'Yes' }));
const share = weights => { const total = weights.reduce((a, b) => a + b, 0), out = weights.map(w => Math.floor(w * 100 / total)); out[0] += 100 - out.reduce((a, b) => a + b, 0); return out; };
const allocations = (tag, fy, programs) => {
  const to = weights => share(weights).map((p, i) => `${tag}-CC-P${i + 1}:${p}`).join(', ');
  return [{ name: `${tag} Administration`, source: `${tag}-CC-ADMIN`, basis: 'Equal share', targets: to(programs.map(() => 1)) }, { name: `${tag} Library`, source: `${tag}-CC-LIB`, basis: 'Number of students', targets: to(programs.map((_, i) => STUDENTS[i])) }].map(a => ({ financialyear: fy, costcategory: '', ...a }));
};
const strengths = (tag, fy, programs) => programs.flatMap((p, i) => COURSES.map((course, j) => ({ financialyear: fy, program: p.program, course, costcentre: `${tag}-CC-P${i + 1}`, unit: '', students: j ? STUDENTS[i] / 2 : STUDENTS[i] / 2 })));

const CLASS = { 5001: ['Employee cost', 'Direct', 'Fixed'], 5002: ['Employee cost', 'Indirect', 'Fixed'], 5010: ['Utilities', 'Indirect', 'Variable'], 5011: ['Utilities', 'Indirect', 'Fixed'], 5020: ['Teaching material', 'Direct', 'Variable'], 5030: ['Teaching material', 'Indirect', 'Fixed'], 5040: ['Maintenance', 'Indirect', 'Variable'], 5070: ['Finance cost', 'Indirect', 'Fixed'], 5080: ['Depreciation', 'Indirect', 'Fixed'], 5100: ['Canteen', 'Direct', 'Variable'], 5101: ['Canteen', 'Direct', 'Variable'], 5110: ['Canteen', 'Direct', 'Variable'] };
// The vouchers of one financial year up to `until`. The previous year is shorter: one set for each quarter.
function vouchers({ tag, fy, until, programs, staff, previous = false }) {
  const k = c => `${tag}-${c}`, out = []; let cheque = previous ? 100 : 500;
  const line = (code, amount, extra = {}) => { const [costcategory = '', costnature = '', behaviour = ''] = CLASS[code] || [], x = { ...extra }; if (x.costcentre) x.costcentre = k(`CC-${x.costcentre}`); if (x.party) x.party = k(x.party); return { account: k(code), debit: amount > 0 ? amount : 0, credit: amount < 0 ? -amount : 0, costcategory, costnature, behaviour, ...x }; };
  const add = (vouchertype, date, narration, lines, bank) => { const sum = lines.reduce((t, l) => t + l.debit - l.credit, 0), all = lines.filter(l => l.debit || l.credit); if (sum) throw Error(`Dummy voucher does not balance: ${narration}`); if (date <= until) out.push({ vouchertype, date, reference: bank ? `CHQ${++cheque}` : '', narration: `Dummy data: ${narration}`, lines: all }); };
  const P = programs.map((p, i) => ({ i, program: p.program, cc: `P${i + 1}`, weight: STUDENTS[i] / 60 })), round = n => Math.round(n / 100) * 100;
  const list = months(fy).map((ym, m) => ({ ym, m })).filter(x => !previous || x.m % 3 === 2);
  for (const { ym, m } of list) {
    const f = previous ? 2.7 : 1 + (m % 3) * 0.04, a = n => round(n * f), quarter = m % 3 === 2, canteen = { costcentre: 'CANTEEN' };
    const income = P.map(p => line(4010, -a(240000 * p.weight), { costcentre: p.cc, program: p.program, course: COURSES[0] }));
    add('Receipt', day(ym, 5), 'programme income of the month', [line(1010, income.reduce((t, l) => t + l.credit, 0)), ...income]);
    add('Receipt', day(ym, 9), 'canteen sales', [line(1001, a(95000)), line(4100, -a(95000), canteen)]);
    add('Contra', day(ym, 10), 'cash deposited in the bank', [line(1010, a(80000)), line(1001, -a(80000))]);
    add('Payment', day(ym, 11), 'canteen purchases', [line(5100, a(45000), { ...canteen, party: 'V3' }), line(1010, -a(45000))], true);
    add('Payment', day(ym, 12), 'canteen wages in cash', [line(5101, a(12000), canteen), line(1001, -a(12000))]);
    add('Payment', day(ym, 14), 'electricity and internet', [line(5010, a(18500), { costcentre: 'ADMIN' }), line(5011, a(6000), { costcentre: 'ADMIN' }), line(1010, -a(18500) - a(6000))], true);
    const lab = P.map(p => line(5020, a(14000 * p.weight), { costcentre: p.cc, program: p.program, course: COURSES[1] })), labTotal = lab.reduce((t, l) => t + l.debit, 0);
    add('Journal', day(ym, 16), 'laboratory consumables bought on credit', [...lab, line(2001, -labTotal, { party: 'V1' })]);
    add('Payment', day(ym, 24), 'part payment to the laboratory vendor', [line(2001, round(labTotal * 0.8), { party: 'V1' }), line(1010, -round(labTotal * 0.8))], true);
    add('Payment', day(ym, 20), 'library books and journals', [line(5030, a(15000), { costcentre: 'LIB', party: 'V2' }), line(1010, -a(15000))], true);
    const teach = P.map(p => line(5001, a(110000 * p.weight), { costcentre: p.cc, program: p.program, course: COURSES[0], ...(staff.length ? { party: `E${(p.i % staff.length) + 1}` } : {}) })), admin = a(70000), gross = teach.reduce((t, l) => t + l.debit, 0) + admin, held = previous ? 0 : round(gross * 0.1);
    add('Payment', day(ym, 28), 'salaries of the month', [...teach, line(5002, admin, { costcentre: 'ADMIN' }), line(1010, held - gross), line(2010, -held)], true);
    if (held && m < 11) add('Payment', day(months(fy)[m + 1], 7), 'tax and provident fund of last month', [line(2010, held), line(1010, -held)], true);
    if (quarter) {
      add('Receipt', day(ym, 18), 'grant received', [line(1010, a(150000)), line(4020, -a(150000), { party: 'C1', costcentre: 'ADMIN' })]);
      add('Receipt', day(ym, 22), 'interest on fixed deposits', [line(1010, a(17500)), line(4030, -a(17500), { costcentre: 'ADMIN' })]);
      add('Payment', day(ym, 23), 'loan instalment with interest', [line(2100, a(75000)), line(5070, a(25000), { costcentre: 'ADMIN' }), line(1010, -a(75000) - a(25000))], true);
      add('Journal', day(ym, 31), 'depreciation of the quarter', [line(5080, a(110000), { costcentre: 'ADMIN' }), line(1300, -a(60000)), line(1310, -a(50000))]);
      add('Adjustment', day(ym, 31), 'canteen stock counted', [line(1200, a(4000)), line(5110, -a(4000), canteen)]);
    }
    if (!previous && m === 1) add('Payment', day(ym, 19), 'computers for the smart lab', [line(1300, 600000, { costcentre: 'P1', project: `${tag} Smart lab` }), line(1010, -600000)], true);
    if (!previous && m === 2) add('Payment', day(ym, 26), 'repairs of classrooms', [line(5040, 32000, { costcentre: 'ADMIN' }), line(1010, -32000)], true);
  }
  return out.sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : 0));
}

function budgets(tag, fy, programs) {
  const k = c => `${tag}-${c}`, base = { financialyear: fy, project: '', budgettype: 'Revenue', phasing: 'Even', remarks: 'Dummy data' }, out = [];
  programs.forEach((p, i) => { const w = STUDENTS[i] / 60, own = { ...base, department: p.program, costcentre: k(`CC-P${i + 1}`) }; out.push({ ...own, account: k(4010), amount: Math.round(3000000 * w) }, { ...own, account: k(5001), amount: Math.round(1350000 * w) }, { ...own, account: k(5020), amount: Math.round(165000 * w) }); });
  const admin = { ...base, department: 'Administration', costcentre: k('CC-ADMIN') };
  out.push({ ...admin, account: k(5002), amount: 860000 }, { ...admin, account: k(5010), amount: 215000 }, { ...base, department: 'Library', costcentre: k('CC-LIB'), account: k(5030), amount: 190000, phasing: '5,5,15,10,10,10,10,10,10,5,5,5' }, { ...base, department: programs[0].program, costcentre: k('CC-P1'), project: `${tag} Smart lab`, budgettype: 'Capital', account: k(1300), amount: 900000 });
  out.push({ ...admin, account: k(5040), amount: 75000, decide: 'Reject' }, { ...admin, account: k(5011), amount: 80000, decide: '' });
  return out;
}
const commitments = (tag, fy, programs, until) => { const m = months(fy), k = c => `${tag}-${c}`, own = { financialyear: fy, department: programs[0].program, costcentre: k('CC-P1'), project: '' }, cap = d => (d > until ? until : d); return [
  { ...own, pono: `${tag}/PO/1`, podate: cap(day(m[0], 20)), vendor: `${tag} City Lab Supplies`, account: k(1300), project: `${tag} Smart lab`, amount: 600000, settled: 600000, status: 'Closed' },
  { ...own, pono: `${tag}/PO/2`, podate: cap(day(m[2], 8)), vendor: `${tag} City Lab Supplies`, account: k(1300), project: `${tag} Smart lab`, amount: 180000, settled: 60000, status: 'Open' },
  { ...own, pono: `${tag}/PO/3`, podate: cap(day(m[3], 12)), vendor: `${tag} City Lab Supplies`, account: k(5020), amount: 25000, settled: 0, status: 'Open' },
  { financialyear: fy, department: 'Library', costcentre: k('CC-LIB'), project: '', pono: `${tag}/PO/4`, podate: cap(day(m[4], 3)), vendor: `${tag} Readers Book House`, account: k(5030), amount: 40000, settled: 15000, status: 'Open' }
]; };

const feeCategory = tag => `${tag} Fees`;
function feeMaps(tag) {
  const k = c => `${tag}-${c}`, row = (feeitem, income) => ({ feecategory: feeCategory(tag), feeitem, receivable: k(1100), income: k(income), collection: k(1011), concession: k(5050), refundaccount: '', costcentre: '', active: 'Yes' });
  return { maps: [row('Dummy tuition fee', 4001), row('Dummy examination fee', 4002), row('', 4003)], modes: [{ paymode: `${tag} Cash`, account: k(1001) }, { paymode: `${tag} Bank transfer`, account: k(1011) }] };
}
// Three fees for each student. With existing users (settled) nothing is left to pay, so that no real person is asked for money.
function fees({ tag, fy, until, students, programs, settled }) {
  const m = months(fy), cap = d => (d > until ? until : d), rows = [];
  students.forEach((s, i) => [['Dummy tuition fee', 45000, 0, 10], ['Dummy examination fee', 2500, 1, 5], ['Dummy library fee', 1500, 0, 10]].forEach(([feeitem, amount, month, d], j) => {
    const kind = i % 5, concession = kind === 2 && !j ? 5000 : 0, due = amount - concession, paid = settled || kind === 0 || kind === 2 || kind === 4 ? due : kind === 1 ? (j ? 0 : 20000) : 0, refunded = kind === 4 && j === 2 ? 500 : 0, p = programs.find(x => x.programcode === s.programcode) || programs[i % programs.length];
    const charged = cap(day(m[month], d)), paidon = cap(day(m[month + 1], 6 + (i % 4) * 4));
    rows.push({ regno: s.regno, student: s.name, program: p.program, programcode: p.programcode, feeitem, feecategory: feeCategory(tag), feegroup: 'Dummy data', academicyear: fy, semester: '1', amount, concession, paid, balance: due - paid, status: due - paid ? (paid ? 'Partially Paid' : 'Due') : 'Paid', type: 'Debit', comments: `${tag} dummy data`, classdate: charged, duedate: day(m[month + 1], 15),
      ...(paid ? { paiddate: paidon, paymode: `${tag} ${i % 3 ? 'Bank transfer' : 'Cash'}`, paydetails: 'Dummy payment' } : {}), ...(refunded ? { refundedamount: refunded, refundamount: refunded, refunddate: cap(day(m[month + 2], 10)), refundmode: `${tag} Bank transfer`, refundcomments: 'Dummy refund' } : {}) });
  }));
  return rows;
}

// Is a finance record part of the dummy data, the institution's own, or an own record that uses dummy accounts (mixed)?
function owner(kind, data, tag) {
  const mine = v => String(v ?? '').toUpperCase().startsWith(tag), d = data || {};
  const main = { account: [d.code], party: [d.code], costcentre: [d.code], voucher: (d.lines || []).map(l => l.account), budget: [d.account], commitment: [d.account], allocation: [d.source], feemap: [d.feecategory], feemode: [d.paymode], bankline: [d.account], bankrecon: [d.account] }[kind];
  if (kind === 'strength') return mine(d.program) || mine(d.costcentre) ? 'dummy' : 'own';
  if (!main) return 'own'; if (main.length && main.every(mine)) return 'dummy';
  const other = { voucher: (d.lines || []).flatMap(l => [l.account, l.party, l.costcentre]), budget: [d.costcentre], commitment: [d.costcentre], allocation: String(d.targets || '').split(',').map(t => t.trim()), feemap: ['receivable', 'income', 'collection', 'concession', 'refundaccount', 'costcentre'].map(x => d[x]), feemode: [d.account] }[kind] || [];
  return other.some(mine) ? 'mixed' : 'own';
}
module.exports = { PROGRAMS, PEOPLE, COURSES, day, months, nextDay, accounts, parties, centres, allocations, strengths, vouchers, budgets, commitments, feeCategory, feeMaps, fees, owner, previousFY: engine.previousFY };
