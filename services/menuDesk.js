// Rules of Menu Utility and the new pages of the Reports menu.
const D = require('./onboardingDesk'), { semKey } = require('./examConductRules'), { rank, isLower, validYear } = require('../controllers/coordinatorPromotions');
const { text, key } = D, TYPES = ['Courier', 'Hand delivery', 'Post'], YESNO = ['Yes', 'No'], TERMS = ['1', '2', '3'], MAX = 10000000, round = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100 || 0;
const pick = (list, v) => list.find(x => key(x) === key(v)) || '';
const words = (e, f, v, label, max, need = true) => { const s = text(v); if (!s && need) e[f] = `Enter the ${label}`; else if (s.length > max) e[f] = `Use at most ${max} letters`; else if (/^sample\b/i.test(s)) e[f] = 'This is the sample row. Replace it with your own data.'; return s; };
const money = (e, f, v, label) => { if (text(v) === '') return 0; const n = D.number(v); if (!(n >= 0 && n <= MAX)) { e[f] = `Enter a valid ${label}, 0 or more`; return 0; } return n; };
// Empty means today. A future date is refused.
const past = (e, f, v, label, old) => { const d = text(v) ? D.day(v) : old || D.todayIndia(); if (!d) e[f] = `Enter a valid ${label}`; else if (d > D.todayIndia()) e[f] = `The ${label} cannot be in the future`; return d || ''; };

