// Ayurveda Post Exam and Ayurveda Marks: pure rules (no database access).
const E = require('./ayurvedaExamRules'), F = require('./ayurvedaPaperFormats'), P = require('./preExamAyurvedaRules'), { combineMarksheets } = require('./preExamAyurvedaConductRules');
const { fail, r2 } = E, { text, same, validDay } = P;
const options = ['A', 'B', 'C', 'D'];

function cleanAttendance(input, students, { elective, old = {}, locked = {} }) {
  const allowed = new Map(students.map(s => [s.studentid, s])), entries = {};
  for (const [id, v] of Object.entries(input || {})) {
    const s = allowed.get(id);
    if (!s) throw fail('Some students are not approved for this course. Reload the page.');
    if (!v) continue;
    if (!['P', 'A', ...(elective ? ['N'] : [])].includes(v)) throw fail(`${s.regno}: choose Present or Absent`);
    entries[id] = v;
  }
  for (const s of students) if (old[s.studentid] === 'P' && entries[s.studentid] !== 'P' && locked[s.studentid]) throw fail(`${s.regno} cannot be changed from Present: ${locked[s.studentid]}`, 409);
  return entries;
}

function cleanKey(input, pattern) {
  const section = Number(input.section || 1), part = (pattern || E.defaultPattern).find(s => s.no === section);
  if (!part) throw fail(`Section ${section} is not in the question pattern of this course`);
  const answers = (Array.isArray(input.answers) ? input.answers : []).map(a => String(a || '').trim().toUpperCase());
  if (answers.length !== part.count) throw fail(`The answer key needs ${part.count} answers`);
  const missing = answers.map((a, i) => (options.includes(a) ? 0 : i + 1)).filter(Boolean);
  if (missing.length) throw fail(`Choose A, B, C or D for question ${missing.slice(0, 10).join(', ')}`);
  return { section, count: part.count, marks: part.marks, answers };
}
const keyFits = (key, pattern) => { const s = (pattern || []).find(x => x.no === key.section); return !!s && s.count === key.count && s.marks === key.marks; };
const plain = v => String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
// Doubtful sheets are not used until a person has checked them.
function scoreOmr(read, key, student, reviewed = false) {
  const marks = {}; let total = 0;
  key.answers.forEach((right, i) => { const m = read.answers[i]?.a === right ? key.marks : 0; marks[`${key.section}.${i + 1}`] = m; total += m; });
  const reasons = [];
  if (!reviewed) {
    const unsure = read.answers.map((a, i) => (a.sure ? 0 : i + 1)).filter(Boolean), multi = read.answers.map((a, i) => (a.a === 'MULTI' ? i + 1 : 0)).filter(Boolean);
    if (unsure.length) reasons.push(`Hard to read: question ${unsure.join(', ')}`);
    if (multi.length) reasons.push(`More than one option marked: question ${multi.join(', ')}`);
    if (read.seatno && student && ![student.seatno, student.regno, student.rollno].some(x => x && plain(x) === plain(read.seatno))) reasons.push(`The sheet shows ${read.seatno}, not this student's seat number`);
  }
  return { marks, total: r2(total), reasons, status: reasons.length ? 'Needs review' : 'Updated' };
}
// Puts OMR marks into one examiner entry. The total stays empty until the examiner has marked something else.
function withOmr(entry, omr, pattern) {
  if (!omr) return entry;
  const qs = E.questions(pattern), own = {};
  for (const q of qs) if (omr[q.key] === undefined && entry?.answers?.[q.key] !== undefined) own[q.key] = entry.answers[q.key];
  const answers = { ...omr, ...own }, done = Object.keys(own).length > 0 || qs.every(q => omr[q.key] !== undefined);
  return { ...(entry || {}), absent: false, mode: 'question', answers, total: done ? E.sumOf(answers, pattern) : null };
}

