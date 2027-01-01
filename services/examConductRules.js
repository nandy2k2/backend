// Exam conduct dashboard > Prepare exam: which courses belong to a session and type, and how far each one is prepared.
// Pure functions, no database.
const { text, key, natural } = require('./staffGuard');
const TYPES = ['Internal', 'External', 'Practical'], SESSIONS = ['Odd', 'Even'], EXAMTYPES = ['Regular', 'Supplementary'], STEPS = ['exam', 'form', 'fees', 'dates', 'roll', 'timetable', 'seats', 'codes'], SKIPS = ['form', 'fees', 'fine', 'timetable', 'seats', 'codes'];
const same = (a, b) => key(a) === key(b), active = r => !/^inactive$/i.test(text(r.status));
const ROMAN = { i: 1, ii: 2, iii: 3, iv: 4, v: 5, vi: 6, vii: 7, viii: 8, ix: 9, x: 10, xi: 11, xii: 12 };
function numberOf(semester) { const t = key(semester), d = /\d+/.exec(t); if (d) return Number(d[0]); const w = t.split(/[^a-z]+/).find(x => ROMAN[x]); return w ? ROMAN[w] : 0; }
// A semester without a number, such as "Annual", is shown in both sessions.
const inSession = (semester, session) => { const n = numberOf(semester); return !n || (n % 2 === 1) === (session === 'Odd'); };
const isPractical = v => /practical|viva|lab/i.test(text(v));
const inType = (coursetype, type) => type === 'Internal' || isPractical(coursetype) === (type === 'Practical');
// "1", "Sem 1", "Semester I" and "1st semester" are the same semester; older records write it in different ways.
const semKey = s => { const t = key(s), m = /^(?:sem(?:ester)?[\s.-]*)?(\d+|[ivx]+)(?:st|nd|rd|th)?(?:[\s.-]*sem(?:ester)?)?$/.exec(t), n = m && (Number(m[1]) || ROMAN[m[1]]); return n ? String(n) : t; };
const classKey = r => `${key(r.programcode)}|${semKey(r.semester)}`, rollKey = r => `${key(r.examcode)}|${classKey(r)}|${key(r.coursecode)}`;
// Which type an exam belongs to. Older exams have no type: the name decides Internal and Practical, otherwise each course is shown by its own type.
const INTERNAL = /\b(internals?|ia|cia|ca|sessional|mid[\s-]?(term|sem(ester)?)|unit[\s-]?test|class[\s-]?test)\b/i;
const showsIn = (e, type, coursetype) => { if (text(e.conducttype)) return e.conducttype === type; const name = `${text(e.examname)} ${text(e.examcode).replace(/_/g, ' ')}`; if (INTERNAL.test(name)) return type === 'Internal'; if (/\b(practicals?|viva)\b/i.test(name)) return type === 'Practical'; return type !== 'Internal' && isPractical(coursetype) === (type === 'Practical'); };
const courseKey = r => [key(r.regulation), key(r.programcode), semKey(r.semester), key(r.coursecode)].join('|');
const paperKey = r => [key(r.examcode), key(r.programcode), semKey(r.semester), key(r.coursecode)].join('|');
const group = (list, by) => { const m = new Map(); for (const r of list) { const k = by(r); if (!m.has(k)) m.set(k, []); m.get(k).push(r); } return m; };
const iso = v => { if (!v) return ''; const d = v instanceof Date ? v : new Date(v); return Number.isFinite(d.getTime()) ? d.toISOString().slice(0, 10) : ''; };

