// Examroll paid report 2: gives every student of one exam a single payment status.
// Students come from four places, so nobody is missed: the classes that take the exam, the exam roll, the exam forms and
// (for a supplementary exam) the students who failed its courses. Payments are read from the student ledger, not from the
// copy kept on the exam roll, because that copy can be out of date.
const { semKey } = require('./examConductRules'); // "1", "Sem 1" and "Semester 1" are the same semester
const text = v => (typeof v === 'string' || typeof v === 'number' ? String(v).trim().replace(/\s+/g, ' ') : ''), key = v => text(v).toLowerCase();
const round = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100 || 0;
const STATUSES = ['Paid', 'Partly paid', 'Not paid', 'No fee due', 'Fee not in ledger', 'Form not submitted', 'Not on exam roll', 'Admission cancelled'];
// For a simple count: everybody who still has something to do has not paid.
const bucket = status => ({ Paid: 'paid', 'No fee due': 'nofee', 'Admission cancelled': 'cancelled' }[status] || 'unpaid');
const isCancelled = u => /^admission cancelled$/i.test(text(u.status1)) || u.cancelled === true;
const live = r => !/^(inactive|cancelled|canceled|deleted)$/i.test(text(r.status));
const balanceOf = r => (r.balance === undefined || r.balance === null ? Number(r.amount || 0) - Number(r.paid || 0) - Number(r.concession || 0) : Number(r.balance) || 0);
const dues = rows => rows.reduce((o, r) => ({ fee: o.fee + (Number(r.amount) || 0), paid: o.paid + (Number(r.paid) || 0), concession: o.concession + (Number(r.concession) || 0), balance: o.balance + Math.max(0, balanceOf(r)) }), { fee: 0, paid: 0, concession: 0, balance: 0 });
const klass = r => `${key(r.programcode)}|${semKey(r.semester)}`;

// The payment of one submitted form.
function formPayment(form, ledger) {
  const rows = ledger.filter(r => live(r) && text(r.feeid).startsWith(`${form._id}-`)), d = dues(rows), total = Number(form.totalfee) || 0;
  if (!rows.length) return total > 0 ? { status: 'Fee not in ledger', fee: total, paid: 0, concession: 0, balance: total } : { status: 'No fee due', fee: 0, paid: 0, concession: 0, balance: 0 };
  return { status: d.balance <= 0.004 ? (d.paid > 0 ? 'Paid' : 'No fee due') : d.paid > 0 ? 'Partly paid' : 'Not paid', ...d };
}
const RANK = { Paid: 0, 'No fee due': 1, 'Partly paid': 2, 'Not paid': 3, 'Fee not in ledger': 4 };
// A form sent twice for the same type counts once: the paid one, otherwise the newest. Different types (Regular, ATKT) are added up.
function payment(forms, ledger) {
  const by = new Map();
  for (const f of [...forms].sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0))) { const p = { ...formPayment(f, ledger), form: f }, k = key(f.examtype), old = by.get(k); if (!old || RANK[p.status] < RANK[old.status]) by.set(k, p); }
  const list = [...by.values()], sum = k => round(list.reduce((s, p) => s + p[k], 0)), out = { fee: sum('fee'), paid: sum('paid'), concession: sum('concession'), balance: sum('balance'), forms: list };
  const all = s => list.every(p => p.status === s);
  out.status = all('No fee due') ? 'No fee due' : list.some(p => p.status === 'Fee not in ledger') && !out.paid ? 'Fee not in ledger' : out.balance <= 0.004 ? 'Paid' : out.paid > 0 ? 'Partly paid' : 'Not paid';
  return out;
}

