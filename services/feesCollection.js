// Fees dashboard admin: Fees date setup (payment window + fine ranges) and Fees from ledger (create ledger, add fine).
const { fail, text } = require('./feesDashboard');

const DAY = 86400000;
const INACTIVE = /reject|inactive|delet|cancel/i;
const FINE_GROUP = 'Late fee';
const FINE_ITEM = 'Late payment fine';
const money = v => Math.round((Number(v) || 0) * 100) / 100;

// Dates are whole days. Stored as UTC midnight; "today" is the India date.
const isDay = v => /^\d{4}-\d{2}-\d{2}$/.test(text(v)) && !Number.isNaN(new Date(`${text(v)}T00:00:00Z`).getTime());
const toDate = v => new Date(`${text(v)}T00:00:00Z`);
const dayKey = d => (d instanceof Date ? d : new Date(d)).toISOString().slice(0, 10);
const todayIndia = (now = new Date()) => new Date(now.getTime() + 330 * 60000).toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round((toDate(b) - toDate(a)) / DAY); // b - a in days

// Validates the date setup form. Returns { startdate, enddate, fines } as Dates.
function cleanDates(body = {}) {
  const start = text(body.startdate), end = text(body.enddate);
  if (!isDay(start)) throw fail('Choose the payment start date');
  if (!isDay(end)) throw fail('Choose the last date to pay without fine');
  if (end < start) throw fail('The last date to pay must be on or after the start date');
  const rows = Array.isArray(body.fines) ? body.fines : [];
  if (rows.length > 20) throw fail('At most 20 fine ranges');
  const fines = rows.map((r, i) => {
    const n = `Fine range ${i + 1}`, from = text(r.from), to = text(r.to), amount = Number(r.amount), type = text(r.type) || 'Flat';
    if (!isDay(from) || !isDay(to)) throw fail(`${n}: choose the start and end dates`);
    if (to < from) throw fail(`${n}: end date is before start date`);
    if (from <= end) throw fail(`${n}: fines start after the last date to pay (${end})`);
    if (!Number.isFinite(amount) || amount <= 0 || amount > 1e8) throw fail(`${n}: enter a fine amount above 0`);
    if (!['Flat', 'Per day'].includes(type)) throw fail(`${n}: fine type is Flat or Per day`);
    return { from, to, amount: money(amount), type };
  }).sort((a, b) => a.from.localeCompare(b.from));
  fines.forEach((f, i) => { if (i && f.from <= fines[i - 1].to) throw fail(`Fine ranges ${fines[i - 1].from} to ${fines[i - 1].to} and ${f.from} to ${f.to} overlap`); });
  return { startdate: toDate(start), enddate: toDate(end), fines: fines.map(f => ({ ...f, from: toDate(f.from), to: toDate(f.to) })) };
}

// Fine for paying on `payday` (YYYY-MM-DD). The range the day falls in sets the fine (a gap uses the range before it,
// after the last range the last range applies). Flat = its amount; Per day = its amount x days late after the last date to pay.
function computeFine(setup, payday) {
  if (!setup) return { amount: 0, status: 'none', message: 'No fees date setup for this program and semester, so no fine applies.' };
  const end = dayKey(setup.enddate), start = dayKey(setup.startdate);
  const base = { enddate: end, startdate: start, payday, daysLate: Math.max(0, daysBetween(end, payday)) };
  if (payday < start) return { ...base, amount: 0, status: 'early', message: `Payment window opens on ${start}.` };
  if (payday <= end) return { ...base, amount: 0, status: 'ontime', message: `Within the payment window (last date ${end}). No fine.` };
  const ranges = (setup.fines || []).map(f => ({ from: dayKey(f.from), to: dayKey(f.to), amount: Number(f.amount), type: f.type })).sort((a, b) => a.from.localeCompare(b.from));
  const range = [...ranges].reverse().find(r => r.from <= payday);
  if (!range) return { ...base, amount: 0, status: 'late', message: `Paid ${base.daysLate} day(s) after ${end}; no fine range applies yet.` };
  // The fine stops growing once the last fine range ends: later dates are charged as on that end date.
  const last = ranges[ranges.length - 1], capped = payday > last.to;
  const fineDays = capped ? Math.max(0, daysBetween(end, last.to)) : base.daysLate;
  const amount = money(range.type === 'Per day' ? range.amount * fineDays : range.amount);
  const how = range.type === 'Per day' ? `₹${range.amount}/day × ${fineDays} day(s) late` : `flat ₹${range.amount}`;
  const cap = capped ? ` Capped at the last fine date ${last.to}.` : '';
  return { ...base, amount, status: 'fine', range, capped, fineDays, message: `Paid ${base.daysLate} day(s) after ${end}. Fine range ${range.from} to ${range.to}: ${how}.${cap}` };
}

// Same matching rule as lead fees: an empty / All / Any fee value matches everyone; otherwise it must equal the student's value.
const matches = (feeValue, value) => !text(feeValue) || /^(all|any|na|both)$/i.test(text(feeValue)) || !text(value) || text(feeValue).toLowerCase() === text(value).toLowerCase();
const studentCategory = s => text(s.feecategory) || text(s.category);
const feeFits = (fee, s) => !INACTIVE.test(text(fee.status)) && Number(fee.amount) > 0 && matches(fee.feecategory, studentCategory(s)) &&
  matches(fee.quota, s.quota) && matches(fee.gender, s.gender) && matches(fee.regulation, s.regulation);

// Ledger row from a fee row, with the same fields fee application writes.
function ledgerRow(student, fee, scope, duedate, actor) {
  const amount = money(fee.amount);
  return {
    name: actor.name || actor.email, user: student.email || student.user || '', feegroup: fee.feegroup || 'NA', regno: student.regno || 'NA', student: student.name || 'NA',
    feeitem: fee.feeeitem || 'NA', amount, paid: 0, concession: 0, balance: amount, Latefinedue: 0, Latefinepaid: 0,
    refundable: fee.refundable || 'No', refundamount: Number(fee.refundamount) || 0, refundedamount: 0, cash: 0, upi: 0, cheque: 0, card: 0, pg: 0, neft: 0,
    feebook: fee.feebook || '', feecounter: '', paymode: '', paydetails: '', feecategory: fee.feecategory || studentCategory(student), feetype: fee.feetype || '',
    semester: scope.semester, cashbook: fee.cashbook || '', institution: student.institution || fee.institution || '', type: 'positive', installment: '',
    comments: 'Fees from ledger auto', academicyear: scope.academicyear, colid: student.colid, classdate: new Date(), duedate, status: 'Active',
    programcode: scope.programcode, admissionyear: student.admissionyear || scope.academicyear, regulation: fee.regulation || student.regulation || '',
    major: fee.major || student.Major || '', minor: fee.minor || student.Minor || '', feeid: String(fee._id)
  };
}

const fineKey = (scope, student) => `fine:${scope.academicyear}|${text(scope.programcode).toLowerCase()}|${scope.semester}|${student.regno || student.email}`;
function fineRow(student, scope, amount, actor, payday) {
  const row = ledgerRow(student, { feegroup: FINE_GROUP, feeeitem: FINE_ITEM, amount, feecategory: studentCategory(student) }, scope, toDate(payday), actor);
  return { ...row, feeid: fineKey(scope, student), comments: 'Late payment fine (Fees date setup)', feetype: 'Fine' };
}

module.exports = { FINE_GROUP, FINE_ITEM, money, isDay, toDate, dayKey, todayIndia, daysBetween, cleanDates, computeFine, matches, studentCategory, feeFits, ledgerRow, fineKey, fineRow };