// Older exams can have students on the exam roll without exam courses, or without an entry in Create exam. They are added here so they show; virtual ones are saved only when the user saves something for them.
function withOlder(d) {
  const known = new Set(d.exams.map(e => key(e.examcode))), papers = new Set(d.examCourses.map(rollKey)), maps = group(d.maps, m => `${classKey(m)}|${key(m.coursecode)}`), extra = [];
  for (const x of d.rolls) {
    if (!key(x.examcode) || !key(x.coursecode) || papers.has(rollKey(x))) continue; papers.add(rollKey(x));
    const list = maps.get(`${classKey(x)}|${key(x.coursecode)}`) || [], m = list.find(y => same(y.regulation, x.regulation)) || list[0];
    extra.push({ ...(m || { regulation: x.regulation, program: x.program, programcode: x.programcode, semester: x.semester, course: x.course, coursecode: x.coursecode, type: x.type, subject: x.subject, coursetype: x.papertype || x.coursetype }), _id: undefined, examcode: x.examcode, exam: x.exam, virtual: true });
  }
  const examCourses = [...d.examCourses, ...extra], made = [];
  for (const [code, list] of group(examCourses.filter(c => key(c.examcode) && !known.has(key(c.examcode))), c => key(c.examcode))) {
    const one = f => { const v = [...new Map(list.map(c => [key(c[f]), text(c[f])])).values()]; return v.length === 1 ? v[0] : ''; }, odd = list.filter(c => numberOf(c.semester) % 2 === 1).length, even = list.filter(c => numberOf(c.semester) && numberOf(c.semester) % 2 === 0).length, name = text(list.find(c => text(c.exam))?.exam) || text(list[0].examcode);
    made.push({ examcode: text(list[0].examcode), examname: name, regulation: one('regulation'), program: one('program'), programcode: one('programcode'), semester: one('semester') || 'All', session: even > odd ? 'Even' : 'Odd', type: /suppl|atkt|remedial|backlog/i.test(`${name} ${code}`) ? 'Supplementary' : 'Regular', conducttype: '', formactive: 'No', virtual: true });
  }
  return { ...d, exams: [...d.exams, ...made], examCourses };
}
// One row for each course and exam; a course without an exam of this kind has one row without exam.
function buildRows(d, scope) {
  const { session, type, examtype } = scope, supplementary = examtype === 'Supplementary';
  const mine = d.exams.filter(e => e.session === session && (e.type || 'Regular') === examtype), exams = new Map(mine.map(e => [key(e.examcode), e]));
  const linked = d.examCourses.filter(c => exams.has(key(c.examcode)) && showsIn(exams.get(key(c.examcode)), type, c.coursetype)), byCourse = group(linked, courseKey);
  // Each exam has its own form. An older form without an exam still serves the exams of its program that have none.
  const live = d.forms.filter(active), ownForms = group(live.filter(f => !key(f.examcode) && (f.examtype || 'Regular') === examtype), f => key(f.programcode)), forms = group(live.filter(f => key(f.examcode)), f => `${key(f.examcode)}|${key(f.programcode)}`), fees = new Map(d.fees.filter(active).sort((a, b) => (Number(a.regularfee) + Number(a.supplementaryfee) || 0) - (Number(b.regularfee) + Number(b.supplementaryfee) || 0)).map(f => [paperKey(f), f])), fill = group(d.fillups, f => `${key(f.examcode)}|${key(f.programcode)}`), fines = group(d.fines, f => `${key(f.examcode)}|${key(f.programcode)}`), dates = new Map(d.examDates.map(r => [`${key(r.examcode)}|${key(r.regulation)}`, r]));
  const roll = new Map(); for (const x of d.rolls) { const o = roll.get(rollKey(x)) || { n: 0, seats: 0, codes: 0, barred: 0, checked: 0, present: 0, absent: 0, ufm: 0, date: '', slot: '', given: { blockno: 0, examsection: 0, batch: 0 } }; o.n += x.n; for (const f of Object.keys(o.given)) o.given[f] += x.given?.[f] || 0; o.seats += x.seats || 0; o.codes += x.codes || 0; o.barred += x.barred || 0; o.checked += x.checked || 0; o.present += x.present || 0; o.absent += x.absent || 0; o.ufm += x.ufm || 0; o.date ||= text(x.examdate); o.slot ||= text(x.examslot); roll.set(rollKey(x), o); }
  const sent = new Map(d.submitted.map(r => [`${key(r.examcode)}|${key(r.programcode)}|${key(r.coursecode)}`, r.n])), failed = new Map(); for (const r of d.failed) { const k = `${classKey(r)}|${key(r.coursecode)}`; failed.set(k, (failed.get(k) || 0) + r.n); }
  const classes = r => d.classes.filter(c => classKey(c) === classKey(r) && (!key(c.regulation) || same(c.regulation, r.regulation))).reduce((n, c) => n + c.n, 0), sizes = new Map(), sizeOf = r => { const k = `${classKey(r)}|${key(r.regulation)}`; if (!sizes.has(k)) sizes.set(k, classes(r)); return sizes.get(k); };
  const rows = [], seen = new Set();
  const add = (base, paper, papers = []) => {
    const e = paper && exams.get(key(paper.examcode)), skip = e?.preparationskip || [], pk = e && `${key(e.examcode)}|${key(base.programcode)}`, failing = failed.get(`${classKey(base)}|${key(base.coursecode)}`) || 0;
    const row = { id: `${courseKey(base)}|${key(e?.examcode)}`, regulation: text(base.regulation), program: text(base.program), programcode: text(base.programcode), semester: text(base.semester), course: text(base.course), coursecode: text(base.coursecode), coursetype: text(base.coursetype) || 'Theory', category: text(base.type), subject: text(base.subject), elective: /^elective$/i.test(text(base.deliverytype)), coursemastercode: text(base.coursemastercode), faculty: text(base.faculty), institution: text(base.institution), department: text(base.department), inmap: base.inmap !== false };
    row.exam = { state: e ? 'done' : 'todo', examcode: e ? text(e.examcode) : '', name: e ? text(e.examname) : '', open: e?.formactive === 'Yes', guessed: !!e && !text(e.conducttype), missing: !!e?.virtual, paperid: paper?._id ? String(paper._id) : '', semester: text(paper?.semester), semesters: paper ? [...new Set(papers.filter(p => same(p.examcode, paper.examcode)).map(p => p.semester))] : [] };
    const shared = ownForms.get(key(base.programcode)) || [], all = e ? forms.get(pk) || [] : [], exact = all.filter(f => (f.examtype || 'Regular') === examtype && same(f.exam, e.examname)), good = exact.length ? exact : shared;
    row.form = { state: skip.includes('form') ? 'na' : good.length ? 'done' : all.length ? 'part' : 'todo', name: text((good[0] || all[0])?.formname), count: good.length, shared: !exact.length && shared.length > 0 };
    const f = e && fees.get(paperKey({ ...base, examcode: e.examcode })), fee = f ? Number(supplementary ? f.supplementaryfee : f.regularfee) || 0 : null;
    row.fees = { state: skip.includes('fees') ? 'na' : fee > 0 ? 'done' : f ? 'part' : 'todo', fee, appeal: f ? Number(f.appealfee) || 0 : null, semester: f ? f.semester : '' };
    const ed = e && dates.get(`${key(e.examcode)}|${key(base.regulation)}`), fu = e && (fill.get(pk) || []).find(x => same(x.program, base.program)), rules = e ? (fines.get(pk) || []).filter(x => same(x.program, base.program)) : [], needLast = !skip.includes('form'), needFine = !skip.includes('fine') && needLast;
    const have = [!!(ed?.startdate && ed?.enddate), ...(needLast ? [!!fu?.lastdate] : []), ...(needFine ? [rules.length > 0] : [])];
    row.dates = { state: have.every(Boolean) ? 'done' : have.some(Boolean) ? 'part' : 'todo', start: iso(ed?.startdate), end: iso(ed?.enddate), last: iso(fu?.lastdate), needLast, needFine, fines: rules.map(x => ({ from: x.startdate, to: x.enddate, amount: x.amount, finetype: x.finetype, coursetype: x.coursetype })), paper: paper ? text(paper.examdate) : '' };
    const onroll = (e && roll.get(rollKey({ ...base, examcode: e.examcode }))) || { n: 0, seats: 0, codes: 0, barred: 0, checked: 0, present: 0, absent: 0, ufm: 0 }, n = onroll.n;
    row.roll = { state: n ? 'done' : 'todo', count: n, class: supplementary ? failing : sizeOf(base), forms: e ? sent.get(`${pk}|${key(base.coursecode)}`) || 0 : 0 };
    // Older exams can have the timetable only on the exam roll.
    const own = paper && (text(paper.examdate) || text(paper.examslot)), when = text(own ? paper.examdate : onroll.date), slot = text(own ? paper.examslot : onroll.slot), date = toDate(when), outside = !!(date && row.dates.start && (date < row.dates.start || date > row.dates.end)), given = (step, have) => ({ state: skip.includes(step) ? 'na' : n && n === onroll.barred ? 'done' : !have ? 'todo' : have >= n - onroll.barred ? 'done' : 'part', count: have });
    row.timetable = { state: skip.includes('timetable') ? 'na' : date && slot && !outside ? 'done' : when || slot ? 'part' : 'todo', date, slot, raw: date ? '' : when, outside }; row.seats = given('seats', onroll.seats); row.codes = given('codes', onroll.codes);
    row.given = onroll.given || { blockno: 0, examsection: 0, batch: 0 }; // students with a block no, exam section and batch; no part of the percentage
    // Everyone on the roll is eligible until someone decides otherwise, so this is shown but is no part of the percentage.
    row.admit = { state: !n || (!onroll.checked && !onroll.barred) ? 'todo' : onroll.checked >= n ? 'done' : 'part', count: n - onroll.barred, no: onroll.barred, checked: onroll.checked };
    // The exam day: attendance Yes and No on the exam roll, and UFM flags. Also no part of the percentage.
    row.day = { present: onroll.present, absent: onroll.absent, left: Math.max(0, n - onroll.present - onroll.absent), ufm: onroll.ufm };
    row.skip = skip; row.percent = percentOf([row], COURSE); rows.push(row);
  };
  for (const m of d.maps) {
    const k = courseKey(m); if (seen.has(k)) continue; const papers = byCourse.get(k) || [];
    if (!papers.length && (!inSession(m.semester, session) || !inType(m.coursetype, type) || (supplementary && !failed.get(`${classKey(m)}|${key(m.coursecode)}`)))) continue;
    seen.add(k); const codes = new Set(); papers.filter(p => !codes.has(key(p.examcode)) && codes.add(key(p.examcode))).forEach(p => add(m, p, papers)); if (!papers.length) add(m, null);
  }
  // Courses added to an exam by hand, but not in the regulation course map.
  for (const [k, papers] of byCourse) if (!seen.has(k)) { const codes = new Set(); papers.filter(p => !codes.has(key(p.examcode)) && codes.add(key(p.examcode))).forEach(p => add({ ...p, inmap: false }, p, papers)); }
  // Students of the class (program and semester) from the user records, and how many of them are on the roll or sent the form of these exams.
  const people = new Map(), one = new Map(), union = (list, r, code) => { const set = new Set(), codes = code ? new Set([code]) : new Set(rows.filter(x => classKey(x) === classKey(r)).map(x => key(x.exam.examcode)).filter(Boolean)); for (const x of list || []) if (classKey(x) === classKey(r) && codes.has(key(x.examcode))) x.regnos.forEach(n => set.add(key(n))); return set.size; };
  for (const row of rows) { const k = classKey(row); if (!people.has(k)) { const of = d.classes.filter(c => classKey(c) === k); people.set(k, { key: k, total: of.reduce((n, c) => n + (c.total ?? c.n), 0), eligible: supplementary ? new Set((d.failers || []).filter(x => classKey(x) === k).flatMap(x => x.regnos.map(key))).size : of.reduce((n, c) => n + c.n, 0), onroll: union(d.onroll, row), sent: union(d.sentby, row) }); } row.students = people.get(k); const code = key(row.exam.examcode), ek = `${code}|${k}`; if (code && !one.has(ek)) one.set(ek, { onroll: union(d.onroll, row, code), sent: union(d.sentby, row, code) }); if (code) Object.assign(row.exam, one.get(ek)); }
  return rows.sort((a, b) => natural(a.program, b.program) || natural(a.programcode, b.programcode) || natural(a.semester, b.semester) || natural(a.regulation, b.regulation) || natural(a.coursecode, b.coursecode) || natural(a.exam.examcode, b.exam.examcode));
}
// One exam for each program, and one form for each exam, so both are counted by program. The form is no part of a course's own percentage.
const COURSE = STEPS.filter(s => s !== 'form');
function examTally(rows) { const t = { done: 0, part: 0, total: 0 }; for (const list of group(rows, r => key(r.programcode)).values()) { const n = list.filter(r => r.exam.examcode).length; t.total++; if (n === list.length) t.done++; else if (n) t.part++; } return t; }
function formTally(rows) { const t = { done: 0, part: 0, total: 0 }; for (const list of group(rows, r => key(r.programcode)).values()) { const made = list.filter(r => r.exam.examcode), need = (made.length ? made : list).filter(r => r.form.state !== 'na'); if (!need.length) continue; t.total++; if (need.every(r => r.form.state === 'done')) t.done++; else if (need.some(r => r.form.state !== 'todo')) t.part++; } return t; }
const tally = (rows, step) => { if (step === 'form') return formTally(rows); if (step === 'exam') return examTally(rows); const need = rows.filter(r => r[step].state !== 'na'); return { done: need.filter(r => r[step].state === 'done').length, part: need.filter(r => r[step].state === 'part').length, total: need.length }; };
function percentOf(rows, steps = STEPS) { const l = steps.map(s => tally(rows, s)).filter(t => t.total); if (!l.length) return 0; const v = l.reduce((n, t) => n + t.done / t.total, 0) / l.length; return l.every(t => t.done === t.total) ? 100 : Math.min(99, Math.round(v * 100)); }
function summary(rows) { const uniq = f => new Set(rows.map(f)).size; return { percent: percentOf(rows), steps: Object.fromEntries(STEPS.map(s => [s, tally(rows, s)])), programs: uniq(r => key(r.programcode)), semesters: uniq(classKey), courses: uniq(courseKey), exams: new Set(rows.filter(r => r.exam.examcode).map(r => key(r.exam.examcode))).size, students: rows.reduce((n, r) => n + r.roll.count, 0), people: [...new Map(rows.map(r => [r.students.key, r.students.total])).values()].reduce((n, x) => n + x, 0), ready: rows.filter(r => r.percent === 100 && ['done', 'na'].includes(r.form.state)).length, rows: rows.length }; }

