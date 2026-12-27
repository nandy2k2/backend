// Rules of Fees type master, Fees entry and Fees collection (menus Menu Master and Menu Students).
const { text, key, day, number, todayIndia, MAX } = require('./onboardingDesk'), { semKey } = require('./examConductRules');
const TYPES = ['Regular', 'Optional', 'Income'], APPLIES = ['Male', 'Female', 'Both'], QUOTAS = ['Regular', 'Management', 'Vacant'];
// Payment mode -> the money column of the student ledger. ACPC and Fee Card have no column of their own.
const MODES = { Cash: 'cash', Cheque: 'cheque', 'Bank Transfer': 'neft', 'Debit Card': 'card', 'Credit Card': 'card', ACPC: '', 'Fee Card': '', PayTM: 'upi' };
const oneOf = (list, v) => list.find(x => key(x) === key(v)) || '', paise = v => Math.round((Number(v) || 0) * 100), sum = l => l.reduce((t, x) => t + paise(x), 0) / 100;
const MARK = 'menufee:', feeId = (quota, headid) => `${MARK}${quota}:${headid}`, isOurs = r => text(r.feeid).startsWith(MARK), quotaOfRow = r => oneOf(QUOTAS, text(r.feeid).split(':')[1]);

function head(b = {}) {
  const e = {}, v = { feeshead: text(b.feeshead), feetype: oneOf(TYPES, b.feetype), applies: oneOf(APPLIES, b.applies) };
  if (!v.feeshead) e.feeshead = 'Enter the fees head'; else if (v.feeshead.length > 120) e.feeshead = 'Use at most 120 letters'; else if (/^sample\b/i.test(v.feeshead)) e.feeshead = 'This is the sample row. Replace it with your own data.';
  if (!v.feetype) e.feetype = 'Choose Regular, Optional or Income'; if (!v.applies) e.applies = 'Choose Male, Female or Both';
  return { value: { ...v, uniquekey: key(v.feeshead).replace(/\s+/g, ' ') }, errors: e };
}
// An empty box is 0. Anything that is not a plain amount is an error.
const amount = v => (text(v) === '' ? 0 : number(v));
function entryRows(rows, heads, count) {
  const e = {}, out = [], known = new Map(heads.map(h => [String(h._id), h])), seen = new Set();
  for (const r of Array.isArray(rows) ? rows : []) {
    const id = text(r?.headid), list = Array.isArray(r?.amounts) ? r.amounts : []; if (!known.has(id) || seen.has(id)) { e.rows = seen.has(id) ? 'A fees head is entered twice' : 'A fees head was deleted. Load the page again.'; continue; } seen.add(id);
    if (list.length > count) e.rows = `This program has ${count} semesters`;
    const amounts = Array.from({ length: count }, (_, i) => amount(list[i])); amounts.forEach((a, i) => { if (!(a >= 0 && a <= MAX)) e[`${id}.${i}`] = 'Enter 0 or more'; }); if (amounts.some(a => a > 0)) out.push({ headid: id, amounts });
  }
  if (!Object.keys(e).length && !out.length) e.rows = 'Enter at least one amount'; return { rows: out, errors: e };
}
const genderOf = v => (/^m(ale)?$/i.test(text(v)) ? 'Male' : /^f(emale)?$/i.test(text(v)) ? 'Female' : ''), quotaOf = v => oneOf(QUOTAS, text(v).replace(/\s+quota$/i, ''));
/* What a student owes for a semester, and which fees still have to be added to the ledger.
   entries: the Fees entry records of the year and program. ledger: the student's ledger rows of that semester.
   ask 'quota': the fees quota is not clear. ask 'other': the semester already has fees from another fees page, so adding more needs a yes. */