const window_ = (input, label) => {
  if (!validDay(input.startdate)) throw fail(`${label} start date must be a valid date`);
  if (!validDay(input.enddate)) throw fail(`${label} end date must be a valid date`);
  if (input.enddate < input.startdate) throw fail(`${label} end date cannot be before the start date`);
  return { startdate: input.startdate, enddate: input.enddate };
};
// present: students whose books can be allocated. sheets: [{allotid, entries, submitted}] already saved by examiners.
function cleanOrder(input, { staff, present, old, sheets = [] }) {
  const passpercent = input.passpercent === '' || input.passpercent === undefined || input.passpercent === null ? 50 : Number(input.passpercent);
  if (!(passpercent >= 0 && passpercent <= 100)) throw fail('Pass percentage must be between 0 and 100');
  if (input.format && !Object.hasOwn(F.formats, input.format)) throw fail('Choose a question paper format');
  const format = F.keyOf(input);
  // Only the BAMS pattern can be edited; the other formats are fixed.
  const out = { ...window_(input, 'Marks entry'), passpercent, format, pattern: format === 'bams' ? E.cleanPattern(input.pattern) : F.formats[format].pattern };
  out.totalmarks = E.totalOf(out.pattern);
  const people = new Map(staff.map(u => [String(u.email).trim().toLowerCase(), u])), books = new Map(present.map(s => [s.studentid, s]));
  const sheetOf = id => sheets.find(s => s.allotid === String(id)), marked = s => Object.keys(s?.entries || {}).filter(k => { const e = s.entries[k]; return e && e.total !== null && e.total !== undefined; });
  const shape = p => JSON.stringify(p.map(({ no, title, count, marks, attempt }) => ({ no, title, count, marks, attempt: attempt || 0 })));
  if (old && sheets.some(s => marked(s).length) && (F.keyOf(old) !== format || shape(old.pattern) !== shape(out.pattern))) throw fail('Marks have been entered, so the question pattern can no longer be changed', 409);
  const bySlot = { 1: new Map(), 2: new Map(), 3: new Map() }, byPerson = new Map(), seen = new Set();
  const list = Array.isArray(input.examiners) ? input.examiners : [];
  if (list.length > 60) throw fail('Add at most 60 examiners to a course');
  out.examiners = list.map(x => {
    const slot = Number(x.slot), email = text(x.email).toLowerCase(), person = people.get(email), before = x.id ? old?.examiners.find(e => String(e._id) === String(x.id)) : null;
    if (![1, 2, 3].includes(slot)) throw fail('Examiner must be 1, 2 or 3');
    if (!person) throw fail(`Choose examiner ${slot} from the staff users of this institution`);
    if (x.id && (!before || before.slot !== slot)) throw fail('This allocation was changed by someone else. Reload and try again.', 409);
    if (seen.has(`${slot}|${email}`)) throw fail(`${person.name} is listed twice as examiner ${slot}`); seen.add(`${slot}|${email}`);
    const students = [...new Set((Array.isArray(x.students) ? x.students : []).map(String))];
    if (!students.length) throw fail(`Select at least one answer book for ${person.name} (examiner ${slot})`);
    for (const id of students) {
      const s = books.get(id); if (!s) throw fail('An allocated student is not present for this course. Reload and try again.');
      if (bySlot[slot].has(id)) throw fail(`${s.regno} is already allocated to ${bySlot[slot].get(id)} as examiner ${slot}`, 409); bySlot[slot].set(id, person.name);
      if (byPerson.has(`${email}|${id}`)) throw fail(`${person.name} cannot mark the answer book of ${s.regno} twice (examiner ${byPerson.get(`${email}|${id}`)} and ${slot})`, 409); byPerson.set(`${email}|${id}`, slot);
    }
    const sheet = before && sheetOf(before._id), done = marked(sheet);
    if (done.length && !same(before.email, email)) throw fail(`${before.name} has already entered marks and cannot be replaced`, 409);
    if (done.some(id => !students.includes(id))) throw fail(`${before.name} has already marked a book you removed. Keep it allocated.`, 409);
    if (sheet?.submitted && students.some(id => !before.students.includes(id))) throw fail(`${before.name} has submitted. Unlock the sheet on Finalize marks before adding books.`, 409);
    return { ...(before ? { _id: before._id, letterSentAt: same(before.email, email) ? before.letterSentAt : undefined } : {}), slot, email: String(person.email).trim(), name: person.name || person.email, students };
  });
  if (!out.examiners.some(e => e.slot === 1)) throw fail('Allocate answer books to examiner 1');
  const gone = (old?.examiners || []).find(e => !out.examiners.some(x => String(x._id) === String(e._id)) && marked(sheetOf(e._id)).length);
  if (gone) throw fail(`${gone.name} has already entered marks and cannot be removed`, 409);
  return out;
}