/* ---------- names and codes of new exams ---------- */
const part = v => text(v).replace(/[^A-Za-z0-9]/g, '').toUpperCase(), yearCode = y => { const m = /(\d{4})\D+(\d{2,4})/.exec(text(y)); return m ? `${m[1].slice(-2)}${m[2].slice(-2)}` : part(y); };
// One exam for each program: all its semesters of the session share the exam and its code.
function planExams(rows, { academicyear, session, type, examtype }, { another = false, exams = [] } = {}) {
  const taken = new Set(exams.map(e => key(e.examcode))), out = [];
  for (const [, list] of group(rows, r => key(r.programcode))) {
    const r = list[0], regs = [...new Map(list.map(x => [key(x.regulation), x.regulation])).values()];
    const open = another ? null : exams.filter(e => e.session === session && (e.type || 'Regular') === examtype && showsIn(e, type, r.coursetype) && same(e.programcode, r.programcode)).find(e => !text(e.semester) || /^all$/i.test(text(e.semester)));
    let code = open?.examcode; if (!code) { const base = [part(r.programcode), yearCode(academicyear), session.toUpperCase(), examtype === 'Supplementary' ? 'SUP' : 'REG', type.slice(0, 3).toUpperCase()].join('-'); code = base; for (let n = 2; taken.has(key(code)); n++) code = `${base}-${n}`; taken.add(key(code)); }
    const turn = /-(\d+)$/.exec(code.replace(/^.*-(INT|EXT|PRA)/, ''));
    out.push({ key: key(r.programcode), program: r.program, programcode: r.programcode, regulation: regs.length === 1 ? regs[0] : '', faculty: r.faculty, institution: r.institution, department: r.department, existing: !!open, examcode: code, examname: open?.examname || `${r.program} ${session} ${type}${examtype === 'Supplementary' ? ' Supplementary' : ''} Examination ${academicyear}${!open && turn ? ` (${turn[1]})` : ''}`, courses: list });
  }
  return out;
}