function plan({ student, semester, entries, heads, ledger, inclass, quota, confirm, add = [] }) {
  const ours = ledger.filter(isOurs), others = ledger.filter(r => !isOurs(r) && !/^fine:/.test(text(r.feeid)) && !text(r.libraryfinekey) && !/^fine$/i.test(text(r.feetype))), have = new Set(ledger.map(r => key(r.feeitem))), ids = new Set(ours.map(r => text(r.feeid).split(':')[2])), at = e => e.semesters.findIndex(s => semKey(s) === semKey(semester)), byId = new Map(heads.map(h => [String(h._id), h]));
  const feesOf = e => { const i = at(e); return i < 0 ? [] : e.rows.map(r => ({ h: byId.get(String(r.headid)), amount: Number(r.amounts[i]) || 0 })).filter(x => x.h && x.amount > 0).map(x => ({ id: String(x.h._id), feeshead: x.h.feeshead, feetype: x.h.feetype, applies: x.h.applies, amount: x.amount })); };
  const sex = genderOf(student.gender), fits = f => f.applies === 'Both' || f.applies === sex, all = entries.map(e => ({ quota: e.quota, fees: feesOf(e) })).filter(x => x.fees.length), known = quotaOf(student.quota), used = (ours.length && quotaOfRow(ours[0])) || [known, oneOf(QUOTAS, quota)].filter(q => all.some(x => x.quota === q)).pop() || '';
  const mine = all.find(x => x.quota === used)?.fees || [], missing = mine.filter(f => fits(f) && !ids.has(f.id) && !have.has(key(f.feeshead))), optional = missing.filter(f => f.feetype === 'Optional'), create = [...missing.filter(f => f.feetype !== 'Optional'), ...optional.filter(f => add.includes(f.id))];
  const choices = all.map(x => ({ quota: x.quota, total: sum(x.fees.filter(f => fits(f) && f.feetype !== 'Optional').map(f => f.amount)) })), out = { quota: used, choices, optional: optional.filter(f => !add.includes(f.id)), create: [], ask: '', note: '' };
  if (!all.length) out.note = ledger.length ? '' : 'nofees'; else if (!inclass) out.note = 'moved'; else if (!used) out.ask = 'quota'; else if (create.length && others.length && !ours.length && !confirm) { out.ask = 'other'; out.waiting = create; out.others = { n: others.length, amount: sum(others.map(r => r.amount)) }; } else out.create = create;
  if (out.ask || out.note === 'moved') out.optional = []; out.nogender = !sex && mine.some(f => f.applies !== 'Both' && !ids.has(f.id)); return out;
}
const dueOf = ledger => sum(ledger.map(r => Math.max(0, Number(r.balance) || 0)));
function payment(b = {}, due, today = todayIndia()) {
  const e = {}, mode = oneOf(Object.keys(MODES), b.mode), paid = number(b.amount), date = day(text(b.date) || today), v = { mode, amount: paid, date: date || '', chequeno: text(b.chequeno), chequedate: '', bankname: text(b.bankname) };
  if (!(paid > 0)) e.amount = 'Enter an amount above 0'; else if (paise(paid) > paise(due)) e.amount = due > 0 ? `The total due is ₹${due.toLocaleString('en-IN')}. Enter this amount or less.` : 'Nothing is due for this semester';
  if (!date) e.date = 'Enter a valid date'; else if (date > today) e.date = 'The date cannot be in the future'; if (!mode) e.mode = 'Choose the payment mode';
  if (mode === 'Cheque') { const d = day(b.chequedate); if (!/^\d{6,9}$/.test(v.chequeno)) e.chequeno = 'Enter the 6 to 9 digits of the cheque no'; if (!d) e.chequedate = d === null ? 'This is not a valid date' : 'Enter the cheque date'; else { v.chequedate = d; if (d > today) e.chequedate = 'This cheque is post-dated. Use PDC in Fees dashboard admin.'; } if (!v.bankname) e.bankname = 'Enter the bank name'; }
  else if (mode === 'Cash') { v.chequeno = ''; v.bankname = ''; }
  if (v.chequeno.length > 60) e.chequeno = 'Use at most 60 letters'; if (v.bankname.length > 100) e.bankname = 'Use at most 100 letters'; return { value: v, errors: e };
}
const dmy = d => d.split('-').reverse().join('-'), details = v => (v.mode === 'Cheque' ? `Cheque ${v.chequeno}, dated ${dmy(v.chequedate)}, ${v.bankname}` : [v.chequeno && `Reference ${v.chequeno}`, v.bankname].filter(Boolean).join(', '));
// The money goes to the fees in the order they were added to the ledger.
function split(ledger, total) { let left = paise(total); const out = []; for (const r of ledger) { const p = Math.min(left, Math.max(0, paise(r.balance))); if (p > 0) { out.push({ id: String(r._id), feeitem: text(r.feeitem), paise: p }); left -= p; } } return out; }
module.exports = { TYPES, APPLIES, QUOTAS, MODES, MARK, feeId, isOurs, head, amount, entryRows, plan, dueOf, payment, details, split, sum, paise, genderOf, quotaOf, oneOf };