// The classes that take the exam. Exam courses decide; a program without exam courses uses its regular exam roll entries.
function classesOf({ exam, courses = [], rolls = [] }) {
  const m = new Map(), add = r => { if (!text(r.programcode) || !text(r.semester)) return; const k = klass(r), o = m.get(k) || { programcode: text(r.programcode), program: '', semester: text(r.semester), regulations: [] }; o.program ||= text(r.program); if (text(r.regulation) && !o.regulations.some(x => key(x) === key(r.regulation))) o.regulations.push(text(r.regulation)); m.set(k, o); };
  if (/^supplementary$/i.test(text(exam?.type))) return [];
  courses.forEach(add); const has = new Set([...m.values()].map(c => key(c.programcode)));
  rolls.filter(r => !has.has(key(r.programcode)) && !/^yes$/i.test(text(r.atkt)) && !/atkt|supplementary/i.test(text(r.remarks))).forEach(add);
  if (!m.size && exam) add(exam);
  return [...m.values()];
}
const inClass = (u, classes, academicyear) => { const c = classes.find(x => klass(x) === klass(u)); return !!c && (!text(u.academicyear) || key(u.academicyear) === key(academicyear)) && (!text(u.regulation) || !c.regulations.length || c.regulations.some(r => key(r) === key(u.regulation))); };