/* ---------- dates and fine ---------- */
const real = (y, m, d) => { const t = new Date(Date.UTC(y, m - 1, d)); return y >= 2000 && y <= 2100 && t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? t.toISOString().slice(0, 10) : ''; };
function toDate(v) { const t = text(v); let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(t); if (m) return real(+m[1], +m[2], +m[3]); m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(t); if (m) return real(+m[3], +m[2], +m[1]); return /^\d{5}$/.test(t) ? new Date(Date.UTC(1899, 11, 30) + Number(t) * 864e5).toISOString().slice(0, 10) : ''; }
const show = d => (d ? d.split('-').reverse().join('/') : '');
const DATES = { startdate: 'exam start date', enddate: 'exam end date', lastdate: 'last date', finefrom: 'fine start date', fineto: 'fine end date' };
function cleanDates(b) {
  const v = {}, errors = {}; for (const [f, label] of Object.entries(DATES)) { v[f] = toDate(b[f]); if (text(b[f]) && !v[f]) errors[f] = `Enter a valid ${label}`; }
  const amount = text(b.amount).replace(/,/g, ''), anyFine = v.finefrom || v.fineto || amount; v.amount = amount === '' ? null : Number(amount); v.finetype = key(b.finetype) === 'flat' ? 'flat' : 'per day'; v.coursetype = key(b.finebasis) === 'per course' ? 'per course' : 'flat';
  if (!!v.startdate !== !!v.enddate && !errors.startdate && !errors.enddate) errors[v.startdate ? 'enddate' : 'startdate'] = `Enter the ${DATES[v.startdate ? 'enddate' : 'startdate']} too`;
  if (anyFine) { if (!v.finefrom && !errors.finefrom) errors.finefrom = 'Enter the fine start date'; if (!v.fineto && !errors.fineto) errors.fineto = 'Enter the fine end date'; if (v.amount === null) errors.amount = 'Enter the fine amount'; else if (!Number.isFinite(v.amount) || v.amount <= 0 || v.amount > 1e6) errors.amount = 'Enter an amount above 0'; }
  v.fine = !!anyFine; Object.assign(errors, orderErrors(v), errors);
  if (!Object.keys(errors).length && !v.startdate && !v.lastdate && !v.fine) errors.startdate = 'Enter at least one date';
  return { value: v, errors };
}
// The student form closes after the last date, so a fine period after it would never be charged.
function orderErrors(v) {
  const e = {}; if (v.startdate && v.enddate && v.enddate < v.startdate) e.enddate = 'Must be on or after the exam start date';
  if (v.lastdate && v.startdate && v.lastdate > v.startdate) e.lastdate = `Must be on or before the exam start date, ${show(v.startdate)}`;
  if (v.finefrom && v.fineto && v.fineto < v.finefrom) e.fineto = 'Must be on or after the fine start date'; else if (v.fineto && v.lastdate && v.fineto > v.lastdate) e.fineto = `The form closes after the last date, ${show(v.lastdate)}, so the fine must end by then`;
  return e;
}
const amountOf = v => { const t = text(v).replace(/,/g, ''); if (t === '') return null; const n = Number(t); return Number.isFinite(n) && n >= 0 && n <= 1e6 ? Math.round(n * 100) / 100 : NaN; };