// staff: Map of email -> { email, name }.
function letter(kind, b = {}, staff, inwards = [], old) {
  const e = {}, inward = kind === 'inward', date = past(e, 'date', b.date, `${kind} date`, old?.date), receiptdate = past(e, 'receiptdate', b.receiptdate, 'receipt date', old?.receiptdate), subject = words(e, 'subject', b.subject, 'subject', 300);
  const mail = inward ? 'forwhomemail' : 'fromwhomemail', named = inward ? 'forwhom' : 'fromwhom', other = inward ? 'fromwhom' : 'forwhom', kept = old && key(old[mail]) === key(b[mail]) ? { email: old[mail], name: old[named] } : null, person = staff.get(key(b[mail])) || kept;
  if (!person) e[mail] = text(b[mail]) ? 'This is not an active user' : 'Choose the user';
  const v = { date, receiptdate, subject, [mail]: person?.email || '', [named]: person?.name || '', [other]: words(e, other, b[other], inward ? 'sender' : 'receiver', 200), receivedby: words(e, 'receivedby', b.receivedby, 'name of the person who received it', 150, inward) };
  if (!inward) {
    const type = pick(TYPES, b.type), reply = text(b.inwardreply) ? pick(YESNO, b.inwardreply) : 'No'; if (!type) e.type = 'Choose courier, hand delivery or post'; if (!reply) e.inwardreply = 'Choose Yes or No';
    Object.assign(v, { fromwhere: words(e, 'fromwhere', b.fromwhere, 'place it is sent from', 200), content: words(e, 'content', b.content, 'content', 2000, false), type, charges: money(e, 'charges', b.charges, 'charge'), note: words(e, 'note', b.note, 'note', 1000, false), inwardreply: reply || 'No', inwardid: '', inwardno: '', inwardsubject: '' });
    if (reply === 'Yes') {
      const hit = inwards.find(i => (text(b.inwardid) ? String(i._id) === text(b.inwardid) : text(b.inwardno) && key(i.no) === key(b.inwardno))), same = old?.inwardid && old.inwardid === text(b.inwardid) ? { _id: old.inwardid, no: old.inwardno, subject: old.inwardsubject } : null, i = hit || same;
      if (i) Object.assign(v, { inwardid: String(i._id), inwardno: i.no, inwardsubject: i.subject }); else if (text(b.inwardno)) e.inwardsubject = `${text(b.inwardno)} is not in the Inward register`; else v.inwardsubject = words(e, 'inwardsubject', b.inwardsubject, 'inward subject', 300);
      if (hit && date && hit.date > date) e.inwardsubject = `This inward is dated ${hit.date}, after the outward date`;
    }
  }
  v.uniquekey = [v.date, v[mail], v[other], v.subject].map(key).join('|'); return { value: v, errors: e };
}
function certType(b = {}) {
  const e = {}, name = words(e, 'name', b.name, 'certificate type', 120), active = text(b.active) ? pick(YESNO, b.active) : 'Yes'; if (!active) e.active = 'Choose Yes or No';
  return { value: { name, charges: money(e, 'charges', b.charges, 'charge'), description: words(e, 'description', b.description, 'description', 500, false), active: active || 'Yes', uniquekey: key(name) }, errors: e };
}
// types: active names of the master. An old record keeps its own type.
function certificate(b = {}, student, types, old) {
  const e = {}, type = types.find(t => key(t) === key(b.type)) || (old && key(old.type) === key(b.type) ? old.type : ''), issuedate = past(e, 'issuedate', b.issuedate, 'issue date', old?.issuedate); if (!type) e.type = text(b.type) ? `${text(b.type)} is not an active type in Certificate type master` : 'Choose the type of certificate';
  if (!student) e.student = 'Choose the student'; else if (!old && ((text(b.academicyear) && key(b.academicyear) !== key(student.academicyear)) || (text(b.programcode) && key(b.programcode) !== key(student.programcode)) || (text(b.semester) && semKey(b.semester) !== semKey(student.semester)))) e.student = `${student.name} is not in this class`;
  const amount = money(e, 'amount', b.amount, 'charge'), paid = money(e, 'paid', b.paid, 'paid amount'), termfee = money(e, 'termfee', b.termfee, 'term fee'), expenseamount = money(e, 'expenseamount', b.expenseamount, 'amount'), raw = text(b.paydate), paydate = raw ? past(e, 'paydate', raw, 'pay date') : '';
  if (!e.paid && !e.amount && paid > amount) e.paid = 'Fees paid cannot be more than the charges'; if (paid > 0 && !raw) e.paydate = 'Enter the pay date'; if (raw && !paid && !e.paid) e.paydate = 'Remove the pay date, or enter the fees paid';
  const term = pick(TERMS, b.term), expenseterm = pick(TERMS, b.expenseterm); if (text(b.term) && !term) e.term = 'Choose term 1, 2 or 3'; else if (termfee && !term) e.term = 'Choose the term'; if (text(b.expenseterm) && !expenseterm) e.expenseterm = 'Choose term 1, 2 or 3'; else if (expenseamount && !expenseterm) e.expenseterm = 'Choose the term of the expenses';
  const s = old || student || {}, id = old ? old.studentid : String(student?._id || '');
  return { value: { issuedate, type, academicyear: text(s.academicyear), program: text(s.program), programcode: text(s.programcode), semester: text(s.semester), section: text(s.section), studentid: id, student: text(old ? old.student : s.name), regno: text(s.regno), amount, paid, paydate, term, termfee, expenseterm, expenseamount, uniquekey: [id, type, issuedate].map(key).join('|') }, errors: e };
}
// One line for each fee item of a receipt. The lines of a receipt always add up to the money received.
function collectionLines(rows) {
  const out = [];
  for (const r of rows) {
    if (r.receiptstatus === 'Cancelled') continue; const base = { receiptno: r.transactionid, date: D.dayOf(r.paiddate), student: r.student, regno: r.regno, paymode: text(r.originalmode).toUpperCase() || 'NOT SPECIFIED', reference: r.chequenumber || '', collectedby: r.collectedbyname || '', receipt: r._id }, cls = x => ({ program: text(x.program) || r.program, programcode: text(x.programcode) || r.programcode, academicyear: text(x.academicyear) || r.academicyear, semester: text(x.semester) || r.semester }); let sum = 0;
    for (const i of r._items || []) { const amount = round(i.paidamount ?? i.payingamount); if (!amount) continue; sum += amount; out.push({ ...base, ...cls(i), feegroup: text(i.feegroup), feeitem: text(i.feeitem) || 'Not specified', amount }); }
    const rest = round(r.totalpaid - sum); if (rest) out.push({ ...base, ...cls({}), feegroup: '', feeitem: !(r._items || []).length ? text(r.feeitem) || 'Not split by fee item' : rest > 0 ? 'Late fine and other' : 'Adjustment', amount: rest });
  }
  return out;
}
const isCancelled = u => /^admission cancelled$/i.test(text(u.status1));
function feeStatus(t) { return !t || !t.n ? 'No fees' : t.balance <= 0.004 ? 'Paid' : t.paid > 0 ? 'Part paid' : 'Not paid'; }
// What an enrollment change does to one student. ctx: { semesters, years }
function enrollment(student, b, pending, { semesters, years }) {
  const e = {}, semester = semesters.find(s => semKey(s) === semKey(b.newsemester)) || '', wanted = text(b.newacademicyear), year = years.find(y => key(y) === key(wanted)) || (validYear(wanted) ? wanted : ''), hold = pick(YESNO, b.pendingactive);
  if (!text(b.newsemester)) e.newsemester = 'Choose the new semester'; else if (!semester) e.newsemester = `${text(b.newsemester)} is not in Semester master`; else if (semKey(semester) === semKey(student.semester)) e.newsemester = 'The new semester is the same as the old one'; else if (isLower(student.semester, semester)) e.newsemester = `Semester ${semester} is before semester ${student.semester}`;
  if (!wanted) e.newacademicyear = 'Choose the new academic year'; else if (!year) e.newacademicyear = 'Write the academic year like 2027-28'; else if (year.slice(0, 4) < text(student.academicyear).slice(0, 4)) e.newacademicyear = `${year} is before the present academic year ${student.academicyear}`;
  if (!hold) e.pendingactive = 'Choose Yes or No'; else if (hold === 'Yes' && pending > 0) e.pending = `Fees of ${pending.toLocaleString('en-IN')} are pending`;
  return { to: { semester, academicyear: year, section: text(student.section) }, errors: e };
}
module.exports = { TYPES, TERMS, letter, certType, certificate, collectionLines, isCancelled, feeStatus, enrollment, round, semKey, rank };