function build({ exam, academicyear, users = [], classes = [], failed = [], rolls = [], forms = [], ledger = [], barred = [], marks = [] }) {
  const m = new Map(), get = regno => { const k = key(regno); if (!k) return null; if (!m.has(k)) m.set(k, { regno: text(regno), rolls: [], forms: [], ledger: [], barred: [], failed: [], user: null, expected: false }); return m.get(k); };
  const byReg = new Map(); for (const u of users) { const k = key(u.regno); if (k && (!byReg.has(k) || isCancelled(byReg.get(k)))) byReg.set(k, u); }
  for (const u of byReg.values()) if (inClass(u, classes, academicyear) && !/^yes$/i.test(text(u.excluded))) get(u.regno).expected = true;
  for (const f of failed) { const s = get(f.regno); if (s) { s.expected = true; s.failed.push(f); } }
  for (const r of rolls) get(r.regno)?.rolls.push(r);
  for (const f of forms) if (!/^draft$/i.test(text(f.status))) get(f.regno)?.forms.push(f);
  for (const r of ledger) m.get(key(r.regno))?.ledger.push(r);
  for (const r of barred) if (!/^inactive$/i.test(text(r.status))) get(r.regno)?.barred.push(r);
  const marked = new Map(marks.map(x => [key(x.regno), x])), out = [];
  for (const [k, s] of m) {
    s.forms.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
    const u = byReg.get(k), roll = s.rolls.find(r => klass(r) === klass(u || r)) || s.rolls[0], form = s.forms[0], f = s.failed[0] || s.barred[0], cancelled = !!u && isCancelled(u), notes = [], onroll = s.rolls.length > 0;
    // Where the student sits in this exam: the roll and the form keep the class of the exam even after the student is promoted.
    const from = (...names) => { for (const n of names) for (const src of [form, roll, f, u]) { const v = text(src?.[n]); if (v) return v; } return ''; }, person = n => text(u?.[n]) || text(form?.[n]) || text(roll?.[n]);
    const p = s.forms.length ? payment(s.forms, s.ledger) : { fee: 0, paid: 0, concession: 0, balance: 0, forms: [] };
    let status = p.status;
    if (!status) status = cancelled ? 'Admission cancelled' : onroll ? 'Form not submitted' : 'Not on exam roll';
    // Accepted as paid by the office. A payment in the ledger comes first; then the mark is not needed.
    const mark = bucket(status) === 'unpaid' ? marked.get(k) : null, entry = mark?.entry && live(mark.entry) ? mark.entry : null;
    if (mark) {
      const due = p.balance, before = status; status = 'Paid'; if (entry) { const d = dues([entry]); for (const f of ['fee', 'paid', 'concession', 'balance']) p[f] = round(d[f]); }
      notes.push(`Marked as paid by ${text(mark.markedby) || 'the office'} (was: ${before})${mark.reference ? `, ledger fee id ${mark.reference}` : ''}${text(mark.note) ? `. ${text(mark.note)}` : ''}`);
      if (mark.ledgerid && !entry) notes.push('The linked ledger entry was cancelled or deleted'); else if (Math.max(due, p.balance) > 0.004) notes.push(`The ledger still shows ${round(Math.max(due, p.balance))} due`);
    }
    const linked = new Set(s.forms.map(x => `${x._id}-`)), loose = s.ledger.filter(r => live(r) && ![...linked].some(x => text(r.feeid).startsWith(x)) && !/^[a-f\d]{24}-/i.test(text(r.feeid)) && key(r.academicyear) === key(academicyear));
    if (cancelled && s.forms.length) notes.push('Admission is cancelled');
    if (!u) notes.push('Not found in the student list');
    if (s.forms.length && !onroll) notes.push(s.barred.length ? 'Form submitted, but barred from all courses, so not on the exam roll' : 'Form submitted, but not on the exam roll');
    else if (s.barred.length) notes.push(`Barred from ${s.barred.length} course${s.barred.length === 1 ? '' : 's'}`);
    if (loose.length && !['Paid', 'No fee due'].includes(status)) { const d = dues(loose); notes.push(`Other exam fee in the ledger for this year, not linked to this exam: ${round(d.paid)} paid, ${round(d.balance)} due`); }
    if (!mark && !s.forms.length && s.rolls.some(r => /^(paid|waived)$/i.test(text(r.paymentstatus)))) notes.push('The exam roll says paid, but no exam form was found');
    if (s.forms.length && !s.expected && classes.length && !cancelled) notes.push('Not in a class of this exam now');
    out.push({ regno: s.regno, student: text(u?.name) || text(form?.student) || text(roll?.student) || text(f?.student) || s.regno, email: person('email'), phone: person('phone'), section: person('section'), photo: text(u?.photo),
      program: from('program') || classes.find(c => key(c.programcode) === key(from('programcode')))?.program || '', programcode: from('programcode'), semester: from('semester'), regulation: from('regulation'),
      status, fee: p.fee, paid: p.paid, concession: p.concession, balance: p.balance, onroll, form: s.forms.length > 0, submittedat: form?.createdAt || null, examtype: [...new Set(p.forms.map(x => text(x.form.examtype)))].join(', '), cancelled,
      courses: [...new Set([...s.rolls, ...s.forms.flatMap(x => x.courses || []), ...s.failed].map(r => text(r.coursecode)).filter(Boolean))], barred: s.barred.length, notes, marked: mark ? { by: text(mark.markedby), at: mark.markedat || null, reference: text(mark.reference), note: text(mark.note), linked: !!entry } : null });
  }
  return out.sort((a, b) => `${a.programcode}|${a.semester}|${a.regno}`.localeCompare(`${b.programcode}|${b.semester}|${b.regno}`, undefined, { numeric: true }));
}
function excludedOf(users, classes, academicyear, students) { const on = new Set(students.map(s => key(s.regno))); return new Set(users.filter(u => /^yes$/i.test(text(u.excluded)) && !isCancelled(u) && !on.has(key(u.regno)) && inClass(u, classes, academicyear)).map(u => key(u.regno))).size; }
// Course wise: exam roll entries and form courses, each student once per course.
function courseList({ rolls = [], courses = [] }) {
  const m = new Map(), add = r => { const code = text(r.coursecode); if (!code) return; const o = m.get(key(code)) || { coursecode: code, course: '', coursetype: '' }; o.course ||= text(r.course); o.coursetype ||= text(r.papertype || r.coursetype || r.subjecttype); m.set(key(code), o); };
  courses.forEach(add); rolls.forEach(add); return [...m.values()].sort((a, b) => a.coursecode.localeCompare(b.coursecode, undefined, { numeric: true }));
}
const fill = (t, s, exam) => String(t).replace(/\{(student|regno|exam|fee|paid|balance|status)\}/gi, (_, k) => { const n = k.toLowerCase(); return n === 'exam' ? exam : ['fee', 'paid', 'balance'].includes(n) ? Number(s[n] || 0).toLocaleString('en-IN') : text(s[n]); });
module.exports = { balanceOf, live, klass, bucket, STATUSES, build, classesOf, excludedOf, courseList, payment, isCancelled, fill, text, key };