/* ---------- students for the exam roll ---------- */
const NONE = /^(na|n\/a|none|nil|-|)$/i;
// A Major or Minor course goes only to students of that subject, when the class uses these subjects at all.
function studentsFor(row, users, { regnos } = {}) {
  const left = { cancelled: 0, excluded: 0, subject: 0, noregno: 0 }, skipped = [], leave = (u, why) => { left[why]++; skipped.push([key(u.regno) || String(u._id), why]); }, field = ['Major', 'Minor'].includes(row.category) ? row.category : '', out = [], seen = new Set();
  const mine = users.filter(u => classKey(u) === classKey(row) && (!key(u.regulation) || same(u.regulation, row.regulation))), uses = field && mine.some(u => same(u[field], row.subject));
  for (const u of mine) { if (regnos && !regnos.has(key(u.regno))) continue; if (!key(u.regno) || !text(u.name)) { leave(u, 'noregno'); continue; } if (u.cancelled || /^admission cancelled$/i.test(text(u.status1))) { leave(u, 'cancelled'); continue; } if (/^yes$/i.test(text(u.excluded))) { leave(u, 'excluded'); continue; } if (!regnos && uses && !NONE.test(text(u[field])) && !same(u[field], row.subject)) { leave(u, 'subject'); continue; } if (!seen.has(key(u.regno))) { seen.add(key(u.regno)); out.push(u); } }
  return { students: out, left, skipped };
}
// A course can be in the course map once for each regulation, but a student sits it once in an exam. The lines of one course in one exam are joined here,
// and each student is kept in one of them: the line of the student's own regulation, or the line most of the class belongs to when the student has none.
function joinCourses(found) {
  return [...group(found, x => rollKey({ ...x.row, examcode: x.row.exam.examcode })).values()].map(list => {
    const own = x => x.students.filter(u => key(u.regulation) && same(u.regulation, x.row.regulation)).length, order = [...list].sort((a, b) => own(b) - own(a) || Number(b.row.inmap) - Number(a.row.inmap) || natural(b.row.regulation, a.row.regulation)), owner = new Map();
    for (const x of order) for (const u of x.students) { const k = key(u.regno); if (!owner.has(k) || (key(u.regulation) && same(u.regulation, x.row.regulation))) owner.set(k, x); }
    const mine = (x, l) => l.filter(u => owner.get(key(u.regno)) === x), lines = list.map(x => ({ ...x, students: mine(x, x.students), fresh: mine(x, x.fresh) })), skipped = new Map(list.flatMap(x => x.skipped).filter(([k]) => !owner.has(k))), left = {};
    for (const why of skipped.values()) left[why] = (left[why] || 0) + 1;
    return { row: order[0].row, lines, regulations: [...new Map(list.filter(x => key(x.row.regulation)).map(x => [key(x.row.regulation), x.row.regulation])).values()].sort(natural), students: owner.size, have: list[0].have, repeated: list[0].on.length - list[0].have.size, left };
  });
}
module.exports = { TYPES, SESSIONS, EXAMTYPES, STEPS, SKIPS, same, active, numberOf, inSession, inType, showsIn, withOlder, semKey, rollKey, isPractical, classKey, courseKey, paperKey, group, iso, buildRows, percentOf, summary, planExams, toDate, show, cleanDates, orderErrors, amountOf, studentsFor, joinCourses };