// All examiners of one slot seen as one, for comparing marks student by student.
function mergeSlots(order, sheets) {
  const slots = {};
  for (const slot of [1, 2, 3]) {
    const parts = order.examiners.filter(e => e.slot === slot); if (!parts.length) continue;
    const own = parts.map(p => ({ ...p, sheet: sheets.find(s => s.allotid === String(p._id)) }));
    const entries = {}; own.forEach(p => p.students.forEach(id => { const e = p.sheet?.entries?.[id]; if (e) entries[id] = e; }));
    slots[slot] = { slot, name: parts.map(p => p.name).join(', '), email: parts.map(p => p.email).join(', '), parts: own.map(p => ({ id: String(p._id), name: p.name, books: p.students.length, submitted: !!p.sheet?.submitted })), allocated: parts.reduce((t, p) => t + p.students.length, 0), entries, entered: Object.values(entries).filter(e => e.total !== null && e.total !== undefined).length, submitted: own.every(p => p.sheet?.submitted), mode: own.some(p => p.sheet?.mode === 'total') ? 'total' : 'question', updatedAt: own.map(p => p.sheet?.updatedAt).filter(Boolean).sort().pop() || null };
  }
  return slots;
}
const usedSlots = (rule, order) => (rule.startsWith('examiner') ? [Number(rule.slice(-1))] : rule.endsWith('12') || rule === 'thirdIfDiff' ? [1, 2] : [...new Set(order.examiners.map(e => e.slot))]);

// Rechecking marks replace the processed marks of the course.
function applyRecheck(results, rechecks, order) {
  const re = new Map(); rechecks.filter(x => x.submitted).forEach(x => x.students.forEach(id => { const t = x.entries?.[id]?.total; if (typeof t === 'number') re.set(id, t); }));
  const pass = order.totalmarks * (order.passpercent ?? 50) / 100;
  return results.map(r => (re.has(r.studentid) ? { ...r, original: r.final, recheck: re.get(r.studentid), final: re.get(r.studentid), result: re.get(r.studentid) >= pass ? 'Pass' : 'Fail' } : r));
}
// One marksheet per approved student: external marks of the new assignment, rechecking, internal marks and UFM hold.
function marksheetRows({ roll, takes, courses, orders, results, rechecks, internals, attendance, ufm }) {
  const optedOut = (id, code) => attendance.some(a => same(a.coursecode, code) && a.entries?.[id] === 'N');
  const all = orders.map(o => ({ ...o, _id: String(o._id) }));
  // A scheduled theory course that is not allocated yet stays Pending, so an incomplete marksheet is never released.
  courses.filter(c => c.coursetype !== 'Practical' && c.papers.length && !all.some(o => same(o.coursecode, c.coursecode))).forEach(c => all.push({ _id: `none:${c.coursecode}`, course: c.course, coursecode: c.coursecode, totalmarks: E.totalOf(E.defaultPattern), passpercent: 50, status: 'Open' }));
  const final = orders.flatMap(o => applyRecheck(results.filter(r => r.orderid === String(o._id)), rechecks.filter(r => r.orderid === String(o._id)), o).map(r => ({ ...r, paperid: String(o._id) })));
  return roll.map(r => {
    const mine = c => takes(r, c.coursecode) && !optedOut(r.studentid, c.coursecode), papers = all.filter(mine);
    const base = E.marksheets([{ _id: r.studentid, regno: r.regno, name: r.name }], papers, final)[0] || { studentid: r.studentid, regno: r.regno, name: r.name, subjects: [] };
    const cases = ufm.filter(u => u.studentid === r.studentid);
    return { ...combineMarksheets([base], papers, internals.filter(mine))[0], seatno: r.seatno || '', ufm: cases.length > 0, hold: cases.some(u => u.hold) };
  });
}
module.exports = { options, cleanAttendance, cleanKey, keyFits, scoreOmr, withOmr, cleanOrder, window: window_, mergeSlots, usedSlots, applyRecheck, marksheetRows };
